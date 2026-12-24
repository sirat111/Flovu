import { WatcherMessageSchema, type ErrorReport, type WatcherMessage } from '@fluvo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWatcherReporter,
  type WatcherLimits,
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

// Zweiter Versuch und verlorene Meldungen (ADR 0060 Abschnitt 6): Nimmt der Wächter eine Meldung nicht an,
// geht sie gut eine Minute später genau einmal erneut hinaus. Scheitert auch das, ist sie verloren; das steht als
// feste Zeile im Protokoll, und die Zahl der verlorenen Meldungen geht mit der nächsten Nachricht
// „zurückgehalten“ hinaus, sobald der Wächter wieder antwortet.

const START = new Date('2026-12-24T09:30:00.000Z');
const MINUTE = 60_000;
const CAP_WINDOW_MS = 60 * MINUTE;
const FIRST_FAILED = 'error_report_delivery_failed';
const LOST = 'error_report_undelivered';
// Teil der erfundenen Adresse: steht nie in einer Logzeile.
const HIDDEN = 'Kontrollwert-tot-7e57';

interface Recipient {
  up: boolean;
  readonly send: ReturnType<typeof vi.fn<WatcherSend>>;
  messages(): WatcherMessage[];
}

// Ein Empfänger, den der Test ab- und anschaltet; abgeschaltet lehnt er mit der Adresse im Fehlertext ab.
function recipient(up: boolean): Recipient {
  const bodies: string[] = [];
  const state: Recipient = {
    up,
    send: vi.fn<WatcherSend>((body) => {
      bodies.push(body);
      return state.up
        ? Promise.resolve(true)
        : Promise.reject(new Error(`connect failed: https://hc-ping.com/${HIDDEN}/fail`));
    }),
    messages: () => bodies.map((body) => WatcherMessageSchema.parse(JSON.parse(body))),
  };
  return state;
}

function setup(send: WatcherSend, limits: Partial<WatcherLimits> = {}) {
  const clock = manualClock(START);
  const captured = capturedReportLog();
  const reporter = createWatcherReporter({
    log: captured.log,
    now: clock.now,
    send,
    limits: { capWindowMs: CAP_WINDOW_MS, ...limits },
  });
  let n = 0;
  const report = (overrides: Partial<ErrorReport> = {}): ErrorReport => {
    n += 1;
    return errorReport({
      report_id: testUuid(n, 'e000'),
      at: clock.now().toISOString(),
      ...overrides,
    });
  };
  // Ein Takt des Servers: eine Minute später fällige Nachrichten hinausschicken und ihr Ende abwarten.
  const tick = async (ms = MINUTE): Promise<void> => {
    clock.advance(ms);
    reporter.flush();
    await reporter.idle();
  };
  // So lange, bis der zweite Versuch einer gescheiterten Meldung gelaufen ist.
  const untilSecondAttempt = async (): Promise<void> => {
    await tick();
    await tick();
  };
  return { reporter, captured, clock, report, tick, untilSecondAttempt };
}

const clientReport = {
  source: 'client',
  kind: 'client.unexpected',
  route: 'app',
  tenant_id: testUuid(1, 'a000'),
  device_id: testUuid(1, 'd000'),
  device_count: 1,
} satisfies Partial<ErrorReport>;

