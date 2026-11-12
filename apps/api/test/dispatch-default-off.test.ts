import { listTenantsWithPendingDispatch } from '@fluvo/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';

// Ohne `dispatch`-Option laeuft im Server kein Verteiler-Takt: die vielen inject()-Tests sollen keine
// Hintergrund-Schleife mitziehen (ADR 0056 Punkt 2). Ohne Option gibt es nichts hereinzureichen; beobachtet
// wird deshalb der Rundblick ueber die Tenants mit offener Arbeit, den jeder Durchlauf als Erstes stellt.
// Er ist hier durch ein Testdoppel ersetzt, das nie die Datenbank erreicht. Die Uhr ist eine Testuhr: die
// Zeit laeuft vor, ohne dass jemand wartet. Der Gegenversuch mit eingeschaltetem Takt zeigt, dass die
// Beobachtung einen laufenden Takt tatsaechlich sieht.

vi.mock('@fluvo/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluvo/db')>();
  return {
    ...original,
    listTenantsWithPendingDispatch: vi.fn(() => Promise.resolve([])),
  };
});

const INTERVAL_MS = 1_000;
const LONG_ENOUGH_MS = 5_000;

describe('dispatch timer default', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.mocked(listTenantsWithPendingDispatch).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('without the option no pass ever looks for open work', async () => {
    const app = buildApp();
    try {
      await app.ready();
      await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);
      expect(listTenantsWithPendingDispatch).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('with the option the first pass looks for open work one interval after ready', async () => {
    const app = buildApp({ dispatch: { intervalMs: INTERVAL_MS } });
    try {
      await app.ready();
      await vi.advanceTimersByTimeAsync(INTERVAL_MS - 1);
      expect(listTenantsWithPendingDispatch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(listTenantsWithPendingDispatch).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
