import type { PriceListModule, PriceListVersion } from '@fluvo/schemas/operator-price-list';

// Wortlaut und Anzeige der Preisliste. Beträge und Satz kommen als ganze Hundertstel und werden auf den Ziffern
// umgerechnet, nie mit Gleitkomma.

export const FAILED = 'Die Preisliste ist gerade nicht verfügbar.';
export const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';

export const MODULE_NAMES: Readonly<Record<PriceListModule, string>> = {
  base: 'Basis',
  kitchen: 'Küchenmanager',
  kitchen_station: 'Weitere Küchenstation',
  driver: 'Fahrermanager',
  website: 'Website',
  phone_ai: 'KI-Telefon',
  whatsapp: 'WhatsApp',
};

function splitHundredths(value: number): { readonly whole: string; readonly fraction: string } {
  const rest = value % 100;
  return { whole: String((value - rest) / 100), fraction: String(rest).padStart(2, '0') };
}

// Mit Tausenderpunkten; das geschützte Leerzeichen hält Zahl und Zeichen in einer Zeile.
function withUnit(value: number, unit: string): string {
  const { whole, fraction } = splitHundredths(value);
  return `${whole.replace(/\B(?=(?:\d{3})+$)/g, '.')},${fraction}\u00a0${unit}`;
}

export function formatCents(cents: number): string {
  return withUnit(cents, '€');
}

export function formatRate(basisPoints: number): string {
  return withUnit(basisPoints, '%');
}

// Für ein Eingabefeld: ohne Zeichen und Tausenderpunkte, damit sich der Text leicht ändern lässt.
export function inputText(hundredths: number): string {
  const { whole, fraction } = splitHundredths(hundredths);
  return `${whole},${fraction}`;
}

// `YYYY-MM-DD` ist ein Kalendertag ohne Zeitzone; über `Date` könnte er um einen Tag verrutschen.
export function formatDay(day: string): string {
  return day.split('-').reverse().join('.');
}

const MOMENT = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatMoment(moment: string): string {
  return MOMENT.format(new Date(moment));
}

// Zustand einer Fassung, wie der Server ihn nennt.
export function statusWord({
  status,
  valid_from,
}: Pick<PriceListVersion, 'status' | 'valid_from'>): string {
  switch (status) {
    case 'current':
      return 'gültig';
    case 'upcoming':
      return `ab ${formatDay(valid_from)}`;
    case 'superseded':
      return 'ersetzt';
    case 'past':
      return 'abgelöst';
  }
}
