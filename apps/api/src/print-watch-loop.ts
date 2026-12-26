import { PRINTING_MODULE_KEY, type OverduePrintJob } from '@fluvo/module-printing';
import { NO_ROUTE, type PrintWatchFailureType } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { ErrorReportPoint, ServerErrorContext } from './error-report/point.js';
import {
  createEntryGate,
  createPassLoop,
  safelyFor,
  type PassLoop,
  type Ticker,
} from './pass-loop.js';
import { REPORTED_JOBS_LIMIT, type PrintWatchPassResult } from './print-watch-pass.js';
import { sqlstateOf, withErrorCode } from './sqlstate.js';

// Waechter-Takt des Drucks im Serverprozess (Regel 1, ADR 0060): meldet jeden zu lange wartenden Bon einmal je Ursache
// an den Meldeweg, mit Restaurant, Bestellung und vermutlicher Ursache. Ein stummer Drucker ohne wartenden Bon wird
// nicht gemeldet. Geloggt und gemeldet werden nur IDs, feste Werte, SQLSTATEs und der Typ eines Fehlers (Regel 8).

export interface PrintWatchLoopOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly runPass: () => Promise<PrintWatchPassResult>;
  readonly log: FastifyBaseLogger;
  readonly report: Pick<ErrorReportPoint, 'server'>;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
}

export type PrintWatchLoop = PassLoop;

const safely = safelyFor('print_watch');

// Gemeldete Auftraege je Restaurant, als Auftrag mit Ursache: Aendert sich die Ursache (Papier nachgelegt, jetzt Deckel
// offen), ist das eine neue Meldung.
type ReportedJobs = ReadonlyMap<string, ReadonlySet<string>>;

function reportKeyOf(job: OverduePrintJob): string {
  return `${job.jobId}|${job.errorType}`;
}

// Was nach einem Durchlauf gemerkt bleibt: je Restaurant die Auftraege, die noch warten, hoechstens
// `REPORTED_JOBS_LIMIT`; ein gescheitertes Restaurant behaelt, was es vorher hatte.
function rememberedAfter(previous: ReportedJobs, result: PrintWatchPassResult): ReportedJobs {
  const next = new Map<string, Set<string>>();
  for (const failure of result.failedTenants) {
    const kept = previous.get(failure.tenantId);
    if (kept !== undefined) next.set(failure.tenantId, new Set(kept));
  }
  for (const job of result.overdue) {
    const jobs = next.get(job.tenantId) ?? new Set<string>();
    if (jobs.size < REPORTED_JOBS_LIMIT) jobs.add(reportKeyOf(job));
    next.set(job.tenantId, jobs);
  }
  return next;
}

export function createPrintWatchLoop(options: PrintWatchLoopOptions): PrintWatchLoop {
  const { initialDelayMs, intervalMs, runPass, log, report } = options;

  // Gemeldete Auftraege je Restaurant, die noch warten. Nur was im letzten Durchlauf noch wartete, bleibt gemerkt: Ein
  // Bon, der gedruckt wurde und spaeter wieder wartet (Nachdruck), ist ein neuer Fall. Ein Restaurant, dessen Durchlauf
  // scheiterte, behaelt seine Eintraege, sonst kaeme danach jede seiner Meldungen noch einmal. Gedeckelt je Restaurant,
  // damit eine Flut den Speicher nicht fuellt und die Eintraege der anderen nicht verdraengt. Der Durchlauf liest je
  // Restaurant nicht mehr, als hier Platz hat; liefert er doch mehr, kann ein Auftrag darueber ein zweites Mal gemeldet
  // werden.
  let reported: ReportedJobs = new Map();
  // Kein Restaurant gefunden ist ein Zustand, kein Ereignis je Takt: gemeldet beim Eintritt, wieder erst, nachdem
  // zwischendurch Restaurants gefunden wurden.
  const entersNoTenants = createEntryGate();

  function reportFailure(
    type: PrintWatchFailureType,
    error: unknown,
    context: Omit<ServerErrorContext, 'route' | 'errorType'> = {},
  ): void {
    safely(log, () =>
      report.server('server.print_watch_failed', error, {
        route: NO_ROUTE,
        errorType: type,
        ...context,
      }),
    );
  }

  function handleNoTenants(result: PrintWatchPassResult): void {
    if (!entersNoTenants(result.tenantCount === 0)) return;
    safely(log, () =>
      log.error({ event: 'print_watch_no_tenants' }, 'print watch found no restaurant'),
    );
    reportFailure('no_tenants', null);
  }

  function handle(result: PrintWatchPassResult): void {
    handleNoTenants(result);
    let newlyReported = 0;
    for (const job of result.overdue) {
      if (reported.get(job.tenantId)?.has(reportKeyOf(job)) === true) continue;
      newlyReported += 1;
      safely(log, () =>
        report.server('server.print_job_waiting', null, {
          route: NO_ROUTE,
          tenantId: job.tenantId,
          orderId: job.orderId,
          module: PRINTING_MODULE_KEY,
          errorType: job.errorType,
        }),
      );
    }
    reported = rememberedAfter(reported, result);

    // Der Serializer `err` des Loggers schreibt nur Typ, Code und Programmstellen; der Meldepunkt liest nur Typ und Code.
    for (const failure of result.failedTenants) {
      safely(log, () =>
        log.error(
          {
            event: 'print_watch_tenant_failed',
            tenant_id: failure.tenantId,
            ...(failure.sqlstate === undefined ? {} : { sqlstate: failure.sqlstate }),
            err: failure.error,
          },
          'print watch failed for a tenant',
        ),
      );
      reportFailure('tenant_failed', failure.error, {
        tenantId: failure.tenantId,
        ...withErrorCode(failure.sqlstate),
      });
    }
    // Nur wenn sich etwas tut: Der Takt laeuft alle halbe Minute, eine Zeile je Durchlauf waere Rauschen.
    if (newlyReported > 0) {
      safely(log, () =>
        log.warn(
          { event: 'print_watch_jobs_waiting', reported: newlyReported },
          'print watch reported waiting print jobs',
        ),
      );
    }
  }

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, melden, im naechsten Takt weiter. Gemerkte
  // Auftraege bleiben gemerkt, sonst kaeme nach einem Ausfall jede Meldung noch einmal.
  async function runOnce(): Promise<void> {
    let result: PrintWatchPassResult;
    try {
      result = await runPass();
    } catch (error) {
      const sqlstate = sqlstateOf(error);
      safely(log, () =>
        log.error(
          {
            event: 'print_watch_pass_failed',
            ...(sqlstate === undefined ? {} : { sqlstate }),
            err: error,
          },
          'print watch pass failed',
        ),
      );
      reportFailure('pass_failed', error, withErrorCode(sqlstate));
      return;
    }
    handle(result);
  }

  return createPassLoop({
    name: 'print_watch',
    log,
    initialDelayMs,
    intervalMs,
    runOnce,
    ticker: options.ticker,
    closeTimeoutMs: options.closeTimeoutMs,
  });
}
