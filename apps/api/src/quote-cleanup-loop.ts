import { OrderQuoteCleanupError, type OrderQuoteCleanupSummary } from '@fluvo/core';
import { NO_ROUTE } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from './dispatch-loop.js';
import type { ErrorReportPoint } from './error-report/point.js';
import { sqlstateOf } from './sqlstate.js';

// Aufraeum-Takt der Angebote im Serverprozess (ADR 0070, Abschnitt „Loeschweg“, Weg a; Regel 1): eine Schleife neben
// den Routen wie die Loeschfrist-Durchsicht. Der erste Durchlauf kommt gleich nach dem Start, danach im Minutentakt; der
// naechste wird erst geplant, wenn der vorige fertig ist. Das Aufraeumen ist idempotent. Geloggt und gemeldet werden
// nur IDs, Anzahlen, feste Werte und SQLSTATEs, nie eine Meldung (Regel 8). Ein gescheiterter Durchlauf, ein
// gescheitertes Restaurant oder ein Rundblick ohne Restaurant geht an den Meldeweg (ADR 0060).

export interface QuoteCleanupLoopOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly runPass: () => Promise<OrderQuoteCleanupSummary>;
  readonly log: FastifyBaseLogger;
  readonly report: Pick<ErrorReportPoint, 'server'>;
  readonly ticker?: Ticker;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Vorgabe 2000.
  readonly closeTimeoutMs?: number;
}

export interface QuoteCleanupLoop {
  start(): void;
  stop(): Promise<void>;
}

// Wie bei der Loeschfrist: Alle Schleifen enden nacheinander im Zeitbudget des Herunterfahrens.
const DEFAULT_CLOSE_TIMEOUT_MS = 2_000;

// `tick` faengt jeden Fehler selbst ab (siehe `runOnce`) und wird deshalb nicht weiter behandelt.
const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

// Eine Logzeile oder Meldung, deren Scheitern weder die uebrigen noch den naechsten Takt aufhaelt.
function safely(log: FastifyBaseLogger, write: () => void): void {
  try {
    write();
  } catch {
    try {
      log.error(
        { event: 'quote_cleanup_log_failed' },
        'quote cleanup log line could not be written',
      );
    } catch {
      // Auch die Meldung ueber den Ausfall liess sich nicht schreiben. Ein anderes Ziel als das Log gibt es hier nicht;
      // der Takt muss trotzdem weiterlaufen.
    }
  }
}

function withSqlstate(sqlstate: string | undefined): { readonly sqlstate?: string } {
  return sqlstate === undefined ? {} : { sqlstate };
}

function withErrorCode(sqlstate: string | undefined): { readonly errorCode?: string } {
  return sqlstate === undefined ? {} : { errorCode: sqlstate };
}

export function createQuoteCleanupLoop(options: QuoteCleanupLoopOptions): QuoteCleanupLoop {
  const { initialDelayMs, intervalMs, runPass, log, report } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;
  // Kein Restaurant gefunden ist ein Zustand, kein Ereignis je Takt: gemeldet beim Eintritt, wieder erst, nachdem
  // zwischendurch Restaurants gefunden wurden.
  let noTenantsReported = false;

  // Nur wenn etwas geloescht wurde: Der Takt laeuft jede Minute, eine Zeile je Durchlauf waere Rauschen.
  function logDeleted(summary: OrderQuoteCleanupSummary): void {
    if (summary.deleted === 0) return;
    safely(log, () =>
      log.info(
        { event: 'quote_cleanup_pass', tenants: summary.tenants, deleted: summary.deleted },
        'quote cleanup deleted expired quotes',
      ),
    );
  }

  function reportFailure(
    errorType: 'pass_failed' | 'tenant_failed' | 'no_tenants',
    sqlstate: string | undefined,
    tenantId?: string,
  ): void {
    safely(log, () =>
      report.server('server.quote_cleanup_failed', null, {
        route: NO_ROUTE,
        errorType,
        ...(tenantId === undefined ? {} : { tenantId }),
        ...withErrorCode(sqlstate),
      }),
    );
  }

  function handleNoTenants(summary: OrderQuoteCleanupSummary): void {
    if (summary.tenants > 0) {
      noTenantsReported = false;
      return;
    }
    if (noTenantsReported) return;
    noTenantsReported = true;
    safely(log, () =>
      log.warn({ event: 'quote_cleanup_no_tenants' }, 'quote cleanup found no restaurant'),
    );
    reportFailure('no_tenants', undefined);
  }

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, melden, im naechsten Takt weiter.
  async function runOnce(): Promise<void> {
    try {
      const summary = await runPass();
      handleNoTenants(summary);
      logDeleted(summary);
    } catch (error) {
      if (error instanceof OrderQuoteCleanupError) {
        // Was vor dem Scheitern geloescht wurde, ist committet und zaehlt.
        logDeleted(error.summary);
        for (const failure of error.tenantFailures) {
          const sqlstate = 'sqlstate' in failure ? failure.sqlstate : undefined;
          safely(log, () =>
            log.error(
              {
                event: 'quote_cleanup_tenant_failed',
                tenant_id: failure.tenantId,
                error_class: failure.errorClass,
                ...withSqlstate(sqlstate),
              },
              'quote cleanup failed for a tenant',
            ),
          );
          reportFailure('tenant_failed', sqlstate, failure.tenantId);
        }
        return;
      }
      const sqlstate = sqlstateOf(error);
      safely(log, () =>
        log.error(
          { event: 'quote_cleanup_pass_failed', ...withSqlstate(sqlstate) },
          'quote cleanup pass failed',
        ),
      );
      reportFailure('pass_failed', sqlstate);
    }
  }

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (stopped) return;
    try {
      running = runOnce();
      await running;
    } finally {
      running = undefined;
      plan(intervalMs);
    }
  }

  function plan(delayMs: number): void {
    if (stopped) return;
    cancelPlanned = ticker.schedule(tick, delayMs);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      plan(initialDelayMs);
    },
    async stop() {
      stopped = true;
      cancelPlanned?.();
      cancelPlanned = undefined;
      const current = running;
      if (current === undefined) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<boolean>((done) => {
        timer = setTimeout(() => done(true), closeTimeoutMs);
      });
      const gaveUp = await Promise.race([current.then(() => false), timedOut]);
      clearTimeout(timer);
      if (gaveUp) {
        // Der Durchlauf laeuft weiter, plant danach aber nichts mehr (`stopped`).
        safely(log, () =>
          log.warn(
            { event: 'quote_cleanup_stop_timed_out', close_timeout_ms: closeTimeoutMs },
            'quote cleanup loop stop timed out',
          ),
        );
      }
    },
  };
}
