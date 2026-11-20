import { z } from 'zod';
import { MAX_ZONE_NAME_LENGTH, normalizeDistrict } from './delivery-zone.js';
import { CreateDeliveryZoneInputSchema, MAX_ZONE_AMOUNT_CENTS } from './delivery-zone-commands.js';
import { CsvReadErrorSchema } from './import-csv.js';
import { IMPORT_ISSUE_TEXT } from './menu-import.js';
import { MAX_OPENING_WINDOWS_PER_DAY, OpeningWindowInputSchema } from './opening-hours-commands.js';
import { WeekdaySchema } from './opening-hours.js';

// Lieferzonen und Wochen-Öffnungszeiten eines neuen Restaurants aus zwei freiwilligen Dateien im Kunden-Ordner, neben
// den Kartendateien (menu-import.ts) und den Stammdaten (tenant-import.ts). Gelesen wie sie (import-csv.ts). Die
// Vorlagen mit erfundenen Zeilen liegen in docs/vorlagen/speisekarte-import/.
//
// lieferzonen.csv      Ortsteil;PLZ;Mindestbestellwert;Liefergebühr;Lieferzeit
//                      Eine Zeile je Zone: ein Ortsteil mit genau einer PLZ (ADR 0053). Der Ortsteil ist in der Datei
//                      eindeutig (verglichen wie die Zuordnung einer Adresse), dieselbe PLZ darf mehrfach vorkommen.
//                      Beträge in Euro wie in der Speisekarte (15,00 oder 2.50 €). Lieferzeit in Minuten, als Zahl oder
//                      mit „min“; die Spalte darf fehlen, eine leere Zelle heißt „keine Lieferzeit gepflegt“.
// oeffnungszeiten.csv  Tag;Von;Bis
//                      Eine Zeile je Fenster. Tag ist ein Wochentag (Mo oder Montag, Kürzel auch mit Punkt) oder ein
//                      Bereich von Montag bis Sonntag (Mo-Fr, Sa–So). Von und Bis als HH:MM oder H:MM, Sekunden nur
//                      :00; Bis darf 24:00 sein (= Mitternacht) und vor Von liegen (über Mitternacht). Ein Wochentag
//                      ohne Zeile ist Ruhetag. Eine Zeile mit Tag „Feiertag“ wird nicht übernommen (Hinweis):
//                      Feiertage sind datierte Ausnahmen, keine Wochenregel.
//
// Spalten werden am Namen erkannt (Groß/klein egal), die Reihenfolge ist frei. Zusätzlich erlaubt: `Hinweis`. Jede
// andere Spalte ist `header_mismatch`. Geprüft werden die Werte mit den Schemas und Regeln, mit denen Zonen und Zeiten
// von Hand gepflegt werden.
//
// Die zwei Dateien gehören bewusst nicht zu den Blättern der Speisekarte: Deren Liste bestimmt den Quell-Hash eines
// Imports.
//
// Meldungen nennen Datei, Excel-Zeile, Spalte und einen Grund aus einer festen Liste, nie einen Zelleninhalt.

export const DELIVERY_ZONES_SHEET = 'lieferzonen.csv';
export const OPENING_HOURS_SHEET = 'oeffnungszeiten.csv';

export const DeliverySetupSheetSchema = z.enum([DELIVERY_ZONES_SHEET, OPENING_HOURS_SHEET]);
export type DeliverySetupSheet = z.infer<typeof DeliverySetupSheetSchema>;

// Ein Liefergebiet hat Dutzende Ortsteile, nicht Hunderte; die Grenze hält eine falsch gewählte Datei klein.
export const MAX_IMPORT_DELIVERY_ZONES = 200;

// Erlaubt in beiden Dateien, aber nicht gelesen.
export const DELIVERY_SETUP_IGNORED_COLUMNS: readonly string[] = ['Hinweis'];

// Excel-Buchstabe einer unbekannten, doppelten oder namenlosen Spalte. Der Text einer fremden Kopfzelle erscheint nie.
const ColumnLetterSchema = z.string().regex(/^[A-Z]{1,2}$/);

// null: Die Meldung betrifft die ganze Datei.
const FindingRowSchema = z.number().int().min(1).nullable();

// --- Lieferzonen ---------------------------------------------------------------------------------------------------

export const DeliveryZonesColumnNameSchema = z.enum([
  'Ortsteil',
  'PLZ',
  'Mindestbestellwert',
  'Liefergebühr',
  'Lieferzeit',
]);
export type DeliveryZonesColumnName = z.infer<typeof DeliveryZonesColumnNameSchema>;

