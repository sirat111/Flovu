import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer die reine Standardvariante-Invariante (FA-12, ADR 0054). Jeder Artikel hat mindestens einen
// Preis; ein Artikel OHNE Groessen bekommt GENAU EINE Standardvariante ohne Groesse mit dem einen Preis, sonst je Groesse
// der Kategorie einen. Es gibt keinen Artikel-Grundpreis. Ohne jeden Preis entsteht keine Variante (das „ohne Preis
// kein Datensatz" entscheidet dann der Kern-Befehl).
import { resolveItemVariants } from '@fluvo/core';

const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';

describe('resolveItemVariants', () => {
  it('creates exactly one standard variant without size for a sizeless item', () => {
    expect(resolveItemVariants({ prices: [], defaultPriceCents: 500 })).toEqual([
      { size_id: null, price_cents: 500 },
    ]);
  });

  it('keeps one price per given size of the category, in the given order', () => {
    expect(
      resolveItemVariants({
        prices: [
          { size_id: SMALL, price_cents: 790 },
          { size_id: LARGE, price_cents: 990 },
        ],
        defaultPriceCents: null,
      }),
    ).toEqual([
      { size_id: SMALL, price_cents: 790 },
      { size_id: LARGE, price_cents: 990 },
    ]);
  });

  it('yields no variant when there is neither a size price nor a default price', () => {
    expect(resolveItemVariants({ prices: [], defaultPriceCents: null })).toHaveLength(0);
  });
});
