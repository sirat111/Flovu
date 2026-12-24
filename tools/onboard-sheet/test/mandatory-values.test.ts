import { describe, expect, it } from 'vitest';
import { CONVERT_ISSUE_TEXT, convertWorkbook, type ConvertIssueReason } from '../src/convert.js';
import { runConvert } from '../src/run-convert.js';
import { SAMPLE_RESTAURANT } from '../src/sample-restaurant.js';
import {
  DATA_SHEETS,
  filledWorkbook,
  QUESTION_COLUMNS,
  QUESTIONS_SHEET,
  type SheetContent,
} from '../src/sheets.js';
import { buildWorkbook, columnLetter, type WriteCell } from '../src/xlsx-write.js';

// Der Umwandler lehnt fehlende und offensichtlich falsche Pflichtangaben ab, damit ein Kunde nie eine Fassung
// unterschreibt, die sich nicht einrichten lässt. Alle Angaben sind erfunden.

const MASTER = SAMPLE_RESTAURANT.Stammdaten[0] ?? [];
const HINT = 'Handy der Schichtleitung, abends erreichbar';

function columnIndex(sheet: string, header: string): number {
  const spec = DATA_SHEETS.find((s) => s.sheet === sheet);
  const index = spec?.columns.findIndex((c) => c.header === header) ?? -1;
  if (index === -1) throw new Error('Testaufbau: Spalte fehlt');
  return index;
}

const withCell = (row: readonly WriteCell[], index: number, value: string): readonly WriteCell[] =>
  row.map((cell, i) => (i === index ? value : cell));

function sample(overrides: Partial<SheetContent>): Uint8Array {
  return filledWorkbook({ ...SAMPLE_RESTAURANT, ...overrides });
}

// Stammdaten des Probe-Imbisses, eine Spalte ausgetauscht.
const master = (header: string, value: string): Uint8Array =>
  sample({ Stammdaten: [withCell(MASTER, columnIndex('Stammdaten', header), value)] });

function issuesOf(bytes: Uint8Array) {
  const result = convertWorkbook(bytes);
  return result.ok ? [] : result.issues;
}

const inMaster = (header: string, reason: ConvertIssueReason) => ({
  sheet: 'Stammdaten',
  cell: `${columnLetter(columnIndex('Stammdaten', header))}2`,
  column: header,
  reason,
});

describe('mandatory values of the master data', () => {
  it('refuses an empty transfer number, naming sheet, cell and column', () => {
    expect(issuesOf(master('Durchstellnummer', ''))).toEqual([
      { sheet: 'Stammdaten', cell: 'H2', column: 'Durchstellnummer', reason: 'value_missing' },
    ]);
    expect(issuesOf(master('Durchstellnummer', '   '))).toEqual([
      inMaster('Durchstellnummer', 'value_missing'),
    ]);
  });

  it('refuses a note that slipped into the column of the transfer number', () => {
    // Eine Zeile ohne die Spalte Durchstellnummer: Der Hinweis rutscht um eine Zelle nach links.
    const shifted = [...MASTER.slice(0, 7), HINT];
    expect(issuesOf(sample({ Stammdaten: [shifted] }))).toEqual([
      inMaster('Durchstellnummer', 'transfer_phone_invalid'),
    ]);
  });

  it.each<[string, string, ConvertIssueReason]>([
    ['a number with a note behind it', '+49 30 23125 119 (abends)', 'transfer_phone_invalid'],
    ['a number that is too short', '+49 30', 'transfer_phone_invalid'],
    ['a premium rate number', '0900 23125 119', 'transfer_phone_not_allowed'],
    ['the phone of the restaurant', '+49 30 23125 118', 'transfer_phone_same'],
    ['the same phone in national form', '(030) 23125-118', 'transfer_phone_same'],
  ])('refuses %s', (_label, value, reason) => {
    expect(issuesOf(master('Durchstellnummer', value))).toEqual([
      inMaster('Durchstellnummer', reason),
    ]);
  });

  it.each([
    ['Durchstellnummer', `0${'1'.repeat(32_000)}x`, 60],
    ['Telefon', `0${'+'.repeat(32_000)}`, 0],
  ])(
    'answers at once when %s is as long as a cell can be, in many rows',
    (header, value, count) => {
      // Die Regeln für Rufnummern rechnen bei sehr langen Werten im Quadrat der Länge; ohne Grenze liefe dieser Test in
      // seine Frist.
      const row = withCell(MASTER, columnIndex('Stammdaten', header), value);
      const issues = issuesOf(sample({ Stammdaten: Array.from({ length: 60 }, () => row) }));
      expect(issues).toHaveLength(count);
    },
  );

  it('accepts the transfer number in national form and without a phone of the restaurant', () => {
    expect(convertWorkbook(master('Durchstellnummer', ' 030 23125 119 ')).ok).toBe(true);
    expect(convertWorkbook(master('Telefon', '')).ok).toBe(true);
  });

  it.each<[string, string, ConvertIssueReason]>([
    ['Name', '', 'value_missing'],
    ['Name', 'x'.repeat(121), 'name_invalid'],
    ['Zeitzone', '', 'value_missing'],
    ['Zeitzone', 'CET', 'timezone_invalid'],
    ['Tagesgrenze', '', 'value_missing'],
    ['Tagesgrenze', 'nachts um vier', 'cutoff_invalid'],
    ['Tagesgrenze', '02:30', 'cutoff_invalid'],
  ])('refuses %s with the value „%s“', (header, value, reason) => {
    expect(issuesOf(master(header, value))).toEqual([inMaster(header, reason)]);
  });

  it('reports a formula or a number in a mandatory cell once, not also as missing', () => {
    const index = columnIndex('Stammdaten', 'Durchstellnummer');
    for (const [cell, reason] of [
      [{ number: 493023125119 }, 'cell_not_text'],
      [{ formula: 'G2' }, 'cell_formula'],
    ] as const) {
      const row = MASTER.map((c, i): WriteCell => (i === index ? cell : c));
      expect(issuesOf(sample({ Stammdaten: [row] })).map((i) => i.reason)).toEqual([reason]);
    }
  });
});

