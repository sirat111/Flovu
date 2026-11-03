import * as core from '@fluvo/core';
import { MAX_ORDER_POSITIONS, MAX_ORDER_TOTAL_CENTS, MAX_UNIT_PRICE_CENTS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Obergrenzen einer Bestellung haben genau eine Quelle: `@fluvo/schemas`, neben der Grenze der
// Positionen. Kern, Leseformen und Oberflaeche lesen sie von dort; der Kern reicht sie nicht weiter,
// damit es keine zweite Quelle gibt.

describe('order limits — one source', () => {
  it('come from the schemas next to the position limit', () => {
    expect(MAX_ORDER_POSITIONS).toBe(50);
    expect(MAX_UNIT_PRICE_CENTS).toBe(100_000);
    expect(MAX_ORDER_TOTAL_CENTS).toBe(1_000_000);
  });

  it('are not exported by the core', () => {
    expect(Object.keys(core)).not.toContain('MAX_UNIT_PRICE_CENTS');
    expect(Object.keys(core)).not.toContain('MAX_ORDER_TOTAL_CENTS');
  });
});
