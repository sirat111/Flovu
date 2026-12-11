import type { TimerFailure, TimerLog, TimerNotice, TimerPassSummary } from '@fluvo/core';
import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from './dispatch-loop.js';
import { sqlstateOf } from './sqlstate.js';

// Takt eines Moduls im Serverprozess (ADR 0056 Punkt 5, Regel 1): eine Schleife neben den Routen wie Verteiler und
// Löschfrist. Der erste Durchlauf kommt nach einem Takt, der nächste wird erst geplant, wenn der vorige fertig ist. Ein
// werfender Durchlauf beendet die Schleife nicht. Geloggt und gemeldet werden nur IDs, Codes, HTTP-Status und SQLSTATEs,
// nie eine Meldung (Regel 8). Meldungen, Logzeilen und Fehler übergibt der Durchlauf schon während er läuft, je Restaurant
// gleich nach dessen Lauf; sein Ergebnis gibt die Schleife nicht noch einmal weiter.

// Einstellungen von `buildApp`: ohne Angabe läuft kein Takt, damit inject()-Tests keine Hintergrund-Schleife mitziehen.
export interface TimerOptions {
  readonly ticker?: Ticker;
  // So lange wartet `close` höchstens auf einen laufenden Durchlauf.
  readonly closeTimeoutMs?: number;
}

// Nur Grund, Kennungen und SQLSTATE, nie eine Meldung.
export type TimerLoopFailure =
  | { readonly reason: 'pass_failed'; readonly sqlstate?: string }
  | {
      readonly reason: 'scan_failed';
      readonly moduleKey: string;
      readonly timer: string;
      readonly sqlstate?: string;
    }
  | {
      readonly reason: 'tenant_failed';
      readonly moduleKey: string;
      readonly timer: string;
      readonly tenantId: string;
      readonly sqlstate?: string;
    };

// Was der Durchlauf sofort weitergibt; nichts davon wirft.
export interface TimerDelivery {
  readonly notice: (notice: TimerNotice) => Promise<void>;
  readonly log: (note: TimerLog) => void;
  readonly failure: (failure: TimerFailure) => void;
}

export interface TimerLoopOptions {
  readonly intervalMs: number;
  readonly runPass: (deliver: TimerDelivery) => Promise<TimerPassSummary>;
  readonly log: FastifyBaseLogger;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly onNotice?: (notice: TimerNotice) => void;
  readonly onFailure?: (failure: TimerLoopFailure) => void;
}

export interface TimerLoop {
  start(): void;
  stop(): Promise<void>;
}

// Wie bei der Löschfrist: Alle Schleifen enden nacheinander im Zeitbudget des Herunterfahrens. Ein abgebrochener
// Durchlauf schadet nicht, der Takt holt im nächsten Lauf nach.
const DEFAULT_CLOSE_TIMEOUT_MS = 2_000;

// `tick` fängt jeden Fehler selbst ab (siehe `runOnce`) und wird deshalb nicht weiter behandelt.
const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

// Eine Logzeile oder Meldung, deren Scheitern weder die übrigen noch den nächsten Takt aufhält.
function safely(log: FastifyBaseLogger, write: () => void): void {
  try {
    write();
  } catch {
    try {
      log.error({ event: 'timer_log_failed' }, 'timer log line could not be written');
    } catch {
      // Auch die Meldung über den Ausfall ließ sich nicht schreiben. Ein anderes Ziel als das Log gibt es hier nicht;
      // der Takt muss trotzdem weiterlaufen.
    }
  }
}

function logNotice(log: FastifyBaseLogger, notice: TimerNotice): void {
  log.warn(
    {
      event: 'timer_notice',
      module: notice.moduleKey,
      timer: notice.timer,
      tenant_id: notice.tenantId,
      code: notice.code,
      ...(notice.httpStatus === undefined ? {} : { http_status: notice.httpStatus }),
    },
    'timer notice',
  );
}

// Eine Logzeile eines Restaurant-Laufs in ihrer Stufe, nur mit Kennungen, Code, HTTP-Status und Zahl gleicher Faelle.
function logNote(log: FastifyBaseLogger, note: TimerLog): void {
  const fields = {
    event: 'timer_tenant_note',
    module: note.moduleKey,
    timer: note.timer,
    tenant_id: note.tenantId,
    code: note.code,
    ...(note.httpStatus === undefined ? {} : { http_status: note.httpStatus }),
    ...(note.count === undefined ? {} : { count: note.count }),
  };
  if (note.level === 'warn') log.warn(fields, 'timer note for a tenant');
  else log.info(fields, 'timer note for a tenant');
}

function withSqlstate(sqlstate: string | undefined): { readonly sqlstate?: string } {
  return sqlstate === undefined ? {} : { sqlstate };
}

export function createTimerLoop(options: TimerLoopOptions): TimerLoop {
  const { intervalMs, runPass, log, onNotice, onFailure } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  function report(failure: TimerLoopFailure): void {
    if (onFailure === undefined) return;
    const send = onFailure;
    safely(log, () => send(failure));
  }

  function deliverNotice(notice: TimerNotice): void {
    safely(log, () => logNotice(log, notice));
    if (onNotice !== undefined) {
      const send = onNotice;
      safely(log, () => send(notice));
    }
  }

  function deliverFailure(failure: TimerFailure): void {
    const sqlstate = 'sqlstate' in failure ? failure.sqlstate : undefined;
    if (failure.reason === 'scan_failed') {
      safely(log, () =>
        log.error(
          {
            event: 'timer_scan_failed',
            module: failure.moduleKey,
            timer: failure.timer,
            error_class: failure.errorClass,
            ...withSqlstate(sqlstate),
          },
          'timer scan failed',
        ),
      );
      report({
        reason: 'scan_failed',
        moduleKey: failure.moduleKey,
        timer: failure.timer,
        ...withSqlstate(sqlstate),
      });
      return;
    }
    safely(log, () =>
      log.error(
        {
          event: 'timer_tenant_failed',
          module: failure.moduleKey,
          timer: failure.timer,
          tenant_id: failure.tenantId,
          error_class: failure.errorClass,
          ...withSqlstate(sqlstate),
        },
        'timer failed for a tenant',
      ),
    );
    report({
      reason: 'tenant_failed',
      moduleKey: failure.moduleKey,
      timer: failure.timer,
      tenantId: failure.tenantId,
      ...withSqlstate(sqlstate),
    });
  }

  const delivery: TimerDelivery = {
    notice: (notice) => {
      deliverNotice(notice);
      return Promise.resolve();
    },
    log: (note) => {
      safely(log, () => logNote(log, note));
    },
    failure: deliverFailure,
  };

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, melden, im nächsten Takt weiter.
  async function runOnce(): Promise<void> {
    try {
      await runPass(delivery);
    } catch (error) {
      const sqlstate = sqlstateOf(error);
      safely(log, () =>
        log.error({ event: 'timer_pass_failed', ...withSqlstate(sqlstate) }, 'timer pass failed'),
      );
      report({ reason: 'pass_failed', ...withSqlstate(sqlstate) });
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
      plan();
    }
  }

  function plan(): void {
    if (stopped) return;
    cancelPlanned = ticker.schedule(tick, intervalMs);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      plan();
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
        // Der Durchlauf läuft weiter, plant danach aber nichts mehr (`stopped`).
        safely(log, () =>
          log.warn(
            { event: 'timer_stop_timed_out', close_timeout_ms: closeTimeoutMs },
            'timer loop stop timed out',
          ),
        );
      }
    },
  };
}