// Ohne Lieferzeit liefert eine Zone trotzdem; ohne die übrigen nicht.
export const DELIVERY_ZONES_REQUIRED_COLUMNS = DeliveryZonesColumnNameSchema.exclude([
  'Lieferzeit',
]).options;

export const DeliveryZonesColumnSchema = z.union([
  DeliveryZonesColumnNameSchema,
  ColumnLetterSchema,
]);
export type DeliveryZonesColumn = z.infer<typeof DeliveryZonesColumnSchema>;

export const DeliveryZonesIssueReasonSchema = z.enum([
  ...CsvReadErrorSchema.options,
  'header_mismatch',
  'too_many_issues',
  'too_many_zones',
  'zone_name_invalid',
  'zone_name_duplicate',
  'postal_code_invalid',
  'amount_missing',
  'amount_invalid',
  'delivery_time_invalid',
]);
export type DeliveryZonesIssueReason = z.infer<typeof DeliveryZonesIssueReasonSchema>;

// Hinweise halten den Import nicht auf.
export const DeliveryZonesHintReasonSchema = z.enum(['no_rows', 'postal_code_short']);
export type DeliveryZonesHintReason = z.infer<typeof DeliveryZonesHintReasonSchema>;

const DeliveryZonesFindingShape = {
  sheet: z.literal(DELIVERY_ZONES_SHEET),
  row: FindingRowSchema,
  column: DeliveryZonesColumnSchema.nullable(),
} as const;

export const DeliveryZonesIssueSchema = z
  .object({ ...DeliveryZonesFindingShape, reason: DeliveryZonesIssueReasonSchema })
  .strict();
export type DeliveryZonesIssue = z.infer<typeof DeliveryZonesIssueSchema>;

export const DeliveryZonesHintSchema = z
  .object({ ...DeliveryZonesFindingShape, reason: DeliveryZonesHintReasonSchema })
  .strict();
export type DeliveryZonesHint = z.infer<typeof DeliveryZonesHintSchema>;

// --- Öffnungszeiten ------------------------------------------------------------------------------------------------

export const OpeningHoursColumnNameSchema = z.enum(['Tag', 'Von', 'Bis']);
export type OpeningHoursColumnName = z.infer<typeof OpeningHoursColumnNameSchema>;

export const OPENING_HOURS_REQUIRED_COLUMNS = OpeningHoursColumnNameSchema.options;

export const OpeningHoursColumnSchema = z.union([OpeningHoursColumnNameSchema, ColumnLetterSchema]);
export type OpeningHoursColumn = z.infer<typeof OpeningHoursColumnSchema>;

export const OpeningHoursIssueReasonSchema = z.enum([
  ...CsvReadErrorSchema.options,
  'header_mismatch',
  'too_many_issues',
  'weekday_invalid',
  'time_invalid',
  'window_same_times',
  'window_cutoff_inside',
  'window_overlap',
  'too_many_windows',
]);
export type OpeningHoursIssueReason = z.infer<typeof OpeningHoursIssueReasonSchema>;

export const OpeningHoursHintReasonSchema = z.enum([
  'no_rows',
  'holiday_row_ignored',
  'day_closed',
]);
export type OpeningHoursHintReason = z.infer<typeof OpeningHoursHintReasonSchema>;

const OpeningHoursFindingShape = {
  sheet: z.literal(OPENING_HOURS_SHEET),
  row: FindingRowSchema,
  column: OpeningHoursColumnSchema.nullable(),
} as const;

export const OpeningHoursIssueSchema = z
  .object({ ...OpeningHoursFindingShape, reason: OpeningHoursIssueReasonSchema })
  .strict();
export type OpeningHoursIssue = z.infer<typeof OpeningHoursIssueSchema>;

// Ein Ruhetag hat keine Zeile, auf die der Hinweis zeigen könnte; er nennt deshalb den Wochentag (0 = Sonntag).
export const OpeningHoursHintSchema = z.union([
  z
    .object({
      sheet: OpeningHoursFindingShape.sheet,
      row: z.null(),
      column: z.null(),
      reason: z.literal('day_closed'),
      weekday: WeekdaySchema,
    })
    .strict(),
  z
    .object({
      ...OpeningHoursFindingShape,
      reason: OpeningHoursHintReasonSchema.exclude(['day_closed']),
    })
    .strict(),
]);
export type OpeningHoursHint = z.infer<typeof OpeningHoursHintSchema>;

