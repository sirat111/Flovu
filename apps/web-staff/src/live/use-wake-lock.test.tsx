import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { fakeWakeLock } from './live.test-support';
import { WAKE_LOCK_RETRY_MS, useWakeLock, type WakeLockDevice } from './use-wake-lock';

// Der Bildschirm bleibt an, solange die Hülle steht und der Tab zu sehen ist (ADR 0076).

let visibility: DocumentVisibilityState = 'visible';
async function setVisibility(state: DocumentVisibilityState): Promise<void> {
  visibility = state;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  });
}

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
});

async function setup(device: WakeLockDevice | null | undefined) {
  const hook = renderHook(() => useWakeLock(device), { wrapper: StrictMode });
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

describe('Bildschirm an', () => {
  it('hält genau eine Sperre und gibt sie beim Aushängen frei', async () => {
    const lock = fakeWakeLock();
    const { unmount } = await setup(lock.device);
    expect(lock.held()).toBe(1);
    unmount();
    await Promise.resolve();
    expect(lock.held()).toBe(0);
  });

  it('gibt eine Sperre frei, die erst nach dem Aushängen kommt', async () => {
    const lock = fakeWakeLock();
    const { unmount } = renderHook(() => useWakeLock(lock.device));
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(lock.requests()).toBe(1);
    expect(lock.held()).toBe(0);
  });

  it('fordert nach der Rückkehr in den Tab neu an', async () => {
    const lock = fakeWakeLock();
    await setup(lock.device);
    lock.releaseBySystem();
    await setVisibility('hidden');
    expect(lock.held()).toBe(0);
    await setVisibility('visible');
    expect(lock.held()).toBe(1);
  });

  it('fordert bei verborgenem Tab nichts an', async () => {
    visibility = 'hidden';
    const lock = fakeWakeLock();
    await setup(lock.device);
    expect(lock.requests()).toBe(0);
  });

  it('meldet eine Ablehnung einmal je Hülle', async () => {
    const lock = fakeWakeLock('refused');
    await setup(lock.device);
    await setVisibility('hidden');
    await setVisibility('visible');
    expect(lock.requests()).toBeGreaterThan(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('client.wake_lock_failed', {
      error: expect.objectContaining({ name: 'NotAllowedError' }),
    });
  });

  it('versucht es neu, wenn das System die Sperre bei sichtbarem Tab aufhebt', async () => {
    vi.useFakeTimers();
    try {
      const lock = fakeWakeLock();
      await setup(lock.device);
      lock.releaseBySystem();
      expect(lock.held()).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(WAKE_LOCK_RETRY_MS);
      });
      expect(lock.held()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('meldet ein Gerät ohne diese Möglichkeit einmal, und ohne Live-Meldung nichts', async () => {
    await setup(undefined);
    expect(report).not.toHaveBeenCalled();
    await setup(null);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
