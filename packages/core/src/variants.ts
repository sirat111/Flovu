import { SINGLE_PRICE_VARIANT_NAME, type Cents } from '@fluvo/schemas';

// Jeder Artikel hat mindestens einen Preis (ADR 0054): je Groesse der Kategorie einen, oder als Artikel ohne Groessen
// genau eine Standardvariante ohne Groesse. So kommt der Preis immer aus der Variante und es gibt keinen zweiten Ort fuer
// einen Artikel-Grundpreis (FA-12). Ohne jeden Preis entsteht keine Variante; was daraus folgt, entscheidet der
// Kern-Befehl.

export interface VariantDraft {
  // `null`: Einheitspreis ohne Groesse.
  readonly size_id: string | null;
  readonly price_cents: Cents;
}

export interface ResolveVariantsInput {
  readonly prices: readonly { readonly size_id: string; readonly price_cents: Cents }[];
  readonly defaultPriceCents: Cents | null;
}

// Interner Name der Standardvariante; die Anzeige ohne Groessennamen regelt die Oberflaeche.
export const STANDARD_VARIANT_NAME = SINGLE_PRICE_VARIANT_NAME;

export function resolveItemVariants(input: ResolveVariantsInput): readonly VariantDraft[] {
  if (input.prices.length > 0) {
    return input.prices.map((p) => ({ size_id: p.size_id, price_cents: p.price_cents }));
  }
  if (input.defaultPriceCents === null) return [];
  return [{ size_id: null, price_cents: input.defaultPriceCents }];
}
