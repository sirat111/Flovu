import { DISPATCH_MAX_ATTEMPTS, DISPATCH_RETRY_DELAY_MS } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Fehlergrenze und Abstand des Verteilers (ADR 0056 Punkt 8) sind Teil der Kern-Schnittstelle: Server,
// Vorfuehrung und Tests rechnen mit denselben Werten statt eigener Kopien. Festgelegt sind 5 Versuche
// im festen Abstand von 10 s, danach `failed`.

describe('dispatch retry limits', () => {
  it('gives up after five attempts', () => {
    expect(DISPATCH_MAX_ATTEMPTS).toBe(5);
  });

  it('retries ten seconds after a failed attempt', () => {
    expect(DISPATCH_RETRY_DELAY_MS).toBe(10_000);
  });
});
