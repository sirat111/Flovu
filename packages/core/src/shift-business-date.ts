// Reine Regel (AP-024, Plan B1; FA-19, ADR 0023 Punkt 9): Eine Tresen-Schicht zaehlt zum Geschaeftstag
// ihres BEGINNS. Der Geschaeftstag entsteht aus `started_at` in der Restaurant-Zeitzone mit der
// Tagesgrenze `business_day_cutoff` (Standard 04:00) — identische Logik wie `businessDateFor` fuer eine
// Sofortbestellung. Eigene, benannte Funktion (statt `businessDateFor` direkt aufzurufen), damit der
// Schicht→Geschaeftstag-Schnitt an EINER Stelle sichtbar ist und der K6-Vorbehalt (schichtuebergreifende
// Tagesgrenze) hier haengt. Uhr/Zeit werden hereingereicht (testbar).
//
// Delegiert an `businessDateFor` (gleiche Tagesgrenzen-Logik). Ergebnis als ISO-Datum 'YYYY-MM-DD'.
import { businessDateFor } from './business-date.js';

export function shiftBusinessDate(startedAt: Date, timezone: string, cutoff = '04:00'): string {
  return businessDateFor(startedAt, timezone, cutoff);
}
