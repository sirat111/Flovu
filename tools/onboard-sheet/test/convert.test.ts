import { describe, expect, it } from 'vitest';
import { readImportCsv } from '@fluvo/schemas';
import { CONVERT_ISSUE_TEXT, convertWorkbook, type ConvertedFile } from '../src/convert.js';
import { SAMPLE_RESTAURANT } from '../src/sample-restaurant.js';
import {
  DATA_SHEETS,
  EXAMPLE_MARK,
  QUESTIONS_SHEET,
  TEMPLATE_EXAMPLES,
  filledWorkbook,
  templateWorkbook,
  type SheetContent,
} from '../src/sheets.js';
import { buildWorkbook, type WriteSheet } from '../src/xlsx-write.js';
import { patchPart } from './patch.js';

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function fileOf(files: readonly ConvertedFile[], name: string): ConvertedFile | undefined {
  return files.find((f) => f.file === name);
}

// Der erfundene Probe-Imbiss mit einzelnen Blättern ausgetauscht.
function sample(overrides: Partial<SheetContent> = {}): Uint8Array {
  return filledWorkbook({ ...SAMPLE_RESTAURANT, ...overrides });
}

// Inhalte, die in keiner Meldung stehen dürfen.
const SECRETS = ['Probe-Imbiss', 'Probeweg', 'Musterstadt', 'Kichererbsen', 'Dressing'];

