import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  createWatcherHeartbeatPing,
  createWatcherReset,
  createWatcherSend,
} from '../src/error-report/send.js';
import {
  createWatcherReporter,
  type WatcherPing,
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

// Tägliches Lebenszeichen des Meldewegs (ADR 0060 Abschnitt 6): ein Ping an einen eigenen Eintrag beim Wächter.
// Bleibt er aus, schlägt der Wächter von außen Alarm. Er geht nur hinaus, solange der Meldeweg heil ist — keine
// Meldung unterwegs, keine verloren —, und nie an die Melde- oder Reset-Adresse: Dort stellte er einen offenen
// Alarm wieder auf „in Ordnung“.

const START = new Date('2026-12-24T09:30:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WITHHELD = 'error_report_heartbeat_withheld';
const FAILED = 'error_report_heartbeat_failed';
const HIDDEN = 'Kontrollwert-leben-7e57';

interface Fakes {
  sendWorks: boolean;
  resetWorks: boolean;
  heartbeatWorks: boolean | 'reject' | 'throw';
  readonly send: ReturnType<typeof vi.fn<WatcherSend>>;
  readonly reset: ReturnType<typeof vi.fn<WatcherReset>>;
  readonly heartbeat: ReturnType<typeof vi.fn<WatcherPing>>;
}

function fakes(): Fakes {
  const state: Fakes = {
    sendWorks: true,
    resetWorks: true,
    heartbeatWorks: true,
    send: vi.fn<WatcherSend>(() => Promise.resolve(state.sendWorks)),
    reset: vi.fn<WatcherReset>(() => Promise.resolve(state.resetWorks)),
    heartbeat: vi.fn<WatcherPing>(() => {
      const error = new Error(`connect failed: https://hc-ping.com/${HIDDEN}`);
      if (state.heartbeatWorks === 'throw') throw error;
      if (state.heartbeatWorks === 'reject') return Promise.reject(error);
      return Promise.resolve(state.heartbeatWorks);
    }),
  };
  return state;
}

function setup(
  channel: Pick<Fakes, 'send'> & Partial<Pick<Fakes, 'reset' | 'heartbeat'>>,
  start = START,
) {
  const clock = manualClock(start);
  const captured = capturedReportLog();
  const reporter = createWatcherReporter({
    log: captured.log,
    now: clock.now,
    send: channel.send,
    ...(channel.reset === undefined ? {} : { reset: channel.reset }),
    ...(channel.heartbeat === undefined ? {} : { heartbeat: channel.heartbeat }),
  });
  let n = 0;
  const reportError = (route = '/api/orders'): void => {
    n += 1;
    reporter.report(
      errorReport({ report_id: testUuid(n, 'e000'), route, at: clock.now().toISOString() }),
    );
  };
  // Der Takt des Servers über eine Spanne: jede Minute einmal, wie in der App.
  const run = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += MINUTE) {
      clock.advance(MINUTE);
      reporter.flush();
      await reporter.idle();
    }
  };
  return { reporter, captured, clock, reportError, run };
}

describe('watcher heartbeat: a healthy channel', () => {
  it('pings within the first minute and then once a day', async () => {
    const channel = fakes();
    const { run } = setup(channel);

    await run(MINUTE);
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);

    await run(DAY - MINUTE);
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);

    await run(3 * DAY);
    expect(channel.heartbeat).toHaveBeenCalledTimes(4);
  });

  it('never touches the report or the reset address', async () => {
    const channel = fakes();
    const { run } = setup(channel);

    await run(2 * DAY);

    expect(channel.heartbeat).toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();
    expect(channel.reset).not.toHaveBeenCalled();
  });

  it('sends nothing and writes nothing without the setting', async () => {
    const channel = fakes();
    const { run, captured } = setup({ send: channel.send, reset: channel.reset });

    await run(2 * DAY);

    expect(channel.send).not.toHaveBeenCalled();
    expect(channel.reset).not.toHaveBeenCalled();
    expect(captured.entries).toEqual([]);
  });

  it('waits for a message that is still on its way', async () => {
    const channel = fakes();
    let accept: (value: boolean) => void = () => undefined;
    channel.send.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          accept = resolve;
        }),
    );
    const { reporter, reportError, clock } = setup(channel);

    reportError();
    clock.advance(MINUTE);
    reporter.flush();
    await settle();
    expect(channel.heartbeat).not.toHaveBeenCalled();

    accept(true);
    await reporter.idle();
    clock.advance(MINUTE);
    reporter.flush();
    await reporter.idle();
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
  });

  it('is waited for in idle', async () => {
    const channel = fakes();
    let answer: (value: boolean) => void = () => undefined;
    channel.heartbeat.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const { reporter } = setup(channel);
    let idle = false;

    reporter.flush();
    const waiting = reporter.idle().then(() => {
      idle = true;
    });
    await settle();
    expect(idle).toBe(false);

    answer(true);
    await waiting;
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
  });
});

