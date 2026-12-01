import { MAX_SPOKEN_LENGTH } from '@fluvo/schemas';

// Gemeinsame Bausteine der Sprechtexte: Betraege und Zeiten im deutschen Format, Aufzaehlungen mit „oder" und die
// Laengengrenze einer Antwort.

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

// Nur Darstellung; der Betrag kommt unveraendert aus dem Ergebnis des Kerns.
export function euro(cents: number): string {
  return EURO.format(cents / 100);
}

// Eine Uhrzeit des Restaurants („22:00" oder „22:00:00") ohne Sekunden.
export function clock(timeOfDay: string): string {
  return timeOfDay.slice(0, 5);
}

// Ein Zeitpunkt in UTC als Wochentag und Uhrzeit in der Zeitzone des Restaurants.
export function weekdayAndTime(iso: string, timezone: string): string {
  const at = new Date(iso);
  const weekday = new Intl.DateTimeFormat('de-DE', { timeZone: timezone, weekday: 'long' }).format(
    at,
  );
  const time = new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  return `${weekday} um ${time} Uhr`;
}

export function either(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} oder ${names[names.length - 1] ?? ''}`;
}

// Der erste Satz, der in eine Antwort passt: Lange Namen der Karte koennen den ausfuehrlichen sprengen, dann sagt
// die KI den kuerzeren.
export function fitting(...sentences: readonly [string, ...string[]]): string {
  const fit = sentences.find((sentence) => sentence.length <= MAX_SPOKEN_LENGTH);
  return fit ?? sentences[sentences.length - 1] ?? sentences[0];
}
