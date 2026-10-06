import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer die reine Standardvariante-Invariante (AP-018, architect-Entscheidung 1,
// FA-12 Runde 55). Jeder Artikel hat mindestens eine Variante; ein Artikel OHNE Groesse bekommt
// GENAU EINE Standardvariante mit dem einen Preis. Der Preis kommt immer aus der Variante — es gibt
// keinen Artikel-Grundpreis. Ohne jeden Preis entsteht keine Variante (das „ohne Preis kein
// Datensatz" entscheidet dann der Kern-Befehl). Rot aus dem richtigen Grund, solange `@fluvo/core`
// `resolveItemVariants` noch nicht exportiert (Phase 3).
import { resolveItemVariants } from '@fluvo/core';

// Erwartete Form einer aufgeloesten Variante (nur fuer die Lambda-Annotation im Test; die maßgebliche
// Definition entsteht in Phase 3 in `@fluvo/schemas`/`@fluvo/core`).
interface ResolvedVariant {
  readonly name: string;
  readonly price_cents: number;
}

describe('resolveItemVariants', () => {
  it('creates exactly one standard variant for a sizeless item (price from default)', () => {
    const variants = resolveItemVariants({ variants: [], defaultPriceCents: 500 });
    expect(variants).toHaveLength(1);
    expect(variants[0]?.price_cents).toBe(500);
  });

  it('keeps the given sizes unchanged when variants are provided', () => {
    const variants = resolveItemVariants({
      variants: [
        { name: 'klein', price_cents: 790 },
        { name: 'groß', price_cents: 990 },
      ],
      defaultPriceCents: null,
    });
    const list: readonly ResolvedVariant[] = variants;
    expect(list).toHaveLength(2);
    expect(list.map((v: ResolvedVariant) => v.name)).toEqual(['klein', 'groß']);
    expect(list.map((v: ResolvedVariant) => v.price_cents)).toEqual([790, 990]);
  });

  it('yields no variant when there is neither a size nor a default price', () => {
    const variants = resolveItemVariants({ variants: [], defaultPriceCents: null });
    expect(variants).toHaveLength(0);
  });
});
