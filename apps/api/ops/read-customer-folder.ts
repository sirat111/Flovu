import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { ImportSheetSchema, MAX_IMPORT_CSV_BYTES, TENANT_SHEET } from '@fluvo/schemas';

// Liest den Kunden-Ordner von `pnpm onboard`: nur die fünf bekannten Dateinamen, nie eine Auflistung, nie einen
// Unterordner; eine symbolische Verknüpfung an der Stelle des Ordners oder einer Datei wird nicht verfolgt. Gelesen wird höchstens ein Byte über die Grenze, damit eine falsch
// gewählte oder noch wachsende Riesendatei nie ganz in den Speicher kommt. Was in den Dateien steht, prüft erst der
// Plan; hier entstehen keine Meldungen und nichts wird ausgegeben.

export const CUSTOMER_FILES = [TENANT_SHEET, ...ImportSheetSchema.options] as const;
export type CustomerFileName = (typeof CUSTOMER_FILES)[number];

export type CustomerFile =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  | { readonly kind: 'missing' }
  | { readonly kind: 'too_large' }
  // Kein Zugriff, eine symbolische Verknüpfung, oder unter dem Namen liegt keine Datei.
  | { readonly kind: 'unreadable' };

export type CustomerFolder =
  | { readonly kind: 'dir_missing' }
  | { readonly kind: 'ok'; readonly files: Readonly<Record<CustomerFileName, CustomerFile>> };

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

// Liest bis zu `limit` Bytes; weniger nur am Dateiende.
async function readUpTo(path: string, limit: number): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buffer = new Uint8Array(limit);
    let filled = 0;
    while (filled < limit) {
      const { bytesRead } = await handle.read(buffer, filled, limit - filled, null);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  } finally {
    await handle.close();
  }
}

async function readOne(path: string): Promise<CustomerFile> {
  let size: number;
  try {
    // `lstat` folgt keiner Verknüpfung: Eine Datei außerhalb des Ordners wird so nie gelesen.
    const info = await lstat(path);
    if (!info.isFile()) return { kind: 'unreadable' };
    size = info.size;
  } catch (error) {
    return isNotFound(error) ? { kind: 'missing' } : { kind: 'unreadable' };
  }
  if (size > MAX_IMPORT_CSV_BYTES) return { kind: 'too_large' };
  try {
    const bytes = await readUpTo(path, MAX_IMPORT_CSV_BYTES + 1);
    // Zwischen Prüfen und Lesen gewachsen.
    return bytes.byteLength > MAX_IMPORT_CSV_BYTES ? { kind: 'too_large' } : { kind: 'ok', bytes };
  } catch {
    // Zwischen Prüfen und Lesen verschwunden oder gesperrt: für den Betreiber dasselbe wie unlesbar.
    return { kind: 'unreadable' };
  }
}

export async function readCustomerFolder(dir: string): Promise<CustomerFolder> {
  try {
    if (!(await lstat(dir)).isDirectory()) return { kind: 'dir_missing' };
  } catch {
    // Ob er fehlt oder gesperrt ist: Der Ordner ist für den Lauf nicht da.
    return { kind: 'dir_missing' };
  }
  const [restaurant, categories, items, extras, choices] = await Promise.all([
    readOne(join(dir, TENANT_SHEET)),
    readOne(join(dir, 'kategorien.csv')),
    readOne(join(dir, 'gerichte.csv')),
    readOne(join(dir, 'extras.csv')),
    readOne(join(dir, 'pflichtauswahl.csv')),
  ]);
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': restaurant,
      'kategorien.csv': categories,
      'gerichte.csv': items,
      'extras.csv': extras,
      'pflichtauswahl.csv': choices,
    },
  };
}
