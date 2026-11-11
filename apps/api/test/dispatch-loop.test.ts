import type { DispatchPassSummary } from '@fluvo/core';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDispatchLoop } from '../src/dispatch-loop.js';
import { loggerOptions } from '../src/logger.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Der Takt des Outbox-Verteilers im Server (ADR 0056 Punkt 2): nach jedem Durchlauf wird der naechste
// erst geplant, wenn der vorige fertig ist; `stop` wartet einen laufenden Durchlauf mit Frist ab und
// plant danach nichts mehr und warnt, wenn es die Frist aufgibt; ein werfender Durchlauf beendet die
// Schleife nicht und landet ohne Personendaten im Log; ein Durchlauf mit gescheiterten Zustellungen warnt
// nur mit Anzahlen, ein fehlerfreier schreibt nichts (kein Rauschen im Sekundentakt). Der Durchlauf
// selbst ist hier ein Testdoppel, die Datenbank bleibt aussen vor.

const INTERVAL_MS = 1_000;
const CLOSE_TIMEOUT_MS = 5_000;

// Erfundene Werte, die nie im Log stehen duerfen: sie stehen fuer Personendaten in einer Fehlermeldung.
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 042';

const QUIET: DispatchPassSummary = { dispatched: 0, errored: 0 };

interface Deferred {
  readonly promise: Promise<DispatchPassSummary>;
  resolve(): void;
}

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<DispatchPassSummary>((done) => {
    resolve = () => done(QUIET);
  });
  return { promise, resolve };
}

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

// Ein Makrotask-Schritt: alle bis dahin faelligen Mikrotasks sind gelaufen. Keine Wartezeit.
function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

// Die geparsten Logzeilen mit dem angegebenen `event`.
function entriesOf(lines: readonly string[], event: string): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) continue;
    if (Reflect.get(parsed, 'event') !== event) continue;
    entries.push(Object.fromEntries(Object.entries(parsed)));
  }
  return entries;
}

function failureEntries(lines: readonly string[]): Record<string, unknown>[] {
  return entriesOf(lines, 'dispatch_pass_failed');
}

// Felder, die pino und der Logaufruf selbst setzen; alles andere waere Nutzlast.
const FRAME_FIELDS = new Set(['level', 'time', 'msg', 'event']);

// Ausser dem Rahmen nur Zahlen: Anzahlen oder Fristen, nie Text aus einem Ereignis oder Fehler.
function onlyNumbersBesidesFrame(entry: Record<string, unknown>): boolean {
  return Object.entries(entry).every(
    ([key, value]) => FRAME_FIELDS.has(key) || typeof value === 'number',
  );
}

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

describe('dispatch loop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plans the first pass one interval after start and runs nothing before', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    expect(ticks.scheduled()).toEqual([]);
    loop.start();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    expect(runPass).not.toHaveBeenCalled();

    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(1);
    // Nach dem Durchlauf ist genau der naechste geplant.
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);

    await loop.stop();
  });

  it('plans the next pass only after the running one has finished', async () => {
    const ticks = manualTicker();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    const firing = ticks.fire();
    await settle();
    expect(runPass).toHaveBeenCalledTimes(1);
    // Waehrend der Durchlauf laeuft, ist kein weiterer geplant.
    expect(ticks.scheduled()).toEqual([]);

    slow.resolve();
    await firing;
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);

    await loop.stop();
  });

  it('with the real timer: a pass longer than the interval is not overlapped by the next', async () => {
    vi.useFakeTimers();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const loop = createDispatchLoop({ intervalMs: INTERVAL_MS, runPass, log: capturedLog().log });

    loop.start();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 5);
    expect(runPass).toHaveBeenCalledTimes(1);

    slow.resolve();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(2);

    const stopping = loop.stop();
    slow.resolve();
    await stopping;
  });

  it('stop cancels the planned pass when none is running', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    await loop.stop();

    expect(ticks.scheduled()).toEqual([]);
    expect(runPass).not.toHaveBeenCalled();
  });

  it('stop waits for the running pass and plans nothing afterwards', async () => {
    const ticks = manualTicker();
    const slow = deferred();
    const runPass = vi.fn(() => slow.promise);
    const { log, lines } = capturedLog();
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
      closeTimeoutMs: CLOSE_TIMEOUT_MS,
    });

    loop.start();
    const firing = ticks.fire();
    await settle();

    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await settle();
    expect(stopped).toBe(false);

    slow.resolve();
    await stopping;
    await firing;
    expect(stopped).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
    expect(runPass).toHaveBeenCalledTimes(1);
    // Rechtzeitig beendet: keine Warnung.
    expect(entriesOf(lines, 'dispatch_stop_timed_out')).toEqual([]);
  });

  it('stop gives up waiting after the close timeout, and a late-finishing pass plans nothing', async () => {
    vi.useFakeTimers();
    const hanging = deferred();
    const runPass = vi.fn(() => hanging.promise);
    const { log, lines } = capturedLog();
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      closeTimeoutMs: CLOSE_TIMEOUT_MS,
    });

    loop.start();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(runPass).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS - 1);
    expect(stopped).toBe(false);
    expect(entriesOf(lines, 'dispatch_stop_timed_out')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(stopped).toBe(true);

    // Das Aufgeben ist sichtbar: eine Warnung, ohne Nutzlast.
    const warnings = entriesOf(lines, 'dispatch_stop_timed_out');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 40 });
    expect(warnings.every(onlyNumbersBesidesFrame)).toBe(true);

    // Der haengende Durchlauf endet doch noch: danach startet keiner mehr.
    hanging.resolve();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 10);
    expect(runPass).toHaveBeenCalledTimes(1);
  });

  it('start after stop does not revive the loop', async () => {
    const ticks = manualTicker();
    const runPass = vi.fn(() => Promise.resolve(QUIET));
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
    });

    loop.start();
    await loop.stop();
    loop.start();

    expect(ticks.scheduled()).toEqual([]);
  });

  it('a pass that throws an AggregateError keeps the loop alive and is logged with counts and codes only', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new AggregateError(
          [
            pgError(`duplicate key for ${FAKE_NAME}`, '23505'),
            new Error(`timeout calling ${FAKE_PHONE}`),
          ],
          `runDispatchPass: tenant pass failed for ${FAKE_NAME}`,
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();

    // Die Schleife lebt weiter: der naechste Durchlauf ist geplant und laeuft.
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: 50, failed_tenants: 2, codes: ['23505'] });

    const all = lines.join('');
    expect(all).not.toContain(FAKE_NAME);
    expect(all).not.toContain(FAKE_PHONE);
    expect(all).not.toContain('duplicate key');
    expect(all).not.toContain('timeout calling');

    await loop.stop();
  });

  it('a pass that throws a plain error keeps the loop alive and logs no message', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(new Error(`scan failed near ${FAKE_NAME}`))
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    const failures = failureEntries(lines);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: 50 });
    expect(lines.join('')).not.toContain(FAKE_NAME);

    await loop.stop();
  });

  it('a pass with failed deliveries warns with counts only', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({ dispatched: 3, errored: 2 })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();

    const warnings = entriesOf(lines, 'dispatch_pass_errored');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 40, dispatched: 3, errored: 2 });
    expect(warnings.every(onlyNumbersBesidesFrame)).toBe(true);
    expect(failureEntries(lines)).toEqual([]);

    await loop.stop();
  });

  it('passes without failed deliveries write nothing to the log', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValue({ dispatched: 4, errored: 0 });
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(2);
    expect(lines).toEqual([]);
  });
});
