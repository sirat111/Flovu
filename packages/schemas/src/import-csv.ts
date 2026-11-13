import type { z } from 'zod';
import { ImportIssueReasonSchema } from './menu-import.js';

// Leser für Import-Tabellen, die aus Excel oder einer anderen Tabellenkalkulation als CSV kommen. Eigenständig neben
// dem Straßen-Format (street-csv.ts), weil hier fremde Programme schreiben und nicht unser eigenes Werkzeug.
//
// Angenommen wird, was Excel unter „CSV UTF-8" speichert, und was andere Programme üblicherweise schreiben:
// - UTF-8 mit oder ohne BOM. Alles andere (etwa Windows-1252 aus „CSV (Trennzeichen-getrennt)") ist `not_utf8`: Raten
//   der Kodierung würde Umlaute in Namen und Allergenen still verfälschen.
// - Trennzeichen `;` oder `,`, erkannt an der ersten nicht leeren Zeile: Enthält sie ein `;`, gilt `;`, sonst `,`.
// - Anführungszeichen nach RFC 4180: `""` steht für ein Anführungszeichen, im Feld dürfen Trennzeichen und
//   Zeilenumbrüche stehen (CRLF und ein einzelnes CR werden dort zu LF). Ein Anführungszeichen mitten in einem Feld ohne
//   Anführungszeichen ist `csv_malformed`.
// - Zeilenende CRLF, LF oder CR.
// Zeilen zählen wie in Excel: Die Kopfzeile ist Zeile 1, ein Datensatz mit Zeilenumbruch im Feld ist eine Zeile, leere
// Zeilen zählen mit, werden aber nicht geliefert. Fehler nennen nie einen Zelleninhalt.

// Eine Speisekarte passt mit großem Abstand in alle Grenzen; sie halten eine falsch gewählte Datei klein.
export const MAX_IMPORT_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_CSV_ROWS = 5000;
// Mehr Spalten hat keine Vorlage; die Grenze hält auch die Excel-Buchstaben einer Meldung kurz.
export const MAX_IMPORT_CSV_COLUMNS = 64;

export interface CsvRecord {
  // Excel-Zeile, ab 1.
  readonly row: number;
  readonly cells: readonly string[];
}

export const CsvReadErrorSchema = ImportIssueReasonSchema.extract([
  'file_too_large',
  'not_utf8',
  'null_byte',
  'too_many_rows',
  'too_many_columns',
  'csv_malformed',
]);
export type CsvReadError = z.infer<typeof CsvReadErrorSchema>;

export type CsvReadResult =
  | { readonly ok: true; readonly records: readonly CsvRecord[] }
  // `row`: die Excel-Zeile des Fehlers, wo es eine gibt.
  | { readonly ok: false; readonly error: CsvReadError; readonly row: number | null };

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    // `fatal`: ungültige Bytes werfen, statt still zu U+FFFD zu werden. Die BOM entfernt der Decoder selbst.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

function delimiterOf(text: string): ';' | ',' {
  const firstFilled = text.split(/\r\n|\n|\r/).find((line) => line.trim() !== '') ?? '';
  return firstFilled.includes(';') ? ';' : ',';
}

// Excel-Buchstabe einer Spalte, Platz ab 0: A, B, …, Z, AA. So nennt eine Meldung eine Spalte ohne festen Namen.
export function importColumnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

const isBlank = (cells: readonly string[]): boolean => cells.every((c) => c.trim() === '');

export function readImportCsv(bytes: Uint8Array): CsvReadResult {
  if (bytes.byteLength > MAX_IMPORT_CSV_BYTES) {
    return { ok: false, error: 'file_too_large', row: null };
  }
  const text = decodeUtf8(bytes);
  if (text === null) return { ok: false, error: 'not_utf8', row: null };
  if (text.includes('\u0000')) return { ok: false, error: 'null_byte', row: null };

  const delimiter = delimiterOf(text);
  const records: CsvRecord[] = [];
  let row = 0;
  let i = 0;
  const end = text.length;

  while (i < end) {
    row++;
    if (row > MAX_IMPORT_CSV_ROWS) return { ok: false, error: 'too_many_rows', row: null };
    const cells: string[] = [];
    // Ein Datensatz: Felder bis zum Zeilenende außerhalb von Anführungszeichen oder bis zum Dateiende.
    for (;;) {
      if (cells.length >= MAX_IMPORT_CSV_COLUMNS) {
        return { ok: false, error: 'too_many_columns', row };
      }
      let field = '';
      if (text[i] === '"') {
        i++;
        for (;;) {
          if (i >= end) return { ok: false, error: 'csv_malformed', row };
          const ch = text[i];
          if (ch === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i += 2;
              continue;
            }
            i++;
            break;
          }
          if (ch === '\r') {
            field += '\n';
            i += text[i + 1] === '\n' ? 2 : 1;
            continue;
          }
          field += ch;
          i++;
        }
        const next = text[i];
        if (i < end && next !== delimiter && next !== '\n' && next !== '\r') {
          return { ok: false, error: 'csv_malformed', row };
        }
      } else {
        while (i < end) {
          const ch = text[i];
          if (ch === delimiter || ch === '\n' || ch === '\r') break;
          if (ch === '"') return { ok: false, error: 'csv_malformed', row };
          field += ch;
          i++;
        }
      }
      cells.push(field);
      if (i >= end) break;
      const ch = text[i];
      if (ch === delimiter) {
        i++;
        continue;
      }
      // Zeilenende: CRLF zählt als eines.
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      break;
    }
    if (!isBlank(cells)) records.push({ row, cells });
  }
  return { ok: true, records };
}
