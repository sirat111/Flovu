import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Verdrahtung des Outbox-Verteilers in `buildApp` (ADR 0056 Punkt 2 und 4): eingeschaltet startet der
// Takt mit `ready` und endet mit `close`. Dass er ohne Angabe aus bleibt, prueft
// dispatch-default-off.test.ts. Diese Tests brauchen keine Datenbank: kein Takt wird ausgeloest,
// der die echte Abfrage erreichte.

const INTERVAL_MS = 1_000;
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';

function failureEntries(lines: readonly string[]): unknown[] {
  return lines
    .map((line): unknown => JSON.parse(line))
    .filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        Reflect.get(entry, 'event') === 'dispatch_pass_failed',
    );
}

describe('buildApp dispatch option', () => {
  it('starts the loop on ready, not when the app is built', async () => {
    const ticks = manualTicker();
    const app = buildApp({ dispatch: { intervalMs: INTERVAL_MS, ticker: ticks.ticker } });
    try {
      expect(ticks.scheduled()).toEqual([]);
      await app.ready();
      expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    } finally {
      await app.close();
    }
  });

  it('close stops the loop: nothing stays planned', async () => {
    const ticks = manualTicker();
    const app = buildApp({ dispatch: { intervalMs: INTERVAL_MS, ticker: ticks.ticker } });
    await app.ready();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await app.close();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('close waits for a running pass before it resolves, and plans none afterwards', async () => {
    const ticks = manualTicker();
    let releaseScan: (tenants: readonly string[]) => void = () => undefined;
    const scan = new Promise<readonly string[]>((done) => {
      releaseScan = done;
    });
    const listTenants = vi.fn(() => scan);
    const app = buildApp({
      dispatch: { intervalMs: INTERVAL_MS, ticker: ticks.ticker, listTenants },
    });
    await app.ready();
    const firing = ticks.fire();
    await new Promise((done) => setImmediate(done));
    expect(listTenants).toHaveBeenCalledTimes(1);

    let closed = false;
    const closing = app.close().then(() => {
      closed = true;
    });
    await new Promise((done) => setImmediate(done));
    expect(closed).toBe(false);

    releaseScan([]);
    await closing;
    await firing;
    expect(closed).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
  });

  it('a failing pass is logged in the app log without personal data and the loop goes on', async () => {
    const ticks = manualTicker();
    const lines: string[] = [];
    const listTenants = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValue(new Error(`scan failed near ${FAKE_NAME}`));
    const app = buildApp({
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      dispatch: { intervalMs: INTERVAL_MS, ticker: ticks.ticker, listTenants },
    });
    try {
      await app.ready();
      await ticks.fire();

      expect(listTenants).toHaveBeenCalledTimes(1);
      expect(failureEntries(lines)).toHaveLength(1);
      expect(failureEntries(lines)[0]).toMatchObject({ level: 50 });
      expect(lines.join('')).not.toContain(FAKE_NAME);
      expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    } finally {
      await app.close();
    }
  });
});
