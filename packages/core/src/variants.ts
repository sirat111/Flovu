import type { Cents } from '@fluvo/schemas';

// Reine Standardvariante-Invariante (AP-018, architect-Entscheidung 1, FA-12 Runde 55). Jeder Artikel
// hat mindestens eine Variante; ein Artikel OHNE Groesse bekommt GENAU EINE Standardvariante mit dem
// einen Preis. Der Preis kommt immer aus der Variante — es gibt keinen Artikel-Grundpreis. Ohne jeden
// Preis entsteht keine Variante (das „ohne Preis kein Datensatz" entscheidet dann der Kern-Befehl).
// Keine DB, keine Seiteneffekte.

export interface VariantDraft {
  readonly name: string;
  readonly price_cents: Cents;
}

export interface ResolveVariantsInput {
  readonly variants: readonly VariantDraft[];
  readonly defaultPriceCents: Cents | null;
}

// Interner Name der Standardvariante (Anzeige ohne Groessennamen regelt K10/die Oberflaeche).
const STANDARD_VARIANT_NAME = 'Standard';

export function resolveItemVariants(input: ResolveVariantsInput): readonly VariantDraft[] {
  if (input.variants.length > 0) {
    return input.variants.map((v) => ({ name: v.name, price_cents: v.price_cents }));
  }
  if (input.defaultPriceCents === null) return [];
  return [{ name: STANDARD_VARIANT_NAME, price_cents: input.defaultPriceCents }];
}
