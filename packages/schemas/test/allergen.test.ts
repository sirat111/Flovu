import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer AllergenSchema (AP-018, Entscheidung Sirat 2026-10-06: feste Liste der 14
// LMIV-Allergene, kein Freitext). Code/Bezeichner Englisch. Rot aus dem richtigen Grund, solange
// `@fluvo/schemas` kein `AllergenSchema` exportiert (Phase 3).
import { AllergenSchema, AllergensSchema } from '@fluvo/schemas';

// Die 14 Allergene nach LMIV / EU-VO 1169/2011 Anhang II (Code-Bezeichner Englisch).
const LMIV_ALLERGENS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const;

describe('AllergenSchema', () => {
  it('is a fixed list of exactly the 14 LMIV allergens', () => {
    expect([...AllergenSchema.options].sort()).toEqual([...LMIV_ALLERGENS].sort());
  });

  it('accepts each of the 14 allergens', () => {
    for (const allergen of LMIV_ALLERGENS) {
      expect(AllergenSchema.safeParse(allergen).success).toBe(true);
    }
  });

  it('rejects free text / an unknown allergen (no free string)', () => {
    for (const value of ['tomato', 'Gluten', 'nüsse', '']) {
      expect(AllergenSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('AllergensSchema (list of an item)', () => {
  it('accepts a list without duplicates', () => {
    expect(AllergensSchema.safeParse(['gluten', 'milk']).success).toBe(true);
    expect(AllergensSchema.safeParse([]).success).toBe(true);
  });

  it('rejects a list with duplicate allergens', () => {
    expect(AllergensSchema.safeParse(['gluten', 'gluten']).success).toBe(false);
  });
});
