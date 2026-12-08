import { existsSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isInAnyRepo } from './repo-path.js';
import { runConvert, type SourceFile } from './run-convert.js';
import { writeFolder } from './write-folder.js';
import { MAX_WORKBOOK_BYTES } from './xlsx-read.js';

// `pnpm onboard:convert --file <Vorlage.xlsx> --dir <Kunden-Ordner>`: wandelt die ausgefüllte Erfassungsvorlage in die
// CSV-Dateien von `pnpm onboard` um. Läuft nur auf dem Rechner des Betreibers, ohne Datenbank, ohne Umgebungsdatei und
// ohne Netz; gehört nicht zur ausgelieferten App. Der Ablauf steht in `run-convert.ts`.

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

// Excel legt neben einer geöffneten Datei eine Sperrdatei an: `~$` vor dem Namen, bei langen Namen statt der ersten
// zwei Zeichen. Solange sie da ist, kann die Datei ungespeicherte Änderungen haben.
function openInExcel(path: string): boolean {
  const name = basename(path);
  return [`~$${name}`, `~$${name.slice(2)}`].some((lock) => existsSync(join(dirname(path), lock)));
}

async function readSource(path: string): Promise<SourceFile> {
  if (openInExcel(path)) return { kind: 'open_in_excel' };
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { kind: 'unreadable' };
    if (info.size > MAX_WORKBOOK_BYTES) return { kind: 'too_large' };
    const bytes = new Uint8Array(await readFile(path));
    return bytes.byteLength > MAX_WORKBOOK_BYTES ? { kind: 'too_large' } : { kind: 'ok', bytes };
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? { kind: 'missing' } : { kind: 'unreadable' };
  }
}

const write =
  (stream: NodeJS.WriteStream) =>
  (line: string): void => {
    stream.write(`${line}\n`);
  };

process.exitCode = await runConvert(
  process.argv.slice(2),
  {
    readFile: readSource,
    isInsideRepo: isInAnyRepo,
    writeFolder: (dir, files, remove) => writeFolder(dir, files, remove),
  },
  { out: write(process.stdout), err: write(process.stderr) },
);