describe('mandatory cells of every sheet', () => {
  it.each(DATA_SHEETS.flatMap((s) => s.neverBlank.map((column) => [s.sheet, column] as const)))(
    'refuses a row of %s without %s',
    (sheet, column) => {
      const index = columnIndex(sheet, column);
      const [first = [], ...rest] = SAMPLE_RESTAURANT[sheet];
      expect(issuesOf(sample({ [sheet]: [withCell(first, index, ''), ...rest] }))).toEqual([
        { sheet, cell: `${columnLetter(index)}2`, column, reason: 'value_missing' },
      ]);
    },
  );

  it('names every gap of a sheet, each with the row of the spreadsheet', () => {
    const allergens = columnIndex('Gerichte', 'Allergene');
    const rows = SAMPLE_RESTAURANT.Gerichte.map((row, i) =>
      i === 1 || i === 3 ? withCell(row, allergens, '') : row,
    );
    expect(issuesOf(sample({ Gerichte: rows })).map((i) => i.cell)).toEqual(['I3', 'I5']);
  });

  it('keeps an empty row between two dishes and a holiday row without times', () => {
    const [first = [], ...rest] = SAMPLE_RESTAURANT.Gerichte;
    expect(convertWorkbook(sample({ Gerichte: [first, [], ...rest] })).ok).toBe(true);
    const hours = [...SAMPLE_RESTAURANT.Öffnungszeiten, ['Feiertag', '', '', 'nach Aushang']];
    expect(convertWorkbook(sample({ Öffnungszeiten: hours })).ok).toBe(true);
  });
});

describe('rows without any value the import reads', () => {
  const noteRow = (sheet: string, header: string, value: string): readonly WriteCell[] => {
    const index = columnIndex(sheet, header);
    return Array.from({ length: index + 1 }, (_, i) => (i === index ? value : ''));
  };
  const onlyNote = (sheet: string, header: string, row: number) => ({
    sheet,
    cell: `${columnLetter(columnIndex(sheet, header))}${String(row)}`,
    column: null,
    reason: 'row_only_note',
  });

  it('reports a row with nothing but a note once, not every mandatory cell of it', () => {
    expect(
      issuesOf(sample({ Lieferzonen: [noteRow('Lieferzonen', 'Hinweis', 'pflegt der Inhaber')] })),
    ).toEqual([onlyNote('Lieferzonen', 'Hinweis', 2)]);
    expect(
      issuesOf(sample({ Stammdaten: [MASTER, noteRow('Stammdaten', 'Hinweis', 'Stand Mai')] })),
    ).toEqual([onlyNote('Stammdaten', 'Hinweis', 3)]);
  });

  it('reports a formula in the only filled cell once', () => {
    const index = columnIndex('Lieferzonen', 'Hinweis');
    const row = Array.from({ length: index + 1 }, (_, i): WriteCell =>
      i === index ? { formula: 'A1' } : '',
    );
    expect(issuesOf(sample({ Lieferzonen: [row] })).map((i) => i.reason)).toEqual(['cell_formula']);
  });

  it('treats every column the import does not read like a note', () => {
    const rows = [...SAMPLE_RESTAURANT.Extras, noteRow('Extras', 'Gilt für', 'alle Pizzen')];
    expect(issuesOf(sample({ Extras: rows }))).toEqual([
      onlyNote('Extras', 'Gilt für', rows.length + 1),
    ]);
  });
});

