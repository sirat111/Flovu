import {
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_CSV_COLUMNS,
  MAX_IMPORT_CSV_ROWS,
  MAX_IMPORT_ISSUES_PER_SHEET,
} from '@fluvo/schemas';
import { requiredValueIssues, type RequiredValueReason } from './required-values.js';
import {
  ANSWER_COLUMN,
  DATA_SHEETS,
  EXAMPLE_MARK,
  NOTE_COLUMN,
  QUESTION_COLUMN,
  QUESTION_COLUMNS,
  QUESTIONS_SHEET,
  TEMPLATE_EXAMPLES,
  type CustomerCsv,
  type DataSheetSpec,
} from './sheets.js';
import { readWorkbook, type SheetCell, type WorkbookSheet } from './xlsx-read.js';
import { columnLetter, type WriteCell } from './xlsx-write.js';

// Wandelt eine ausgefüllte Erfassungsvorlage in die CSV-Dateien von `pnpm onboard` um (UTF-8 mit BOM, Semikolon,
// Windows-Zeilenende, wie Excel „CSV UTF-8“ speichert). Rein: Bytes hinein, Dateien oder Meldungen heraus.
//
// Geprüft wird nur, was der Import selbst nicht sehen kann oder was die Vorlage verlangt: dass jedes Blatt da und
// sichtbar ist und keine verbundenen Zellen hat, die Kopfzeile nur Spalten des Imports trägt und alle Pflichtspalten
// samt „Hinweis“ hat, dass jede Zelle Text ist (keine Zahl, keine Formel, kein Text, der beim Öffnen der CSV als Formel
// liefe), dass rechts der Kopfzeile nichts steht, dass keine Beispielzeile übrig ist und jede Frage an den Kunden eine
// Antwort hat. Dazu die Pflichtangaben: Keine fehlt, und die der Stammdaten stimmen (required-values.ts), denn die
// umgewandelte Fassung ist die, die der Kunde bestätigt. Alle übrigen Werte prüft danach der Probelauf von
// `pnpm onboard`.
//
// Die Zeilennummern bleiben erhalten: Eine leere Zeile im Blatt wird eine leere Zeile in der Datei. So nennt eine
// Meldung des Probelaufs dieselbe Zeile wie Excel. Meldungen nennen Blatt, Zelle und Grund, nie einen Zelleninhalt.

export type ConvertIssueReason =
  | RequiredValueReason
  | 'not_xlsx'
  | 'too_large'
  | 'damaged'
  | 'sheet_missing'
  | 'sheet_hidden'
  | 'sheet_empty'
  | 'header_missing'
  | 'header_unknown'
  | 'header_duplicate'
  | 'cell_not_text'
  | 'cell_formula'
  | 'cell_invalid_char'
  | 'cell_formula_like'
  | 'cell_merged'
  | 'cell_hidden'
  | 'cell_outside_header'
  | 'row_only_note'
  | 'example_row'
  | 'question_open'
  | 'too_many_rows'
  | 'too_many_columns'
  | 'file_too_large'
  | 'too_many_issues';

