import { describe, expect, it } from 'vitest';
import { CARRIED_QUANTITY_INCREASE_RULE, keepsComboQuantity, mayCarryQuantity } from '@fluvo/core';

// Die eine Stelle, die entscheidet, ob eine uebernommene Position mit dieser Menge durchgeht (ADR 0022).
// Unveraendert und weniger gehen immer; nur das Erhoehen haengt an der Regel.

describe('mayCarryQuantity', () => {
  it.each([
    ['the same quantity', 2, 2],
    ['a smaller quantity', 2, 1],
  ])('%s of an unavailable dish is allowed under every rule', (_label, frozen, requested) => {
    const facts = { frozenQuantity: frozen, requestedQuantity: requested, dishAvailable: false };

    expect(mayCarryQuantity(facts, 'only_while_available')).toBe('allowed');
    expect(mayCarryQuantity(facts, 'always')).toBe('allowed');
  });

  it('more of an available dish is allowed under every rule', () => {
    const facts = { frozenQuantity: 1, requestedQuantity: 3, dishAvailable: true };

    expect(mayCarryQuantity(facts, 'only_while_available')).toBe('allowed');
    expect(mayCarryQuantity(facts, 'always')).toBe('allowed');
  });

  it('more of an unavailable dish depends on the rule', () => {
    const facts = { frozenQuantity: 1, requestedQuantity: 2, dishAvailable: false };

    expect(mayCarryQuantity(facts, 'only_while_available')).toBe('item_unavailable');
    expect(mayCarryQuantity(facts, 'always')).toBe('allowed');
  });

  it('the rule in force is the careful one', () => {
    expect(CARRIED_QUANTITY_INCREASE_RULE).toBe('only_while_available');
  });
});

// Eine Zeile einer Kombi-Gruppe hat Menge 1 und geht nur unveraendert mit ihrer ganzen Gruppe (ADR 0065, Nachtrag
// 2026-11-19), unabhaengig von der Regel oben und vom Gericht.
describe('keepsComboQuantity', () => {
  it('lets a position bound to a combo go with its quantity unchanged', () => {
    expect(keepsComboQuantity({ frozenQuantity: 1, requestedQuantity: 1 })).toBe(true);
  });

  it('never lets its quantity change', () => {
    expect(keepsComboQuantity({ frozenQuantity: 1, requestedQuantity: 2 })).toBe(false);
  });
});