describe('price of a dish', () => {
  const PRICES = ['Preis Größe 1', 'Preis Größe 2', 'Preis Größe 3', 'Preis Größe 4'];
  const [dish = [], ...rest] = SAMPLE_RESTAURANT.Gerichte;
  const withoutPrice = PRICES.reduce(
    (row, header) => withCell(row, columnIndex('Gerichte', header), ''),
    dish,
  );

  it('refuses a dish without any price', () => {
    expect(issuesOf(sample({ Gerichte: [withoutPrice, ...rest] }))).toEqual([
      { sheet: 'Gerichte', cell: 'E2', column: 'Preis Größe 1', reason: 'price_missing' },
    ]);
  });

  it('accepts a dish that is not sold in the first size', () => {
    const second = withCell(withoutPrice, columnIndex('Gerichte', 'Preis Größe 2'), '9,00');
    expect(issuesOf(sample({ Gerichte: [second, ...rest] }))).toEqual([]);
  });

  it('reports a price typed as a number once, not also as missing', () => {
    const index = columnIndex('Gerichte', 'Preis Größe 1');
    const typed = withoutPrice.map((c, i): WriteCell => (i === index ? { number: 9 } : c));
    expect(issuesOf(sample({ Gerichte: [typed, ...rest] })).map((i) => i.reason)).toEqual([
      'cell_not_text',
    ]);
  });
});

describe('a mandatory column missing in the header', () => {
  it('is reported once for the sheet, not again for every row', () => {
    const index = columnIndex('Stammdaten', 'Durchstellnummer');
    const sheets = [
      ...DATA_SHEETS.map((s) => {
        const drop = s.sheet === 'Stammdaten' ? index : -1;
        return {
          name: s.sheet,
          columns: s.columns.filter((_, i) => i !== drop),
          rows: SAMPLE_RESTAURANT[s.sheet].map((row) => row.filter((_, i) => i !== drop)),
        };
      }),
      {
        name: QUESTIONS_SHEET,
        columns: QUESTION_COLUMNS,
        rows: SAMPLE_RESTAURANT[QUESTIONS_SHEET],
      },
    ];
    expect(issuesOf(buildWorkbook(sheets))).toEqual([
      { sheet: 'Stammdaten', cell: null, column: 'Durchstellnummer', reason: 'header_missing' },
    ]);
  });
});

describe('onboard:convert with missing or wrong mandatory values', () => {
  async function run(bytes: Uint8Array) {
    const err: string[] = [];
    let written = 0;
    const code = await runConvert(
      ['--file', 'C:/kunden/kunde-00/erfassung.xlsx', '--dir', 'C:/kunden/kunde-00'],
      {
        readFile: () => Promise.resolve({ kind: 'ok', bytes }),
        isInsideRepo: () => false,
        writeFolder: () => {
          written += 1;
          return Promise.resolve({ kind: 'ok', removed: [], leftovers: 0 });
        },
      },
      { out: () => undefined, err: (line) => err.push(line) },
    );
    return { code, err, written };
  }

  it('ends with code 1, writes nothing and says in German what is missing where', async () => {
    const { code, err, written } = await run(master('Durchstellnummer', ''));
    expect(code).toBe(1);
    expect(written).toBe(0);
    expect(err[0]).toBe(
      `Fehler  Blatt Stammdaten · Zelle H2 · Spalte Durchstellnummer · ${CONVERT_ISSUE_TEXT.value_missing}`,
    );
    expect(err[0]).toContain('Pflichtangabe fehlt');
  });

  it('says that a note belongs into its own column, without repeating the note', async () => {
    const { code, err, written } = await run(master('Durchstellnummer', HINT));
    expect(code).toBe(1);
    expect(written).toBe(0);
    expect(err[0]).toMatch(/^Fehler {2}Blatt Stammdaten · Zelle H2 · Spalte Durchstellnummer · /);
    expect(err[0]).toContain('Spalte „Hinweis“');
    expect(err.join('\n')).not.toContain('Schichtleitung');
  });

  it('never repeats a refused number', async () => {
    for (const value of ['0900 23125 119', '+49 30 23125 118', '+49 30 23125 119 (abends)']) {
      const { err } = await run(master('Durchstellnummer', value));
      expect(err.join('\n')).not.toContain('23125');
    }
  });
});
