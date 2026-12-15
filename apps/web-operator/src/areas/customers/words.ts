import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';

// Wortlaut der ruhigen Zustände eines Kunden, gleich in Liste und Kundenseite: immer als Wort, nie nur als Farbe.
export const NAME_CLEARED = 'Name geleert';
export const ENTRY_INCOMPLETE = 'Eintrag unvollständig';
export const DATE_UNKNOWN = 'unbekannt';

// Datum in deutscher Schreibweise und deutscher Zeit; der Server liefert den Zeitpunkt in UTC.
const DAY = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function customerSince(customer: OperatorCustomer): string {
  return customer.entry === 'complete' ? DAY.format(new Date(customer.created_at)) : DATE_UNKNOWN;
}
