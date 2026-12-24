import { describe, expect, it, vi } from 'vitest';
import {
  createWatcherReporter,
  type WatcherReset,
  type WatcherSend,
} from '../src/error-report/watcher-reporter.js';
import {
  capturedReportLog,
  errorReport,
  manualClock,
  settle,
  testUuid,
} from './helpers/error-report.js';

// Wieder scharf stellen (ADR 0060): Der Wächter benachrichtigt nur beim Wechsel auf „gestört“; danach kämen
// weitere Meldungen still an. Ist eine Reset-Adresse eingestellt, schickt der Meldeweg deshalb nach jeder
// angenommenen Meldung einen Erfolgs-Ping — nie vorher, nie nach einer nicht angenommenen Meldung, ohne
// Wiederholung. Scheitert der Ping, steht eine feste Zeile ohne Adresse im Protokoll; die Meldung selbst gilt
// als zugestellt.

const START = new Date('2026-11-18T09:30:00.000Z');
// Teil der erfundenen Adressen: steht nie in einer Logzeile.
const HIDDEN = 'Kontrollwert-scharf-7e57';

const ROUTES = ['/api/orders', '/api/menu', '/api/session'] as const;

type Step = `send:${number}` | `sent:${number}` | 'reset';

interface Recorder {
  readonly steps: Step[];
  readonly send: WatcherSend;
  readonly reset: ReturnType<typeof vi.fn<WatcherReset>>;
}

// Zeichnet Beginn und Ende jedes Versands und jeden Ping in Reihenfolge auf.
function recorder(
  sendResults: readonly (boolean | 'reject')[],
  resetResult: boolean | 'reject' | 'throw' = true,
): Recorder {
  const steps: Step[] = [];
  let n = 0;
  const send = vi.fn<WatcherSend>(async () => {
    const index = n;
    n += 1;
    steps.push(`send:${index}`);
    await settle();
    steps.push(`sent:${index}`);
    const result = sendResults[index] ?? true;
    if (result === 'reject') throw new Error(`connect failed: https://hc-ping.com/${HIDDEN}/fail`);
    return result;
  });
  const reset = vi.fn<WatcherReset>(() => {
    steps.push('reset');
    if (resetResult === 'throw') throw new Error(`broken: https://hc-ping.com/${HIDDEN}`);
    if (resetResult === 'reject') {
      return Promise.reject(new Error(`connect failed: https://hc-ping.com/${HIDDEN}`));
    }
    return Promise.resolve(resetResult);
  });
  return { steps, send, reset };
}

function setup(rec: Recorder, withReset = true) {
  const clock = manualClock(START);
  const captured = capturedReportLog();
  const reporter = createWatcherReporter({
    log: captured.log,
    now: clock.now,
    send: rec.send,
    ...(withReset ? { reset: rec.reset } : {}),
  });
  let n = 0;
  const report = (route: string) => {
    n += 1;
    return errorReport({
      report_id: testUuid(n, 'e000'),
      route,
      at: clock.now().toISOString(),
    });
  };
  return { reporter, captured, report };
}

describe('watcher reporter: arming the watcher again', () => {
  it('pings the reset address once after each accepted message, never before', async () => {
    const rec = recorder([true, true]);
    const { reporter, report } = setup(rec);

    reporter.report(report(ROUTES[0]));
    reporter.report(report(ROUTES[1]));
    await reporter.idle();

    expect(rec.steps).toStrictEqual(['send:0', 'sent:0', 'reset', 'send:1', 'sent:1', 'reset']);
  });

  it('waits for the reset ping before the next message goes out', async () => {
    const rec = recorder([true, true]);
    let releaseReset: (value: boolean) => void = () => undefined;
    rec.reset.mockImplementationOnce(() => {
      rec.steps.push('reset');
      return new Promise<boolean>((resolve) => {
        releaseReset = resolve;
      });
    });
    const { reporter, report } = setup(rec);

    reporter.report(report(ROUTES[0]));
    reporter.report(report(ROUTES[1]));
    await settle();
    await settle();
    expect(rec.steps).toStrictEqual(['send:0', 'sent:0', 'reset']);

    releaseReset(true);
    await reporter.idle();
    expect(rec.steps).toStrictEqual(['send:0', 'sent:0', 'reset', 'send:1', 'sent:1', 'reset']);
  });

  it.each([
    ['refused', false],
    ['could not be sent', 'reject'],
  ] satisfies [string, boolean | 'reject'][])(
    'never pings the reset address when the message was %s',
    async (_label, result) => {
      const rec = recorder([result, true]);
      const { reporter, report, captured } = setup(rec);

      reporter.report(report(ROUTES[0]));
      reporter.report(report(ROUTES[1]));
      await reporter.idle();

      expect(rec.steps).toStrictEqual(['send:0', 'sent:0', 'send:1', 'sent:1', 'reset']);
      expect(captured.withEvent('error_report_delivery_failed')).toHaveLength(1);
    },
  );

  it.each([
    ['refuses', false],
    ['rejects', 'reject'],
    ['throws', 'throw'],
  ] satisfies [string, boolean | 'reject' | 'throw'][])(
    'writes one fixed line without the address and does not retry when the ping %s',
    async (_label, result) => {
      const rec = recorder([true, true], result);
      const { reporter, report, captured } = setup(rec);

      reporter.report(report(ROUTES[0]));
      reporter.report(report(ROUTES[1]));
      await reporter.idle();

      expect(rec.reset).toHaveBeenCalledTimes(2);
      const failed = captured.withEvent('error_report_reset_failed');
      expect(failed).toStrictEqual([
        { event: 'error_report_reset_failed' },
        { event: 'error_report_reset_failed' },
      ]);
      // Die Meldung selbst ist zugestellt.
      expect(captured.withEvent('error_report_delivery_failed')).toStrictEqual([]);
      expect(captured.text()).not.toContain(HIDDEN);
      expect(captured.text()).not.toContain('hc-ping.com');
    },
  );

  it('pings nothing when no reset address is set', async () => {
    const rec = recorder([true]);
    const { reporter, report } = setup(rec, false);

    reporter.report(report(ROUTES[0]));
    await reporter.idle();

    expect(rec.steps).toStrictEqual(['send:0', 'sent:0']);
    expect(rec.reset).not.toHaveBeenCalled();
  });

  it('pings after a repeated message as well', async () => {
    const rec = recorder([true, true]);
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reporter = createWatcherReporter({
      log: captured.log,
      now: clock.now,
      send: rec.send,
      reset: rec.reset,
      limits: { bundleWindowMs: 60_000 },
    });

    reporter.report(errorReport({ report_id: testUuid(1, 'e000'), at: START.toISOString() }));
    reporter.report(errorReport({ report_id: testUuid(2, 'e000'), at: START.toISOString() }));
    clock.advance(60_000);
    reporter.flush?.();
    await reporter.idle();

    expect(rec.steps).toStrictEqual(['send:0', 'sent:0', 'reset', 'send:1', 'sent:1', 'reset']);
  });
});

