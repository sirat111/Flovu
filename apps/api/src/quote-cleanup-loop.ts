import { OrderQuoteCleanupError, type OrderQuoteCleanupSummary } from '@fluvo/core';
import { NO_ROUTE } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { ErrorReportPoint } from './error-report/point.js';
import {
  createEntryGate,
  createPassLoop,
  safelyFor,
  type PassLoop,
  type Ticker,
} from './pass-loop.js';
import { sqlstateOf, withErrorCode, withSqlstate } from './sqlstate.js';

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

export type QuoteCleanupLoop = PassLoop;

const safely = safelyFor('quote_cleanup');

export function createQuoteCleanupLoop(options: QuoteCleanupLoopOptions): QuoteCleanupLoop {
  const { initialDelayMs, intervalMs, runPass, log, report } = options;

  // Kein Restaurant gefunden ist ein Zustand, kein Ereignis je Takt: gemeldet beim Eintritt, wieder erst, nachdem
  // zwischendurch Restaurants gefunden wurden.
  const entersNoTenants = createEntryGate();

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
    if (!entersNoTenants(summary.tenants === 0)) return;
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

  return createPassLoop({
    name: 'quote_cleanup',
    log,
    initialDelayMs,
    intervalMs,
    runOnce,
    ticker: options.ticker,
    closeTimeoutMs: options.closeTimeoutMs,
  });
}
