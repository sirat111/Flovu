import { MAX_IMPORT_CSV_ROWS } from '@fluvo/schemas';
import { z } from 'zod';
import {
  DATA_SHEETS,
  filledWorkbook,
  QUESTION_COLUMNS,
  QUESTIONS_SHEET,
  type SheetContent,
} from './sheets.js';
import type { WriteCell } from './xlsx-write.js';

// Füllt die Erfassungsvorlage aus einer JSON-Datei, wie sie der Skill „Karte erfassen“ aus einer öffentlichen Quelle
// schreibt: je Blatt eine Liste von Zeilen, je Zeile die Zellen in der Reihenfolge der Spalten. Eine Zelle ist Text oder
// `{ "text": …, "mark": "gelb" | "rot" }` für eine Lücke oder etwas, das flovu so nicht abbilden kann. Fehlende Blätter
// bleiben leer. Jede markierte Zelle braucht eine Frage im Blatt „Offene Fragen“ mit Blatt und Zeile, sonst ginge die
// Lücke beim Umwandeln verloren. Meldungen nennen Blatt und Excel-Zeile, nie einen Zelleninhalt oder einen unbekannten
// Blattnamen.

export type FillIssueReason =
  | 'not_object'
  | 'sheet_unknown'
  | 'sheet_not_list'
  | 'cell_invalid'
  | 'row_too_long'
  | 'too_many_rows'
  | 'mark_without_question';

export interface FillIssue {
  readonly sheet: string | null;
  // Zeile wie in Excel (Kopfzeile = 1).
  readonly row: number | null;
  readonly reason: FillIssueReason;
}

export type FillResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly issues: readonly FillIssue[] };

export const FILL_ISSUE_TEXT: Readonly<Record<FillIssueReason, string>> = {
  not_object: 'die Datei ist kein Objekt mit Blättern als Schlüssel',
  sheet_unknown:
    'ein Blatt gibt es in der Vorlage nicht (Namen genau wie die Blätter, mit Umlauten)',
  sheet_not_list: 'das Blatt ist keine Liste von Zeilen',
  cell_invalid: 'eine Zelle ist weder Text noch { "text": …, "mark": "gelb" | "rot" }',
  row_too_long: 'die Zeile hat mehr Zellen als das Blatt Spalten',
  too_many_rows: 'zu viele Zeilen',
  mark_without_question:
    'gelb oder rot markierte Zelle ohne Frage im Blatt „Offene Fragen“ (Blatt und Zeile eintragen)',
};

const MARK_STYLE = { gelb: 'yellow', rot: 'red' } as const;

const CellSchema = z.union([
  z.string(),
  z.strictObject({ text: z.string(), mark: z.enum(['gelb', 'rot']) }),
]);
const RowSchema = z.array(CellSchema);
const SheetsSchema = z.record(z.string(), z.unknown());

const WIDTH: ReadonlyMap<string, number> = new Map([
  ...DATA_SHEETS.map((s): [string, number] => [s.sheet, s.columns.length]),
  [QUESTIONS_SHEET, QUESTION_COLUMNS.length],
]);

function toCell(cell: z.infer<typeof CellSchema>): WriteCell {
  return typeof cell === 'string' ? cell : { text: cell.text, style: MARK_STYLE[cell.mark] };
}

function rowsOf(sheet: string, value: unknown, issues: FillIssue[]): (readonly WriteCell[])[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push({ sheet, row: null, reason: 'sheet_not_list' });
    return [];
  }
  // Wie der Umwandler: Die letzte Excel-Zeile (Kopfzeile + Daten) darf die Grenze des Imports nicht überschreiten.
  if (value.length + 1 > MAX_IMPORT_CSV_ROWS) {
    issues.push({ sheet, row: null, reason: 'too_many_rows' });
    return [];
  }
  const width = WIDTH.get(sheet) ?? 0;
  const rows: (readonly WriteCell[])[] = [];
  value.forEach((raw: unknown, i) => {
    const row = i + 2;
    const parsed = RowSchema.safeParse(raw);
    if (!parsed.success) issues.push({ sheet, row, reason: 'cell_invalid' });
    else if (parsed.data.length > width) issues.push({ sheet, row, reason: 'row_too_long' });
    else rows.push(parsed.data.map(toCell));
  });
  return rows;
}

export function fillWorkbook(input: unknown): FillResult {
  const parsed = Array.isArray(input) ? undefined : SheetsSchema.safeParse(input);
  if (parsed === undefined || !parsed.success)
    return { ok: false, issues: [{ sheet: null, row: null, reason: 'not_object' }] };
  const sheets = parsed.data;
  if (Object.keys(sheets).some((name) => !WIDTH.has(name)))
    return { ok: false, issues: [{ sheet: null, row: null, reason: 'sheet_unknown' }] };

  const issues: FillIssue[] = [];
  const content: SheetContent = {
    Stammdaten: rowsOf('Stammdaten', sheets['Stammdaten'], issues),
    Kategorien: rowsOf('Kategorien', sheets['Kategorien'], issues),
    Gerichte: rowsOf('Gerichte', sheets['Gerichte'], issues),
    Extras: rowsOf('Extras', sheets['Extras'], issues),
    Pflichtauswahl: rowsOf('Pflichtauswahl', sheets['Pflichtauswahl'], issues),
    Lieferzonen: rowsOf('Lieferzonen', sheets['Lieferzonen'], issues),
    Öffnungszeiten: rowsOf('Öffnungszeiten', sheets['Öffnungszeiten'], issues),
    [QUESTIONS_SHEET]: rowsOf(QUESTIONS_SHEET, sheets[QUESTIONS_SHEET], issues),
  };
  checkMarks(content, issues);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, bytes: filledWorkbook(content) };
}

const plain = (cell: WriteCell | undefined): string =>
  typeof cell === 'string' ? cell : cell !== undefined && 'text' in cell ? cell.text : '';

function checkMarks(content: SheetContent, issues: FillIssue[]): void {
  const asked = new Set(
    content[QUESTIONS_SHEET].map((q) => `${plain(q[0]).trim()}|${plain(q[1]).trim()}`),
  );
  for (const spec of DATA_SHEETS) {
    content[spec.sheet].forEach((cells, i) => {
      const row = i + 2;
      const marked = cells.some((c) => typeof c !== 'string' && 'style' in c);
      if (marked && !asked.has(`${spec.sheet}|${String(row)}`))
        issues.push({ sheet: spec.sheet, row, reason: 'mark_without_question' });
    });
  }
}
