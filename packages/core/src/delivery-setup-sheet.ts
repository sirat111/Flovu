import {
  DELIVERY_SETUP_IGNORED_COLUMNS,
  importColumnLetter,
  importLookupKey,
  MAX_IMPORT_ISSUES_PER_SHEET,
  readImportCsv,
  type CsvReadError,
} from '@fluvo/schemas';

// Gemeinsames Lesen der zwei freiwilligen Dateien der Einrichtung (lieferzonen.csv, oeffnungszeiten.csv; Format in
// @fluvo/schemas, delivery-setup-import.ts): Kopfzeile erkennen, Zeilen den Spalten zuordnen, Fehler sammeln und
// ordnen. Wie die Kartendateien (plan-menu-import.ts), aber je Planer eine Datei. Meldungen tragen nur Werte aus dem
// Format; welche Datei sie meinen, setzt der Planer.

// Spalte einer Meldung: fester Name aus dem Format oder Excel-Buchstabe. Das Schema der Datei prüft am Ende, welcher.
export interface SetupFinding<Reason extends string> {
  readonly row: number | null;
  readonly column: string | null;
  readonly reason: Reason;
}

// Gründe, die schon das Lesen der Datei ergibt.
export type SetupSheetReason = CsvReadError | 'header_mismatch' | 'too_many_issues';

export interface SetupSheetSpec<Column extends string> {
  // Alle erkannten Spalten, in der Folge des Formats; danach werden Meldungen einer Zeile geordnet.
  readonly columns: readonly Column[];
  readonly required: readonly Column[];
}

export interface SetupRow<Column extends string> {
  // Excel-Zeile.
  readonly row: number;
  // Rohtext je erkannter Spalte; eine fehlende Spalte zählt wie eine leere Zelle.
  readonly cell: (column: Column) => string;
}

// Sammelt Fehler, jede Meldung einmal, höchstens MAX_IMPORT_ISSUES_PER_SHEET. Danach steht einmal `too_many_issues`
// da, und die Datei gilt als abgebrochen: Eine falsch gewählte Datei soll keine Flut an Meldungen erzeugen.
export class SetupFindings<Reason extends string> {
  readonly errors: SetupFinding<Reason | SetupSheetReason>[] = [];
  private readonly seen = new Set<string>();
  private stopped = false;

  error(row: number | null, column: string | null, reason: Reason | SetupSheetReason): void {
    if (this.stopped) return;
    const key = `${row}|${column}|${reason}`;
    if (this.seen.has(key)) return;
    if (this.seen.size >= MAX_IMPORT_ISSUES_PER_SHEET) {
      this.stopped = true;
      this.errors.push({ row: null, column: null, reason: 'too_many_issues' });
      return;
    }
    this.seen.add(key);
    this.errors.push({ row, column, reason });
  }

  get isStopped(): boolean {
    return this.stopped;
  }
}

// `undefined`: Die Datei ist nicht lesbar oder ihre Kopfzeile passt nicht; gemeldet ist das schon.
export function readSetupSheet<Column extends string, Reason extends string>(
  bytes: Uint8Array,
  spec: SetupSheetSpec<Column>,
  findings: SetupFindings<Reason>,
): SetupRow<Column>[] | undefined {
  const read = readImportCsv(bytes);
  if (!read.ok) {
    findings.error(read.row, null, read.error);
    return undefined;
  }
  const [header, ...records] = read.records;
  if (header === undefined) {
    findings.error(1, null, 'header_mismatch');
    return undefined;
  }

  // Spalte → Platz in der Kopfzeile. Leere Kopfzellen bleiben namenlos; was darunter steht, ist ein Fehler.
  const known = new Map(spec.columns.map((c) => [importLookupKey(c), c] as const));
  const ignored = new Set(DELIVERY_SETUP_IGNORED_COLUMNS.map(importLookupKey));
  const positions = new Map<Column, number>();
  const unnamed = new Set<number>();
  let headerOk = true;
  header.cells.forEach((label, index) => {
    const key = importLookupKey(label);
    if (key === '') {
      unnamed.add(index);
      return;
    }
    if (ignored.has(key)) return;
    const column = known.get(key);
    if (column === undefined || positions.has(column)) {
      findings.error(header.row, importColumnLetter(index), 'header_mismatch');
      headerOk = false;
      return;
    }
    positions.set(column, index);
  });
  for (const column of spec.required) {
    if (!positions.has(column)) {
      findings.error(header.row, column, 'header_mismatch');
      headerOk = false;
    }
  }
  if (!headerOk) return undefined;

  return records.map((record) => {
    record.cells.forEach((value, index) => {
      if ((unnamed.has(index) || index >= header.cells.length) && value.trim() !== '') {
        findings.error(record.row, importColumnLetter(index), 'header_mismatch');
      }
    });
    return {
      row: record.row,
      cell: (column: Column) => record.cells[positions.get(column) ?? -1] ?? '',
    };
  });
}

// Umkehrung von importColumnLetter: Platz ab 0.
function letterIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// Nach Zeile, dann in der Spaltenfolge des Formats; Excel-Buchstaben dahinter, Meldungen der ganzen Datei vorn, der
// Abbruch ganz hinten. Sonst bleibt die Folge des Sammelns.
export function orderSetupFindings<
  T extends {
    readonly row: number | null;
    readonly column: string | null;
    readonly reason: string;
  },
>(list: readonly T[], columns: readonly string[]): T[] {
  const key = (finding: T): [number, number] => {
    const known = finding.column === null ? -1 : columns.indexOf(finding.column);
    const column =
      finding.column !== null && known === -1
        ? columns.length + letterIndex(finding.column)
        : known;
    const row = finding.reason === 'too_many_issues' ? Number.MAX_SAFE_INTEGER : (finding.row ?? 0);
    return [row, column];
  };
  return [...list].sort((a, b) => {
    const [ra, ca] = key(a);
    const [rb, cb] = key(b);
    return ra - rb || ca - cb;
  });
}
