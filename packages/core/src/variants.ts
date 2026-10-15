import type { Cents } from '@fluvo/schemas';

// Jeder Artikel hat mindestens eine Variante, ein Artikel ohne Groesse genau eine Standardvariante. So
// kommt der Preis immer aus der Variante und es gibt keinen zweiten Ort fuer einen Artikel-Grundpreis
// (FA-12). Ohne jeden Preis entsteht keine Variante; was daraus folgt, entscheidet der Kern-Befehl.

export interface VariantDraft {
  readonly name: string;
  readonly price_cents: Cents;
}

export interface ResolveVariantsInput {
  readonly variants: readonly VariantDraft[];
  readonly defaultPriceCents: Cents | null;
}

// Interner Name; die Anzeige ohne Groessennamen regelt die Oberflaeche.
const STANDARD_VARIANT_NAME = 'Standard';

export function resolveItemVariants(input: ResolveVariantsInput): readonly VariantDraft[] {
  if (input.variants.length > 0) {
    return input.variants.map((v) => ({ name: v.name, price_cents: v.price_cents }));
  }
  if (input.defaultPriceCents === null) return [];
  return [{ name: STANDARD_VARIANT_NAME, price_cents: input.defaultPriceCents }];
}
