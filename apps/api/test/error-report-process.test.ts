import { EventEmitter } from 'node:events';
import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  DEFAULT_EXIT_GRACE_MS,
  installProcessErrorHandlers,
} from '../src/error-report/process-handlers.js';
import type { ReportLogger } from '../src/error-report/logger.js';

// Unbehandelte Fehler im Prozess (ADR 0060 Abschnitt 2): die Logzeile entsteht synchron, noch im Zuhörer;
// danach geht die Meldung an den Meldepunkt, und der Prozess endet nach einer kurzen Frist mit Exit-Code
// ungleich 0. Ein zweiter Fehler in der Frist beendet ihn sofort; ein scheiternder Meldepunkt hält ihn nie
// am Leben. Prozess, Ende und Zeitgeber sind Testdoppel.

const EVENTS = ['uncaughtException', 'unhandledRejection'] as const;

interface Harness {
  readonly fakeProcess: EventEmitter;
  readonly steps: string[];
  readonly logged: { fields: Readonly<Record<string, unknown>>; message: string }[];
  readonly reported: unknown[];
  readonly exit: Mock<(code: number) => void>;
  readonly scheduled: { callback: () => void; delayMs: number }[];
}

function install(
  options: { readonly report?: (error: unknown) => void; readonly graceMs?: number } = {},
): Harness {
  const fakeProcess = new EventEmitter();
  const steps: string[] = [];
  const logged: Harness['logged'] = [];
  const reported: unknown[] = [];
  const scheduled: Harness['scheduled'] = [];
  const log: ReportLogger = {
    error: (fields, message) => {
      steps.push('log');
      logged.push({ fields: Object.fromEntries(Object.entries(fields)), message });
    },
    warn: () => undefined,
  };
  const exit = vi.fn<(code: number) => void>((code) => {
    steps.push(`exit ${String(code)}`);
  });
  installProcessErrorHandlers({
    process: fakeProcess,
    log,
    report:
      options.report ??
      ((error) => {
        steps.push('report');
        reported.push(error);
      }),
    exit,
    schedule: (callback, delayMs) => {
      steps.push('schedule');
      scheduled.push({ callback, delayMs });
    },
    ...(options.graceMs === undefined ? {} : { graceMs: options.graceMs }),
  });
  return { fakeProcess, steps, logged, reported, exit, scheduled };
}

function runScheduled(harness: Harness): void {
  for (const entry of harness.scheduled.splice(0)) entry.callback();
}

describe('process error handlers', () => {
  it('listens for both kinds of unhandled errors', () => {
    const { fakeProcess } = install();

    for (const event of EVENTS) expect(fakeProcess.listenerCount(event)).toBe(1);
  });

  it.each(EVENTS)(
    'on %s logs at once, reports, then exits with 1 after the grace period',
    (event) => {
      const harness = install({ graceMs: 250 });
      const error = new Error('Erika Beispielfrau (erfunden)');

      harness.fakeProcess.emit(event, error);

      // Alles bis zur Planung des Endes geschieht noch im Zuhörer.
      expect(harness.steps).toEqual(['log', 'report', 'schedule']);
      expect(harness.logged).toHaveLength(1);
      expect(harness.logged[0]?.fields['event']).toBe('process_unhandled');
      expect(harness.logged[0]?.fields['err']).toBe(error);
      expect(harness.reported).toEqual([error]);
      expect(harness.scheduled.map((entry) => entry.delayMs)).toEqual([250]);
      expect(harness.exit).not.toHaveBeenCalled();

      runScheduled(harness);

      expect(harness.exit).toHaveBeenCalledTimes(1);
      expect(harness.exit).toHaveBeenCalledWith(1);
    },
  );

  it('waits the default grace period when none is given', () => {
    const harness = install();

    harness.fakeProcess.emit('uncaughtException', new Error('boom'));

    expect(harness.scheduled.map((entry) => entry.delayMs)).toEqual([DEFAULT_EXIT_GRACE_MS]);
  });

  it('reports a rejection reason that is not an error object', () => {
    const harness = install();

    harness.fakeProcess.emit('unhandledRejection', 'Erika Beispielfrau (erfunden)');
    runScheduled(harness);

    expect(harness.reported).toEqual(['Erika Beispielfrau (erfunden)']);
    expect(harness.exit).toHaveBeenCalledWith(1);
  });

  it('exits at once with 1 on a second error within the grace period', () => {
    const harness = install();

    harness.fakeProcess.emit('uncaughtException', new Error('first'));
    expect(harness.exit).not.toHaveBeenCalled();
    harness.fakeProcess.emit('unhandledRejection', new Error('second'));

    expect(harness.exit).toHaveBeenCalledTimes(1);
    expect(harness.exit).toHaveBeenCalledWith(1);
  });

  it('still exits with 1 when reporting throws', () => {
    const harness = install({
      report: () => {
        throw new Error('report failed');
      },
    });

    expect(() => harness.fakeProcess.emit('uncaughtException', new Error('boom'))).not.toThrow();
    expect(harness.logged).toHaveLength(1);
    runScheduled(harness);

    expect(harness.exit).toHaveBeenCalledWith(1);
    expect(harness.exit).not.toHaveBeenCalledWith(0);
  });
});