describe('watcher heartbeat: a dead recipient', () => {
  it('stays silent for as long as reports are lost and says so once', async () => {
    const channel = fakes();
    const { run, reportError, captured } = setup(channel);
    await run(MINUTE);
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);

    channel.sendWorks = false;
    reportError();
    await run(5 * DAY);

    // Von außen fällt genau das auf: Seit dem ersten Tag kam kein Lebenszeichen mehr.
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
    expect(captured.withEvent(WITHHELD)).toStrictEqual([{ event: WITHHELD }]);
  });

  it('comes back by itself within two hours after the recipient answers again', async () => {
    const channel = fakes();
    const { run, reportError } = setup(channel);
    channel.sendWorks = false;
    reportError();
    await run(3 * DAY);
    expect(channel.heartbeat).not.toHaveBeenCalled();

    channel.sendWorks = true;
    await run(2 * HOUR);

    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
  });

  it('does not stay silent when the second attempt arrived', async () => {
    const channel = fakes();
    const { run, reporter, reportError, captured } = setup(channel);
    channel.sendWorks = false;
    reportError();
    await reporter.idle();

    channel.sendWorks = true;
    await run(4 * MINUTE);

    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
    expect(captured.withEvent(WITHHELD)).toEqual([]);
  });

  it('says it again when the channel breaks a second time', async () => {
    const channel = fakes();
    const { run, reportError, captured } = setup(channel);
    channel.sendWorks = false;
    reportError('/api/orders');
    await run(DAY);
    channel.sendWorks = true;
    await run(2 * HOUR);
    channel.sendWorks = false;
    reportError('/api/menu');
    await run(2 * DAY);

    expect(captured.withEvent(WITHHELD)).toHaveLength(2);
    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
  });

  // Der ganze Weg gegen eine Adresse, an der niemand antwortet: nichts wirft, nichts nennt die Adresse.
  it('survives with a real address nobody listens at', async () => {
    const closed = createServer();
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
    const address: AddressInfo | string | null = closed.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    await new Promise<void>((done) => closed.close(() => done()));
    const url = `http://127.0.0.1:${String(address.port)}/${HIDDEN}`;
    const clock = manualClock(START);
    const captured = capturedReportLog();
    const reporter = createWatcherReporter({
      log: captured.log,
      now: clock.now,
      send: createWatcherSend({ url: `${url}/fail` }),
      reset: createWatcherReset({ url }),
      heartbeat: createWatcherHeartbeatPing({ url: `${url}-leben` }),
    });

    // Zuerst nur das Lebenszeichen, dann eine Meldung mit beiden Versuchen.
    reporter.flush();
    await reporter.idle();
    reporter.report(errorReport({ at: START.toISOString() }));
    await reporter.idle();
    for (let round = 0; round < 5; round += 1) {
      clock.advance(MINUTE);
      reporter.flush();
      await reporter.idle();
    }
    clock.advance(HOUR);
    reporter.flush();
    await reporter.idle();

    const events = captured.entries.map((entry) => entry.fields['event']);
    expect(events.filter((event) => event === 'error_report_undelivered')).toHaveLength(1);
    expect(events).toContain(FAILED);
    expect(captured.text()).not.toContain(HIDDEN);
    expect(captured.text()).not.toContain('127.0.0.1');
  });
});

// Kommt der Erfolgs-Ping nach einer Meldung nicht an, bleibt der Eintrag der Fehlermeldungen gestört, und die nächste
// Meldung benachrichtigt niemanden. Das ist kein heiler Meldeweg.
describe('watcher heartbeat: the watcher was left unarmed', () => {
  it('stays silent while the watcher cannot be armed again', async () => {
    const channel = fakes();
    const { run, reportError, captured } = setup(channel);
    channel.resetWorks = false;
    reportError();
    await run(3 * DAY);

    expect(channel.heartbeat).not.toHaveBeenCalled();
    expect(captured.withEvent(WITHHELD)).toHaveLength(1);
  });

  it('is only late when a single reset ping was missed', async () => {
    const channel = fakes();
    const { run, reporter, reportError, captured } = setup(channel);
    channel.resetWorks = false;
    reportError();
    await reporter.idle();
    channel.resetWorks = true;
    await run(4 * MINUTE);

    expect(channel.heartbeat).toHaveBeenCalledTimes(1);
    expect(captured.withEvent(WITHHELD)).toEqual([]);
  });
});

describe('watcher heartbeat: the ping itself fails', () => {
  it.each([
    ['is refused', false],
    ['rejects', 'reject'],
    ['throws', 'throw'],
  ] satisfies [string, boolean | 'reject' | 'throw'][])(
    'writes a fixed line and tries again an hour later when the ping %s',
    async (_label, result) => {
      const channel = fakes();
      channel.heartbeatWorks = result;
      const { run, captured } = setup(channel);

      await run(MINUTE);
      expect(captured.entries.map((entry) => entry.fields)).toStrictEqual([{ event: FAILED }]);
      await run(HOUR - MINUTE);
      expect(channel.heartbeat).toHaveBeenCalledTimes(1);

      channel.heartbeatWorks = true;
      await run(MINUTE);
      expect(channel.heartbeat).toHaveBeenCalledTimes(2);

      await run(DAY - MINUTE);
      expect(channel.heartbeat).toHaveBeenCalledTimes(2);
      expect(captured.withEvent(FAILED)).toHaveLength(1);
      expect(captured.text()).not.toContain(HIDDEN);
    },
  );
});