export const CONVERT_ISSUE_TEXT: Readonly<Record<ConvertIssueReason, string>> = {
  not_xlsx: 'keine Excel-Datei (.xlsx) oder mit Kennwort geschützt',
  too_large: 'Datei zu groß',
  damaged: 'Datei beschädigt oder nicht von einem Tabellenprogramm',
  sheet_missing: 'Blatt fehlt (Name wie in der Vorlage)',
  sheet_hidden:
    'ausgeblendetes Blatt: in Excel einblenden, prüfen und löschen oder sichtbar lassen',
  sheet_empty: 'Pflichtblatt ohne Zeilen',
  header_missing: 'Pflichtspalte fehlt in der Kopfzeile',
  header_unknown: 'unbekannte oder leere Spalte in der Kopfzeile (Kopfzeile wie in der Vorlage)',
  header_duplicate: 'Spalte doppelt in der Kopfzeile',
  cell_not_text:
    'Zahl oder Datum statt Text: Zelle als Text formatieren und den Wert neu eintippen',
  cell_formula: 'Formel: Wert als Text eintragen',
  cell_invalid_char: 'unzulässiges Steuer- oder Sonderzeichen',
  cell_formula_like:
    'beginnt mit =, +, -, @ oder Tabulator und liefe beim Öffnen der CSV als Formel: anders beginnen',
  cell_merged: 'verbundene Zellen: Verbund aufheben, jeden Wert in seine Zelle schreiben',
  cell_hidden:
    'ausgeblendete Zeilen oder Spalten (auch durch einen Filter): einblenden, prüfen, Filter entfernen',
  cell_outside_header: 'Wert rechts der Kopfzeile, in keiner Spalte',
  value_missing: 'Pflichtangabe fehlt: Zelle ausfüllen',
  price_missing: 'Pflichtangabe fehlt: Preis in mindestens einer Größe eintragen',
  name_invalid:
    'kein gültiger Name: eine Zeile, höchstens 120 Zeichen; im Zweifel neu eintippen statt einfügen',
  timezone_invalid: 'keine gültige Zeitzone: wie Europe/Berlin eintragen',
  cutoff_invalid: 'keine gültige Tagesgrenze: HH:MM eintragen, nicht 02:00 bis 02:59',
  transfer_phone_invalid:
    'keine wählbare Rufnummer: nur die Nummer eintippen (+49 … oder 0 …), alles andere in die Spalte „Hinweis“',
  transfer_phone_not_allowed:
    'diese Nummer geht nicht: nur eine deutsche Mobil- oder Festnetznummer, keine Sondernummer',
  transfer_phone_same:
    'dieselbe Nummer wie in der Spalte Telefon: eine andere eintragen, sonst klingelt der Anruf wieder dort',
  row_only_note: 'Zeile nur mit Hinweis: löschen oder die Angaben ergänzen',
  example_row: 'BEISPIEL-Zeile der Vorlage: löschen',
  question_open: 'Frage an den Kunden ohne Antwort',
  too_many_rows: 'zu viele Zeilen',
  too_many_columns: 'zu viele Spalten',
  file_too_large: 'Inhalt zu groß für den Import',
  too_many_issues: 'zu viele Fehler, Prüfung des Blatts abgebrochen',
};

export interface ConvertIssue {
  readonly sheet: string | null;
  // Excel-Adresse wie `D7`; `null` betrifft das ganze Blatt.
  readonly cell: string | null;
  // Fester Spaltenname aus dem Import: die fehlende Spalte oder die der beanstandeten Pflichtangabe.
  readonly column: string | null;
  readonly reason: ConvertIssueReason;
}

export interface ConvertedFile {
  readonly file: CustomerCsv;
  readonly bytes: Uint8Array;
  // Datenzeilen ohne Kopfzeile und ohne leere Zeilen.
  readonly rows: number;
}

export type ConvertResult =
  | {
      readonly ok: true;
      readonly files: readonly ConvertedFile[];
      readonly omitted: readonly CustomerCsv[];
    }
  | { readonly ok: false; readonly issues: readonly ConvertIssue[] };

const isBlank = (cell: SheetCell | undefined): boolean =>
  cell === undefined || (cell.kind === 'text' && cell.text.trim() === '');

const textOf = (cell: SheetCell | undefined): string => (cell?.kind === 'text' ? cell.text : '');

const address = (column: number, row: number): string => `${columnLetter(column)}${String(row)}`;

// Excel vergleicht Blatt- und Spaltennamen ohne Groß- und Kleinschreibung; ein auf dem Mac getipptes „Ö“ kann zerlegt
// (NFD) ankommen.
const nameKey = (name: string): string => name.normalize('NFC').trim().toLowerCase();

