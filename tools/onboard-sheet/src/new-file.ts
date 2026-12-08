import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, rename, unlink, writeFile } from 'node:fs/promises';

// Schreibt eine Datei so, dass sie nie halb dasteht: erst unter einem Zwischennamen, dann auf einen Schlag unter ihrem
// Namen. Ohne `replace` bleibt eine vorhandene Datei (oder ein Ordner gleichen Namens) unberührt.
export type NewFileOutcome = 'ok' | 'exists' | 'failed';

const codeOf = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

// Eine harte Verknüpfung legt den Namen nur an, wenn es ihn noch nicht gibt. Manche Laufwerke (FAT, Netz) kennen sie
// nicht; dann kopieren, ebenfalls nur ohne vorhandene Datei. Dieser seltene Weg schreibt direkt unter den Namen: Bricht
// das Werkzeug genau dabei ab, kann eine halbe Datei stehen bleiben.
async function placeNew(temporary: string, path: string): Promise<NewFileOutcome> {
  try {
    await link(temporary, path);
    return 'ok';
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return 'exists';
  }
  try {
    await copyFile(temporary, path, constants.COPYFILE_EXCL);
    return 'ok';
  } catch (error) {
    return codeOf(error) === 'EEXIST' ? 'exists' : 'failed';
  }
}

export async function writeNewFile(
  path: string,
  bytes: Uint8Array,
  options: { readonly replace: boolean },
): Promise<NewFileOutcome> {
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
  } catch {
    return 'failed';
  }
  let outcome: NewFileOutcome;
  if (options.replace) {
    try {
      await rename(temporary, path);
      return 'ok';
    } catch {
      outcome = 'failed';
    }
  } else {
    outcome = await placeNew(temporary, path);
  }
  // Bleibt die Zwischendatei liegen, stimmt das Ergebnis trotzdem.
  await unlink(temporary).catch(() => undefined);
  return outcome;
}
