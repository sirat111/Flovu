import { AllergenSchema, type Allergen, type TaxRate } from '@fluvo/schemas';

// Allergene und Steuersatz in der Sprache der Seite, an einer Stelle für Liste, Blatt, Warnung und neuen Artikel. Die
// Allergene heißen wie die Gruppen in LMIV Anhang II (Kurzform), in dessen Reihenfolge.

const ALLERGEN_LABELS: Readonly<Record<Allergen, string>> = {
  gluten: 'Glutenhaltiges Getreide',
  crustaceans: 'Krebstiere',
  eggs: 'Eier',
  fish: 'Fische',
  peanuts: 'Erdnüsse',
  soybeans: 'Sojabohnen',
  milk: 'Milch',
  nuts: 'Schalenfrüchte',
  celery: 'Sellerie',
  mustard: 'Senf',
  sesame: 'Sesamsamen',
  sulphites: 'Schwefeldioxid und Sulfite',
  lupin: 'Lupinen',
  molluscs: 'Weichtiere',
};

export const ALLERGENS: readonly { readonly id: Allergen; readonly label: string }[] =
  AllergenSchema.options.map((id) => ({ id, label: ALLERGEN_LABELS[id] }));

export const TAX_RATES: readonly { readonly id: TaxRate; readonly label: string }[] = [
  { id: 'reduced', label: '7 %' },
  { id: 'standard', label: '19 %' },
];

export const WITHOUT_ALLERGENS = 'Ohne Allergen-Angabe';

function taxLabel(rate: TaxRate): string {
  return TAX_RATES.find((r) => r.id === rate)?.label ?? rate;
}

// Reihenfolge egal: Umsortieren ist keine Änderung.
export function sameAllergens(a: readonly Allergen[], b: readonly Allergen[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

export function inListOrder(allergens: readonly Allergen[]): Allergen[] {
  const chosen = new Set(allergens);
  return AllergenSchema.options.filter((id) => chosen.has(id));
}

export function toggleAllergen(allergens: readonly Allergen[], id: Allergen): Allergen[] {
  return allergens.includes(id)
    ? allergens.filter((a) => a !== id)
    : inListOrder([...allergens, id]);
}

export interface LegalStand {
  readonly allergens: readonly Allergen[];
  readonly tax: TaxRate;
}

// Was die Warnung nennt: nur echte Änderungen gegenüber dem gespeicherten Stand.
export function legalChangeLines(before: LegalStand, after: LegalStand): string[] {
  const lines: string[] = [];
  const label = (ids: readonly Allergen[]) =>
    inListOrder(ids)
      .map((id) => ALLERGEN_LABELS[id])
      .join(', ');
  const added = after.allergens.filter((a) => !before.allergens.includes(a));
  const removed = before.allergens.filter((a) => !after.allergens.includes(a));
  if (added.length > 0) lines.push(`Allergene ergänzt: ${label(added)}`);
  if (removed.length > 0) lines.push(`Allergene entfernt: ${label(removed)}`);
  if (after.tax !== before.tax) {
    lines.push(`Steuersatz ${taxLabel(before.tax)} auf ${taxLabel(after.tax)}`);
  }
  return lines;
}
