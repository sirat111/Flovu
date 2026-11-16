import type { ReportLogger } from './logger.js';

// Unbehandelte Fehler im Prozess (ADR 0060 Abschnitt 2): Logzeile synchron, Meldung an den Meldepunkt, dann
// endet der Prozess mit Exit-Code ungleich 0 — nach einer kurzen Frist, in der die Nachricht noch hinaus
// kann. Der Prozess wird nie am Leben gehalten: Ein zweiter Fehler in der Frist beendet ihn sofort.

export interface ProcessLike {
  on(
    event: 'uncaughtException' | 'unhandledRejection',
    listener: (error: unknown) => void,
  ): unknown;
}

export const DEFAULT_EXIT_GRACE_MS = 1_000;

// Die Frist haelt den Prozess nicht selbst am Leben (`unref`).
function scheduleUnref(callback: () => void, delayMs: number): void {
  setTimeout(callback, delayMs).unref();
}

export function installProcessErrorHandlers(options: {
  readonly process: ProcessLike;
  readonly log: ReportLogger;
  readonly report: (error: unknown) => void;
  readonly exit: (code: number) => void;
  readonly graceMs?: number;
  readonly schedule?: (callback: () => void, delayMs: number) => void;
}): void {
  const { log, report, exit } = options;
  const graceMs = options.graceMs ?? DEFAULT_EXIT_GRACE_MS;
  const schedule = options.schedule ?? scheduleUnref;
  let exiting = false;

  const onFatal = (error: unknown): void => {
    if (exiting) {
      exit(1);
      return;
    }
    exiting = true;
    try {
      log.error({ event: 'process_unhandled', err: error }, 'unhandled error, process ends');
    } catch {
      // Ohne Protokoll endet der Prozess trotzdem; den Neustart sieht die Sonde des Waechters.
    }
    try {
      report(error);
    } catch {
      // Der Meldepunkt wirft nicht; falls doch, endet der Prozess trotzdem.
    }
    try {
      schedule(() => exit(1), graceMs);
    } catch {
      exit(1);
    }
  };
  options.process.on('uncaughtException', onFatal);
  options.process.on('unhandledRejection', onFatal);
}