// --- Texte ---------------------------------------------------------------------------------------------------------

type DeliverySetupReason =
  | DeliveryZonesIssueReason
  | DeliveryZonesHintReason
  | OpeningHoursIssueReason
  | OpeningHoursHintReason;

// Erklärung je Grund für den Betreiber, für beide Dateien. Kein Zelleninhalt, nur was zu tun ist.
export const DELIVERY_SETUP_ISSUE_TEXT: Readonly<Record<DeliverySetupReason, string>> = {
  file_too_large: 'Die Datei ist zu groß für Lieferzonen oder Öffnungszeiten.',
  not_utf8: IMPORT_ISSUE_TEXT.not_utf8,
  null_byte: IMPORT_ISSUE_TEXT.null_byte,
  too_many_rows: 'Die Datei hat mehr Zeilen, als Lieferzonen oder Öffnungszeiten brauchen.',
  too_many_columns: IMPORT_ISSUE_TEXT.too_many_columns,
  csv_malformed: IMPORT_ISSUE_TEXT.csv_malformed,
  header_mismatch: IMPORT_ISSUE_TEXT.header_mismatch,
  too_many_issues: IMPORT_ISSUE_TEXT.too_many_issues,
  no_rows:
    'Unter der Kopfzeile steht keine Zeile, die übernommen wird. Zeilen nach der Vorlage eintragen oder die Datei aus dem Ordner nehmen.',
  too_many_zones: `Mehr als ${MAX_IMPORT_DELIVERY_ZONES} Lieferzonen; die Datei auf das Liefergebiet des Restaurants kürzen.`,
  zone_name_invalid: `Der Ortsteil fehlt, ist länger als ${MAX_ZONE_NAME_LENGTH} Zeichen oder enthält Steuerzeichen; einen kurzen Namen ohne Sonderzeichen eintragen.`,
  zone_name_duplicate:
    'Dieser Ortsteil steht schon weiter oben (Groß/klein zählt nicht); jede Zone nur einmal eintragen.',
  postal_code_invalid:
    'Die PLZ fehlt, ist zu lang oder enthält Steuerzeichen oder besondere Leerzeichen; die PLZ wie auf einem Brief eintragen.',
  postal_code_short:
    'Die PLZ hat vier Ziffern, in Deutschland sind es fünf. Hat Excel eine führende Null entfernt, ergänzen; sonst wird die Zone so übernommen.',
  amount_missing: 'Der Betrag fehlt; für „kostenlos“ oder „ohne Mindestbestellwert“ 0 eintragen.',
  amount_invalid: `Der Betrag ist nicht lesbar (Beispiel: 15,00), negativ oder größer als ${MAX_ZONE_AMOUNT_CENTS / 100} €; einen Eurobetrag eintragen.`,
  delivery_time_invalid:
    'Die Lieferzeit ist keine ganze Zahl von Minuten zwischen 1 und 1440; zum Beispiel 45 oder 45 min eintragen oder die Zelle leeren.',
  weekday_invalid:
    'Der Tag ist nicht lesbar; einen Wochentag (Mo oder Montag), einen Bereich von Montag bis Sonntag (Mo-Fr) oder Feiertag eintragen.',
  time_invalid:
    'Die Uhrzeit ist nicht lesbar; als HH:MM eintragen, etwa 11:00 oder 22:30. Mitternacht als Ende: 24:00 oder 00:00.',
  window_same_times:
    'Von und Bis sind gleich; ein Fenster braucht zwei verschiedene Uhrzeiten. 24:00 zählt als 00:00; ein Fenster rund um die Uhr geht nicht.',
  window_cutoff_inside:
    'Die Tagesgrenze des Restaurants liegt in diesem Fenster; das Fenster auf sie enden oder an ihr beginnen lassen.',
  window_overlap:
    'Dieses Fenster überschneidet sich mit einem anderen derselben Woche, auch über Mitternacht; die Zeiten anpassen.',
  too_many_windows: `Mehr als ${MAX_OPENING_WINDOWS_PER_DAY} Fenster an einem Wochentag; Fenster zusammenlegen.`,
  holiday_row_ignored:
    'Feiertage werden nicht aus der Datei übernommen; sie werden nach dem Einrichten als Ausnahme mit Datum eingetragen.',
  day_closed:
    'An diesem Wochentag steht kein Fenster; er wird Ruhetag. Ist das nicht gewollt, eine Zeile für ihn eintragen.',
};

