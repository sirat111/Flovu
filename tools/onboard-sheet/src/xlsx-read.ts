import { childrenNamed, parseXml, textOf, type XmlElement } from './xml.js';
import { readZip, type ZipLimits } from './zip.js';

// Liest eine .xlsx (Office Open XML) so weit, wie der Umwandler sie braucht: Blattnamen in ihrer Reihenfolge und je
// Zelle entweder ihren Text oder nur ihre Art. Zahlen, Datumswerte, Wahrheitswerte, Fehler und Formeln liefert er
// ohne Wert: Der Umwandler nimmt nur Textzellen, damit Excel nie still eine führende Null streicht oder ein Komma
// umdeutet. Stile, Farben und Kommentare liest er nicht.

export type SheetCell =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'number' | 'date' | 'boolean' | 'error' | 'formula' };

export interface WorkbookSheet {
  readonly name: string;
  // Versteckt (`hidden` oder `veryHidden`): Wer die Datei in Excel prüft, sieht das Blatt nicht.
  readonly hidden: boolean;
  // Hat verbundene Zellen: Excel zeigt den Wert über mehrere Zellen, gespeichert ist er nur in der ersten.
  readonly merged: boolean;
  // Hat ausgeblendete Zeilen oder Spalten, etwa durch einen vergessenen Filter.
  readonly hiddenCells: boolean;
  // Zeile ab 1 (wie in Excel) → Spalte ab 0 → Zelle. Leere Zellen fehlen.
  readonly rows: ReadonlyMap<number, ReadonlyMap<number, SheetCell>>;
}

export type WorkbookReadError = 'not_xlsx' | 'too_large' | 'damaged';

export type WorkbookReadResult =
  | { readonly ok: true; readonly sheets: readonly WorkbookSheet[] }
  | { readonly ok: false; readonly error: WorkbookReadError };

// Eine erfasste Speisekarte ist weit kleiner; die Grenzen halten eine falsch gewählte Datei klein.
export const MAX_WORKBOOK_BYTES = 10 * 1024 * 1024;
const ZIP_LIMITS: ZipLimits = {
  maxEntries: 200,
  maxEntryBytes: 8 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
};
// Die Vorlage hat neun Blätter; mehr als 32 kommen nur aus einer falschen oder präparierten Datei.
const MAX_SHEETS = 32;
// Grenzen von Excel selbst. Die Textlänge zählt besonders: Viele Zellen dürfen auf denselben gemeinsamen Text zeigen,
// und ohne Grenze wüchse eine kleine Datei beim Lesen auf Gigabytes.
const MAX_CELL_TEXT = 32_767;
const MAX_ROW = 1_048_576;
const MAX_COLUMN_INDEX = 16_383;

class WorkbookFailure extends Error {
  readonly reason: WorkbookReadError;

  constructor(reason: WorkbookReadError) {
    super(reason);
    this.reason = reason;
  }
}

function fail(reason: WorkbookReadError): never {
  throw new WorkbookFailure(reason);
}

function xmlOf(entries: ReadonlyMap<string, Uint8Array>, path: string): XmlElement | undefined {
  const bytes = entries.get(path);
  if (bytes === undefined) return undefined;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('damaged');
  }
  return parseXml(text) ?? fail('damaged');
}

function dirOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash + 1);
}

// Ziel einer Beziehung, relativ zum Ordner des Teils oder absolut ab der Wurzel des Archivs.
function resolveTarget(from: string, target: string): string {
  const joined = target.startsWith('/') ? target.slice(1) : dirOf(from) + target;
  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) fail('damaged');
    } else if (part !== '.' && part !== '') {
      parts.push(part);
    }
  }
  return parts.join('/');
}

interface Relationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
}

function relationshipsOf(
  entries: ReadonlyMap<string, Uint8Array>,
  part: string,
): readonly Relationship[] {
  const path = `${dirOf(part)}_rels/${part.slice(dirOf(part).length)}.rels`;
  const root = xmlOf(entries, path);
  if (root === undefined) return [];
  return childrenNamed(root, 'Relationship').map((r) => ({
    id: r.attrs.get('Id') ?? '',
    type: r.attrs.get('Type') ?? '',
    target: resolveTarget(part, r.attrs.get('Target') ?? fail('damaged')),
  }));
}

