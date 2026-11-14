import {
  CreateTenantInputSchema,
  importColumnLetter,
  importLookupKey,
  readImportCsv,
  TENANT_SHEET,
  TENANT_SHEET_IGNORED_COLUMNS,
  TenantSheetColumnNameSchema,
  type CreateTenantInput,
  type TenantSheetColumn,
  type TenantSheetColumnName,
  type TenantSheetIssue,
  type TenantSheetIssueReason,
} from '@fluvo/schemas';

// Stammdaten eines neuen Restaurants aus `restaurant.csv` (Format in @fluvo/schemas, tenant-import.ts), rein und ohne
// Datenbank: entweder die geprüfte Eingabe für das Anlegen, oder alle Fehler der Datei auf einmal. Die Werte prüft
// dasselbe Schema, mit dem das Restaurant angelegt wird. Meldungen nennen nie einen Zelleninhalt.

export type TenantImportPlanResult =
  | { readonly ok: true; readonly input: CreateTenantInput }
  | { readonly ok: false; readonly errors: readonly TenantSheetIssue[] };

const COLUMNS = TenantSheetColumnNameSchema.options;

const FIELD_OF_COLUMN: Readonly<Record<TenantSheetColumnName, keyof CreateTenantInput>> = {
  Name: 'name',
  Zeitzone: 'timezone',
  Tagesgrenze: 'business_day_cutoff',
};

const issue = (
  row: number | null,
  column: TenantSheetColumn | null,
  reason: TenantSheetIssueReason,
): TenantSheetIssue => ({ sheet: TENANT_SHEET, row, column, reason });

const failed = (...errors: TenantSheetIssue[]): TenantImportPlanResult => ({ ok: false, errors });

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
  for (const column of COLUMNS) {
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
  });
  if (!parsed.success) {
    const invalid = new Set(parsed.error.issues.map((i) => i.path[0]));
    for (const column of COLUMNS) {
      if (invalid.has(FIELD_OF_COLUMN[column])) {
        errors.push(issue(record.row, column, 'value_invalid'));
      }
    }
    // Ein Fehler ohne zuordenbare Spalte darf nie als gültig durchgehen.
    if (errors.length === 0) errors.push(issue(record.row, null, 'value_invalid'));
    return { ok: false, errors };
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, input: parsed.data };
}