describe('watcher reporter: second attempt', () => {
  it('sends a refused message once more, not before a flush', async () => {
    const watcher = recipient(false);
    const { reporter, report, untilSecondAttempt, captured } = setup(watcher.send);

    reporter.report(report());
    await reporter.idle();
    expect(watcher.send).toHaveBeenCalledTimes(1);

    watcher.up = true;
    await untilSecondAttempt();

    const [first, second, ...rest] = watcher.messages();
    expect(rest).toEqual([]);
    expect(second).toStrictEqual(first);
    expect(captured.withEvent(FIRST_FAILED)).toStrictEqual([
      { event: FIRST_FAILED, kind: 'server.unexpected', count: 1 },
    ]);
    expect(captured.withEvent(LOST)).toStrictEqual([]);
  });

  it('tries exactly twice, then writes one fixed line without the address', async () => {
    const watcher = recipient(false);
    const { reporter, report, tick, captured } = setup(watcher.send);

    reporter.report(report());
    await reporter.idle();
    for (let round = 0; round < 5; round += 1) await tick();

    expect(watcher.send).toHaveBeenCalledTimes(2);
    expect(captured.withEvent(FIRST_FAILED)).toHaveLength(1);
    expect(captured.withEvent(LOST)).toStrictEqual([
      { event: LOST, kind: 'server.unexpected', count: 1 },
    ]);
    expect(captured.text()).not.toContain(HIDDEN);
    expect(captured.text()).not.toContain('hc-ping.com');
  });

  it('sends nothing twice when the first attempt was accepted', async () => {
    const watcher = recipient(true);
    const { reporter, report, tick } = setup(watcher.send);

    reporter.report(report());
    await tick();
    await tick();

    expect(watcher.send).toHaveBeenCalledTimes(1);
  });

  it('makes the second attempt even when a new message fails in between', async () => {
    const watcher = recipient(false);
    const { reporter, report, tick, untilSecondAttempt } = setup(watcher.send);

    reporter.report(report({ route: '/api/orders' }));
    reporter.report(report({ route: '/api/menu' }));
    await reporter.idle();
    watcher.up = true;
    await untilSecondAttempt();
    await tick();

    expect(watcher.messages().map((message) => message.route)).toEqual([
      '/api/orders',
      '/api/menu',
      '/api/orders',
      '/api/menu',
    ]);
  });

  // Kürzer, und der zweite Versuch träfe auf dieselbe volle Minute beim Wächter wie der erste.
  it('leaves more than a minute between the two attempts', async () => {
    const watcher = recipient(false);
    const { reporter, report, tick } = setup(watcher.send);

    reporter.report(report());
    await reporter.idle();
    await tick(40_000);
    await tick(21_000);
    expect(watcher.send).toHaveBeenCalledTimes(1);

    await tick(39_000);
    expect(watcher.send).toHaveBeenCalledTimes(2);
  });
});

