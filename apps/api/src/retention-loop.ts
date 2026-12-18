import { RetentionPassError, type RetentionPassSummary } from '@fluvo/core';
import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from './dispatch-loop.js';
import { sqlstateOf } from './sqlstate.js';

// Takt der Loeschfrist im Serverprozess (ADR 0066 Abschnitt 6, Regel 1): kein eigener Dienst, eine Schleife neben den
// Routen wie der Verteiler. Der erste Durchlauf kommt kurz nach dem Start — bei haeufigen Neustarts liefe sonst nie
// einer —, danach im Tagestakt; der naechste wird erst geplant, wenn der vorige fertig ist. Die Durchsicht ist
// idempotent, ein Lauf mehr schadet nicht. Geloggt werden nur IDs, Anzahlen, feste Werte und SQLSTATEs, nie eine
// Meldung (Regel 8). Was einen Menschen braucht, geht zusaetzlich an den Meldeweg (ADR 0060): ein gescheiterter
// Durchlauf, je gescheitertem Restaurant eine Meldung, offene Bestellungen ueber der Frist und geloeschte Zettel, die
// noch offen waren.

export interface RetentionLoopOptions {
  // Bis zum ersten Durchlauf nach dem Start.
  readonly initialDelayMs: number;
  // Zwischen dem Ende eines Durchlaufs und dem Beginn des naechsten.
  readonly intervalMs: number;
  readonly runPass: () => Promise<RetentionPassSummary>;
  readonly log: FastifyBaseLogger;
  readonly ticker?: Ticker;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Vorgabe 2000.
  readonly closeTimeoutMs?: number;
  readonly onFailure?: (failure: RetentionPassFailure) => void;
}

// Nur Grund, Restaurant, Anzahl und SQLSTATE, nie eine Meldung.
export type RetentionPassFailure =
  | { readonly reason: 'pass_failed'; readonly sqlstate?: string }
  | { readonly reason: 'tenant_failed'; readonly tenantId: string; readonly sqlstate?: string }
  | { readonly reason: 'open_orders_kept'; readonly tenantId: string; readonly orders: number }
  // Rueckruf-Zettel, die die Frist loeschte, bevor jemand sie erledigt hat (ADR 0074).
  | { readonly reason: 'open_tickets_erased'; readonly tenantId: string; readonly tickets: number }
  // Der Rundblick fand kein Restaurant: Dann laeuft die Durchsicht ins Leere, etwa weil ihre Policy fehlt.
  | { readonly reason: 'no_tenants' }
  // Gefundene abgelaufene Ziele, die sich nicht loeschen liessen.
  | { readonly reason: 'skipped'; readonly count: number };

export interface RetentionLoop {
  start(): void;
  stop(): Promise<void>;
}

// Kuerzer als beim Verteiler: Beide Schleifen enden nacheinander im Zeitbudget des Herunterfahrens. Ein abgebrochener
// Durchlauf schadet nicht, die Durchsicht ist idempotent.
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
      log.error({ event: 'retention_log_failed' }, 'retention log line could not be written');
    } catch {
      // Auch die Meldung ueber den Ausfall liess sich nicht schreiben. Ein anderes Ziel als das Log gibt es hier nicht;
      // der Takt muss trotzdem weiterlaufen.
    }
  }
}

function withSqlstate(sqlstate: string | undefined): { readonly sqlstate?: string } {
  return sqlstate === undefined ? {} : { sqlstate };
}

// Jeder Durchlauf schreibt eine Zeile nur mit Anzahlen, auch ohne Loeschung: Sie ist das Lebenszeichen der Durchsicht.
function logSummary(
  log: FastifyBaseLogger,
  report: (failure: RetentionPassFailure) => void,
  summary: RetentionPassSummary,
): void {
  safely(log, () =>
    log.info(
      {
        event: 'retention_pass',
        tenants: summary.tenants,
        customer_entries: summary.customer_entries,
        orders: summary.orders,
        callback_tickets: summary.callback_tickets,
        skipped: summary.skipped,
      },
      'retention pass done',
    ),
  );
  if (summary.tenants === 0) {
    safely(log, () =>
      log.warn({ event: 'retention_no_tenants' }, 'retention pass found no restaurant'),
    );
    report({ reason: 'no_tenants' });
  }
  if (summary.skipped > 0) {
    safely(log, () =>
      log.warn(
        { event: 'retention_skipped', skipped: summary.skipped },
        'retention pass could not erase expired rows it found',
      ),
    );
    report({ reason: 'skipped', count: summary.skipped });
  }
  for (const kept of summary.kept_open) {
    safely(log, () =>
      log.warn(
        { event: 'retention_open_orders_kept', tenant_id: kept.tenantId, orders: kept.orders },
        'retention pass kept open orders past their time',
      ),
    );
    report({ reason: 'open_orders_kept', tenantId: kept.tenantId, orders: kept.orders });
  }
  for (const erased of summary.open_tickets_erased) {
    const { tenantId, tickets } = erased;
    // Nicht `tickets`: Unter diesem Namen schwaerzt der Logger Einmal-Tickets, die Anzahl ginge mit.
    safely(log, () =>
      log.warn(
        { event: 'retention_open_tickets_erased', tenant_id: tenantId, erased_tickets: tickets },
        'retention pass erased callback tickets nobody had resolved',
      ),
    );
    report({ reason: 'open_tickets_erased', tenantId, tickets });
  }
}

export function createRetentionLoop(options: RetentionLoopOptions): RetentionLoop {
  const { initialDelayMs, intervalMs, runPass, log, onFailure } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  function report(failure: RetentionPassFailure): void {
    if (onFailure === undefined) return;
    const send = onFailure;
    safely(log, () => send(failure));
  }

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, melden, im naechsten Takt weiter.
  async function runOnce(): Promise<void> {
    let summary: RetentionPassSummary;
    try {
      summary = await runPass();
    } catch (error) {
      if (error instanceof RetentionPassError) {
        // Was vor dem Scheitern geloescht wurde, ist committet und zaehlt.
        logSummary(log, report, error.summary);
        for (const failure of error.tenantFailures) {
          const sqlstate = 'sqlstate' in failure ? failure.sqlstate : undefined;
          safely(log, () =>
            log.error(
              {
                event: 'retention_tenant_failed',
                tenant_id: failure.tenantId,
                steps: failure.steps,
                error_class: failure.errorClass,
                ...withSqlstate(sqlstate),
              },
              'retention pass failed for a tenant',
            ),
          );
          report({
            reason: 'tenant_failed',
            tenantId: failure.tenantId,
            ...withSqlstate(sqlstate),
          });
        }
        safely(log, () =>
          log.error(
            { event: 'retention_pass_failed', failed_tenants: error.tenantFailures.length },
            'retention pass failed',
          ),
        );
        return;
      }
      const sqlstate = sqlstateOf(error);
      safely(log, () =>
        log.error(
          { event: 'retention_pass_failed', ...withSqlstate(sqlstate) },
          'retention pass failed',
        ),
      );
      report({ reason: 'pass_failed', ...withSqlstate(sqlstate) });
      return;
    }
    logSummary(log, report, summary);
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
            { event: 'retention_stop_timed_out', close_timeout_ms: closeTimeoutMs },
            'retention loop stop timed out',
          ),
        );
      }
    },
  };
}