// XML kann diese Zeichen nicht tragen, der Import nimmt sie nicht an, und auf einem Bon ergäben sie Müll.
const INVALID_CHAR =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// Was ein Tabellenprogramm beim Öffnen der CSV als Formel ausführen würde. Ein Vorzeichen vor einer Ziffer bleibt
// erlaubt: „+49 30 …“ ist eine Telefonnummer, „-1 Stück“ ein Hinweis. Folgt danach aber ein Verweis auf ein anderes
// Programm (`|`), ein Blatt (`!`) oder ein Funktionsaufruf, ist es eine Formel.
const FORMULA_START = /^(?:[=@\t\r]|[+-](?!\d))/;
const FORMULA_INSIDE = /[|!]|[A-Za-z_][A-Za-z0-9_.]*\(/;
const isFormulaLike = (text: string): boolean =>
  FORMULA_START.test(text) || (/^[+-]\d/.test(text) && FORMULA_INSIDE.test(text));

// Ein Steuerzeichen ist auch in einer Zelle ein Fehler, die nach `trim` leer aussähe.
const isSignificant = (cell: SheetCell): boolean =>
  !isBlank(cell) || (cell.kind === 'text' && INVALID_CHAR.test(cell.text));

class SheetIssues {
  readonly list: ConvertIssue[] = [];
  stopped = false;
  private readonly sheet: string;

  constructor(sheet: string) {
    this.sheet = sheet;
  }

  add(cell: string | null, reason: ConvertIssueReason, column: string | null = null): void {
    if (this.stopped) return;
    if (this.list.length >= MAX_IMPORT_ISSUES_PER_SHEET) {
      this.list.push({
        sheet: this.sheet,
        cell: null,
        column: null,
        reason: 'too_many_issues',
      });
      this.stopped = true;
      return;
    }
    this.list.push({ sheet: this.sheet, cell, column, reason });
  }
}

interface Header {
  // Spalte ab 0 → fester Name aus dem Import.
  readonly names: readonly string[];
}

function readHeader(
  sheet: WorkbookSheet,
  allowed: readonly string[],
  required: readonly string[],
  issues: SheetIssues,
): Header | undefined {
  const row = sheet.rows.get(1) ?? new Map<number, SheetCell>();
  const last = Math.max(-1, ...[...row.entries()].filter(([, c]) => !isBlank(c)).map(([i]) => i));
  if (last + 1 > MAX_IMPORT_CSV_COLUMNS) {
    issues.add(null, 'too_many_columns');
    return undefined;
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i <= last; i++) {
    const cell = row.get(i);
    const ref = address(i, 1);
    if (cell !== undefined && cell.kind !== 'text') {
      issues.add(ref, cell.kind === 'formula' ? 'cell_formula' : 'cell_not_text');
      names.push('');
      continue;
    }
    const typed = nameKey(textOf(cell));
    const name = allowed.find((a) => nameKey(a) === typed);
    if (name === undefined) {
      issues.add(ref, 'header_unknown');
    } else if (seen.has(name)) {
      issues.add(ref, 'header_duplicate');
    } else {
      seen.add(name);
    }
    names.push(name ?? '');
  }
  for (const column of required) if (!seen.has(column)) issues.add(null, 'header_missing', column);
  return { names };
}

// Inhalt einer Zeile ohne die Spalte „Hinweis“, nach Spaltennamen, zum Vergleich mit den Beispielzeilen der Vorlage.
function contentKey(columns: readonly string[], valueOf: (column: string) => string): string {
  return JSON.stringify(
    columns.filter((c) => c !== NOTE_COLUMN).map((c) => valueOf(c).normalize('NFC').trim()),
  );
}

// Beispielzeilen: jede mit dem festen Wort in „Hinweis“, und dazu die Zeilen, die einer Beispielzeile der Vorlage
// gleichen, sobald alle Beispielzeilen des Blatts noch da sind. Das ist der Fall, wenn jemand die ganze Spalte
// „Hinweis“ geleert hat. Eine einzelne gleiche Zeile kann echt sein (Öffnungszeiten wie im Beispiel).
function exampleRows(
  sheet: WorkbookSheet,
  header: Header,
  examples: readonly (readonly WriteCell[])[],
  columns: readonly string[],
): ReadonlySet<number> {
  const note = header.names.indexOf(NOTE_COLUMN);
  const marked = new Set<number>();
  const byContent = new Map<string, number[]>();
  for (const [r, cells] of sheet.rows) {
    if (r < 2) continue;
    if (note !== -1 && textOf(cells.get(note)).trim().startsWith(EXAMPLE_MARK)) marked.add(r);
    const key = contentKey(columns, (c) => textOf(cells.get(header.names.indexOf(c))));
    const list = byContent.get(key);
    if (list === undefined) byContent.set(key, [r]);
    else list.push(r);
  }
  const keys = examples.map((row) =>
    contentKey(columns, (c) => {
      const cell = row[columns.indexOf(c)];
      return typeof cell === 'string'
        ? cell
        : cell !== undefined && 'text' in cell
          ? cell.text
          : '';
    }),
  );
  if (keys.length > 0 && keys.every((k) => byContent.has(k)))
    for (const k of keys) for (const r of byContent.get(k) ?? []) marked.add(r);
  return marked;
}

function cellIssue(cell: SheetCell): ConvertIssueReason | null {
  if (cell.kind === 'formula') return 'cell_formula';
  if (cell.kind !== 'text') return 'cell_not_text';
  if (INVALID_CHAR.test(cell.text)) return 'cell_invalid_char';
  return isFormulaLike(cell.text) ? 'cell_formula_like' : null;
}

// Pflichtangaben einer Zeile. Eine Spalte, die in der Kopfzeile fehlt, und eine Zelle, die schon beanstandet ist
// (`reported`), werden nicht noch einmal gemeldet. Steht nur in Spalten etwas, die der Import nicht liest, ist die Zeile
// überflüssig, nicht lückenhaft.
function checkRequired(
  spec: DataSheetSpec,
  header: Header,
  cells: ReadonlyMap<number, SheetCell>,
  r: number,
  reported: ReadonlySet<number>,
  issues: SheetIssues,
): void {
  const filled = [...cells]
    .filter(([i, cell]) => i < header.names.length && isSignificant(cell))
    .map(([i]) => i);
  if (filled.length === 0) return;
  if (filled.every((i) => spec.unread.includes(header.names[i] ?? ''))) {
    if (!filled.some((i) => reported.has(i)))
      issues.add(address(Math.min(...filled), r), 'row_only_note');
    return;
  }
  const place = (column: string): number => header.names.indexOf(column);
  const checkable = (column: string): boolean =>
    place(column) !== -1 && !reported.has(place(column));
  const valueOf = (column: string): string => textOf(cells.get(place(column))).trim();
  for (const { column, reason } of requiredValueIssues(spec, checkable, valueOf))
    issues.add(address(place(column), r), reason, column);
}

// Letzte Zeile mit Inhalt unter der Kopfzeile (1, wenn keine).
function lastFilledRow(sheet: WorkbookSheet): number {
  let last = 1;
  for (const [r, cells] of sheet.rows)
    if (r > last && [...cells.values()].some(isSignificant)) last = r;
  return last;
}

// Adresse der Zelle „Hinweis“ einer Zeile; fehlt die Spalte, ist das schon gemeldet.
const noteRef = (header: Header, r: number): string | null => {
  const note = header.names.indexOf(NOTE_COLUMN);
  return note === -1 ? null : address(note, r);
};

// Prüft die Datenzeilen eines Blatts; liefert die Zeilen als Text, Lücken als leere Zeilen. Die Länge wird laufend
// gezählt, damit ein zu großes Blatt nie erst ganz zusammengebaut wird.
function readBody(
  spec: DataSheetSpec,
  sheet: WorkbookSheet,
  header: Header,
  examples: ReadonlySet<number>,
  issues: SheetIssues,
): string[][] {
  const width = header.names.length;
  const lastRow = lastFilledRow(sheet);
  const body: string[][] = [];
  let size = 0;
  for (let r = 2; r <= lastRow && !issues.stopped; r++) {
    const cells = sheet.rows.get(r) ?? new Map<number, SheetCell>();
    if (examples.has(r)) {
      issues.add(noteRef(header, r), 'example_row');
      body.push([]);
      continue;
    }
    const reported = new Set<number>();
    for (const [i, cell] of [...cells.entries()].sort(([a], [b]) => a - b)) {
      if (!isSignificant(cell)) continue;
      const reason = i < width ? cellIssue(cell) : 'cell_outside_header';
      if (reason === null) continue;
      issues.add(address(i, r), reason);
      reported.add(i);
    }
    checkRequired(spec, header, cells, r, reported, issues);
    const row = Array.from({ length: width }, (_, i) => textOf(cells.get(i)));
    // Zeichen sind höchstens so viele wie Bytes in UTF-8; dazu je Zelle ein Trennzeichen.
    size += row.reduce((n, c) => n + c.length + 1, 0);
    if (size > MAX_IMPORT_CSV_BYTES) {
      issues.add(null, 'file_too_large');
      return [];
    }
    body.push(row);
  }
  return body;
}

function csvField(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function toCsv(rows: readonly (readonly string[])[], width: number): Uint8Array {
  // Eine leere Zeile bleibt leer, damit die Zeilennummern stimmen; der Import überspringt sie.
  const lines = rows.map((cells) =>
    cells.every((c) => c.trim() === '')
      ? ''
      : Array.from({ length: width }, (_, i) => csvField(cells[i] ?? '')).join(';'),
  );
  return new TextEncoder().encode(`﻿${lines.join('\r\n')}\r\n`);
}

const QUESTION_HEADERS = QUESTION_COLUMNS.map((c) => c.header);
// Diese Spalten füllt erst die Klärung; Inhalt in jeder anderen Spalte macht die Zeile zu einer Frage.
const SETTLED_COLUMNS = new Set([ANSWER_COLUMN, 'Geklärt am']);

function checkQuestionRow(
  cells: ReadonlyMap<number, SheetCell>,
  r: number,
  header: Header,
  issues: SheetIssues,
): void {
  const answer = header.names.indexOf(ANSWER_COLUMN);
  const answerCell = cells.get(answer);
  const asked = [...cells].some(
    ([i, c]) =>
      i < header.names.length && !SETTLED_COLUMNS.has(header.names[i] ?? '') && !isBlank(c),
  );
  if (answerCell !== undefined && answerCell.kind === 'formula')
    issues.add(address(answer, r), 'cell_formula');
  else if (answerCell !== undefined && answerCell.kind !== 'text')
    issues.add(address(answer, r), 'cell_not_text');
  else if (asked && isBlank(answerCell)) issues.add(address(answer, r), 'question_open');
  for (const [i, c] of [...cells].sort(([a], [b]) => a - b))
    if (i >= header.names.length && !isBlank(c)) issues.add(address(i, r), 'cell_outside_header');
}

function checkQuestions(sheet: WorkbookSheet, issues: SheetIssues): void {
  const required = [QUESTION_COLUMN, ANSWER_COLUMN, NOTE_COLUMN];
  const header = readHeader(sheet, QUESTION_HEADERS, required, issues);
  if (header === undefined || header.names.indexOf(ANSWER_COLUMN) === -1) return;
  const examples = exampleRows(sheet, header, TEMPLATE_EXAMPLES[QUESTIONS_SHEET], QUESTION_HEADERS);
  for (const r of [...sheet.rows.keys()].filter((n) => n > 1).sort((a, b) => a - b)) {
    const cells = sheet.rows.get(r);
    if (cells === undefined || issues.stopped) continue;
    if (examples.has(r)) issues.add(noteRef(header, r), 'example_row');
    else checkQuestionRow(cells, r, header, issues);
  }
}

function convertSheet(
  spec: DataSheetSpec,
  sheet: WorkbookSheet | undefined,
  issues: SheetIssues,
): { file: ConvertedFile } | { omitted: CustomerCsv } | undefined {
  if (sheet === undefined) return void issues.add(null, 'sheet_missing');
  if (sheet.merged) return void issues.add(null, 'cell_merged');
  if (sheet.hiddenCells) return void issues.add(null, 'cell_hidden');
  const header = readHeader(sheet, spec.allowed, [...spec.required, NOTE_COLUMN], issues);
  if (header === undefined) return undefined;
  // Vor dem Vergleich mit den Beispielzeilen, damit ein riesiges Blatt gar nicht erst durchsucht wird.
  if (lastFilledRow(sheet) > MAX_IMPORT_CSV_ROWS) return void issues.add(null, 'too_many_rows');
  const columns = spec.columns.map((c) => c.header);
  const examples = exampleRows(sheet, header, TEMPLATE_EXAMPLES[spec.sheet], columns);
  const body = readBody(spec, sheet, header, examples, issues);
  const rows = body.filter((cells) => cells.some((c) => c.trim() !== '')).length;
  if (rows === 0) {
    if (issues.list.length > 0) return undefined;
    if (spec.optional) return { omitted: spec.file };
    issues.add(null, 'sheet_empty');
    return undefined;
  }
  const csv = toCsv([header.names, ...body], header.names.length);
  if (csv.byteLength > MAX_IMPORT_CSV_BYTES) issues.add(null, 'file_too_large');
  return { file: { file: spec.file, bytes: csv, rows } };
}

export function convertWorkbook(bytes: Uint8Array): ConvertResult {
  const workbook = readWorkbook(bytes);
  if (!workbook.ok) {
    return {
      ok: false,
      issues: [{ sheet: null, cell: null, column: null, reason: workbook.error }],
    };
  }
  // Ein ausgeblendetes Blatt sieht niemand, der die Datei in Excel prüft. Sein Name bleibt aus der Meldung: Er kann
  // alles Mögliche tragen.
  const hidden = workbook.sheets.filter((s) => s.hidden);
  if (hidden.length > 0) {
    return {
      ok: false,
      issues: hidden.map(() => ({
        sheet: null,
        cell: null,
        column: null,
        reason: 'sheet_hidden',
      })),
    };
  }
  const byName = new Map(workbook.sheets.map((s) => [nameKey(s.name), s]));
  const issues: ConvertIssue[] = [];
  const files: ConvertedFile[] = [];
  const omitted: CustomerCsv[] = [];

  for (const spec of DATA_SHEETS) {
    const sheetIssues = new SheetIssues(spec.sheet);
    const converted = convertSheet(spec, byName.get(nameKey(spec.sheet)), sheetIssues);
    if (converted !== undefined && 'file' in converted) files.push(converted.file);
    if (converted !== undefined && 'omitted' in converted) omitted.push(converted.omitted);
    issues.push(...sheetIssues.list);
  }

  const questions = new SheetIssues(QUESTIONS_SHEET);
  const questionSheet = byName.get(nameKey(QUESTIONS_SHEET));
  if (questionSheet === undefined) questions.add(null, 'sheet_missing');
  else if (questionSheet.merged) questions.add(null, 'cell_merged');
  else if (questionSheet.hiddenCells) questions.add(null, 'cell_hidden');
  else checkQuestions(questionSheet, questions);
  issues.push(...questions.list);

  return issues.length > 0 ? { ok: false, issues } : { ok: true, files, omitted };
}
