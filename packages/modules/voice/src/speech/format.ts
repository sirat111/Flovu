import { businessDateFor } from '@fluvo/core';
import { MAX_SPOKEN_LENGTH } from '@fluvo/schemas';

// Gemeinsame Bausteine der Sprechtexte: Betraege und Zeiten im deutschen Format, Aufzaehlungen mit „oder" und die
// Laengengrenze einer Antwort.

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

// Nur Darstellung; der Betrag kommt unveraendert aus dem Ergebnis des Kerns.
export function euro(cents: number): string {
  return EURO.format(cents / 100);
}

// Statt „0,00 € Liefergebühr“, was die KI als „null Euro“ vorliest.
export const FREE_DELIVERY = 'Die Lieferung ist kostenlos.';

// „99901“ als „9 9 9 0 1“: Sonst liest die KI eine Zahl vor, die der Gast nicht mit seiner Postleitzahl vergleichen kann.
export function digitByDigit(code: string): string {
  return [...code.replace(/\s+/gu, '')].join(' ');
}

// Eine Uhrzeit des Restaurants („22:00" oder „22:00:00") ohne Sekunden.
export function clock(timeOfDay: string): string {
  return timeOfDay.slice(0, 5);
}

const MS_PER_DAY = 86_400_000;

// Ein kommender Zeitpunkt in UTC, wie man ihn sagt: „heute“, „morgen“ oder „am Dienstag“, mit der Uhrzeit des
// Restaurants. Es zaehlt sein Kalendertag, nicht der Geschaeftstag: Um halb eins nachts ist der neue Tag „heute“.
export function dayAndTime(iso: string, timezone: string, now: Date): string {
  const at = new Date(iso);
  const time = new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  return `${dayWord(at, timezone, now)} um ${time} Uhr`;
}

function dayWord(at: Date, timezone: string, now: Date): string {
  const calendarDay = (instant: Date): number =>
    Date.parse(businessDateFor(instant, timezone, '00:00'));
  const days = (calendarDay(at) - calendarDay(now)) / MS_PER_DAY;
  if (days === 0) return 'heute';
  if (days === 1) return 'morgen';
  return `am ${new Intl.DateTimeFormat('de-DE', { timeZone: timezone, weekday: 'long' }).format(at)}`;
}

export function either(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} oder ${names[names.length - 1] ?? ''}`;
}

// Wahlen, Extras und weggelassene Zutaten einer Position zum Vorlesen: „mit Vollkornteig, extra Käse und ohne
// Zwiebeln“, ohne Wahl und Extras nur „ohne Zwiebeln“. Steht „extra“ bzw. „ohne“ schon im Namen der Karte, wird es nicht
// verdoppelt. Ohne alles leer.
export function partsText(
  extras: readonly string[],
  removed: readonly string[],
  choices: readonly string[] = [],
): string {
  const words = [
    ...choices,
    ...extras.map((name) => withLead('extra', name)),
    ...removed.map((name) => withLead('ohne', name)),
  ];
  if (words.length === 0) return '';
  const list =
    words.length === 1
      ? (words[0] ?? '')
      : `${words.slice(0, -1).join(', ')} und ${words[words.length - 1] ?? ''}`;
  return choices.length + extras.length > 0 ? `mit ${list}` : list;
}

// Kartennamen wie „extra Käse“ oder „Extra-Käse“ tragen das Wort schon.
export function withLead(lead: string, name: string): string {
  const lower = name.toLocaleLowerCase('de-DE');
  const word = lead.toLocaleLowerCase('de-DE');
  return lower.startsWith(`${word} `) || lower.startsWith(`${word}-`) ? name : `${lead} ${name}`;
}

// Der erste Satz, der in eine Antwort passt: Lange Namen der Karte koennen den ausfuehrlichen sprengen, dann sagt
// die KI den kuerzeren.
export function fitting(...sentences: readonly [string, ...string[]]): string {
  const fit = sentences.find((sentence) => sentence.length <= MAX_SPOKEN_LENGTH);
  return fit ?? sentences[sentences.length - 1] ?? sentences[0];
}
