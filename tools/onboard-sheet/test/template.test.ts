import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DELIVERY_SETUP_IGNORED_COLUMNS,
  DeliveryZonesColumnNameSchema,
  MENU_IMPORT_SHEETS,
  OpeningHoursColumnNameSchema,
  TENANT_SHEET_IGNORED_COLUMNS,
  TenantSheetColumnNameSchema,
} from '@fluvo/schemas';
import { SAMPLE_RESTAURANT } from '../src/sample-restaurant.js';
import {
  DATA_SHEETS,
  EXAMPLE_MARK,
  GUIDE_SHEET,
  QUESTIONS_SHEET,
  TEMPLATE_PATH,
  templateWorkbook,
} from '../src/sheets.js';
import { readWorkbook } from '../src/xlsx-read.js';
import { buildWorkbook } from '../src/xlsx-write.js';

// Spalten, die der Import je Datei kennt (Pflicht, freiwillig, erlaubt aber ungelesen).
const IMPORT_COLUMNS: Record<string, readonly string[]> = {
  'restaurant.csv': [...TenantSheetColumnNameSchema.options, ...TENANT_SHEET_IGNORED_COLUMNS],
  'lieferzonen.csv': [...DeliveryZonesColumnNameSchema.options, ...DELIVERY_SETUP_IGNORED_COLUMNS],
  'oeffnungszeiten.csv': [
    ...OpeningHoursColumnNameSchema.options,
    ...DELIVERY_SETUP_IGNORED_COLUMNS,
  ],
  ...Object.fromEntries(
    Object.entries(MENU_IMPORT_SHEETS).map(([file, spec]) => [
      file,
      [...spec.columns, ...spec.optional, ...spec.ignored],
    ]),
  ),
};

describe('template', () => {
  it('has a guide first, then one sheet per import file, then the open questions', () => {
    const read = readWorkbook(templateWorkbook());
    expect(read.ok && read.sheets.map((s) => s.name)).toEqual([
      GUIDE_SHEET,
      'Stammdaten',
      'Kategorien',
      'Gerichte',
      'Extras',
      'Pflichtauswahl',
      'Lieferzonen',
      'Öffnungszeiten',
      QUESTIONS_SHEET,
    ]);
  });

  it('uses exactly the columns the import knows, in every data sheet', () => {
    for (const spec of DATA_SHEETS) {
      const known = IMPORT_COLUMNS[spec.file] ?? [];
      for (const column of spec.columns)
        expect(known, `${spec.sheet}: ${column.header}`).toContain(column.header);
      for (const required of spec.required)
        expect(spec.columns.map((c) => c.header)).toContain(required);
    }
  });

  it('marks every example row of the template with the fixed word', () => {
    const read = readWorkbook(templateWorkbook());
    if (!read.ok) throw new Error('Vorlage unlesbar');
    for (const spec of DATA_SHEETS) {
      const sheet = read.sheets.find((s) => s.name === spec.sheet);
      const noteColumn = spec.columns.findIndex((c) => c.header === 'Hinweis');
      const rows = [...(sheet?.rows.keys() ?? [])].filter((r) => r > 1);
      expect(rows.length, spec.sheet).toBeGreaterThan(0);
      for (const row of rows) {
        const note = sheet?.rows.get(row)?.get(noteColumn);
        expect(
          note?.kind === 'text' && note.text.startsWith(EXAMPLE_MARK),
          `${spec.sheet} Zeile ${String(row)}`,
        ).toBe(true);
      }
    }
  });

  it('stores every cell of the template as text, so Excel keeps leading zeros', () => {
    const read = readWorkbook(templateWorkbook());
    if (!read.ok) throw new Error('Vorlage unlesbar');
    for (const sheet of read.sheets)
      for (const row of sheet.rows.values())
        for (const cell of row.values()) expect(cell.kind).toBe('text');
  });

  it('is the file in the repository, byte for byte', () => {
    const committed = readFileSync(new URL(`../../../${TEMPLATE_PATH}`, import.meta.url));
    expect(new Uint8Array(committed)).toEqual(templateWorkbook());
  });

  it('fills the sample restaurant with invented data only', () => {
    const all = JSON.stringify(SAMPLE_RESTAURANT);
    expect(all).toContain('(erfunden)');
    expect(all).toMatch(/\+49 30 23125 \d{3}/);
    expect(all).not.toContain(EXAMPLE_MARK);
  });
});

describe('buildWorkbook', () => {
  it('keeps characters XML cannot carry readable, instead of writing a broken file', () => {
    const text = 'a\uD800b￾c\u0001d';
    const read = readWorkbook(
      buildWorkbook([{ name: 'A', columns: [{ header: 'X', width: 5 }], rows: [[text]] }]),
    );
    expect(read.ok && read.sheets[0]?.rows.get(2)?.get(0)).toEqual({ kind: 'text', text });
  });
});