// Nachbau des Wächters: Er zählt je Eintrag nur fünf Rufe in der Minute und benachrichtigt nur beim Wechsel auf
// „gestört“. Was ankommt, während er gestört ist, erfährt niemand.
describe('watcher reporter: who is notified', () => {
  function watcherThatCounts(clock: ReturnType<typeof manualClock>) {
    const calls: number[] = [];
    const notified: string[] = [];
    const withheld: Pick<WatcherMessage, 'message' | 'count'>[] = [];
    let alarmed = false;
    let lostResets = 0;
    const counted = (): boolean => {
      const t = clock.now().getTime();
      if (calls.filter((at) => t - at < MINUTE).length >= 5) return false;
      calls.push(t);
      return true;
    };
    return {
      notified,
      withheld,
      isAlarmed: () => alarmed,
      loseResets(count: number): void {
        lostResets = count;
      },
      send: (body: string): Promise<boolean> => {
        if (!counted()) return Promise.resolve(false);
        const message = WatcherMessageSchema.parse(JSON.parse(body));
        if (!alarmed) notified.push(message.report_id);
        if (message.message === 'withheld') {
          withheld.push({ message: message.message, count: message.count });
        }
        alarmed = true;
        return Promise.resolve(true);
      },
      reset: (): Promise<boolean> => {
        if (lostResets > 0) {
          lostResets -= 1;
          return Promise.resolve(false);
        }
        if (!counted()) return Promise.resolve(false);
        alarmed = false;
        return Promise.resolve(true);
      },
    };
  }

  function setupCounting() {
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const watcher = watcherThatCounts(clock);
    const reporter = createWatcherReporter({
      log: captured.log,
      now: clock.now,
      send: watcher.send,
      reset: watcher.reset,
    });
    const run = async (first: number, minutes: number): Promise<void> => {
      for (let n = 0; n < minutes; n += 1) {
        clock.advance(n === 0 ? first : MINUTE);
        reporter.flush();
        await reporter.idle();
      }
    };
    const reportRoute = (n: number): string => {
      const id = testUuid(n, 'e000');
      reporter.report(errorReport({ report_id: id, route: `/api/route-${String(n)}` }));
      return id;
    };
    return { clock, captured, watcher, reporter, run, reportRoute };
  }

  // Der Takt läuft unabhängig vom Schwall: gleich danach, mittendrin oder eine volle Minute später.
  it.each([1_000, 20_000, 40_000, 59_000, MINUTE])(
    'notifies about each of ten different errors in a burst, first flush after %i ms',
    async (first) => {
      const { captured, watcher, reporter, run, reportRoute } = setupCounting();

      const ids = Array.from({ length: 10 }, (_, n) => reportRoute(n + 1));
      await reporter.idle();
      await run(first, 12);

      expect([...watcher.notified].sort()).toStrictEqual([...ids].sort());
      expect(watcher.isAlarmed()).toBe(false);
      expect(captured.withEvent(LOST)).toEqual([]);
    },
  );

  it('makes up for a single missed reset, so the next error notifies again', async () => {
    const { watcher, reporter, run, reportRoute } = setupCounting();
    watcher.loseResets(1);
    const first = reportRoute(1);
    await reporter.idle();
    expect(watcher.isAlarmed()).toBe(true);

    await run(MINUTE, 3);
    expect(watcher.isAlarmed()).toBe(false);
    const second = reportRoute(2);
    await reporter.idle();

    expect(watcher.notified).toStrictEqual([first, second]);
  });

  // Zwischen Schwall und nächstem Takt: Der Wächter nimmt schon wieder an, steht aber noch auf „gestört“.
  it.each([10_000, 30_000, 61_000, 90_000, 119_000, 130_000])(
    'notifies about an error %i ms after three others at once',
    async (delay) => {
      const { clock, watcher, reporter, run, reportRoute } = setupCounting();
      for (const n of [1, 2, 3]) reportRoute(n);
      await reporter.idle();
      const flushes = Math.floor(delay / MINUTE);
      if (flushes > 0) await run(MINUTE, flushes);
      clock.advance(delay - flushes * MINUTE);

      const late = reportRoute(4);
      await reporter.idle();
      await run(MINUTE, 3);

      expect(watcher.notified).toContain(late);
      expect(watcher.isAlarmed()).toBe(false);
    },
  );

  // Fällt nur der Ping zwischen zwei Meldungen aus, ist die zweite schon unterwegs und kommt still an.
  it('names an error that arrived silently in the hourly number of withheld ones', async () => {
    const { captured, watcher, reporter, run, reportRoute } = setupCounting();
    watcher.loseResets(1);
    const first = reportRoute(1);
    reportRoute(2);
    await reporter.idle();
    expect(watcher.notified).toStrictEqual([first]);

    await run(MINUTE, 3 * 60);

    expect(watcher.withheld).toStrictEqual([{ message: 'withheld', count: 1 }]);
    expect(watcher.notified).toHaveLength(2);
    expect(captured.withEvent(LOST)).toEqual([]);
  });

  it('makes up for the missed reset before a summary that is due at the same flush', async () => {
    const { watcher, reporter, run, reportRoute } = setupCounting();
    watcher.loseResets(1);
    const id = reportRoute(1);
    reportRoute(1);
    await reporter.idle();

    await run(31 * MINUTE, 1);

    expect(watcher.notified).toStrictEqual([id, id]);
  });

  it('tries a dead reset address once more soon and then once an hour', async () => {
    const { captured, watcher, reporter, run, reportRoute } = setupCounting();
    watcher.loseResets(Number.POSITIVE_INFINITY);
    reportRoute(1);
    await reporter.idle();
    await run(MINUTE, 3);
    expect(captured.withEvent('error_report_reset_failed')).toHaveLength(2);

    await run(MINUTE, 6 * 60);
    expect(captured.withEvent('error_report_reset_failed')).toHaveLength(2 + 6);
  });
});

