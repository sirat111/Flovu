import type { DispatchPassSummary } from '@fluvo/core';
import { pgError } from '@fluvo/db';
import type { FastifyBaseLogger } from 'fastify';

// Takt des Outbox-Verteilers im Serverprozess (ADR 0056 Punkt 2): kein eigener Dienst, eine Schleife
// neben den Routen. Der naechste Durchlauf wird erst geplant, wenn der vorige fertig ist; so ueberholen
// sich zwei Durchlaeufe nie, auch wenn einer laenger dauert als der Takt. Geloggt werden nur Anzahlen
// und Fehlercodes, nie eine Meldung (Regel 8): ein fehlerfreier Durchlauf schreibt nichts.

// Plant einen Rueckruf nach `delayMs` und gibt zurueck, wie er sich wieder abbestellen laesst. Tests
// reichen einen Takt herein, den sie von Hand ausloesen.
export interface Ticker {
  schedule(tick: () => Promise<void>, delayMs: number): () => void;
}

export interface DispatchLoopOptions {
  readonly intervalMs: number;
  readonly runPass: () => Promise<DispatchPassSummary>;
  readonly log: FastifyBaseLogger;
  readonly ticker?: Ticker;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Vorgabe 5000.
  readonly closeTimeoutMs?: number;
}

export interface DispatchLoop {
  start(): void;
  stop(): Promise<void>;
}

const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

// `tick` faengt jeden Fehler selbst ab (siehe `runOnce`) und wird deshalb nicht weiter behandelt.
const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

// Nur Fehlercodes (SQLSTATE o. ae.), nie Meldungen: pg nennt darin Schluessel und Werte.
function codesOf(errors: readonly unknown[]): string[] {
  return errors.flatMap((error) => {
    const { code } = pgError(error);
    return code === undefined ? [] : [code];
  });
}

function failureFields(error: unknown): Record<string, unknown> {
  if (error instanceof AggregateError) {
    const errors: readonly unknown[] = error.errors;
    return { event: 'dispatch_pass_failed', failed_tenants: errors.length, codes: codesOf(errors) };
  }
  return { event: 'dispatch_pass_failed', codes: codesOf([error]) };
}

export function createDispatchLoop(options: DispatchLoopOptions): DispatchLoop {
  const { intervalMs, runPass, log } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  // Ein werfender Durchlauf beendet die Schleife nicht: einmal laut loggen, im naechsten Takt weiter.
  async function runOnce(): Promise<void> {
    try {
      const summary = await runPass();
      if (summary.errored > 0) {
        log.warn(
          {
            event: 'dispatch_pass_errored',
            dispatched: summary.dispatched,
            errored: summary.errored,
          },
          'dispatch pass had failed deliveries',
        );
      }
    } catch (error) {
      log.error(failureFields(error), 'dispatch pass failed');
    }
  }

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (stopped) return;
    running = runOnce();
    await running;
    running = undefined;
    plan();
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
          { event: 'dispatch_stop_timed_out', close_timeout_ms: closeTimeoutMs },
          'dispatch loop stop timed out',
        );
      }
    },
  };
}
