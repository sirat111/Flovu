import {
  CreateTenantInputSchema,
  importColumnLetter,
  importLookupKey,
  readImportCsv,
  SetTenantContactBodySchema,
  TENANT_SHEET,
  TENANT_SHEET_IGNORED_COLUMNS,
  TENANT_SHEET_REQUIRED_COLUMNS,
  TenantSheetColumnNameSchema,
  type CreateTenantInput,
  type TenantContactField,
  type TenantContactValues,
  type TenantSheetColumn,
  type TenantSheetColumnName,
  type TenantSheetIssue,
  type TenantSheetIssueReason,
} from '@fluvo/schemas';
import { isSameNumber } from './tenant-phones.js';

// Stammdaten eines neuen Restaurants aus `restaurant.csv` (Format in @fluvo/schemas, tenant-import.ts), rein und ohne
// Datenbank: entweder die geprüfte Eingabe für das Anlegen samt Adresse und Telefon, oder alle Fehler der Datei auf
// einmal. Die Werte prüfen dieselben Schemas, mit denen das Restaurant angelegt und seine Adresse gesetzt wird.
// Meldungen nennen nie einen Zelleninhalt.

export type TenantImportPlanResult =
  | {
      readonly ok: true;
      readonly input: CreateTenantInput;
      // Adresse und Telefon, alle vier Felder, `null` für jedes, zu dem die Datei nichts sagt; `undefined`, wenn sie
      // zu keinem etwas sagt.
      readonly contact: TenantContactValues | undefined;
    }
  | { readonly ok: false; readonly errors: readonly TenantSheetIssue[] };

const COLUMNS = TenantSheetColumnNameSchema.options;

const FIELD_OF_COLUMN: Readonly<
  Record<TenantSheetColumnName, keyof CreateTenantInput | TenantContactField>
> = {
  Name: 'name',
  Zeitzone: 'timezone',
  Tagesgrenze: 'business_day_cutoff',
  'Straße und Hausnummer': 'street_line',
  PLZ: 'postal_code',
  Ort: 'city',
  Telefon: 'phone',
  Durchstellnummer: 'transfer_phone',
};

const issue = (
  row: number | null,
  column: TenantSheetColumn | null,
  reason: TenantSheetIssueReason,
): TenantSheetIssue => ({ sheet: TENANT_SHEET, row, column, reason });

const failed = (...errors: TenantSheetIssue[]): TenantImportPlanResult => ({ ok: false, errors });

// Das Telefon des Restaurants setzt der Lauf nach dem Anlegen; als zweite Nummer waere es kein Ausweg. Verglichen wird
// ohne Ortsvorwahl, denn restaurant.csv hat keine Spalte dafuer. Eine Ortsnummer, die erst unter der Vorwahl eines
// schon eingerichteten Restaurants gleich ist, faengt `setTenantContact` beim Schreiben ab (`same_as_main_phone`).
function sameAsPhone(
  row: number,
  transferPhone: string,
  phone: string | null,
): readonly TenantSheetIssue[] {
  return isSameNumber(transferPhone, phone, null)
    ? [issue(row, 'Durchstellnummer', 'value_invalid')]
    : [];
}

export function planTenantImport(bytes: Uint8Array | undefined): TenantImportPlanResult {
  if (bytes === undefined) return failed(issue(null, null, 'file_missing'));
  const read = readImportCsv(bytes);
  if (!read.ok) return failed(issue(read.row, null, read.error));

  const [header, ...records] = read.records;
  if (header === undefined) return failed(issue(1, null, 'header_mismatch'));

  // Spalte → Platz in der Kopfzeile. Leere Kopfzellen bleiben namenlos; was darunter steht, ist ein Fehler.
  const known = new Map(COLUMNS.map((c) => [importLookupKey(c), c] as const));
  const ignored = new Set(TENANT_SHEET_IGNORED_COLUMNS.map(importLookupKey));
  const positions = new Map<TenantSheetColumnName, number>();
  const unnamed = new Set<number>();
  const errors: TenantSheetIssue[] = [];
  header.cells.forEach((label, index) => {
    const key = importLookupKey(label);
    if (key === '') {
      unnamed.add(index);
      return;
    }
    if (ignored.has(key)) return;
    const column = known.get(key);
    if (column === undefined || positions.has(column)) {
      errors.push(issue(header.row, importColumnLetter(index), 'header_mismatch'));
      return;
    }
    positions.set(column, index);
  });
  for (const column of TENANT_SHEET_REQUIRED_COLUMNS) {
    if (!positions.has(column)) errors.push(issue(header.row, column, 'header_mismatch'));
  }
  if (errors.length > 0) return { ok: false, errors };

  const [record, extra] = records;
  if (record === undefined) return failed(issue(header.row + 1, null, 'row_missing'));
  // Welche der Zeilen gemeint ist, kann die Prüfung nicht wissen; sie liest dann keine.
  if (extra !== undefined) return failed(issue(extra.row, null, 'row_extra'));

  record.cells.forEach((value, index) => {
    if ((unnamed.has(index) || index >= header.cells.length) && value.trim() !== '') {
      errors.push(issue(record.row, importColumnLetter(index), 'header_mismatch'));
    }
  });

  // Leerzeichen am Rand einer Zelle zählen nicht.
  const cell = (column: TenantSheetColumnName): string =>
    (record.cells[positions.get(column) ?? -1] ?? '').trim();
  const parsed = CreateTenantInputSchema.safeParse({
    name: cell('Name'),
    timezone: cell('Zeitzone'),
    business_day_cutoff: cell('Tagesgrenze'),
    transfer_phone: cell('Durchstellnummer'),
  });
  // Eine fehlende Spalte zählt wie eine leere Zelle.
  const contact = SetTenantContactBodySchema.safeParse({
    street_line: cell('Straße und Hausnummer'),
    postal_code: cell('PLZ'),
    city: cell('Ort'),
    phone: cell('Telefon'),
  });
  if (!parsed.success || !contact.success) {
    const invalid = new Set(
      [...(parsed.error?.issues ?? []), ...(contact.error?.issues ?? [])].map((i) => i.path[0]),
    );
    const before = errors.length;
    for (const column of COLUMNS) {
      if (invalid.has(FIELD_OF_COLUMN[column])) {
        errors.push(issue(record.row, column, 'value_invalid'));
      }
    }
    // Ein Fehler ohne zuordenbare Spalte darf nie als gültig durchgehen.
    if (errors.length === before) errors.push(issue(record.row, null, 'value_invalid'));
    return { ok: false, errors };
  }
  errors.push(...sameAsPhone(record.row, parsed.data.transfer_phone, contact.data.phone));
  if (errors.length > 0) return { ok: false, errors };
  const given = Object.values(contact.data).some((value) => value !== null);
  return { ok: true, input: parsed.data, contact: given ? contact.data : undefined };
}
