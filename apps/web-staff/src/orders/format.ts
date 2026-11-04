import type { Channel, OrderListAddress, OrderType } from '@fluvo/schemas';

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
};

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

export function formatCents(cents: number): string {
  return EURO.format(cents / 100);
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

// Adresszeile der Liste: Straße, Hausnummer und — falls vorhanden — Ortsteil. Die PLZ nennt nur das
// Detail, wenn es keinen Ortsteil gibt.
export function formatListAddress(address: OrderListAddress): string {
  const street = `${address.street} ${address.house_number}`;
  return address.city_district === null ? street : `${street}, ${address.city_district}`;
}
