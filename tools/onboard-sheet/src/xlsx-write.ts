import { writeZip } from './zip.js';

// Schreibt eine schlichte .xlsx: Blätter mit Kopfzeile, Spaltenbreiten, Textformat, eingefrorener Kopfzeile und
// Auswahllisten, dazu ein Anleitungsblatt. Texte stehen direkt in der Zelle (`inlineStr`); Excel macht daraus beim
// Speichern seine gemeinsame Textliste. Jede Datenspalte trägt das Zahlenformat „Text“ (`@`): Was der Betreiber dort
// eintippt, speichert Excel als Text, so bleibt `01067` eine PLZ und `7,50` ein Preis wie geschrieben.

export type CellStyle = 'heading' | 'yellow' | 'red';

export type WriteCell =
  | string
  | { readonly number: number }
  | { readonly formula: string }
  | { readonly text: string; readonly style: CellStyle };

export interface WriteColumn {
  readonly header: string;
  readonly width: number;
}

export interface WriteList {
  // Spalte ab 0.
  readonly column: number;
  readonly values: readonly string[];
}

export interface WriteSheet {
  readonly name: string;
  // Leer: ein Anleitungsblatt ohne Kopfzeile, eine breite Spalte mit Umbruch.
  columns: readonly WriteColumn[];
  readonly rows: readonly (readonly WriteCell[])[];
  // Alle Zeilen unter der Kopfzeile sind Beispiele und werden grau und kursiv gezeigt.
  readonly examples?: boolean;
  readonly lists?: readonly WriteList[];
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const SHEET_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

// Kopfzeile in Teal mit dunkler Schrift (Markenregel des Design-Systems „Fokus“, ADR 0032).
const HEADER_FILL = 'FF14B8A6';
const EXAMPLE_FILL = 'FFF2F2F2';
const EXAMPLE_FONT = 'FF595959';
const YELLOW_FILL = 'FFFFFF00';
const RED_FILL = 'FFFF9999';
// Auswahllisten gelten bis zu dieser Zeile.
const LIST_ROWS = 1000;
const GUIDE_WIDTH = 120;

// Platz in `cellXfs`.
const STYLE = {
  plain: 0,
  header: 1,
  text: 2,
  example: 3,
  heading: 4,
  guide: 5,
  yellow: 6,
  red: 7,
} as const;

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<styleSheet xmlns="${MAIN}">` +
  '<fonts count="4">' +
  '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/><family val="2"/></font>' +
  `<font><i/><sz val="11"/><color rgb="${EXAMPLE_FONT}"/><name val="Calibri"/><family val="2"/></font>` +
  '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="6">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  `<fill><patternFill patternType="solid"><fgColor rgb="${HEADER_FILL}"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="${EXAMPLE_FILL}"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="${YELLOW_FILL}"/><bgColor indexed="64"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="${RED_FILL}"/><bgColor indexed="64"/></patternFill></fill>` +
  '</fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="8">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="49" fontId="2" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="49" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="49" fontId="0" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="5" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function escapeXml(text: string): string {
  return (
    text
      // Ein Text, der wie eine Excel-Maskierung aussieht, bekommt einen maskierten Unterstrich.
      .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Steuerzeichen außer Tab und Zeilenumbruch, einzelne Surrogate und U+FFFE/U+FFFF kann XML nicht tragen; Excel
      // maskiert sie so.
      .replace(
        /[\u0000-\u0008\u000B-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
        (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`,
      )
  );
}

