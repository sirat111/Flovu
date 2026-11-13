import type { CustomerField } from './order-draft';

// Pfade, die der Server in einer Ablehnung nennt: die Seite leitet daraus den Text am Feld und das
// Fokusziel ab.

// Feldpfade des Servers, die ein Kundenfeld meinen. `Map` statt Objekt: ein Pfad wie `constructor` darf
// nie auf etwas Geerbtes treffen.
export const FIELD_OF_PATH: ReadonlyMap<string, CustomerField> = new Map<string, CustomerField>([
  ['contact_name', 'name'],
  ['contact_phone', 'phone'],
  ['note', 'note'],
]);

// Position (1-basiert) aus einem Pfad wie `items.2.quantity`.
export function positionOfPath(path: string): number | null {
  const index = /^items\.(\d+)(\.|$)/.exec(path)?.[1];
  return index === undefined ? null : Number(index);
}
