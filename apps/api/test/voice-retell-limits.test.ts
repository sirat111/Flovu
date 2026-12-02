import { RETELL_FUNCTION_TIMEOUT_MS } from '@fluvo/module-voice';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
