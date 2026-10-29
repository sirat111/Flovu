import { z } from 'zod';
import { normalizeSearchText } from './search-normalize.js';

// Gemeinsame Strassenliste (ADR 0029): oeffentliche Nachschlagedaten ohne Personenbezug —
// Strasse, Ort, Ortsteil, PLZ. Keine Hausnummern, keine Koordinaten.
//
// Die Normalisierung steht hier, weil Import (`@fluvo/db`) und Suche (`@fluvo/core`) sie beide
// brauchen und `schemas` die einzige Schicht ist, die beide erreichen (ADR 0020). Weichen Import und
// Suche auch nur minimal ab, findet die Suche gespeicherte Strassen nicht mehr. In TS statt SQL, damit
// NFC und die deutsche Kleinschreibung an genau einer Stelle definiert sind.

const MAX_STREET_NAME_LENGTH = 200;
export const MAX_LOCALITY_LENGTH = 200;
// Wie bei den Lieferzonen kein festes PLZ-Format, weil die Laengen im DACH-Raum je Land verschieden
// sind (ADR 0019) — nur Ziffern und Leerzeichen.
const MAX_STREET_POSTAL_CODE_LENGTH = 20;

// Zuerst „str." (mit Punkt, auch mitten im Namen wie „Str. des 17. Juni"), dann ein „str" am
// Wortende ohne Punkt. Letzteres ist die Tipp-Abkuerzung („hauptstr") und muss auf dieselbe Form
// fallen wie „Hauptstraße", sonst passt der Praefix nicht. Kanonisch ist die ausgeschriebene Form, weil
// nur sie jeden Zwischenstand beim Tippen („hauptstra", „hauptstras") als Praefix enthaelt.
const ABBREVIATION_WITH_DOT = /str\./g;
const ABBREVIATION_AT_WORD_END = /str(?=\s|$)/g;

export function normalizeStreetName(raw: string): string {
  return normalizeSearchText(raw)
    .replace(ABBREVIATION_WITH_DOT, 'strasse')
    .replace(ABBREVIATION_AT_WORD_END, 'strasse')
    .replace(/\s+/g, ' ')
    .trim();
}

// Gleiche Regel wie `resolveDeliveryZone` und der Unique-Index auf `delivery_zone_areas`: NFC,
// Leerzeichen raus — damit der PLZ-Join Strassen ↔ Zonen auf beiden Seiten dieselbe Form vergleicht.
export function normalizePostalCode(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, '');
}

// Ort/Ortsteil werden nicht gesucht, nur fuer den Dubletten-Anker verglichen. Dieselben Regeln wie
// bei der Strasse, nur ohne die str-Abkuerzung (ein Ortsname ist keine Strasse). NULL (unbekannt)
// wird '', damit der Unique-Index ohne NULL-Sonderfall greift.
export function normalizeLocality(raw: string | null): string {
  if (raw === null) return '';
  return normalizeSearchText(raw);
}

// Steuer- (Cc) und Formatzeichen (Cf, darunter Bidi-Steuerung wie U+202E, Nullbreite, weiches
// Trennzeichen) haben in Namen nichts zu suchen: sie verfaelschen Anzeige und Vergleich, ohne
// sichtbar zu sein. Ebenso private Zeichen (Co), Zeilen- und Absatztrenner (Zl, Zp) und die
// unsichtbaren Default-Ignorable-Zeichen ausserhalb von Cf: Grapheme Joiner (U+034F), Hangul-Fueller
// (U+115F, U+1160, U+3164, U+FFA0) und Variantenselektoren (U+FE00–U+FE0F, U+E0100–U+E01EF).
export const NO_CONTROL_OR_FORMAT_CHARS =
  /^[^\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\u034F\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F\u{E0100}-\u{E01EF}]*$/u;

const optionalLocality = z
  .string()
  .trim()
  .min(1)
  .max(MAX_LOCALITY_LENGTH)
  .regex(NO_CONTROL_OR_FORMAT_CHARS)
  .nullable();

// Eine Zeile der Strassenliste — zugleich Zeile des neutralen CSV-Zwischenformats (Regel 10:
// austauschbare Datenquelle), Ausgabe des OSM-Werkzeugs und Treffer der Suche. Eine Form, eine
// Definition. `city`/`district` null = unbekannt (OSM traegt Ort/Ortsteil nicht ueberall).
export const StreetRowSchema = z
  .object({
    street: z.string().trim().min(1).max(MAX_STREET_NAME_LENGTH).regex(NO_CONTROL_OR_FORMAT_CHARS),
    city: optionalLocality,
    district: optionalLocality,
    postal_code: z
      .string()
      .trim()
      .min(1)
      .max(MAX_STREET_POSTAL_CODE_LENGTH)
      .regex(/^[\d ]+$/),
  })
  .strict();
export type StreetRow = z.infer<typeof StreetRowSchema>;

// Pflichthinweis der Strassenliste (ODbL, ADR 0029): jede Oberflaeche, die Vorschlaege aus der Liste
// zeigt, nennt ihn mit Link. Eine Definition fuer alle Oberflaechen.
export const OPENSTREETMAP_ATTRIBUTION = {
  text: '© OpenStreetMap-Mitwirkende',
  url: 'https://www.openstreetmap.org/copyright',
} as const;
