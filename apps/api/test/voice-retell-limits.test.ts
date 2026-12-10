import { RETELL_FUNCTION_TIMEOUT_MS } from '@fluvo/module-voice';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKeyedCountingGate } from '../src/routes/voice-retell-common.js';
import {
  DEFAULT_VOICE_FUNCTION_DEADLINE_MS,
  sleepUntilAborted,
} from '../src/routes/voice-retell.js';

// Grenzen der Eingaenge von Retell, ohne Datenbank.

describe('the hard deadline of a function call', () => {
  // Die Frist muss ablaufen, bevor Retell selbst aufgibt: Nur dann hoert die KI noch „an einen Menschen uebergeben“
  // statt eines Abbruchs ohne Antwort. Zwischen beiden liegt der Weg der Antwort zurueck zu Retell.
  it('ends with room to spare before the timeout set at Retell', () => {
    expect(DEFAULT_VOICE_FUNCTION_DEADLINE_MS).toBeGreaterThan(0);
    expect(DEFAULT_VOICE_FUNCTION_DEADLINE_MS + 1_000).toBeLessThanOrEqual(
      RETELL_FUNCTION_TIMEOUT_MS,
    );
  });
});

describe('the timer of the deadline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is cleared when the answer came first', () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    void sleepUntilAborted(60_000, stop.signal);
    expect(vi.getTimerCount()).toBe(1);
    stop.abort();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not keep the process alive on its own', () => {
    const created = vi.spyOn(globalThis, 'setTimeout');
    const stop = new AbortController();
    void sleepUntilAborted(60_000, stop.signal);
    const timer: unknown = created.mock.results[0]?.value;
    const hasRef: unknown =
      typeof timer === 'object' && timer !== null ? Reflect.get(timer, 'hasRef') : undefined;
    expect(typeof hasRef === 'function' ? Reflect.apply(hasRef, timer, []) : 'no timer').toBe(
      false,
    );
    stop.abort();
    created.mockRestore();
  });

  it('resolves when the deadline has passed', async () => {
    vi.useFakeTimers();
    const done = sleepUntilAborted(1_000, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(done).resolves.toBeUndefined();
  });
});

// Ein Tor je Restaurant, begrenzt auf `maxKeys` Schluessel: Darueber faellt der am laengsten nicht getroffene heraus und
// mit ihm nur seine Zahl der unterdrueckten. Uhr hereingereicht.
describe('the throttle gate per restaurant', () => {
  const WINDOW_MS = 60_000;
  const T0 = new Date('2026-12-09T10:00:00.000Z');
  const at = (ms: number): Date => new Date(T0.getTime() + ms);

  it('lets a new key through and reports 0 suppressed', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-b', T0)).toBe(0);
  });

  it('drops the oldest key beyond maxKeys: it starts again with 0 suppressed', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-a', at(1))).toBeUndefined();
    expect(gate.pass('tenant-b', at(2))).toBe(0);
    expect(gate.pass('tenant-c', at(3))).toBe(0);

    // Noch im Fenster, aber herausgefallen: ein frisches Tor, die unterdrueckte Zahl ist weg.
    expect(gate.pass('tenant-a', at(4))).toBe(0);
  });

  it('keeps a key that was hit last, with its count', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-b', at(1))).toBe(0);
    expect(gate.pass('tenant-a', at(2))).toBeUndefined();
    expect(gate.pass('tenant-c', at(3))).toBe(0);

    expect(gate.pass('tenant-a', at(4))).toBeUndefined();
    // Herausgefallen ist der am laengsten nicht getroffene: Noch in seinem Fenster geht er wieder durch.
    expect(gate.pass('tenant-b', at(5))).toBe(0);
    expect(gate.pass('tenant-a', at(WINDOW_MS + 5))).toBe(2);
  });
});
