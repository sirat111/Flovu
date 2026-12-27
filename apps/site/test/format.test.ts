import { describe, expect, it } from 'vitest';
import { ALLERGEN_LABELS_DE } from '@fluvo/schemas';
import { allergenText, formatCents, NO_ALLERGEN_DATA_TEXT } from '../src/lib/format.js';

// Geld kommt als Cent vom Server und wird hier nur zur Anzeige geschrieben, nie gerechnet. Das Leerzeichen vor dem
// Euro-Zeichen ist geschützt, damit der Betrag nie umbricht.
const NBSP = '\u00a0';

describe('formatCents', () => {
  it('writes cents as German euro amount with two decimals', () => {
    expect(formatCents(750)).toBe(`7,50${NBSP}€`);
    expect(formatCents(5)).toBe(`0,05${NBSP}€`);
    expect(formatCents(0)).toBe(`0,00${NBSP}€`);
    expect(formatCents(1000)).toBe(`10,00${NBSP}€`);
  });

  it('groups thousands with a dot', () => {
    expect(formatCents(123456)).toBe(`1.234,56${NBSP}€`);
  });

  it('refuses anything that is not a non-negative whole number of cents', () => {
    expect(() => formatCents(7.5)).toThrow();
    expect(() => formatCents(-1)).toThrow();
    expect(() => formatCents(Number.NaN)).toThrow();
  });
});

describe('allergenText', () => {
  it('spells out every allergen with its German label, in the given order', () => {
    expect(allergenText(['milk', 'gluten'])).toBe(
      `${ALLERGEN_LABELS_DE.milk}, ${ALLERGEN_LABELS_DE.gluten}`,
    );
  });

  it('shows the one fixed wording when nothing is recorded, never a claim of "no allergens"', () => {
    expect(allergenText([])).toBe(NO_ALLERGEN_DATA_TEXT);
    expect(NO_ALLERGEN_DATA_TEXT.trim()).not.toBe('');
    expect(NO_ALLERGEN_DATA_TEXT.toLowerCase()).not.toContain('keine allergene');
    expect(NO_ALLERGEN_DATA_TEXT.toLowerCase()).not.toContain('allergenfrei');
  });
});
