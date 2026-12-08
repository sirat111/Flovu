import { MAX_IMPORT_CSV_ROWS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { fillWorkbook } from '../src/fill.js';
import { SAMPLE_RESTAURANT } from '../src/sample-restaurant.js';
import {
  DATA_SHEETS,
  filledWorkbook,
  GUIDE_SHEET,
  QUESTIONS_SHEET,
  type SheetContent,
} from '../src/sheets.js';
import { readWorkbook } from '../src/xlsx-read.js';

const ALL_SHEETS = [GUIDE_SHEET, ...DATA_SHEETS.map((s) => s.sheet), QUESTIONS_SHEET];
const EMPTY: SheetContent = {
  Stammdaten: [],
  Kategorien: [],
  Gerichte: [],
  Extras: [],
  Pflichtauswahl: [],
  Lieferzonen: [],
  Öffnungszeiten: [],
  [QUESTIONS_SHEET]: [],
};

describe('fillWorkbook', () => {
  it('writes the same workbook as the template filled in code', () => {
    const result = fillWorkbook(JSON.parse(JSON.stringify(SAMPLE_RESTAURANT)));
    expect(result.ok && result.bytes).toEqual(filledWorkbook(SAMPLE_RESTAURANT));
  });

  it('colours a cell yellow for a gap and red for what flovu cannot map', () => {
    const questions = [
      ['Stammdaten', '2', 'Ab wann zählt der nächste Tag?', '', '', ''],
      ['Gerichte', '2', 'Gilt der Preis noch?', '', '', ''],
    ];
    const result = fillWorkbook({
      Stammdaten: [['Probe-Grill (erfunden)', 'Europe/Berlin', { text: '', mark: 'gelb' }]],
      Gerichte: [['Pizza', '1', 'Pizza Probe', '', { text: '7,00', mark: 'rot' }]],
      [QUESTIONS_SHEET]: questions,
    });
    const expected: SheetContent = {
      ...EMPTY,
      Stammdaten: [['Probe-Grill (erfunden)', 'Europe/Berlin', { text: '', style: 'yellow' }]],
      Gerichte: [['Pizza', '1', 'Pizza Probe', '', { text: '7,00', style: 'red' }]],
      [QUESTIONS_SHEET]: questions,
    };
    expect(result.ok && result.bytes).toEqual(filledWorkbook(expected));
  });

  it('keeps every sheet, also those the input leaves out', () => {
    const result = fillWorkbook({ Stammdaten: [['Probe-Grill (erfunden)', 'Europe/Berlin']] });
    const read = result.ok ? readWorkbook(result.bytes) : undefined;
    expect(read?.ok && read.sheets.map((s) => s.name)).toEqual(ALL_SHEETS);
  });

  it('refuses input that is no object of sheets', () => {
    for (const input of [null, 'Stammdaten', [], 7])
      expect(fillWorkbook(input)).toEqual({
        ok: false,
        issues: [{ sheet: null, row: null, reason: 'not_object' }],
      });
  });

  it('refuses a sheet the template does not have, without repeating its name', () => {
    expect(fillWorkbook({ Anleitung: [], Getraenke: [] })).toEqual({
      ok: false,
      issues: [{ sheet: null, row: null, reason: 'sheet_unknown' }],
    });
  });

  it('names sheet and spreadsheet row of a cell that is no text, never its value', () => {
    const result = fillWorkbook({
      Gerichte: [
        ['Pizza', '1'],
        ['Pizza', 2],
      ],
      Extras: [['Belag', { text: 'Käse', mark: 'blau' }]],
    });
    expect(result).toEqual({
      ok: false,
      issues: [
        { sheet: 'Gerichte', row: 3, reason: 'cell_invalid' },
        { sheet: 'Extras', row: 2, reason: 'cell_invalid' },
      ],
    });
  });

  it('refuses a marked cell without a question for its row, so no doubt slips through', () => {
    const result = fillWorkbook({
      Gerichte: [
        ['Pizza', '1', 'Pizza Probe', '', '7,00'],
        ['Pizza', '2', 'Pizza Probe Zwei', '', { text: '8,00', mark: 'gelb' }],
      ],
      [QUESTIONS_SHEET]: [['Gerichte', '2', 'Gilt der Preis noch?', '', '', '']],
    });
    expect(result).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', row: 3, reason: 'mark_without_question' }],
    });
  });

  it('names a sheet that is no list of rows', () => {
    expect(fillWorkbook({ Gerichte: 'Pizza' })).toEqual({
      ok: false,
      issues: [{ sheet: 'Gerichte', row: null, reason: 'sheet_not_list' }],
    });
  });

  it('refuses a row with more cells than the sheet has columns', () => {
    const width = DATA_SHEETS.find((s) => s.sheet === 'Lieferzonen')?.columns.length ?? 0;
    const result = fillWorkbook({ Lieferzonen: [Array.from({ length: width + 1 }, () => 'x')] });
    expect(result).toEqual({
      ok: false,
      issues: [{ sheet: 'Lieferzonen', row: 2, reason: 'row_too_long' }],
    });
  });

  it('refuses more rows than the import takes', () => {
    const rows = Array.from({ length: MAX_IMPORT_CSV_ROWS }, () => ['x']);
    expect(fillWorkbook({ Kategorien: rows })).toEqual({
      ok: false,
      issues: [{ sheet: 'Kategorien', row: null, reason: 'too_many_rows' }],
    });
  });
});
