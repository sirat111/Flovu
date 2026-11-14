import {
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_RETRY_BASE_DELAY_MS,
  DISPATCH_RETRY_MAX_DELAY_MS,
  dispatchRetryDelayMs,
} from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Fehlergrenze und Wartezeit des Verteilers (ADR 0056 Punkt 8) sind Teil der Kern-Schnittstelle: Server,
// Vorfuehrung und Tests rechnen mit denselben Werten statt eigener Kopien. Festgelegt sind 5 Versuche;
// die Wartezeit nach dem n-ten Fehlschlag verdoppelt sich ab 10 s und ist bei 5 Minuten gedeckelt.

describe('dispatch retry limits', () => {
  it('gives up after five attempts', () => {
    expect(DISPATCH_MAX_ATTEMPTS).toBe(5);
  });

  it('starts at ten seconds and is capped at five minutes', () => {
    expect(DISPATCH_RETRY_BASE_DELAY_MS).toBe(10_000);
    expect(DISPATCH_RETRY_MAX_DELAY_MS).toBe(300_000);
  });

  it('doubles the wait after each failed attempt', () => {
    expect([1, 2, 3, 4].map(dispatchRetryDelayMs)).toEqual([10_000, 20_000, 40_000, 80_000]);
  });

  it('rises strictly until it reaches the cap, then stays there', () => {
    let previous = 0;
    let n = 1;
    // Die Obergrenze der Schleife haelt eine nie steigende Folge auf, statt endlos zu laufen.
    for (; n <= 64 && dispatchRetryDelayMs(n) < DISPATCH_RETRY_MAX_DELAY_MS; n += 1) {
      expect(dispatchRetryDelayMs(n)).toBeGreaterThan(previous);
      previous = dispatchRetryDelayMs(n);
    }
    expect(dispatchRetryDelayMs(n)).toBe(DISPATCH_RETRY_MAX_DELAY_MS);
    expect(dispatchRetryDelayMs(n + 1)).toBe(DISPATCH_RETRY_MAX_DELAY_MS);
  });

  it('never exceeds the cap, even far beyond the attempt limit', () => {
    for (let n = 1; n <= 50; n += 1) {
      const delay = dispatchRetryDelayMs(n);
      expect(Number.isSafeInteger(delay)).toBe(true);
      expect(delay).toBeGreaterThan(0);
      expect(delay).toBeLessThanOrEqual(DISPATCH_RETRY_MAX_DELAY_MS);
    }
    expect(dispatchRetryDelayMs(50)).toBe(DISPATCH_RETRY_MAX_DELAY_MS);
  });
});
