import { SINGLE_PRICE_VARIANT_NAME, type OrderingMenuVariant } from '@fluvo/schemas';
import { formatCents } from '../orders/format';

// Darstellung der Größen eines Gerichts, an einer Stelle für Liste, Blatt und Abgenommenes.

// Interner Name der einzigen Größe eines Gerichts ohne Größen (Kern, `resolveItemVariants`).
export const STANDARD_VARIANT_NAME = SINGLE_PRICE_VARIANT_NAME;

export const AMOUNT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
// Ablehnung des Servers (`price_missing`); vor dem Senden sagt das Feld selbst, was fehlt.
export const PRICE_MISSING = 'Artikel konnte nicht angelegt werden, weil der Preis fehlt.';
export const PRICE_NEEDED = 'Bitte einen Preis eingeben.';
export const BUSY_WHY = 'Wird gerade gespeichert.';
// Gilt ab dem Speichern; ein laufendes KI-Gespräch rechnet mit dem Stand vom Gesprächsbeginn.
export const NEXT_CALL = 'Gilt ab dem nächsten Anruf.';

type Size = Pick<OrderingMenuVariant, 'name' | 'price_cents'>;

export function hasNoSizes(variants: readonly Size[]): boolean {
  return variants.length === 1 && variants[0]?.name === STANDARD_VARIANT_NAME;
}

export function pricesText(variants: readonly Size[]): string {
  const only = variants[0];
  if (only !== undefined && hasNoSizes(variants)) return formatCents(only.price_cents);
  return variants.map((v) => `${v.name} ${formatCents(v.price_cents)}`).join(' · ');
}

// „A“, „A und B“, „A, B und C“.
export function listText(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} und ${parts.at(-1) ?? ''}`;
}

// Beschriftung des Preisfelds einer Größe: „Klein in €“, ohne Größen „Preis in €“.
export function priceLabel(name: string, single: boolean): string {
  if (single) return 'Preis in €';
  return `${name.charAt(0).toLocaleUpperCase('de-DE')}${name.slice(1)} in €`;
}
