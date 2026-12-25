import type { VoiceProviderCheck, VoiceProviderProbe } from '@fluvo/module-voice';
import type { ErrorReport } from '@fluvo/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Waechter „antwortet der Telefon-Anbieter?“ (ADR 0060): Alle fuenf Minuten eine Probe. Drei Fehlschlaege in Folge sind
// ein Ausfall und gehen einmal als `server.voice_provider_down` an den Meldeweg, spaetestens eine Viertelstunde nach
// Beginn plus Fristen; dauert er an, alle sechs Stunden noch einmal. Ein einzelner Aussetzer meldet nichts. Ohne die
// Einstellung laeuft kein Waechter. Uhr und Takt kommen von aussen, der Anbieter ist ein Testdoppel, keine Datenbank.

const INITIAL_DELAY_MS = 60_000;
const INTERVAL_MS = 5 * 60_000;
const START = Date.parse('2026-12-25T17:00:00.000Z');
const FAKE_TEXT = 'ERFUNDENER-ANBIETER-TEXT-4T8';

const UP: VoiceProviderCheck = { ok: true };
const DOWN: VoiceProviderCheck = { ok: false, error: 'server_error', httpStatus: 503 };

type App = ReturnType<typeof buildApp>;
let app: App | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function started() {
  const ticks = manualTicker();
  const reports: ErrorReport[] = [];
  const lines: string[] = [];
  let clock = START;
  let answer: () => Promise<VoiceProviderCheck> = () => Promise.resolve(UP);
  let asked = 0;
  const probe: VoiceProviderProbe = {
    provider: 'retell',
    check: () => {
      asked += 1;
      return answer();
    },
  };
  app = buildApp({
    deps: { ...defaultDeps(), now: () => new Date(clock) },
    log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    voiceProviderWatch: {
      initialDelayMs: INITIAL_DELAY_MS,
      intervalMs: INTERVAL_MS,
      ticker: ticks.ticker,
      probe,
    },
  });
  const events = (name: string) =>
    lines.map((line) => JSON.parse(line) as unknown).filter((line) => eventOf(line) === name);
  return {
    app,
    ticks,
    reports,
    events,
    text: () => lines.join('') + JSON.stringify(reports),
    asked: () => asked,
    // Eine Probe mit dieser Antwort, fuenf Minuten nach der vorigen.
    probe: async (next: VoiceProviderCheck | Error | Promise<VoiceProviderCheck>) => {
      clock += INTERVAL_MS;
      answer = () => (next instanceof Error ? Promise.reject(next) : Promise.resolve(next));
      await ticks.fire();
    },
  };
}

function eventOf(line: unknown): unknown {
  return typeof line === 'object' && line !== null && 'event' in line ? line.event : undefined;
}