export function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function cellXml(ref: string, cell: WriteCell, style: number): string {
  if (typeof cell === 'string') {
    return cell === ''
      ? `<c r="${ref}" s="${String(style)}"/>`
      : `<c r="${ref}" s="${String(style)}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
  }
  if ('number' in cell)
    return `<c r="${ref}" s="${String(style)}"><v>${String(cell.number)}</v></c>`;
  if ('formula' in cell)
    return `<c r="${ref}" s="${String(style)}"><f>${escapeXml(cell.formula)}</f></c>`;
  return `<c r="${ref}" s="${String(STYLE[cell.style])}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
}

function rowXml(rowNumber: number, cells: readonly WriteCell[], style: number): string {
  const inner = cells
    .map((cell, i) => cellXml(`${columnLetter(i)}${String(rowNumber)}`, cell, style))
    .join('');
  return `<row r="${String(rowNumber)}">${inner}</row>`;
}

function dataSheetXml(sheet: WriteSheet, selected: boolean): string {
  const last = columnLetter(Math.max(sheet.columns.length - 1, 0));
  const cols = sheet.columns
    .map(
      (c, i) =>
        `<col min="${String(i + 1)}" max="${String(i + 1)}" width="${String(c.width)}" style="${String(STYLE.text)}" customWidth="1"/>`,
    )
    .join('');
  const header = rowXml(
    1,
    sheet.columns.map((c) => c.header),
    STYLE.header,
  );
  const body = sheet.rows
    .map((cells, i) => rowXml(i + 2, cells, sheet.examples === true ? STYLE.example : STYLE.text))
    .join('');
  const lists = (sheet.lists ?? [])
    .map((list) => {
      const col = columnLetter(list.column);
      return (
        `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="0" sqref="${col}2:${col}${String(LIST_ROWS)}">` +
        `<formula1>"${escapeXml(list.values.join(','))}"</formula1></dataValidation>`
      );
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">` +
    `<dimension ref="A1:${last}${String(sheet.rows.length + 1)}"/>` +
    `<sheetViews><sheetView${selected ? ' tabSelected="1"' : ''} workbookViewId="0">` +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    (cols === '' ? '' : `<cols>${cols}</cols>`) +
    `<sheetData>${header}${body}</sheetData>` +
    (lists === ''
      ? ''
      : `<dataValidations count="${String(sheet.lists?.length ?? 0)}">${lists}</dataValidations>`) +
    '<pageMargins left="0.7" right="0.7" top="0.78740157499999996" bottom="0.78740157499999996" header="0.3" footer="0.3"/>' +
    '<ignoredErrors><ignoredError sqref="A1:XFD1048576" numberStoredAsText="1"/></ignoredErrors>' +
    '</worksheet>'
  );
}

function guideSheetXml(sheet: WriteSheet, selected: boolean): string {
  const body = sheet.rows.map((cells, i) => rowXml(i + 1, cells, STYLE.guide)).join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">` +
    `<sheetViews><sheetView${selected ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols><col min="1" max="1" width="${String(GUIDE_WIDTH)}" style="${String(STYLE.guide)}" customWidth="1"/></cols>` +
    `<sheetData>${body}</sheetData>` +
    '<pageMargins left="0.7" right="0.7" top="0.78740157499999996" bottom="0.78740157499999996" header="0.3" footer="0.3"/>' +
    '</worksheet>'
  );
}

export function buildWorkbook(sheets: readonly WriteSheet[]): Uint8Array {
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  const sheetFiles = sheets.map((sheet, i) => ({
    name: `xl/worksheets/sheet${String(i + 1)}.xml`,
    data: encode(
      sheet.columns.length === 0 ? guideSheetXml(sheet, i === 0) : dataSheetXml(sheet, i === 0),
    ),
  }));
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheetFiles.map((f) => `<Override PartName="/${f.name}" ContentType="${SHEET_CT}"/>`).join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="${PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>` +
    '</Relationships>';
  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}">` +
    '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
    sheets
      .map(
        (s, i) =>
          `<sheet name="${escapeXml(s.name)}" sheetId="${String(i + 1)}" r:id="rId${String(i + 1)}"/>`,
      )
      .join('') +
    '</sheets></workbook>';
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="${PKG_REL}">` +
    sheets
      .map(
        (_s, i) =>
          `<Relationship Id="rId${String(i + 1)}" Type="${REL}/worksheet" Target="worksheets/sheet${String(i + 1)}.xml"/>`,
      )
      .join('') +
    `<Relationship Id="rId${String(sheets.length + 1)}" Type="${REL}/styles" Target="styles.xml"/>` +
    '</Relationships>';
  return writeZip([
    { name: '[Content_Types].xml', data: encode(contentTypes) },
    { name: '_rels/.rels', data: encode(rootRels) },
    { name: 'xl/workbook.xml', data: encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: encode(workbookRels) },
    { name: 'xl/styles.xml', data: encode(STYLES_XML) },
    ...sheetFiles,
  ]);
}