// --- Plan ----------------------------------------------------------------------------------------------------------

const ZoneFields = CreateDeliveryZoneInputSchema.shape;

// Felder aus dem Eingabe-Schema des Zonen-Befehls: Was der Plan annimmt, nimmt auch der Befehl an.
export const PlannedDeliveryZoneSchema = z
  .object({
    name: ZoneFields.name,
    postal_code: ZoneFields.postal_code,
    min_order_cents: ZoneFields.min_order_cents,
    delivery_fee_cents: ZoneFields.delivery_fee_cents,
    // `null` = keine Lieferzeit gepflegt.
    delivery_time_minutes: ZoneFields.delivery_time_minutes,
    source: z
      .object({ sheet: z.literal(DELIVERY_ZONES_SHEET), row: z.number().int().min(2) })
      .strict(),
  })
  .strict();
export type PlannedDeliveryZone = z.infer<typeof PlannedDeliveryZoneSchema>;

// Der Name einer Zone ist im Restaurant eindeutig, verglichen wie die Zuordnung einer Adresse.
function zoneNamesUnique(zones: readonly { readonly name: string }[]): boolean {
  return new Set(zones.map((zone) => normalizeDistrict(zone.name))).size === zones.length;
}

// In Zeilenfolge.
export const DeliveryZonesImportPlanSchema = z
  .object({ zones: z.array(PlannedDeliveryZoneSchema).max(MAX_IMPORT_DELIVERY_ZONES) })
  .strict()
  .refine((plan) => zoneNamesUnique(plan.zones), { message: 'zone names must be unique' });
export type DeliveryZonesImportPlan = z.infer<typeof DeliveryZonesImportPlanSchema>;

// Uhrzeiten wie die Eingabe des Befehls für einen Wochentag (`setOpeningDay`).
export const PlannedOpeningWindowSchema = z
  .object({
    open: OpeningWindowInputSchema.shape.open,
    close: OpeningWindowInputSchema.shape.close,
    source: z
      .object({ sheet: z.literal(OPENING_HOURS_SHEET), row: z.number().int().min(2) })
      .strict(),
  })
  .strict();
export type PlannedOpeningWindow = z.infer<typeof PlannedOpeningWindowSchema>;

// Leere Fenster = Ruhetag.
export const PlannedOpeningDaySchema = z
  .object({
    weekday: WeekdaySchema,
    windows: z.array(PlannedOpeningWindowSchema).max(MAX_OPENING_WINDOWS_PER_DAY),
  })
  .strict();
export type PlannedOpeningDay = z.infer<typeof PlannedOpeningDaySchema>;

// Die ganze Woche, damit jeder Tag gesetzt wird: genau sieben Tage, von Sonntag (0) bis Samstag (6) in dieser Folge.
export const OpeningHoursImportPlanSchema = z
  .object({ days: z.array(PlannedOpeningDaySchema).length(7) })
  .strict()
  .refine((plan) => plan.days.every((day, index) => day.weekday === index), {
    message: 'days must run from Sunday to Saturday, each once',
  });
export type OpeningHoursImportPlan = z.infer<typeof OpeningHoursImportPlanSchema>;

const CountSchema = z.number().int().nonnegative();

// Was die Einrichtung schreibt oder im Probelauf schreiben würde; ein fehlender Teil zählt null.
export const DeliverySetupImportCountsSchema = z
  .object({
    zones: CountSchema,
    zones_without_time: CountSchema,
    open_days: CountSchema,
    windows: CountSchema,
  })
  .strict();
export type DeliverySetupImportCounts = z.infer<typeof DeliverySetupImportCountsSchema>;

// Eine Zählung für Probelauf und Schreibweg; `null` heißt, die Datei fehlte.
export function countDeliverySetupImport(
  zones: DeliveryZonesImportPlan | null,
  hours: OpeningHoursImportPlan | null,
): DeliverySetupImportCounts {
  const plannedZones = zones?.zones ?? [];
  const openDays = (hours?.days ?? []).filter((day) => day.windows.length > 0);
  return {
    zones: plannedZones.length,
    zones_without_time: plannedZones.filter((zone) => zone.delivery_time_minutes === null).length,
    open_days: openDays.length,
    windows: openDays.reduce((n, day) => n + day.windows.length, 0),
  };
}
