import { ALLERGEN_LABELS_DE, type Allergen } from '@fluvo/schemas';

// Anzeige-Formate der Website. Geld kommt als Cent vom Server und wird hier nur geschrieben, nie gerechnet.

// Steht bei einem Gericht, für das die Karte keine Allergene führt. Die Karte unterscheidet nicht zwischen „frei von
// Allergenen“ und „nicht gepflegt“ (Q17), deshalb behauptet der Text nichts über das Gericht. Der Wortlaut steht nur
// hier; ändert ihn die Rechtsklärung, ändert er sich auf jeder Seite.
export const NO_ALLERGEN_DATA_TEXT = 'keine Angabe';

const EURO_GROUPS = new Intl.NumberFormat('de-DE', { useGrouping: true });
// Geschütztes Leerzeichen: Betrag und Währung brechen nie auseinander.
const NBSP = '\u00a0';

export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError('cents must be a non-negative whole number');
  }
  const euros = Math.trunc(cents / 100);
  const rest = cents % 100;
  return `${EURO_GROUPS.format(euros)},${String(rest).padStart(2, '0')}${NBSP}€`;
}

export function allergenText(allergens: readonly Allergen[]): string {
  if (allergens.length === 0) return NO_ALLERGEN_DATA_TEXT;
  return allergens.map((allergen) => ALLERGEN_LABELS_DE[allergen]).join(', ');
}
