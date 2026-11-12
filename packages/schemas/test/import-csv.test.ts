import { describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_CSV_COLUMNS,
  MAX_IMPORT_CSV_ROWS,
  readImportCsv,
} from '@fluvo/schemas';

// Der Leser fuer die Import-Tabellen: was Excel als „CSV UTF-8" speichert (Semikolon, BOM, CRLF), und was andere
// Programme schreiben (Komma, LF). Zeilennummern zaehlen wie in Excel: ein Datensatz mit Zeilenumbruch im Feld ist eine
// Zeile, die Kopfzeile ist Zeile 1.

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function rowsOf(text: string) {
  const result = readImportCsv(encode(text));
  if (!result.ok) throw new Error(`unexpected ${result.error}`);
  return result.records.map((r) => ({ row: r.row, cells: [...r.cells] }));
}

describe('readImportCsv', () => {
  it('reads Excel output: semicolon, BOM and CRLF', () => {
    expect(rowsOf('﻿Kategorie;Größe 1\r\nPizza;26 cm\r\n')).toEqual([
      { row: 1, cells: ['Kategorie', 'Größe 1'] },
      { row: 2, cells: ['Pizza', '26 cm'] },
    ]);
  });

  it('reads comma separated files with LF and without BOM', () => {
    expect(rowsOf('Kategorie,Größe 1\nPizza,26 cm')).toEqual([
      { row: 1, cells: ['Kategorie', 'Größe 1'] },
      { row: 2, cells: ['Pizza', '26 cm'] },
    ]);
  });

  it('takes the delimiter from the header, so a comma in a semicolon file stays in the cell', () => {
    expect(rowsOf('Name;Allergene\nTestpizza;Gluten, Milch\n')[1]?.cells).toEqual([
      'Testpizza',
      'Gluten, Milch',
    ]);
  });

  it('unquotes fields with "" and keeps delimiters and line breaks inside quotes', () => {
    expect(rowsOf('A;B\n"Pizza ""Test"";";"Zeile 1\r\nZeile 2"\n')[1]?.cells).toEqual([
      'Pizza "Test";',
      'Zeile 1\nZeile 2',
    ]);
  });

  it('counts a record with a line break in a field as one Excel row', () => {
    const rows = rowsOf('A;B\n"eins\nzwei";x\ndrei;y\n');
    expect(rows.map((r) => r.row)).toEqual([1, 2, 3]);
    expect(rows[2]?.cells).toEqual(['drei', 'y']);
  });

  it('skips blank rows but keeps counting them', () => {
    const rows = rowsOf('A;B\n\n;\nPizza;1\n');
    expect(rows).toEqual([
      { row: 1, cells: ['A', 'B'] },
      { row: 4, cells: ['Pizza', '1'] },
    ]);
  });

  it('reads an empty file as no records', () => {
    expect(rowsOf('')).toEqual([]);
    expect(rowsOf('﻿')).toEqual([]);
  });

  it('rejects Windows-1252 text as not UTF-8', () => {
    // „Käse" mit ä als 0xE4, wie Excel es unter „CSV (Trennzeichen-getrennt)" speichert.
    const bytes = new Uint8Array([0x4b, 0xe4, 0x73, 0x65, 0x3b, 0x41, 0x0a]);
    expect(readImportCsv(bytes)).toEqual({ ok: false, error: 'not_utf8', row: null });
  });

  it('rejects a null byte', () => {
    expect(readImportCsv(encode('A;B\nx\u0000;y\n'))).toEqual({
      ok: false,
      error: 'null_byte',
      row: null,
    });
  });

  it('rejects a file above the size limit before decoding it', () => {
    const bytes = new Uint8Array(MAX_IMPORT_CSV_BYTES + 1).fill(0x41);
    expect(readImportCsv(bytes)).toEqual({ ok: false, error: 'file_too_large', row: null });
  });

  it('rejects more rows than the limit', () => {
    const text = 'A\n' + 'x\n'.repeat(MAX_IMPORT_CSV_ROWS);
    expect(readImportCsv(encode(text))).toEqual({
      ok: false,
      error: 'too_many_rows',
      row: null,
    });
  });

  it('accepts exactly the row limit', () => {
    const text = 'A\n' + 'x\n'.repeat(MAX_IMPORT_CSV_ROWS - 1);
    const result = readImportCsv(encode(text));
    expect(result.ok && result.records.length).toBe(MAX_IMPORT_CSV_ROWS);
  });

  it('names the row of an unclosed quote', () => {
    expect(readImportCsv(encode('A;B\nx;y\n"offen;z\n'))).toEqual({
      ok: false,
      error: 'csv_malformed',
      row: 3,
    });
  });

  it('rejects text after a closing quote', () => {
    expect(readImportCsv(encode('A;B\n"x"y;z\n'))).toEqual({
      ok: false,
      error: 'csv_malformed',
      row: 2,
    });
  });

  it('rejects a quote inside an unquoted field', () => {
    expect(readImportCsv(encode('A;B\n12" Pizza;z\n'))).toEqual({
      ok: false,
      error: 'csv_malformed',
      row: 2,
    });
  });

  it('turns a lone CR inside quotes into a line break', () => {
    expect(rowsOf('A;B\n"eins\rzwei";x\n')[1]?.cells).toEqual(['eins\nzwei', 'x']);
  });

  it('takes the delimiter from the first non-empty row', () => {
    expect(rowsOf('\n\nA;B\n1,5;x\n')).toEqual([
      { row: 3, cells: ['A', 'B'] },
      { row: 4, cells: ['1,5', 'x'] },
    ]);
  });

  it('rejects a record with more columns than the limit', () => {
    expect(readImportCsv(encode('A;B\n' + 'x;'.repeat(MAX_IMPORT_CSV_COLUMNS) + '\n'))).toEqual({
      ok: false,
      error: 'too_many_columns',
      row: 2,
    });
    const atLimit = readImportCsv(encode(Array(MAX_IMPORT_CSV_COLUMNS).fill('x').join(';')));
    expect(atLimit.ok).toBe(true);
  });
});
