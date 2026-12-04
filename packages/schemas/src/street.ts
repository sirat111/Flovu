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

// Gleiche Regel wie `resolveDeliveryZone` und die Strassensuche ueber die PLZ der Zonen: NFC,
// Leerzeichen raus — damit der PLZ-Join Strassen ↔ Zonen auf beiden Seiten dieselbe Form vergleicht.
export function normalizePostalCode(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, '');
}

// PLZ in Normalform, ohne Doppel, aufsteigend nach Zeichen (nicht nach Sprache, damit jede Laufzeit gleich ordnet).
export function uniquePostalCodes(postalCodes: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const code of postalCodes) unique.add(normalizePostalCode(code));
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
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
// sichtbar zu sein. Ebenso private Zeichen (Co), Zeilen- und Absatztrenner (Zl, Zp), alle
// Default-Ignorable-Zeichen (Grapheme Joiner, Hangul-Fueller, Variantenselektoren, unbelegte
// Bereiche) und das leere Braille-Muster U+2800, das wie ein Leerzeichen aussieht, aber keins ist.
// Dazu einzelne Surrogate (Cs) und die festen Nichtzeichen wie U+FFFE: Sie stehen fuer nichts. Bewusst nicht
// `\p{Cn}`: Was als nicht belegt gilt, haengt vom Unicode-Stand der Laufzeit ab, und das Tablet prueft mit
// diesem Ausdruck auch die Antworten. Ein neues Zeichen in einem alten Browser kippte sonst die ganze
// Vorschlagsliste. Ein Kombinationszeichen (M) am Anfang lehnt sich an nichts an; hinter einem Buchstaben
// ist es gewoehnliche zerlegte Schreibweise und bleibt erlaubt.
// Die gesperrte Klasse steht einmal; beide Ausdruecke unten setzen sie ein.
export const FORBIDDEN_CHAR_CLASS = String.raw`\p{Cc}\p{Cf}\p{Cs}\p{Noncharacter_Code_Point}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800`;

export const NO_CONTROL_OR_FORMAT_CHARS = new RegExp(
  String.raw`^(?!\p{M})[^${FORBIDDEN_CHAR_CLASS}]*$`,
  'u',
);

// Freitext-Notizen: dieselbe Sperre, aber Zeilenumbrueche (\n, \r\n) bleiben erlaubt, ebenso
// Variantenselektor U+FE0F und Verbinder U+200D, sonst scheiterten zusammengesetzte Emoji von der
// Handy-Tastatur. Am Anfang verbindet U+200D nichts; dort ist es gesperrt, damit eine Notiz nicht nur
// aus Unsichtbarem bestehen kann. Ein einzelnes \r, Tab und Nullbreite U+200B bleiben gesperrt.
export const NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS = new RegExp(
  String.raw`^(?![\p{M}\u200d])(?:\r\n|\n|\u200d|\ufe0f|[^${FORBIDDEN_CHAR_CLASS}])*$`,
  'u',
);

// Die eine Form fuer Freitext: Rand-Leerraum ab, nicht leer, Laenge nach dem Abschneiden, dann die
// Zeichenregel. Die Reihenfolge bestimmt Reihenfolge und Codes der Zod-Probleme. Einzeilig fuer Namen,
// Rufnummer und Adressteile, mehrzeilig fuer Notizen.
export function singleLineText(max: number) {
  return z.string().trim().min(1).max(max).regex(NO_CONTROL_OR_FORMAT_CHARS);
}

export function multiLineText(max: number) {
  return z.string().trim().min(1).max(max).regex(NO_CONTROL_OR_FORMAT_CHARS_EXCEPT_LINE_BREAKS);
}

const optionalLocality = singleLineText(MAX_LOCALITY_LENGTH).nullable();

// Eine Zeile der Strassenliste — zugleich Zeile des neutralen CSV-Zwischenformats (Regel 10:
// austauschbare Datenquelle), Ausgabe des OSM-Werkzeugs und Treffer der Suche. Eine Form, eine
// Definition. `city`/`district` null = unbekannt (OSM traegt Ort/Ortsteil nicht ueberall).
export const StreetRowSchema = z
  .object({
    street: singleLineText(MAX_STREET_NAME_LENGTH),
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

// Die eine Dubletten-Regel der Strassenliste: die vier Normalformen, genau die Spalten des eindeutigen Index von
// `streets`. Der Import schreibt sie, der Probelauf des Betreiber-Befehls zaehlt darueber die Dubletten vorher.
export function normalizeStreetRow(row: StreetRow) {
  return {
    postalCodeNorm: normalizePostalCode(row.postal_code),
    streetNorm: normalizeStreetName(row.street),
    cityNorm: normalizeLocality(row.city),
    districtNorm: normalizeLocality(row.district),
  };
}

// Gleicher Schluessel = der Import ueberspringt die Zeile. JSON statt eines Trennzeichens, damit ein Komma im Ort
// nie zwei verschiedene Zeilen gleich macht.
export function streetDedupeKey(row: StreetRow): string {
  const norm = normalizeStreetRow(row);
  return JSON.stringify([norm.postalCodeNorm, norm.streetNorm, norm.cityNorm, norm.districtNorm]);
}

// Pflichthinweis der Strassenliste (ODbL, ADR 0029): jede Oberflaeche, die Vorschlaege aus der Liste
// zeigt, nennt ihn mit Link. Eine Definition fuer alle Oberflaechen.
export const OPENSTREETMAP_ATTRIBUTION = {
  text: '© OpenStreetMap-Mitwirkende',
  url: 'https://www.openstreetmap.org/copyright',
} as const;
