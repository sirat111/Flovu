import { describe, expect, it } from 'vitest';
import { readWorkbook, type SheetCell, type WorkbookSheet } from '../src/xlsx-read.js';
import { writeZip } from '../src/zip.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

interface Part {
  readonly name: string;
  readonly target?: string;
  readonly xml: string;
  readonly state?: string;
  // XML nach `sheetData`, z. B. verbundene Zellen.
  readonly after?: string;
  // XML vor `sheetData`, z. B. Spaltenangaben.
  readonly before?: string;
}

// Baut eine .xlsx aus Hand-XML, so wie Excel sie speichert: gemeinsame Texte, Verweise über workbook.xml.rels.
function xlsx(sheets: readonly Part[], sharedStrings?: string): Uint8Array {
  const workbook =
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>` +
    sheets
      .map(
        (s, i) =>
          `<sheet name="${s.name}" sheetId="${String(i + 1)}" r:id="rId${String(i + 1)}"${s.state === undefined ? '' : ` state="${s.state}"`}/>`,
      )
      .join('') +
    '</sheets></workbook>';
  const rels =
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (s, i) =>
          `<Relationship Id="rId${String(i + 1)}" Type="${REL}/worksheet" Target="${s.target ?? `worksheets/sheet${String(i + 1)}.xml`}"/>`,
      )
      .join('') +
    '</Relationships>';
  return writeZip([
    { name: 'xl/workbook.xml', data: text(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: text(rels) },
    ...(sharedStrings === undefined
      ? []
      : [{ name: 'xl/sharedStrings.xml', data: text(sharedStrings) }]),
    // Zeigen zwei Blätter auf dasselbe Ziel, steht es nur einmal im Archiv.
    ...sheets
      .map((s, i) => ({
        name: (s.target ?? `worksheets/sheet${String(i + 1)}.xml`).replace(/^\/?(xl\/)?/, 'xl/'),
        data: text(
          `<worksheet xmlns="${MAIN}">${s.before ?? ''}<sheetData>${s.xml}</sheetData>${s.after ?? ''}</worksheet>`,
        ),
      }))
      .filter((part, i, all) => all.findIndex((p) => p.name === part.name) === i),
  ]);
}

function cell(sheet: WorkbookSheet | undefined, row: number, col: number): SheetCell | undefined {
  return sheet?.rows.get(row)?.get(col);
}

describe('readWorkbook', () => {
  it('reads sheet names in order and text cells by row and column', () => {
    const read = readWorkbook(
      xlsx(
        [
          {
            name: 'Stammdaten',
            xml: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>',
          },
          {
            name: 'Öffnungszeiten',
            xml: '<row r="3"><c r="B3" t="inlineStr"><is><t>11:00</t></is></c></row>',
          },
        ],
        `<sst xmlns="${MAIN}"><si><t>Name</t></si><si><r><t>Zeit</t></r><r><rPr/><t>zone</t></r><rPh><t>x</t></rPh></si></sst>`,
      ),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.sheets.map((s) => s.name)).toEqual(['Stammdaten', 'Öffnungszeiten']);
    expect(cell(read.sheets[0], 1, 0)).toEqual({ kind: 'text', text: 'Name' });
    expect(cell(read.sheets[0], 1, 1)).toBeUndefined();
    expect(cell(read.sheets[0], 1, 2)).toEqual({ kind: 'text', text: 'Zeitzone' });
    expect(cell(read.sheets[1], 3, 1)).toEqual({ kind: 'text', text: '11:00' });
  });

  it('keeps line breaks and leading spaces and decodes the escapes of Excel', () => {
    const read = readWorkbook(
      xlsx(
        [
          {
            name: 'A',
            xml: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>',
          },
        ],
        `<sst xmlns="${MAIN}"><si><t xml:space="preserve"> Zeile 1\nZeile_x000D_2</t></si><si><t>_x005F_x0041_</t></si></sst>`,
      ),
    );
    expect(read.ok && cell(read.sheets[0], 1, 0)).toEqual({
      kind: 'text',
      text: ' Zeile 1\nZeile\r2',
    });
    expect(read.ok && cell(read.sheets[0], 1, 1)).toEqual({ kind: 'text', text: '_x0041_' });
  });

  it('names the kind of every cell that is not text, never its value', () => {
    const read = readWorkbook(
      xlsx([
        {
          name: 'A',
          xml:
            '<row r="2"><c r="A2"><v>7.5</v></c><c r="B2" t="n"><v>1</v></c><c r="C2" t="str"><f>A2*2</f><v>15</v></c>' +
            '<c r="D2" t="b"><v>1</v></c><c r="E2" t="e"><v>#DIV/0!</v></c>' +
            '<c r="G2" s="3"/><c r="H2" t="s"><f>X</f><v>0</v></c><c r="I2" t="d"><v>2026-01-01</v></c></row>',
        },
      ]),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const row = read.sheets[0]?.rows.get(2);
    expect(row === undefined ? [] : [...row.entries()]).toEqual([
      [0, { kind: 'number' }],
      [1, { kind: 'number' }],
      [2, { kind: 'formula' }],
      [3, { kind: 'boolean' }],
      [4, { kind: 'error' }],
      [7, { kind: 'formula' }],
      [8, { kind: 'date' }],
    ]);
  });

  it('places cells without a reference one after another, as the format allows', () => {
    const read = readWorkbook(
      xlsx([
        {
          name: 'A',
          xml: '<row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row><row><c t="inlineStr"><is><t>c</t></is></c></row>',
        },
      ]),
    );
    expect(read.ok && cell(read.sheets[0], 1, 1)).toEqual({ kind: 'text', text: 'b' });
    expect(read.ok && cell(read.sheets[0], 2, 0)).toEqual({ kind: 'text', text: 'c' });
  });

  it('follows absolute targets in the relationships', () => {
    const read = readWorkbook(
      xlsx([
        {
          name: 'A',
          target: '/xl/worksheets/blatt.xml',
          xml: '<row r="1"><c r="AB1" t="inlineStr"><is><t>x</t></is></c></row>',
        },
      ]),
    );
    expect(read.ok && cell(read.sheets[0], 1, 27)).toEqual({ kind: 'text', text: 'x' });
  });

  it('marks hidden sheets and sheets with merged cells', () => {
    const read = readWorkbook(
      xlsx([
        { name: 'A', xml: '' },
        { name: 'B', xml: '', state: 'veryHidden' },
        {
          name: 'C',
          xml: '',
          after: '<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>',
        },
      ]),
    );
    expect(read.ok && read.sheets.map((s) => [s.name, s.hidden, s.merged])).toEqual([
      ['A', false, false],
      ['B', true, false],
      ['C', false, true],
    ]);
  });

  it('rejects doubled sheet names, doubled targets and more sheets than a template has', () => {
    expect(
      readWorkbook(
        xlsx([
          { name: 'Gerichte', xml: '' },
          { name: 'gerichte', xml: '' },
        ]),
      ),
    ).toEqual({ ok: false, error: 'damaged' });
    expect(
      readWorkbook(
        xlsx([
          { name: 'A', xml: '', target: 'worksheets/same.xml' },
          { name: 'B', xml: '', target: 'worksheets/same.xml' },
        ]),
      ),
    ).toEqual({ ok: false, error: 'damaged' });
    const many = Array.from({ length: 33 }, (_, i) => ({ name: `Blatt ${String(i)}`, xml: '' }));
    expect(readWorkbook(xlsx(many))).toEqual({ ok: false, error: 'damaged' });
  });

  it('treats sheet names that differ only by surrounding spaces as doubled', () => {
    expect(
      readWorkbook(
        xlsx([
          { name: 'Gerichte', xml: '' },
          { name: 'Gerichte ', xml: '' },
        ]),
      ),
    ).toEqual({ ok: false, error: 'damaged' });
  });

  // Viele Zellen dürfen auf denselben gemeinsamen Text zeigen; ohne Grenze wüchse eine kleine Datei beim Lesen auf
  // Gigabytes.
  it('rejects a text longer than Excel allows in a cell', () => {
    const long = 'x'.repeat(32_768);
    const read = readWorkbook(
      xlsx(
        [{ name: 'A', xml: '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' }],
        `<sst xmlns="${MAIN}"><si><t>${long}</t></si></sst>`,
      ),
    );
    expect(read).toEqual({ ok: false, error: 'damaged' });
    const inline = readWorkbook(
      xlsx([
        { name: 'A', xml: `<row r="1"><c r="A1" t="inlineStr"><is><t>${long}</t></is></c></row>` },
      ]),
    );
    expect(inline).toEqual({ ok: false, error: 'damaged' });
  });

  it('marks sheets with hidden rows or columns, as a forgotten filter leaves them', () => {
    const read = readWorkbook(
      xlsx([
        { name: 'A', xml: '<row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c></row>' },
        {
          name: 'B',
          xml: '<row r="2" hidden="1"><c r="A2" t="inlineStr"><is><t>x</t></is></c></row>',
        },
        { name: 'C', xml: '', before: '<cols><col min="2" max="2" hidden="true"/></cols>' },
      ]),
    );
    expect(read.ok && read.sheets.map((s) => [s.name, s.hiddenCells])).toEqual([
      ['A', false],
      ['B', true],
      ['C', true],
    ]);
  });

  it('rejects files that are no workbook', () => {
    expect(readWorkbook(text('Name;Zeitzone\n'))).toEqual({ ok: false, error: 'not_xlsx' });
    expect(readWorkbook(writeZip([{ name: 'word/document.xml', data: text('<w/>') }]))).toEqual({
      ok: false,
      error: 'not_xlsx',
    });
  });

  it('rejects broken parts and impossible references', () => {
    expect(
      readWorkbook(xlsx([{ name: 'A', xml: '<row r="1"><c r="A1" t="s"><v>5</v></c></row>' }])).ok,
    ).toBe(false);
    expect(
      readWorkbook(
        xlsx([
          { name: 'A', xml: '<row r="1"><c r="1A" t="inlineStr"><is><t>x</t></is></c></row>' },
        ]),
      ).ok,
    ).toBe(false);
    expect(readWorkbook(xlsx([{ name: 'A', xml: '<row r="0"/>' }])).ok).toBe(false);
    const withoutSheet = writeZip([
      {
        name: 'xl/workbook.xml',
        data: text(
          `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: text(
          '<Relationships><Relationship Id="rId1" Target="worksheets/fehlt.xml"/></Relationships>',
        ),
      },
    ]);
    expect(readWorkbook(withoutSheet)).toEqual({ ok: false, error: 'damaged' });
  });
});
