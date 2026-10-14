// Geschaeftstag: liegt die Ortszeit des Restaurants vor der Tagesgrenze (Standard 04:00), zaehlt der
// Zeitpunkt zum Vortag, damit die Nacht nach Mitternacht noch zum laufenden Betriebstag gehoert.
// Die Zeitzonen-Arithmetik macht `Intl.DateTimeFormat`, keine zusaetzliche Abhaengigkeit.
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