// Ein gescheiterter Ping verschwindet nicht in einer einzigen alten Zeile: Der Meldeweg merkt sich, dass der
// Wächter nicht scharf ist, schreibt bei jedem weiteren gescheiterten Versuch die feste Zeile wieder und
// erinnert beim nächsten Takt (oder beim Herunterfahren) einmal daran — ohne eigenen Zeitgeber, ohne Schleife.
describe('watcher reporter: watcher left unarmed', () => {
  const NOT_ARMED = 'error_report_watcher_not_armed';
  const RESET_FAILED = 'error_report_reset_failed';

  function events(captured: ReturnType<typeof capturedReportLog>): unknown[] {
    return captured.entries
      .map((entry) => entry.fields['event'])
      .filter((e) => e !== 'error_report');
  }

  it('reminds once at the next flush while the watcher is not armed', async () => {
    const rec = recorder([true], false);
    const { reporter, report, captured } = setup(rec);

    reporter.report(report(ROUTES[0]));
    await reporter.idle();
    reporter.flush?.();
    reporter.flush?.();

    expect(events(captured)).toStrictEqual([RESET_FAILED, NOT_ARMED]);
    expect(captured.withEvent(NOT_ARMED)).toStrictEqual([{ event: NOT_ARMED }]);
    expect(captured.text()).not.toContain(HIDDEN);
  });

  it('writes the fixed line again at every failed attempt and reminds again after it', async () => {
    const rec = recorder([true, true], false);
    const { reporter, report, captured } = setup(rec);

    reporter.report(report(ROUTES[0]));
    await reporter.idle();
    reporter.flush?.();
    reporter.report(report(ROUTES[1]));
    await reporter.idle();
    reporter.flush?.();

    expect(events(captured)).toStrictEqual([RESET_FAILED, NOT_ARMED, RESET_FAILED, NOT_ARMED]);
    expect(rec.reset).toHaveBeenCalledTimes(2);
  });

  it('stops reminding once a later ping succeeds', async () => {
    const rec = recorder([true, true], false);
    rec.reset.mockImplementationOnce(() => Promise.resolve(false));
    rec.reset.mockImplementationOnce(() => Promise.resolve(true));
    const { reporter, report, captured } = setup(rec);

    reporter.report(report(ROUTES[0]));
    reporter.report(report(ROUTES[1]));
    await reporter.idle();
    reporter.flush?.();

    expect(events(captured)).toStrictEqual([RESET_FAILED]);
  });

  it('does not retry at once: a flush right after the failure sends nothing to the reset address', async () => {
    const rec = recorder([true], false);
    const { reporter, report } = setup(rec);

    reporter.report(report(ROUTES[0]));
    await reporter.idle();
    reporter.flush?.();
    reporter.flush?.();
    await reporter.idle();

    expect(rec.reset).toHaveBeenCalledTimes(1);
  });

  it('never reminds while the watcher is armed or without a reset address', async () => {
    const armed = setup(recorder([true], true));
    const none = setup(recorder([true]), false);

    for (const { reporter, report } of [armed, none]) {
      reporter.report(report(ROUTES[0]));
      await reporter.idle();
      reporter.flush?.();
    }

    expect(armed.captured.withEvent(NOT_ARMED)).toStrictEqual([]);
    expect(none.captured.withEvent(NOT_ARMED)).toStrictEqual([]);
  });
});
