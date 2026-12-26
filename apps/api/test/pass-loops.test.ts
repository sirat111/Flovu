import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createDispatchLoop } from '../src/dispatch-loop.js';
import { createPassLoop, type Ticker } from '../src/pass-loop.js';
import { createPrintWatchLoop } from '../src/print-watch-loop.js';
import { createQuoteCleanupLoop } from '../src/quote-cleanup-loop.js';
import { createRetentionLoop } from '../src/retention-loop.js';
import { createStaffAccessSweepLoop } from '../src/staff-access/sweep-loop.js';
import { createTimerLoop } from '../src/timer-loop.js';
import { createVoiceProviderWatch } from '../src/voice-provider-watch.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Was fuer jeden Hintergrund-Takt des Servers gleich gilt: wann der erste und der naechste Durchlauf geplant wird, dass
// ein Fehler ihn nie beendet und dass er sauber endet, auch wenn ein Durchlauf haengt und das Protokoll nichts mehr
// annimmt. Was ein Takt tut und meldet, steht in seinem eigenen Test. Alle Durchlaeufe sind Testdoppel; der Takt wird von
// Hand weitergeschaltet, keine Datenbank.

const INITIAL_DELAY_MS = 30_000;
const INTERVAL_MS = 60_000;

interface Setup {
  readonly pass: () => Promise<unknown>;
  readonly log: FastifyBaseLogger;
  readonly ticker: Ticker;
  readonly closeTimeoutMs: number;
}

interface Loop {
  start(): void;
  stop(): Promise<void> | void;
}

interface Case {
  readonly name: string;
  readonly firstDelayMs: number;
  readonly create: (setup: Setup) => Loop;
}

const report = { server: () => undefined };

// Takte, die beim Beenden hoechstens ihre Frist auf einen laufenden Durchlauf warten. `event` ist der Anfang ihrer
// Ereignisnamen im Protokoll.
const WITH_DEADLINE: readonly (Case & { readonly event: string })[] = [
  {
    name: 'dispatch',
    event: 'dispatch',
    firstDelayMs: INTERVAL_MS,
    create: ({ pass, ...rest }) =>
      createDispatchLoop({
        ...rest,
        intervalMs: INTERVAL_MS,
        runPass: async () => {
          await pass();
          return { dispatched: 0, errored: 0, failures: [] };
        },
      }),
  },
  {
    name: 'module timer',
    event: 'timer',
    firstDelayMs: INTERVAL_MS,
    create: ({ pass, ...rest }) =>
      createTimerLoop({
        ...rest,
        intervalMs: INTERVAL_MS,
        runPass: async () => {
          await pass();
          return { runs: [], notices: [], failures: [] };
        },
      }),
  },
  {
    name: 'retention',
    event: 'retention',
    firstDelayMs: INITIAL_DELAY_MS,
    create: ({ pass, ...rest }) =>
      createRetentionLoop({
        ...rest,
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        runPass: async () => {
          await pass();
          return {
            tenants: 1,
            customer_entries: 0,
            orders: 0,
            callback_tickets: 0,
            skipped: 0,
            kept_open: [],
            open_tickets_erased: [],
          };
        },
      }),
  },
  {
    name: 'quote cleanup',
    event: 'quote_cleanup',
    firstDelayMs: INITIAL_DELAY_MS,
    create: ({ pass, ...rest }) =>
      createQuoteCleanupLoop({
        ...rest,
        report,
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        runPass: async () => {
          await pass();
          return { tenants: 1, deleted: 0 };
        },
      }),
  },
  {
    name: 'print watch',
    event: 'print_watch',
    firstDelayMs: INITIAL_DELAY_MS,
    create: ({ pass, ...rest }) =>
      createPrintWatchLoop({
        ...rest,
        report,
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        runPass: async () => {
          await pass();
          return { overdue: [], failedTenants: [], tenantCount: 1 };
        },
      }),
  },
];

