import { PRINTING_MODULE_KEY, type OverduePrintJob } from '@fluvo/module-printing';
import { NO_ROUTE, type PrintWatchFailureType } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from './dispatch-loop.js';
import type { ErrorReportPoint, ServerErrorContext } from './error-report/point.js';
import { REPORTED_JOBS_LIMIT, type PrintWatchPassResult } from './print-watch-pass.js';
import { sqlstateOf } from './sqlstate.js';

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

export interface PrintWatchLoop {
  start(): void;
  stop(): Promise<void>;
}

// Wie bei der Loeschfrist: Alle Schleifen enden nacheinander im Zeitbudget des Herunterfahrens. Ein abgebrochener
// Durchlauf schadet nicht, er liest nur.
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
      log.error({ event: 'print_watch_log_failed' }, 'print watch log line could not be written');
    } catch {
      // Auch die Meldung ueber den Ausfall liess sich nicht schreiben. Ein anderes Ziel als das Log gibt es hier nicht;
      // der Takt muss trotzdem weiterlaufen.
    }
  }
}

function withErrorCode(sqlstate: string | undefined): { readonly errorCode?: string } {
  return sqlstate === undefined ? {} : { errorCode: sqlstate };
}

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
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;
  // Gemeldete Auftraege je Restaurant, die noch warten. Nur was im letzten Durchlauf noch wartete, bleibt gemerkt: Ein
  // Bon, der gedruckt wurde und spaeter wieder wartet (Nachdruck), ist ein neuer Fall. Ein Restaurant, dessen Durchlauf
  // scheiterte, behaelt seine Eintraege, sonst kaeme danach jede seiner Meldungen noch einmal. Gedeckelt je Restaurant,
  // damit eine Flut den Speicher nicht fuellt und die Eintraege der anderen nicht verdraengt. Der Durchlauf liest je
  // Restaurant nicht mehr, als hier Platz hat; liefert er doch mehr, kann ein Auftrag darueber ein zweites Mal gemeldet
  // werden.
  let reported: ReportedJobs = new Map();
  // Kein Restaurant gefunden ist ein Zustand, kein Ereignis je Takt: gemeldet beim Eintritt, wieder erst, nachdem
  // zwischendurch Restaurants gefunden wurden.
  let noTenantsReported = false;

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
    if (result.tenantCount > 0) {
      noTenantsReported = false;
      return;
    }
    if (noTenantsReported) return;
    noTenantsReported = true;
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
            { event: 'print_watch_stop_timed_out', close_timeout_ms: closeTimeoutMs },
            'print watch loop stop timed out',
          ),
        );
      }
    },
  };
}
