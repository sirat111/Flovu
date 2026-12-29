import type { Cents, Channel, OfferSnapshot, OrderListAddress, OrderType } from '@fluvo/schemas';

// Reine Anzeige-Helfer der Übersicht. Sie formatieren nur, was der Server liefert — keine Rechnung,
// keine Entscheidung (Regel 5). Die Zuordnungen sind `Record` über die Schema-Unions: kommt eine
// Bestellart oder ein Kanal dazu, meldet der Typprüfer die fehlende Beschriftung.

export const ORDER_TYPE_LABEL: Readonly<Record<OrderType, string>> = {
  delivery: 'Lieferung',
  pickup: 'Abholung',
  takeaway: 'Mitnehmen',
};

export const CHANNEL_LABEL: Readonly<Record<Channel, string>> = {
  voice: 'KI',
  manual: 'Von Hand',
  website: 'Website',
};

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

export function formatCents(cents: number): string {
  return EURO.format(cents / 100);
}

// Tagespreis an einer Position (ADR 0065 Punkt 4): Angebotspreis und Kartenpreis, beide je Stück, wie der Server sie
// nennt. Eine Ersparnis steht bewusst nicht da: Sie wäre eine Rechnung der App.
export function offerLineText(offer: OfferSnapshot, unitPriceCents: Cents): string {
  return `Angebot ${offer.name} · je ${formatCents(unitPriceCents)} statt ${formatCents(offer.list_price_cents)}`;
}

// Uhrzeit eines UTC-Zeitpunkts in der Zeitzone des Restaurants, nicht der des Geräts.
export function formatClock(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(new Date(iso));
}

const DAY_FORMAT = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
  timeZone: 'UTC',
});

// Geschäftstag ist ein reines Kalenderdatum ('YYYY-MM-DD'). Aus den Teilen als UTC-Mitternacht gebaut
// und in UTC formatiert, damit er in keiner Zeitzone auf den Vortag rutscht.
export function formatBusinessDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return day;
  const [, year, month, date] = match;
  return DAY_FORMAT.format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(date))));
}

// Fälligkeit vom Server in Worten, in der Zeitzone des Restaurants.
export function formatDue(dueAt: string, timezone: string): string {
  return `bis ${formatClock(dueAt, timezone)}`;
}

// Straße und Hausnummer, so weit vorhanden; beide dürfen fehlen. Leer, wenn beide fehlen.
export function formatStreetLine(
  address: Pick<OrderListAddress, 'street' | 'house_number'>,
): string {
  return [address.street, address.house_number].filter((part) => part !== null).join(' ');
}

// Straße, Hausnummer und Ortsteil in einer Zeile, wie der Server sie hält; `null` ohne jede Angabe. Nur zum Lesen,
// nie in einer Ansage (Regel 8).
export function formatAddressLine(
  address: Pick<OrderListAddress, 'street' | 'house_number' | 'city_district'> | null,
): string | null {
  if (address === null) return null;
  const parts = [formatStreetLine(address), address.city_district ?? ''].filter((p) => p !== '');
  return parts.length === 0 ? null : parts.join(', ');
}

export const NO_ADDRESS_TEXT = 'ohne Adresse';

// Was der Server an Straße, Hausnummer oder Stockwerk ablehnt, ist fast immer ein eingefügtes unsichtbares
// Zeichen: Die Länge begrenzt schon das Feld, Leeres geht gar nicht erst hinaus. Sehen kann man es nicht,
// also nennt der Satz den Ausweg.
export const INVISIBLE_CHAR_TEXT =
  'So nicht möglich, vermutlich ein unsichtbares Zeichen. Feld leeren und neu tippen.';

// Adresszeile der Liste: Straße und Hausnummer, so weit vorhanden, und — falls vorhanden — Ortsteil.
// `null`, wenn nichts davon da ist. Die PLZ nennt nur das Detail, wenn es keinen Ortsteil gibt.
export function listAddressLine(address: OrderListAddress): string | null {
  const parts = [formatStreetLine(address), address.city_district ?? ''].filter(
    (part) => part !== '',
  );
  return parts.length === 0 ? null : parts.join(', ');
}

export function formatListAddress(address: OrderListAddress): string {
  return listAddressLine(address) ?? NO_ADDRESS_TEXT;
}
