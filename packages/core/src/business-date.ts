// Geschaeftstag: liegt die Ortszeit des Restaurants vor der Tagesgrenze (Standard 04:00), zaehlt der
// Zeitpunkt zum Vortag, damit die Nacht nach Mitternacht noch zum laufenden Betriebstag gehoert.
// Die Zeitzonen-Arithmetik macht `Intl.DateTimeFormat`, keine zusaetzliche Abhaengigkeit.
//
// Auch der schmale Eingang `@fluvo/core/business-date`: Betreiber-Code darf den ganzen Kern nicht erreichen, weil der auf
// dem Restaurant-Weg zur Datenbank aufbaut (Regel `operator-code-reaches-only-allowed-db`). Diese Datei bleibt deshalb
// ohne Datenbank.
import { minutesOfDay } from './time-of-day.js';

const MS_PER_DAY = 86_400_000;

function cutoffMinutes(cutoff: string): number {
  try {
    return minutesOfDay(cutoff);
  } catch {
    throw new RangeError('cutoff must be HH:MM');
  }
}

function partValue(parts: readonly Intl.DateTimeFormatPart[], type: string): number {
  const value = parts.find((p) => p.type === type)?.value;
  if (value === undefined) throw new Error(`Intl.DateTimeFormat lieferte kein Feld ${type}`);
  return Number(value);
}

export function businessDateFor(now: Date, timezone: string, cutoff = '04:00'): string {
  const cutoffAt = cutoffMinutes(cutoff);
  // h23: Stunden 00..23 (nie „24" um Mitternacht), damit der Minutenvergleich stimmt.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const localMinutes = partValue(parts, 'hour') * 60 + partValue(parts, 'minute');
  // Das Ortsdatum als UTC-Mitternacht abbilden, damit „ein Tag zurueck" eine reine Subtraktion ist
  // (keine Sommerzeit-Faelle: hier zaehlt nur das Kalenderdatum).
  let localDay = Date.UTC(
    partValue(parts, 'year'),
    partValue(parts, 'month') - 1,
    partValue(parts, 'day'),
  );
  if (localMinutes < cutoffAt) localDay -= MS_PER_DAY;
  return new Date(localDay).toISOString().slice(0, 10);
}

// Eine Schicht zaehlt zum Geschaeftstag ihres Beginns (ADR 0023). Eigener Name, damit diese Regel an
// einer Stelle sichtbar ist, falls Schichten ueber die Tagesgrenze spaeter anders zu behandeln sind.
export function shiftBusinessDate(startedAt: Date, timezone: string, cutoff = '04:00'): string {
  return businessDateFor(startedAt, timezone, cutoff);
}

// Offset (ms) der Zeitzone zum gegebenen Zeitpunkt: Ortszeit minus UTC. Dieselbe Intl-Mechanik wie
// `businessDateFor`, keine zusaetzliche Abhaengigkeit.
function zoneOffsetMs(timezone: string, instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const asUtc = Date.UTC(
    partValue(parts, 'year'),
    partValue(parts, 'month') - 1,
    partValue(parts, 'day'),
    partValue(parts, 'hour'),
    partValue(parts, 'minute'),
    partValue(parts, 'second'),
  );
  return asUtc - instant.getTime();
}

// UTC-Zeitpunkt zu einer Ortswanduhrzeit (Datum + HH:MM) in der Zeitzone. Zwei Durchlaeufe fangen den
// Sommerzeit-Sprung ab (der Offset am ersten Schaetzwert kann sich am Ergebnis noch aendern).
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  minutesOfTheDay: number,
  timezone: string,
): Date {
  const guess = Date.UTC(
    year,
    month - 1,
    day,
    Math.floor(minutesOfTheDay / 60),
    minutesOfTheDay % 60,
  );
  const firstOffset = zoneOffsetMs(timezone, new Date(guess));
  const corrected = guess - firstOffset;
  const secondOffset = zoneOffsetMs(timezone, new Date(corrected));
  return new Date(firstOffset === secondOffset ? corrected : guess - secondOffset);
}

// UTC-Grenzen [start, end) des Geschaeftstags, der `now` enthaelt. Leitet den Tag aus `businessDateFor`
// ab (eine Wahrheit) und rechnet die Ortswanduhrzeit der Tagesgrenze in UTC um.
export function businessDayBoundsUtc(
  now: Date,
  timezone: string,
  cutoff = '04:00',
): { readonly start: Date; readonly end: Date } {
  return businessDayBoundsForDate(businessDateFor(now, timezone, cutoff), timezone, cutoff);
}

// UTC-Grenzen [start, end) eines benannten Geschaeftstags (`YYYY-MM-DD`), etwa fuer den Abschluss eines Vortags.
export function businessDayBoundsForDate(
  businessDate: string,
  timezone: string,
  cutoff = '04:00',
): { readonly start: Date; readonly end: Date } {
  const cutoffAt = cutoffMinutes(cutoff);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDate);
  if (match === null) throw new RangeError('businessDate must be YYYY-MM-DD');
  const [year, month, day] = match.slice(1).map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new RangeError('businessDate must be YYYY-MM-DD');
  }
  const start = zonedWallTimeToUtc(year, month, day, cutoffAt, timezone);
  const nextDay = new Date(Date.UTC(year, month - 1, day) + MS_PER_DAY);
  const end = zonedWallTimeToUtc(
    nextDay.getUTCFullYear(),
    nextDay.getUTCMonth() + 1,
    nextDay.getUTCDate(),
    cutoffAt,
    timezone,
  );
  return { start, end };
}
