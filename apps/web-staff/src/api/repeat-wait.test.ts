import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_REPEATS, MAX_WAIT_SECONDS, defaultWait } from './repeat-wait';

// Warten vor der Wiederholung eines Auftrags mit demselben Idempotenz-Schlüssel, gemeinsam für alle Seiten.

afterEach(() => {
  vi.useRealTimers();
});

describe('repeat-wait', () => {
  it('begrenzt Wiederholungen und Wartezeit je Versuch', () => {
    expect(MAX_REPEATS).toBe(3);
    expect(MAX_WAIT_SECONDS).toBe(5);
  });

  it('endet nach der genannten Zeit und räumt den Zeitgeber ab', async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    const waited = defaultWait(1000, new AbortController().signal).then(done);

    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await waited;

    expect(done).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('endet sofort, wenn schon abgebrochen ist, ohne Zeitgeber', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();

    await defaultWait(5000, controller.signal);

    expect(vi.getTimerCount()).toBe(0);
  });
});