// Wartet beim Beenden auf seinen Durchlauf, aber ohne eigene Frist: Die setzt das Herunterfahren des Zugriffs fuer Takt
// und Enden zusammen.
const STAFF_ACCESS: Case = {
  name: 'staff access sweep',
  firstDelayMs: INTERVAL_MS,
  create: ({ pass, log, ticker }) =>
    createStaffAccessSweepLoop({
      log,
      ticker,
      report,
      intervalMs: INTERVAL_MS,
      now: () => new Date('2026-12-26T09:00:00.000Z'),
      store: { sweep: () => [EXPIRED], openSessions: () => [], endByHandle: () => null },
      ending: { end: async () => void (await pass()) },
      checkAccount: async () => true,
    }),
};
const EXPIRED = {
  accountId: '7e57e57e-0000-4000-8000-0000000296d1',
  tenantId: '7e57e57e-0000-4000-8000-0000000296e1',
  startedAt: new Date('2026-12-26T08:00:00.000Z'),
};

// Wartet beim Beenden auf nichts: Seine Probe liest nur, und ihr Ergebnis zaehlt danach nicht mehr.
const VOICE_PROVIDER: Case = {
  name: 'voice provider watch',
  firstDelayMs: INITIAL_DELAY_MS,
  create: ({ pass, log, ticker }) =>
    createVoiceProviderWatch({
      log,
      ticker,
      report,
      initialDelayMs: INITIAL_DELAY_MS,
      intervalMs: INTERVAL_MS,
      now: () => new Date('2026-12-26T09:00:00.000Z'),
      probe: {
        provider: 'retell',
        check: async () => {
          await pass();
          return { ok: true };
        },
      },
    }),
};

const ALL: readonly Case[] = [...WITH_DEADLINE, STAFF_ACCESS, VOICE_PROVIDER];

interface Line {
  readonly event: string;
  readonly closeTimeoutMs: unknown;
  readonly text: unknown;
}

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: () => Line[] } {
  const written: string[] = [];
  const app = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void written.push(line) } },
  });
  const lineOf = (line: string): Line => {
    const fields: unknown = JSON.parse(line);
    if (typeof fields !== 'object' || fields === null) throw new Error('log line is no object');
    return {
      event: String(Reflect.get(fields, 'event')),
      closeTimeoutMs: Reflect.get(fields, 'close_timeout_ms'),
      text: Reflect.get(fields, 'msg'),
    };
  };
  return { log: app.log, lines: () => written.map(lineOf) };
}

// Ein Protokoll, das keine Zeile annimmt.
function brokenLog(): FastifyBaseLogger {
  const { log } = capturedLog();
  const refuse = (): never => {
    throw new Error('erfundener Fehler beim Schreiben');
  };
  return Object.assign(log, { info: refuse, warn: refuse, error: refuse });
}

// Ein Durchlauf, der erst endet, wenn der Test ihn loslaesst.
function heldPass() {
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  return { pass: () => held, release: () => release() };
}

const failingPass = (): Promise<never> => Promise.reject(new Error('erfundene Stoerung'));

function setup(
  { create }: Case,
  pass: () => Promise<unknown> = async () => undefined,
  options: { readonly log?: FastifyBaseLogger; readonly closeTimeoutMs?: number } = {},
) {
  const ticks = manualTicker();
  let passes = 0;
  const loop = create({
    pass: () => {
      passes += 1;
      return pass();
    },
    log: options.log ?? capturedLog().log,
    ticker: ticks.ticker,
    closeTimeoutMs: options.closeTimeoutMs ?? 60_000,
  });
  return { loop, ticks, passes: () => passes };
}

describe.each(ALL)('$name loop', (loopCase) => {
  it('plans its first pass once, however often it is started', () => {
    const { loop, ticks, passes } = setup(loopCase);

    loop.start();
    loop.start();

    expect(ticks.scheduled()).toEqual([loopCase.firstDelayMs]);
    expect(passes()).toBe(0);
  });

  it('plans the next pass only when the running one has ended', async () => {
    const { pass, release } = heldPass();
    const { loop, ticks } = setup(loopCase, pass);
    loop.start();

    const running = ticks.fire();
    expect(ticks.scheduled()).toEqual([]);
    release();
    await running;

    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
  });

  it('goes on after a pass that throws', async () => {
    const { loop, ticks, passes } = setup(loopCase, failingPass);
    loop.start();

    await ticks.fire();
    await ticks.fire();

    expect(passes()).toBe(2);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
  });

  it('plans the next pass even when neither the pass nor the log works', async () => {
    const { loop, ticks } = setup(loopCase, failingPass, { log: brokenLog() });
    loop.start();

    await Promise.allSettled([ticks.fire()]);

    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
  });

  it('stop cancels the planned pass, and a later start revives nothing', async () => {
    const { loop, ticks, passes } = setup(loopCase);
    loop.start();

    await loop.stop();
    loop.start();

    expect(ticks.scheduled()).toEqual([]);
    expect(passes()).toBe(0);
  });

  it('plans nothing when a pass ends after stop', async () => {
    const { pass, release } = heldPass();
    const { loop, ticks } = setup(loopCase, pass);
    loop.start();
    const running = ticks.fire();

    const stopping = loop.stop();
    release();
    await Promise.all([running, stopping]);

    expect(ticks.scheduled()).toEqual([]);
  });
});

