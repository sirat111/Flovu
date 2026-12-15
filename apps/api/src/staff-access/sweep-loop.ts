import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from '../dispatch-loop.js';
import type { StaffAccessEndRecorder } from './access-audit.js';
import type { StaffAccessStore } from './session-store.js';

// Aufraeum-Takt der Zugriffs-Sitzungen im Serverprozess (ADR 0075 Punkt 2 und 4, Regel 1): eine Schleife neben den
// Routen wie der Verteiler. Eine abgelaufene Sitzung bleibt im Speicher liegen, bis ein Durchlauf sie vergisst und ihr
// Ende meldet; ohne den Takt stuende ein Ablauf nie im Betreiber-Protokoll. Der naechste Durchlauf wird erst geplant,
// wenn der vorige fertig ist. Geloggt werden nur feste Werte, nie der Text eines Fehlers.

export interface StaffAccessSweepLoopOptions {
  readonly intervalMs: number;
  readonly store: Pick<StaffAccessStore, 'sweep'>;
  readonly now: () => Date;
  readonly recordEnd: StaffAccessEndRecorder;
  readonly log: FastifyBaseLogger;
  readonly ticker?: Ticker;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Vorgabe 2000.
  readonly closeTimeoutMs?: number;
}

export interface StaffAccessSweepLoop {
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

export function createStaffAccessSweepLoop(
  options: StaffAccessSweepLoopOptions,
): StaffAccessSweepLoop {
  const { intervalMs, store, now, recordEnd, log } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, im naechsten Takt weiter. Das Schreiben eines
  // Endes wirft nicht (siehe `StaffAccessEndRecorder`); ein gescheitertes haelt die uebrigen also nicht auf.
  async function runOnce(): Promise<void> {
    try {
      for (const expired of store.sweep(now())) await recordEnd(expired);
    } catch (error) {
      log.error(
        {
          event: 'staff_access.sweep_failed',
          error_class: error instanceof Error ? error.name : typeof error,
        },
        'staff access: sweep pass failed',
      );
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
        // Der Durchlauf laeuft weiter, plant danach aber nichts mehr (`stopped`).
        log.warn(
          { event: 'staff_access.sweep_stop_timed_out', close_timeout_ms: closeTimeoutMs },
          'staff access: sweep loop stop timed out',
        );
      }
    },
  };
}
