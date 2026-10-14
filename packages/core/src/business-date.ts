// Geschaeftstag einer Sofortbestellung (AP-019, Plan B3, K5 `orders.business_date`, FA-16): der
// UTC-Zeitpunkt wird in die Restaurant-Zeitzone uebersetzt; liegt die Ortszeit VOR der Tagesgrenze
// (`tenants.business_day_cutoff`, Standard 04:00), zaehlt die Bestellung zum Vortag. Reine Funktion:
// Uhr wird hereingereicht, keine neue Abhaengigkeit — die Zeitzonen-Arithmetik macht
// `Intl.DateTimeFormat` der Laufzeit. Ergebnis als ISO-Datum `YYYY-MM-DD`.
import { minutesOfDay } from './time-of-day.js';

const MS_PER_DAY = 86_400_000;

// Uhrzeit-Parsing (HH:MM, tolerant HH:MM:SS) liegt seit AP-020 in time-of-day.ts, geteilt mit der
// Oeffnungszeit-Pruefung.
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

// Geschaeftstag einer Tresen-Schicht (AP-024, Plan B1; FA-19, ADR 0023 Punkt 9): eine Schicht zaehlt zum
// Geschaeftstag ihres BEGINNS — identische Tagesgrenzen-Logik wie `businessDateFor`. Eigener, benannter
// Name, damit der Schicht→Geschaeftstag-Schnitt an EINER Stelle sichtbar ist und der K6-Vorbehalt
// (schichtuebergreifende Tagesgrenze) hier haengt.
export function shiftBusinessDate(startedAt: Date, timezone: string, cutoff = '04:00'): string {
  return businessDateFor(startedAt, timezone, cutoff);
}