// Beim Herunterfahren gibt es keinen nächsten Takt mehr: Was scheitert, bekommt den zweiten Versuch sofort, und nach
// einer Frist endet das Warten, damit der Server vor seiner eigenen Zeitgrenze fertig wird.
describe('watcher reporter: shutting down', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('makes the second attempt for a message whose first attempt is still running', async () => {
    const answers: ((accepted: boolean) => void)[] = [];
    const send = vi.fn<WatcherSend>(() => new Promise<boolean>((done) => answers.push(done)));
    const { reporter, report, captured } = setup(send);

    reporter.report(report());
    const closed = reporter.close();
    answers.shift()?.(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(2);
    answers.shift()?.(true);
    await closed;

    expect(captured.withEvent(FIRST_FAILED)).toHaveLength(1);
    expect(captured.withEvent(LOST)).toEqual([]);
  });

  it('makes the second attempt at once for messages that wait for the next flush', async () => {
    const watcher = recipient(false);
    const { reporter, report } = setup(watcher.send);
    for (const route of ['/api/orders', '/api/menu', '/api/session']) {
      reporter.report(report({ route }));
    }
    await reporter.idle();
    watcher.up = true;

    await reporter.close();

    expect(watcher.send).toHaveBeenCalledTimes(6);
  });

  it('ends within seconds when the watcher hangs and names every message left behind', async () => {
    const send = vi.fn<WatcherSend>(() => new Promise<boolean>(() => undefined));
    const { reporter, report, captured } = setup(send);
    for (const route of ['/api/orders', '/api/menu', '/api/session']) {
      reporter.report(report({ route }));
    }
    let closed = false;
    const closing = reporter.close().then(() => {
      closed = true;
    });

    await vi.advanceTimersByTimeAsync(8_000);
    expect(closed).toBe(true);
    await closing;

    expect(captured.withEvent(LOST)).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends the due summary and leaves no timer behind', async () => {
    const watcher = recipient(true);
    const { reporter, report, clock } = setup(watcher.send);
    reporter.report(report());
    reporter.report(report());
    clock.advance(31 * MINUTE);

    await reporter.close();

    expect(watcher.messages().map((message) => message.message)).toEqual(['error', 'repeated']);
    expect(vi.getTimerCount()).toBe(0);
  });

  // Der neue Prozess weiß nicht mehr, dass der Ping fehlt.
  it('makes up for a missed reset before the process ends', async () => {
    const reset = vi.fn<WatcherReset>(() => Promise.resolve(true));
    reset.mockImplementationOnce(() => Promise.resolve(false));
    const reporter = createWatcherReporter({
      log: capturedReportLog().log,
      now: () => START,
      send: () => Promise.resolve(true),
      reset,
    });
    reporter.report(errorReport({ at: START.toISOString() }));
    await reporter.idle();
    expect(reset).toHaveBeenCalledTimes(1);

    await reporter.close();

    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('makes up for a reset that is missed only while the process ends', async () => {
    const answers: ((accepted: boolean) => void)[] = [];
    const reset = vi.fn<WatcherReset>(() => Promise.resolve(true));
    reset.mockImplementationOnce(() => Promise.resolve(false));
    const reporter = createWatcherReporter({
      log: capturedReportLog().log,
      now: () => START,
      send: () => new Promise<boolean>((done) => answers.push(done)),
      reset,
    });
    reporter.report(errorReport({ at: START.toISOString() }));

    const closed = reporter.close();
    answers.shift()?.(true);
    await closed;

    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('tries a dead reset address only once more while the process ends', async () => {
    const reset = vi.fn<WatcherReset>(() => Promise.resolve(false));
    const reporter = createWatcherReporter({
      log: capturedReportLog().log,
      now: () => START,
      send: () => Promise.resolve(true),
      reset,
    });
    reporter.report(errorReport({ at: START.toISOString() }));
    await reporter.idle();

    await reporter.close();

    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('names a message that still waits for the reset before it and does not send it later', async () => {
    const pings: ((armed: boolean) => void)[] = [];
    const reset = vi.fn<WatcherReset>(() => new Promise<boolean>((done) => pings.push(done)));
    reset.mockImplementationOnce(() => Promise.resolve(false));
    const send = vi.fn<WatcherSend>(() => Promise.resolve(true));
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reporter = createWatcherReporter({ log: captured.log, now: clock.now, send, reset });
    reporter.report(errorReport({ report_id: testUuid(1, 'e000'), route: '/api/orders' }));
    await reporter.idle();
    clock.advance(10_000);
    reporter.report(errorReport({ report_id: testUuid(2, 'e000'), route: '/api/menu' }));

    const closed = reporter.close();
    await vi.advanceTimersByTimeAsync(8_000);
    await closed;
    expect(captured.withEvent(LOST)).toHaveLength(1);

    pings.shift()?.(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never throws when sending and log are broken', async () => {
    const broken = (): never => {
      throw new Error('broken');
    };
    const reporter = createWatcherReporter({
      log: { error: broken, warn: broken },
      now: () => START,
      send: broken,
    });
    reporter.report(errorReport());

    await expect(reporter.close()).resolves.toBeUndefined();
  });
});

describe('watcher reporter: lost messages', () => {
  function withheldOf(watcher: Recipient): WatcherMessage[] {
    return watcher.messages().filter((message) => message.message === 'withheld');
  }

  it('names the number of lost messages once the watcher answers again', async () => {
    const watcher = recipient(false);
    const { reporter, report, tick } = setup(watcher.send);

    reporter.report(report({ route: '/api/orders' }));
    reporter.report(report({ route: '/api/menu' }));
    reporter.report(report(clientReport));
    await reporter.idle();
    for (let minute = 0; minute < 5; minute += 1) await tick();
    expect(watcher.send).toHaveBeenCalledTimes(6);
    watcher.up = true;
    await tick();
    expect(withheldOf(watcher)).toEqual([]);

    await tick(CAP_WINDOW_MS);
    await tick();

    expect(withheldOf(watcher)).toMatchObject([
      { count: 3, withheld_server: 2, withheld_client: 1 },
    ]);
  });

  it('keeps the number while the watcher stays dead for hours', async () => {
    const watcher = recipient(false);
    const { reporter, report, tick } = setup(watcher.send);

    reporter.report(report());
    await reporter.idle();
    for (let minute = 0; minute < 5 * 60; minute += 1) await tick();
    const failedAttempts = watcher.send.mock.calls.length;
    // Höchstens die Meldung und je Stunde eine Sammelzahl, jede zweimal.
    expect(failedAttempts).toBeLessThanOrEqual(2 * 6);

    watcher.up = true;
    for (let minute = 0; minute < 90; minute += 1) await tick();

    const accepted = watcher.messages().slice(failedAttempts);
    expect(accepted.at(-1)).toMatchObject({ message: 'withheld', count: 1, withheld_server: 1 });
    expect(accepted.length).toBeLessThanOrEqual(1);
  });

  it('counts a message that found the queue full as lost', async () => {
    const release: (() => void)[] = [];
    const bodies: string[] = [];
    const send: WatcherSend = (body) => {
      bodies.push(body);
      return new Promise<boolean>((resolve) => release.push(() => resolve(true)));
    };
    const { reporter, report, clock } = setup(send, { queueSize: 1 });

    for (const route of ['/api/orders', '/api/menu', '/api/session', '/api/users']) {
      reporter.report(report({ route }));
    }
    clock.advance(CAP_WINDOW_MS);
    reporter.flush();
    let idle = false;
    const waiting = reporter.idle().then(() => {
      idle = true;
    });
    for (let round = 0; round < 10 && !idle; round += 1) {
      release.shift()?.();
      await settle();
    }
    await waiting;
    clock.advance(CAP_WINDOW_MS);
    reporter.flush();
    const last = reporter.idle();
    release.shift()?.();
    await last;

    const withheld = bodies
      .map((body) => WatcherMessageSchema.parse(JSON.parse(body)))
      .filter((message) => message.message === 'withheld');
    // Eine lief, eine wartete; die beiden übrigen fanden keinen Platz.
    expect(withheld).toMatchObject([{ count: 2, withheld_server: 2, withheld_client: 0 }]);
  });
});
