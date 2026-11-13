import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ImportSheetSchema, type ImportSheet, type MenuImportFiles } from '@fluvo/schemas';

// Inhalte eines Kunden-Ordners für `pnpm onboard`, im Speicher: die Speisekarten-Vorlage aus dem Repo (eine erfundene
// „Testpizzeria") und eine erfundene `restaurant.csv`. Die Vorlage plant ohne Fehler und Hinweise und ergibt
// TEMPLATE_COUNTS.

const TEMPLATE = new URL('../../../../docs/vorlagen/speisekarte-import/', import.meta.url);

export const RESTAURANT_NAME = 'Testlokal Onboard (erfunden)';

export const TEMPLATE_COUNTS = {
  categories: 3,
  sizes: 4,
  items: 6,
  ingredients: 4,
  extras: 7,
  choice_groups: 2,
  choices: 5,
} as const;

// Als Zeichencode, damit das unsichtbare Zeichen im Quelltext sichtbar bleibt.
const BOM = String.fromCharCode(0xfeff);

export const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

export function restaurantCsv(
  name: string = RESTAURANT_NAME,
  timezone = 'Europe/Berlin',
  cutoff = '04:00',
): Uint8Array {
  return bytesOf(`${BOM}Name;Zeitzone;Tagesgrenze\r\n${name};${timezone};${cutoff}\r\n`);
}

export function templateText(sheet: ImportSheet): string {
  return readFileSync(fileURLToPath(new URL(sheet, TEMPLATE)), 'utf8');
}

// Die vier Kartendateien der Vorlage, auf Wunsch einzelne durch eigene Bytes ersetzt.
export function menuFiles(
  overrides: Partial<Record<ImportSheet, Uint8Array>> = {},
): MenuImportFiles {
  return Object.fromEntries(
    ImportSheetSchema.options.map((sheet) => [
      sheet,
      overrides[sheet] ?? bytesOf(templateText(sheet)),
    ]),
  );
}

// gerichte.csv der Vorlage mit einer ersetzten Stelle; scheitert laut, wenn es die Stelle nicht (mehr) gibt.
export function itemsWith(search: string, replacement: string): Uint8Array {
  const text = templateText('gerichte.csv');
  if (!text.includes(search)) throw new Error('Testaufbau: Stelle in der Vorlage fehlt');
  return bytesOf(text.replace(search, replacement));
}