// Excel schreibt Steuerzeichen und einzelne Unterstriche als `_xHHHH_`; `_x005F_` steht für den Unterstrich selbst.
function decodeEscapes(text: string): string {
  return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

// Text einer Zelle oder eines gemeinsamen Textes: einfacher Text oder Abschnitte mit Format; die Lautschrift
// (`rPh`, für Japanisch) gehört nicht zum Inhalt.
function richText(element: XmlElement): string {
  const plain = childrenNamed(element, 't');
  const runs = childrenNamed(element, 'r').flatMap((r) => childrenNamed(r, 't'));
  const text = decodeEscapes([...plain, ...runs].map((t) => textOf(t)).join(''));
  return text.length > MAX_CELL_TEXT ? fail('damaged') : text;
}

function sharedStringsOf(
  entries: ReadonlyMap<string, Uint8Array>,
  path: string | undefined,
): readonly string[] {
  const root = path === undefined ? undefined : xmlOf(entries, path);
  return root === undefined ? [] : childrenNamed(root, 'si').map(richText);
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

function cellOf(c: XmlElement, shared: readonly string[]): SheetCell | undefined {
  const type = c.attrs.get('t') ?? 'n';
  if (childrenNamed(c, 'f').length > 0) return { kind: 'formula' };
  const value = childrenNamed(c, 'v')[0];
  switch (type) {
    case 'inlineStr': {
      const is = childrenNamed(c, 'is')[0];
      return is === undefined ? undefined : { kind: 'text', text: richText(is) };
    }
    case 's': {
      if (value === undefined) return undefined;
      const raw = textOf(value).trim();
      const index = /^\d+$/.test(raw) ? Number(raw) : -1;
      const text = shared[index];
      return text === undefined ? fail('damaged') : { kind: 'text', text };
    }
    // Ergebnis einer Formel, die Excel nicht mitgespeichert hat (geteilte Formel): trotzdem berechnet.
    case 'str':
      return { kind: 'formula' };
    case 'b':
      return { kind: 'boolean' };
    case 'e':
      return { kind: 'error' };
    case 'd':
      return { kind: 'date' };
    case 'n':
      return value === undefined ? undefined : { kind: 'number' };
    default:
      return fail('damaged');
  }
}

function sheetRows(
  root: XmlElement,
  shared: readonly string[],
): Map<number, Map<number, SheetCell>> {
  const rows = new Map<number, Map<number, SheetCell>>();
  const data = childrenNamed(root, 'sheetData')[0];
  if (data === undefined) return rows;
  let rowNumber = 0;
  for (const row of childrenNamed(data, 'row')) {
    const r = row.attrs.get('r');
    rowNumber = r === undefined ? rowNumber + 1 : /^\d+$/.test(r) ? Number(r) : fail('damaged');
    if (rowNumber < 1 || rowNumber > MAX_ROW || rows.has(rowNumber)) fail('damaged');
    const cells = new Map<number, SheetCell>();
    let column = -1;
    for (const c of childrenNamed(row, 'c')) {
      const ref = c.attrs.get('r');
      if (ref === undefined) {
        column += 1;
      } else {
        const match = /^([A-Z]{1,3})(\d+)$/.exec(ref);
        if (match === null || Number(match[2]) !== rowNumber) fail('damaged');
        column = columnIndex(match[1] ?? '');
      }
      if (column > MAX_COLUMN_INDEX || cells.has(column)) fail('damaged');
      const cell = cellOf(c, shared);
      if (cell !== undefined) cells.set(column, cell);
    }
    if (cells.size > 0) rows.set(rowNumber, cells);
  }
  return rows;
}

const isTrue = (value: string | undefined): boolean => value === '1' || value === 'true';

function hasHiddenCells(root: XmlElement): boolean {
  const data = childrenNamed(root, 'sheetData')[0];
  const rows = data === undefined ? [] : childrenNamed(data, 'row');
  const columns = childrenNamed(root, 'cols').flatMap((c) => childrenNamed(c, 'col'));
  return [...rows, ...columns].some((e) => isTrue(e.attrs.get('hidden')));
}

function readSheets(bytes: Uint8Array): readonly WorkbookSheet[] {
  if (bytes.byteLength > MAX_WORKBOOK_BYTES) fail('too_large');
  const zip = readZip(bytes, ZIP_LIMITS);
  if (!zip.ok) {
    if (zip.error === 'too_large') fail('too_large');
    // Eine mit Kennwort geschützte .xlsx ist gar kein ZIP; ein verschlüsselter Eintrag kommt aus keinem Tabellenprogramm.
    fail(zip.error === 'not_zip' || zip.error === 'encrypted' ? 'not_xlsx' : 'damaged');
  }
  const entries = zip.entries;
  const workbookPath =
    relationshipsOf(entries, '').find((r) => r.type.endsWith('/officeDocument'))?.target ??
    'xl/workbook.xml';
  const workbook = xmlOf(entries, workbookPath);
  if (workbook?.name !== 'workbook') return fail('not_xlsx');

  const rels = relationshipsOf(entries, workbookPath);
  const sharedPath =
    rels.find((r) => r.type.endsWith('/sharedStrings'))?.target ??
    (entries.has(`${dirOf(workbookPath)}sharedStrings.xml`)
      ? `${dirOf(workbookPath)}sharedStrings.xml`
      : undefined);
  const shared = sharedStringsOf(entries, sharedPath);

  const list = childrenNamed(workbook, 'sheets')[0];
  if (list === undefined) return fail('damaged');
  const sheets = childrenNamed(list, 'sheet');
  if (sheets.length > MAX_SHEETS) fail('damaged');
  // Excel unterscheidet Blattnamen nicht nach Groß- und Kleinschreibung; zwei gleiche Namen oder zwei Blätter auf
  // demselben Teil gibt es nur in einer kaputten oder präparierten Datei.
  const unique = (values: readonly string[]): void => {
    if (new Set(values).size !== values.length) fail('damaged');
  };
  unique(sheets.map((s) => (s.attrs.get('name') ?? '').normalize('NFC').trim().toLowerCase()));
  unique(sheets.map((s) => s.attrs.get('id') ?? ''));
  const read = sheets.map((sheet) => {
    const name = sheet.attrs.get('name') ?? fail('damaged');
    const target = rels.find((r) => r.id === sheet.attrs.get('id'))?.target ?? fail('damaged');
    const root = xmlOf(entries, target) ?? fail('damaged');
    const state = sheet.attrs.get('state') ?? 'visible';
    const merged = childrenNamed(root, 'mergeCells').some(
      (m) => childrenNamed(m, 'mergeCell').length > 0,
    );
    const sheetData = {
      name,
      hidden: state !== 'visible',
      merged,
      hiddenCells: hasHiddenCells(root),
    };
    return { target, sheet: { ...sheetData, rows: sheetRows(root, shared) } };
  });
  unique(read.map((r) => r.target));
  return read.map((r) => r.sheet);
}

export function readWorkbook(bytes: Uint8Array): WorkbookReadResult {
  try {
    return { ok: true, sheets: readSheets(bytes) };
  } catch (error) {
    if (error instanceof WorkbookFailure) return { ok: false, error: error.reason };
    throw error;
  }
}
