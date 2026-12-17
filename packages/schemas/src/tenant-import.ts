import { z } from 'zod';
import { CsvReadErrorSchema } from './import-csv.js';
import { IMPORT_ISSUE_TEXT } from './menu-import.js';

// Stammdaten eines neuen Restaurants aus `restaurant.csv`, der fünften Datei im Kunden-Ordner neben den vier
// Kartendateien (menu-import.ts). Gelesen wie sie (import-csv.ts): Kopfzeile, dann genau eine Datenzeile.
//
// restaurant.csv   Name;Zeitzone;Tagesgrenze;Straße und Hausnummer;PLZ;Ort;Telefon;Durchstellnummer
//                  Zeitzone wie in der Zeitzonen-Datenbank (Europe/Berlin), Tagesgrenze als HH:MM in dieser Zone.
//                  Durchstellnummer: zweite Nummer zum Durchstellen (Nachtrag ADR 0013), Pflicht, nicht das Telefon.
//                  Die vier Spalten für Adresse und Telefon des Restaurants (Fuß des Bons) dürfen einzeln fehlen oder
//                  leer sein. Gesetzt wird nur, wozu die Datei etwas sagt; eine leere Angabe leert nichts.
//
// Spalten werden am Namen erkannt (Groß/klein egal), die Reihenfolge ist frei. Zusätzlich erlaubt: `Hinweis`. Jede
// andere Spalte ist `header_mismatch`. Geprüft werden die Werte mit den Schemas, mit denen das Restaurant angelegt und
// seine Adresse gesetzt wird.
//
// Die Datei gehört bewusst nicht zu den Blättern der Speisekarte: Deren Liste bestimmt den Quell-Hash eines Imports.
//
// Meldungen nennen Datei, Excel-Zeile, Spalte und einen Grund aus einer festen Liste, nie einen Zelleninhalt.

export const TENANT_SHEET = 'restaurant.csv';

export const TenantSheetColumnNameSchema = z.enum([
  'Name',
  'Zeitzone',
  'Tagesgrenze',
  'Straße und Hausnummer',
  'PLZ',
  'Ort',
  'Telefon',
  'Durchstellnummer',
]);
export type TenantSheetColumnName = z.infer<typeof TenantSheetColumnNameSchema>;

// Ohne diese Spalten lässt sich kein Restaurant anlegen; die übrigen dürfen fehlen.
export const TENANT_SHEET_REQUIRED_COLUMNS = TenantSheetColumnNameSchema.extract([
  'Name',
  'Zeitzone',
  'Tagesgrenze',
  'Durchstellnummer',
]).options;

// Erlaubt, aber nicht gelesen.
export const TENANT_SHEET_IGNORED_COLUMNS: readonly string[] = ['Hinweis'];

// Fester Spaltenname oder, bei einer unbekannten oder doppelten Spalte, ihr Excel-Buchstabe. Der Text einer fremden
// Kopfzelle erscheint nie.
export const TenantSheetColumnSchema = z.union([
  TenantSheetColumnNameSchema,
  z.string().regex(/^[A-Z]{1,2}$/),
]);
export type TenantSheetColumn = z.infer<typeof TenantSheetColumnSchema>;

export const TenantSheetIssueReasonSchema = z.enum([
  ...CsvReadErrorSchema.options,
  'file_missing',
  'header_mismatch',
  'row_missing',
  'row_extra',
  'value_invalid',
]);
export type TenantSheetIssueReason = z.infer<typeof TenantSheetIssueReasonSchema>;

export const TenantSheetIssueSchema = z
  .object({
    sheet: z.literal(TENANT_SHEET),
    // null: Die Meldung betrifft die ganze Datei.
    row: z.number().int().min(1).nullable(),
    column: TenantSheetColumnSchema.nullable(),
    reason: TenantSheetIssueReasonSchema,
  })
  .strict();
export type TenantSheetIssue = z.infer<typeof TenantSheetIssueSchema>;

// Erklärung je Grund für den Betreiber. Kein Zelleninhalt, nur was zu tun ist.
export const TENANT_SHEET_ISSUE_TEXT: Readonly<Record<TenantSheetIssueReason, string>> = {
  file_missing: IMPORT_ISSUE_TEXT.file_missing,
  file_too_large: 'Die Datei ist zu groß für die Stammdaten eines Restaurants.',
  not_utf8: IMPORT_ISSUE_TEXT.not_utf8,
  null_byte: IMPORT_ISSUE_TEXT.null_byte,
  too_many_rows: 'Die Datei hat mehr Zeilen, als die Stammdaten eines Restaurants brauchen.',
  too_many_columns: IMPORT_ISSUE_TEXT.too_many_columns,
  csv_malformed: IMPORT_ISSUE_TEXT.csv_malformed,
  header_mismatch: IMPORT_ISSUE_TEXT.header_mismatch,
  row_missing: 'Unter der Kopfzeile fehlt die Zeile mit den Angaben zum Restaurant.',
  row_extra: 'Die Datei beschreibt genau ein Restaurant; hier steht eine weitere Zeile.',
  value_invalid:
    'Der Wert fehlt oder ist ungültig. Name: eine Zeile ohne Steuerzeichen. Zeitzone: wie Europe/Berlin. Tagesgrenze: HH:MM, nicht zwischen 02:00 und 02:59. Adresse: je eine kurze Zeile ohne Steuerzeichen. Telefon: nur Ziffern und die Zeichen + / ( ) - und Leerzeichen. Durchstellnummer: eine wählbare Rufnummer (+49 … oder 0 …), nur deutsche Mobil- oder Festnetznummer, keine Sondernummer, nicht dieselbe wie das Telefon.',
};