describe('the watch over the phone provider', () => {
  it('runs only with its setting, starts on ready, asks every interval and stops on close', async () => {
    const ticks = manualTicker();
    app = buildApp({ dispatch: { intervalMs: 1_000, ticker: ticks.ticker } });
    await app.ready();
    expect(ticks.scheduled()).toEqual([1_000]);
    await app.close();

    const watch = await started();
    expect(watch.ticks.scheduled()).toEqual([]);
    await watch.app.ready();
    expect(watch.ticks.scheduled()).toEqual([INITIAL_DELAY_MS]);
    await watch.probe(UP);
    expect(watch.asked()).toBe(1);
    expect(watch.ticks.scheduled()).toEqual([INTERVAL_MS]);
    expect(watch.reports).toEqual([]);
    await watch.app.close();
    expect(watch.ticks.scheduled()).toEqual([]);
  });

  it('one or two failures in a row report nothing, also when they come back later', async () => {
    const watch = await started();
    await watch.app.ready();
    for (const answer of [DOWN, UP, DOWN, DOWN, UP, DOWN]) await watch.probe(answer);
    expect(watch.reports).toEqual([]);
    expect(watch.events('voice.provider_probe_failed')).toHaveLength(4);
    expect(watch.events('voice.provider_recovered')).toEqual([]);
  });

  it('the third failure in a row reports the outage once, ten minutes after the first failure', async () => {
    const watch = await started();
    await watch.app.ready();
    await watch.probe(UP);
    await watch.probe(DOWN);
    await watch.probe(DOWN);
    expect(watch.reports).toEqual([]);
    await watch.probe(DOWN);
    expect(watch.reports).toEqual([
      expect.objectContaining({
        source: 'server',
        kind: 'server.voice_provider_down',
        error_type: 'server_error',
        route: 'none',
        module: 'voice',
      }),
    ]);
    expect(watch.events('voice.provider_down')).toEqual([
      expect.objectContaining({ provider: 'retell', reason: 'server_error', down_minutes: 10 }),
    ]);
    for (let i = 0; i < 20; i += 1) await watch.probe(DOWN);
    expect(watch.reports).toHaveLength(1);
  });

  it('an outage that lasts is reported again every six hours', async () => {
    const watch = await started();
    await watch.app.ready();
    for (let i = 0; i < 3 + 71; i += 1) await watch.probe(DOWN);
    expect(watch.reports).toHaveLength(1);
    await watch.probe(DOWN);
    expect(watch.reports).toHaveLength(2);
  });

  it('a new reason during an outage is reported at once, each reason only once', async () => {
    const watch = await started();
    await watch.app.ready();
    const rejected: VoiceProviderCheck = { ok: false, error: 'unauthorized', httpStatus: 401 };
    for (const answer of [DOWN, DOWN, DOWN, rejected, DOWN, rejected]) await watch.probe(answer);
    expect(watch.reports.map((report) => report.error_type)).toEqual([
      'server_error',
      'unauthorized',
    ]);
  });

  it('a throttled probe says nothing about an outage: it neither counts nor ends one', async () => {
    const watch = await started();
    await watch.app.ready();
    const throttled: VoiceProviderCheck = { ok: false, error: 'rate_limited', httpStatus: 429 };
    for (let i = 0; i < 5; i += 1) await watch.probe(throttled);
    expect(watch.reports).toEqual([]);
    expect(watch.events('voice.provider_probe_failed')).toHaveLength(5);

    for (const answer of [DOWN, DOWN, throttled, DOWN]) await watch.probe(answer);
    expect(watch.reports).toHaveLength(1);
  });

  it('the first success ends the outage in the log; the next outage is a new report', async () => {
    const watch = await started();
    await watch.app.ready();
    for (const answer of [DOWN, DOWN, DOWN, UP]) await watch.probe(answer);
    expect(watch.events('voice.provider_recovered')).toEqual([
      expect.objectContaining({ provider: 'retell', down_minutes: 15 }),
    ]);
    for (const answer of [DOWN, DOWN, DOWN]) await watch.probe(answer);
    expect(watch.reports).toHaveLength(2);
  });

  it('a throwing probe counts as a failure without its text, and the watch goes on', async () => {
    const watch = await started();
    await watch.app.ready();
    for (let i = 0; i < 3; i += 1) await watch.probe(new Error(FAKE_TEXT));
    expect(watch.reports).toEqual([
      expect.objectContaining({ kind: 'server.voice_provider_down', error_type: 'probe_failed' }),
    ]);
    expect(watch.text()).not.toContain(FAKE_TEXT);
    expect(watch.ticks.scheduled()).toEqual([INTERVAL_MS]);
  });

  it('a probe still open at close reports nothing afterwards and plans nothing', async () => {
    const watch = await started();
    await watch.app.ready();
    await watch.probe(DOWN);
    await watch.probe(DOWN);
    let answerNow: (answer: VoiceProviderCheck) => void = () => undefined;
    const pending = watch.probe(
      new Promise<VoiceProviderCheck>((resolve) => {
        answerNow = resolve;
      }),
    );
    await watch.app.close();
    answerNow(DOWN);
    await pending;
    expect(watch.reports).toEqual([]);
    expect(watch.ticks.scheduled()).toEqual([]);
  });
});