describe.each([...WITH_DEADLINE, STAFF_ACCESS])('stopping the $name loop', (loopCase) => {
  it('waits for the running pass', async () => {
    const order: string[] = [];
    const { pass, release } = heldPass();
    const { loop, ticks } = setup(loopCase, async () => {
      await pass();
      order.push('pass');
    });
    loop.start();
    const running = ticks.fire();

    const stopping = Promise.resolve(loop.stop()).then(() => void order.push('stopped'));
    release();
    await Promise.all([running, stopping]);

    expect(order).toEqual(['pass', 'stopped']);
  });
});

// Diese beiden schreiben ihre Zeilen ungesichert: Nimmt das Protokoll nichts an, erreicht der Fehler den Meldeweg des
// Prozesses. Der Baustein darf ihn nicht schlucken.
it.each([STAFF_ACCESS, VOICE_PROVIDER])(
  'a pass of the $name loop that throws outright stays visible to the process',
  async (loopCase) => {
    const { loop, ticks } = setup(loopCase, failingPass, { log: brokenLog() });
    loop.start();

    await expect(ticks.fire()).rejects.toThrow('erfundener Fehler beim Schreiben');
  },
);

it('stop ends cleanly when the running pass throws outright, and the error stays visible to the process', async () => {
  const ticks = manualTicker();
  let fail: (error: Error) => void = () => undefined;
  const held = new Promise<void>((_done, reject) => {
    fail = reject;
  });
  const { log, lines } = capturedLog();
  const loop = createPassLoop({
    name: 'timer',
    log,
    intervalMs: INTERVAL_MS,
    runOnce: () => held,
    ticker: ticks.ticker,
    closeTimeoutMs: 60_000,
  });
  loop.start();
  const running = ticks.fire();

  const stopping = loop.stop();
  fail(new Error('erfundener Wurf'));

  await expect(running).rejects.toThrow('erfundener Wurf');
  await expect(stopping).resolves.toBeUndefined();
  expect(lines()).toEqual([]);
});

it('stopping the voice provider watch waits for nothing', async () => {
  const { pass, release } = heldPass();
  const { loop, ticks } = setup(VOICE_PROVIDER, pass);
  loop.start();
  const running = ticks.fire();

  expect(loop.stop()).toBeUndefined();

  release();
  await running;
});

describe.each(WITH_DEADLINE)('the $name loop with a pass that hangs', (loopCase) => {
  it('gives up at its deadline and says so once', async () => {
    const { pass, release } = heldPass();
    const { log, lines } = capturedLog();
    const { loop, ticks } = setup(loopCase, pass, { log, closeTimeoutMs: 1 });
    loop.start();
    const running = ticks.fire();

    await loop.stop();

    expect(lines()).toEqual([
      {
        event: `${loopCase.event}_stop_timed_out`,
        closeTimeoutMs: 1,
        text: `${loopCase.event.replaceAll('_', ' ')} loop stop timed out`,
      },
    ]);
    release();
    await running;
    expect(ticks.scheduled()).toEqual([]);
  });

  it('still ends cleanly when the log does not take that line', async () => {
    const { pass, release } = heldPass();
    const { loop, ticks } = setup(loopCase, pass, { log: brokenLog(), closeTimeoutMs: 1 });
    loop.start();
    const running = ticks.fire();

    await expect(loop.stop()).resolves.toBeUndefined();

    release();
    await running;
  });
});