describe('convertWorkbook', () => {
  it('writes every data sheet of the filled sample as a CSV file the import reads', () => {
    const result = convertWorkbook(sample());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.files.map((f) => f.file)).toEqual([
      'restaurant.csv',
      'kategorien.csv',
      'gerichte.csv',
      'extras.csv',
      'pflichtauswahl.csv',
      'lieferzonen.csv',
      'oeffnungszeiten.csv',
    ]);
    for (const file of result.files) {
      const read = readImportCsv(file.bytes);
      expect(read.ok, file.file).toBe(true);
    }
  });

  it('writes UTF-8 with byte order mark, semicolons and Windows line ends', () => {
    const result = convertWorkbook(sample());
    const restaurant = result.ok ? fileOf(result.files, 'restaurant.csv') : undefined;
    expect(restaurant).toBeDefined();
    if (restaurant === undefined) return;
    expect([...restaurant.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = decode(restaurant.bytes).replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe(
      'Name;Zeitzone;Tagesgrenze;Straße und Hausnummer;PLZ;Ort;Telefon;Durchstellnummer;Hinweis',
    );
    expect(lines[1]?.startsWith('Probe-Imbiss Musterstadt (erfunden);Europe/Berlin;04:00;')).toBe(
      true,
    );
    expect(restaurant.rows).toBe(1);
  });

  it('keeps the row numbers of the sheet, so a message of the import points to the same Excel row', () => {
    const items = SAMPLE_RESTAURANT.Gerichte;
    const withGap: SheetContent['Gerichte'] = [items[0] ?? [], [], [], ...items.slice(1)];
    const result = convertWorkbook(sample({ Gerichte: withGap }));
    const file = result.ok ? fileOf(result.files, 'gerichte.csv') : undefined;
    const read = file === undefined ? undefined : readImportCsv(file.bytes);
    expect(read?.ok && read.records.map((r) => r.row)).toEqual([
      1,
      2,
      ...items.slice(1).map((_, i) => i + 5),
    ]);
  });

  it('quotes semicolons, quotation marks and line breaks inside a cell', () => {
    const result = convertWorkbook(
      sample({
        Stammdaten: [
          [
            'Probe-Imbiss Musterstadt (erfunden)',
            'Europe/Berlin',
            '04:00',
            '',
            '',
            '',
            '',
            '+49 30 23125 119',
            'Hof; "hinten"\nlinks',
          ],
        ],
      }),
    );
    const file = result.ok ? fileOf(result.files, 'restaurant.csv') : undefined;
    const read = file === undefined ? undefined : readImportCsv(file.bytes);
    expect(read?.ok && read.records[1]?.cells[8]).toBe('Hof; "hinten"\nlinks');
  });

  it('leaves out an optional sheet without rows, so the import leaves that part untouched', () => {
    const result = convertWorkbook(sample({ Extras: [], Lieferzonen: [], Öffnungszeiten: [] }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.files.map((f) => f.file)).not.toContain('lieferzonen.csv');
    expect(result.omitted).toEqual(['extras.csv', 'lieferzonen.csv', 'oeffnungszeiten.csv']);
  });

  it('refuses the empty template: its example rows are still there', () => {
    const result = convertWorkbook(templateWorkbook());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(new Set(result.issues.map((i) => i.reason))).toEqual(new Set(['example_row']));
    expect(result.issues.find((i) => i.sheet === 'Gerichte')?.cell).toMatch(/^[A-Z]+2$/);
  });

  it('refuses while a question to the customer has no answer, naming only the row', () => {
    const result = convertWorkbook(
      sample({
        [QUESTIONS_SHEET]: [
          ['Gerichte', '4', 'Ist das Dressing vegan?', 'Ja', '2026-12-08', ''],
          ['Lieferzonen', '2', 'Liefert ihr nach Kichererbsen?', '', '', ''],
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ sheet: QUESTIONS_SHEET, cell: 'D3', column: null, reason: 'question_open' }],
    });
  });

  it('names a missing sheet and a missing or unknown column, never the header text', () => {
    const sheets: WriteSheet[] = DATA_SHEETS.filter((s) => s.sheet !== 'Kategorien').map((s) => ({
      name: s.sheet,
      columns: s.columns
        .filter((c) => !(s.sheet === 'Gerichte' && c.header === 'Allergene'))
        .map((c) => ({ header: c.header, width: c.width })),
      rows: [],
    }));
    const stamm = sheets.find((s) => s.name === 'Stammdaten');
    if (stamm === undefined) throw new Error('Testaufbau');
    stamm.columns = [
      ...stamm.columns,
      { header: 'Geheimspalte', width: 10 },
      { header: 'Name', width: 10 },
    ];
    sheets.push({
      name: QUESTIONS_SHEET,
      columns: [{ header: 'Frage an den Kunden', width: 10 }],
      rows: [],
    });
    const result = convertWorkbook(buildWorkbook(sheets));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(
      expect.arrayContaining([
        { sheet: 'Kategorien', cell: null, column: null, reason: 'sheet_missing' },
        { sheet: 'Gerichte', cell: null, column: 'Allergene', reason: 'header_missing' },
        { sheet: 'Stammdaten', cell: 'J1', column: null, reason: 'header_unknown' },
        { sheet: 'Stammdaten', cell: 'K1', column: null, reason: 'header_duplicate' },
      ]),
    );
    expect(JSON.stringify(result.issues)).not.toContain('Geheimspalte');
  });

  it('refuses numbers, formulas and values right of the header, naming sheet and cell', () => {
    const zones = SAMPLE_RESTAURANT.Lieferzonen;
    const first = zones[0] ?? [];
    const result = convertWorkbook(
      sample({
        Lieferzonen: [
          [first[0] ?? '', { number: 1067 }, ...first.slice(2)],
          [...(zones[1] ?? []), '', 'überzählig'],
        ],
        Öffnungszeiten: [['Di-So', { formula: 'B2' }, '22:00', '']],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      { sheet: 'Lieferzonen', cell: 'B2', column: null, reason: 'cell_not_text' },
      { sheet: 'Lieferzonen', cell: 'H3', column: null, reason: 'cell_outside_header' },
      { sheet: 'Öffnungszeiten', cell: 'B2', column: null, reason: 'cell_formula' },
    ]);
  });

  it('accepts a real note that merely mentions an example', () => {
    const result = convertWorkbook(
      sample({
        Stammdaten: [
          [
            'Probe-Imbiss Musterstadt (erfunden)',
            'Europe/Berlin',
            '04:00',
            '',
            '',
            '',
            '',
            '+49 30 23125 119',
            'zum Beispiel',
          ],
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('marks example rows with a fixed word that the template states', () => {
    expect(EXAMPLE_MARK).toBe('BEISPIEL');
  });

  it('has a German text for every reason, and no message carries a cell value', () => {
    for (const [reason, text] of Object.entries(CONVERT_ISSUE_TEXT))
      expect(text, reason).not.toBe('');
    const result = convertWorkbook(
      sample({
        [QUESTIONS_SHEET]: [
          ['Gerichte', '2', 'Probeweg Musterstadt Kichererbsen Dressing?', '', '', ''],
        ],
      }),
    );
    expect(result.ok).toBe(false);
    for (const secret of SECRETS) expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('requires the column Hinweis, so example rows stay recognisable', () => {
    const sheets: WriteSheet[] = DATA_SHEETS.map((s) => ({
      name: s.sheet,
      columns: s.columns.filter((c) => !(s.sheet === 'Gerichte' && c.header === 'Hinweis')),
      rows: [],
    }));
    const result = convertWorkbook(buildWorkbook(sheets));
    expect(result.ok === false && result.issues).toEqual(
      expect.arrayContaining([
        { sheet: 'Gerichte', cell: null, column: 'Hinweis', reason: 'header_missing' },
      ]),
    );
  });

  it('refuses the rows of the template even when their marks were cleared', () => {
    const unmarked = TEMPLATE_EXAMPLES.Gerichte.map((row) => [...row.slice(0, -1), '']);
    const result = convertWorkbook(
      sample({ Gerichte: [...SAMPLE_RESTAURANT.Gerichte, ...unmarked] }),
    );
    const first = SAMPLE_RESTAURANT.Gerichte.length + 2;
    expect(result).toEqual({
      ok: false,
      issues: unmarked.map((_, i) => ({
        sheet: 'Gerichte',
        cell: `Q${String(first + i)}`,
        column: null,
        reason: 'example_row',
      })),
    });
  });

  // Öffnungszeiten wie im Beispiel hat manches echte Restaurant; erst alle Beispielzeilen zusammen sind ein Rest.
  it('accepts a real row that happens to equal one example row', () => {
    const example = TEMPLATE_EXAMPLES.Öffnungszeiten[0] ?? [];
    const result = convertWorkbook(sample({ Öffnungszeiten: [[...example.slice(0, -1), '']] }));
    expect(result.ok).toBe(true);
  });

  it('refuses text that a spreadsheet would run as a formula once the CSV is opened', () => {
    const [first, ...rest] = SAMPLE_RESTAURANT.Gerichte;
    const named = (name: string) => [...(first ?? []).slice(0, 2), name, ...(first ?? []).slice(3)];
    const result = convertWorkbook(
      sample({
        Gerichte: [
          named('=HYPERLINK("https://example.invalid";"Pizza")'),
          named('@SUMME(1)'),
          named('+A1'),
          named('-Pizza'),
          named('	Pizza'),
          ...rest,
        ],
      }),
    );
    expect(result.ok === false && result.issues.map((i) => [i.cell, i.reason])).toEqual([
      ['C2', 'cell_formula_like'],
      ['C3', 'cell_formula_like'],
      ['C4', 'cell_formula_like'],
      ['C5', 'cell_formula_like'],
      ['C6', 'cell_formula_like'],
    ]);
  });

  it('accepts a leading sign before a digit, as in a phone number, and refuses control characters', () => {
    const [first, ...rest] = SAMPLE_RESTAURANT.Gerichte;
    const withNote = (note: string) => [...(first ?? []).slice(0, -1), note];
    expect(convertWorkbook(sample({ Gerichte: [withNote('-1 Stück'), ...rest] })).ok).toBe(true);
    const result = convertWorkbook(sample({ Gerichte: [withNote('ab'), ...rest] }));
    expect(result.ok === false && result.issues.map((i) => [i.cell, i.reason])).toEqual([
      ['Q2', 'cell_invalid_char'],
    ]);
  });

  it('refuses a formula behind a leading sign and a digit, but keeps a phone number with brackets', () => {
    const [first, ...rest] = SAMPLE_RESTAURANT.Gerichte;
    const named = (name: string) => [...(first ?? []).slice(0, 2), name, ...(first ?? []).slice(3)];
    const result = convertWorkbook(
      sample({
        Gerichte: [named("-1+cmd|' /C calc'!A0"), named('+1+HYPERLINK("x")'), ...rest],
      }),
    );
    expect(result.ok === false && result.issues.map((i) => [i.cell, i.reason])).toEqual([
      ['C2', 'cell_formula_like'],
      ['C3', 'cell_formula_like'],
    ]);
    const stamm = SAMPLE_RESTAURANT.Stammdaten[0] ?? [];
    const phone = [...stamm.slice(0, 6), '+49 (30) 23125 000', ...stamm.slice(7)];
    expect(convertWorkbook(sample({ Stammdaten: [phone] })).ok).toBe(true);
  });

  it('refuses control characters and lone surrogates also in a cell that looks empty', () => {
    const [first, ...rest] = SAMPLE_RESTAURANT.Gerichte;
    const withNote = (note: string) => [...(first ?? []).slice(0, -1), note];
    for (const note of ['\u000B', 'a\uD800b']) {
      const result = convertWorkbook(sample({ Gerichte: [withNote(note), ...rest] }));
      expect(result.ok === false && result.issues.map((i) => [i.cell, i.reason]), note).toEqual([
        ['Q2', 'cell_invalid_char'],
      ]);
    }
  });

  it('stops a sheet whose text exceeds what the import takes, before the file is built', () => {
    const [first] = SAMPLE_RESTAURANT.Gerichte;
    const long = 'x'.repeat(30_000);
    const row = [...(first ?? []).slice(0, 3), long, ...(first ?? []).slice(4)];
    const result = convertWorkbook(sample({ Gerichte: Array.from({ length: 80 }, () => row) }));
    expect(result).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', cell: null, column: null, reason: 'file_too_large' }],
    });
  });

  it('refuses hidden rows and columns, which a filter in Excel leaves behind unseen', () => {
    const hidden = patchPart(sample(), 'xl/worksheets/sheet4.xml', (xml) =>
      xml.replace('<row r="3">', '<row r="3" hidden="1">'),
    );
    expect(convertWorkbook(hidden)).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', cell: null, column: null, reason: 'cell_hidden' }],
    });
  });

  it('refuses a mandatory sheet without rows', () => {
    expect(convertWorkbook(sample({ Gerichte: [] }))).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', cell: null, column: null, reason: 'sheet_empty' }],
    });
  });

  it('treats a row under the open questions without answer as open, wherever its text stands', () => {
    const result = convertWorkbook(
      sample({
        [QUESTIONS_SHEET]: [
          ['Gerichte', '4', '', '', '', 'Frage steht im Hinweis'],
          ['Gerichte', '5', 'Vegan?', { number: 1 }, '', ''],
          ['Gerichte', '6', 'Scharf?', 'Ja', '2026-12-08', '', 'rechts daneben'],
        ],
      }),
    );
    expect(result.ok === false && result.issues.map((i) => [i.cell, i.reason])).toEqual([
      ['D2', 'question_open'],
      ['D3', 'cell_not_text'],
      ['G4', 'cell_outside_header'],
    ]);
  });

  it('refuses hidden sheets and merged cells, which Excel shows differently than it stores', () => {
    const hidden = patchPart(sample(), 'xl/workbook.xml', (xml) =>
      xml.replace('name="Lieferzonen"', 'name="Lieferzonen" state="hidden"'),
    );
    expect(convertWorkbook(hidden)).toEqual({
      ok: false,
      issues: [{ sheet: null, cell: null, column: null, reason: 'sheet_hidden' }],
    });
    const merged = patchPart(sample(), 'xl/worksheets/sheet4.xml', (xml) =>
      xml.replace(
        '</sheetData>',
        '</sheetData><mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>',
      ),
    );
    expect(convertWorkbook(merged)).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', cell: null, column: null, reason: 'cell_merged' }],
    });
  });

  it('matches sheet names and headers also when typed in decomposed form', () => {
    const sheets: WriteSheet[] = DATA_SHEETS.map((s) => ({
      name: s.sheet.normalize('NFD'),
      columns: s.columns.map((c) => ({ ...c, header: c.header.normalize('NFD') })),
      rows: SAMPLE_RESTAURANT[s.sheet],
    }));
    sheets.push({
      name: QUESTIONS_SHEET,
      columns: [
        { header: 'Frage an den Kunden', width: 10 },
        { header: 'Antwort', width: 10 },
        { header: 'Hinweis', width: 10 },
      ],
      rows: [],
    });
    expect(convertWorkbook(buildWorkbook(sheets)).ok).toBe(true);
  });

  it('rejects a file that is no workbook', () => {
    expect(convertWorkbook(new TextEncoder().encode('Name;Zeitzone\n'))).toEqual({
      ok: false,
      issues: [{ sheet: null, cell: null, column: null, reason: 'not_xlsx' }],
    });
  });
});
