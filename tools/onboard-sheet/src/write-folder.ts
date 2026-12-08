import { randomBytes } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { join } from 'node:path';
import type { WriteOutcome } from './run-convert.js';

// Schreibt die CSV-Dateien in den Kunden-Ordner, alles oder nichts: Ein Ordner, in dem `gerichte.csv` neu und
// `extras.csv` noch alt ist, ergäbe beim Einlesen eine Speisekarte, die es so nie gab.
//
// 1. Jede neue Datei unter einem Zwischennamen schreiben.
// 2. Jede Datei, die ersetzt oder entfernt wird, beiseite umbenennen (`.old-…`).
// 3. Die Zwischendateien auf ihre Namen umbenennen.
// 4. Die beiseite gelegten Dateien löschen.
// Scheitert 1 bis 3 (meist hält Excel eine Datei offen), wird alles zurückgedreht. Erst wenn auch das scheitert, ist
// der Ordner gemischt, und die Meldung sagt das. Scheitert nur 4, steht alles Neue da; die Reste werden gezählt.

export interface FolderFs {
  lstat(path: string): Promise<{ isDirectory(): boolean }>;
  writeFile(path: string, data: Uint8Array, options: { flag: string }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

const realFs: FolderFs = {
  lstat: (path) => nodeFs.lstat(path),
  writeFile: (path, data, options) => nodeFs.writeFile(path, data, options),
  rename: (from, to) => nodeFs.rename(from, to),
  unlink: (path) => nodeFs.unlink(path),
};

export interface FolderFile {
  readonly file: string;
  readonly bytes: Uint8Array;
}

interface Moved {
  readonly name: string;
  readonly target: string;
  readonly old: string;
}

async function exists(fs: FolderFs, path: string): Promise<boolean> {
  try {
    await fs.lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

// Löscht, ohne bei einer schon fehlenden Datei zu scheitern; `false`, wenn die Datei bleibt.
async function removeQuietly(fs: FolderFs, path: string): Promise<boolean> {
  try {
    await fs.unlink(path);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
  }
}

// Dreht Schritt 2 und 3 zurück; `false`, wenn das nicht ganz gelang.
async function rollBack(
  fs: FolderFs,
  placed: readonly string[],
  moved: readonly Moved[],
  temporaries: readonly string[],
): Promise<boolean> {
  let whole = true;
  for (const target of placed) whole = (await removeQuietly(fs, target)) && whole;
  for (const m of [...moved].reverse()) {
    try {
      await fs.rename(m.old, m.target);
    } catch {
      whole = false;
    }
  }
  for (const temporary of temporaries) await removeQuietly(fs, temporary);
  return whole;
}

export async function writeFolder(
  dir: string,
  files: readonly FolderFile[],
  remove: readonly string[],
  fs: FolderFs = realFs,
): Promise<WriteOutcome> {
  try {
    if (!(await fs.lstat(dir)).isDirectory()) return { kind: 'dir_missing' };
  } catch {
    return { kind: 'dir_missing' };
  }
  const run = randomBytes(6).toString('hex');
  const temporaries = new Map<string, string>();

  for (const file of files) {
    const temporary = join(dir, `${file.file}.${run}.tmp`);
    try {
      await fs.writeFile(temporary, file.bytes, { flag: 'wx' });
      temporaries.set(file.file, temporary);
    } catch {
      for (const t of [...temporaries.values(), temporary]) await removeQuietly(fs, t);
      return { kind: 'failed', file: file.file };
    }
  }

  const moved: Moved[] = [];
  for (const name of [...files.map((f) => f.file), ...remove]) {
    const target = join(dir, name);
    try {
      if (!(await exists(fs, target))) continue;
      const old = `${target}.old-${run}`;
      await fs.rename(target, old);
      moved.push({ name, target, old });
    } catch {
      const whole = await rollBack(fs, [], moved, [...temporaries.values()]);
      return { kind: whole ? 'failed' : 'inconsistent', file: name };
    }
  }

  const placed: string[] = [];
  for (const file of files) {
    const target = join(dir, file.file);
    try {
      await fs.rename(temporaries.get(file.file) ?? '', target);
      placed.push(target);
    } catch {
      const whole = await rollBack(fs, placed, moved, [...temporaries.values()]);
      return { kind: whole ? 'failed' : 'inconsistent', file: file.file };
    }
  }

  let leftovers = 0;
  for (const m of moved) if (!(await removeQuietly(fs, m.old))) leftovers += 1;
  const removed = moved.filter((m) => remove.includes(m.name)).map((m) => m.name);
  return { kind: 'ok', removed, leftovers };
}
