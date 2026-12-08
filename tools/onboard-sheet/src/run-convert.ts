import { parseArgs } from 'node:util';
import {
  CONVERT_ISSUE_TEXT,
  convertWorkbook,
  type ConvertedFile,
  type ConvertIssue,
} from './convert.js';
import { DATA_SHEETS } from './sheets.js';

// Ablauf von `pnpm onboard:convert`, ohne Dateisystem: Lesen, Prüfen gegen das Repo und Schreiben kommen als Ports
// herein. Geschrieben wird alles oder nichts: erst wenn die ganze Vorlage ohne Fehler ist. Der Pfad von Datei und
// Ordner erscheint nie in einer Ausgabe, denn er trägt oft den Namen des Kunden; ebenso kein Zelleninhalt.

export type SourceFile =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  | { readonly kind: 'missing' | 'too_large' | 'unreadable' | 'open_in_excel' };

export type WriteOutcome =
  // `removed`: alte Dateien, die wirklich da waren und entfernt wurden; `leftovers`: alte Zwischenkopien, die sich am
  // Ende nicht löschen ließen (die neuen Dateien stehen trotzdem vollständig da).
  | { readonly kind: 'ok'; readonly removed: readonly string[]; readonly leftovers: number }
  | { readonly kind: 'dir_missing' }
  // Die genannte Datei ließ sich nicht schreiben oder entfernen; alles ist wie vorher.
  | { readonly kind: 'failed'; readonly file: string }
  // Der Rückweg nach einem Fehler scheiterte selbst: Der Ordner ist halb alt, halb neu.
  | { readonly kind: 'inconsistent'; readonly file: string };

export interface ConvertPorts {
  readFile(path: string): Promise<SourceFile>;
  // Liegt der Pfad im Repo? Kundendaten gehören nie dorthin.
  isInsideRepo(path: string): boolean;
  // Schreibt die Dateien in den vorhandenen Ordner und entfernt die genannten alten Dateien, alles oder nichts.
  writeFolder(
    dir: string,
    files: readonly ConvertedFile[],
    remove: readonly string[],
  ): Promise<WriteOutcome>;
}

export interface ConvertIo {
  out(line: string): void;
  err(line: string): void;
}

export const CONVERT_COMMAND = 'pnpm --silent onboard:convert';

export const CONVERT_USAGE = [
  `Aufruf: ${CONVERT_COMMAND} --file <Vorlage.xlsx> --dir <Kunden-Ordner>`,
  '  --file  die ausgefüllte Erfassungsvorlage (Excel, .xlsx)',
  '  --dir   der Kunden-Ordner außerhalb des Repos; dorthin kommen die CSV-Dateien für pnpm onboard',
  '  Leere Vorlage: pnpm --silent onboard:template --out <Datei.xlsx>',
].join('\n');

type Parsed =
  { readonly ok: true; readonly file: string; readonly dir: string } | { readonly ok: false };

function parse(argv: readonly string[]): Parsed {
  let values: { file?: string | string[]; dir?: string | string[] };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: {
        file: { type: 'string', multiple: true },
        dir: { type: 'string', multiple: true },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch {
    return { ok: false };
  }
  const file = values.file;
  const dir = values.dir;
  if (positionals.length > 0 || !Array.isArray(file) || !Array.isArray(dir)) return { ok: false };
  if (file.length !== 1 || dir.length !== 1) return { ok: false };
  const [onlyFile] = file;
  const [onlyDir] = dir;
  if (
    onlyFile === undefined ||
    onlyDir === undefined ||
    onlyFile.trim() === '' ||
    onlyDir.trim() === ''
  )
    return { ok: false };
  return { ok: true, file: onlyFile, dir: onlyDir };
}

function issueLine(issue: ConvertIssue): string {
  const where = [
    issue.sheet === null ? 'Datei' : `Blatt ${issue.sheet}`,
    ...(issue.cell === null ? [] : [`Zelle ${issue.cell}`]),
    ...(issue.column === null ? [] : [`Spalte ${issue.column}`]),
  ];
  return `Fehler  ${where.join(' · ')} · ${CONVERT_ISSUE_TEXT[issue.reason]}`;
}

const SOURCE_TEXT = {
  missing: 'Abbruch: Die Vorlage wurde nicht gefunden.',
  too_large: 'Abbruch: Die Vorlage ist zu groß.',
  unreadable: 'Abbruch: Die Vorlage ist nicht lesbar.',
  open_in_excel:
    'Abbruch: Die Vorlage ist in Excel geöffnet. Speichern, Excel schließen und erneut umwandeln.',
} as const;

const WRITE_TEXT = {
  dir_missing: () =>
    'Abbruch: Den Kunden-Ordner gibt es nicht oder ist kein Ordner. Erst anlegen, dann erneut umwandeln.',
  failed: (file: string) =>
    `Abbruch: ${file} ließ sich nicht schreiben (in Excel geöffnet?). Nichts geändert: Datei schließen und erneut umwandeln.`,
  inconsistent: (file: string) =>
    `Abbruch: ${file} ließ sich nicht schreiben, und der alte Stand war nicht ganz wiederherzustellen. Die Dateien im Ordner passen nicht zueinander: nicht mit pnpm onboard einlesen, sondern erneut umwandeln.`,
} as const;

const rowsText = (rows: number): string => (rows === 1 ? '1 Zeile' : `${String(rows)} Zeilen`);

export async function runConvert(
  argv: readonly string[],
  ports: ConvertPorts,
  io: ConvertIo,
): Promise<number> {
  const args = parse(argv);
  if (!args.ok) {
    io.err(CONVERT_USAGE);
    return 2;
  }
  if (ports.isInsideRepo(args.dir) || ports.isInsideRepo(args.file)) {
    io.err(
      'Abbruch: Vorlage oder Kunden-Ordner liegt in einem Repo. Kundendaten gehören in einen Ordner außerhalb, z. B. C:\\Users\\<du>\\Kunden\\<kunde>.',
    );
    return 1;
  }
  const source = await ports.readFile(args.file);
  if (source.kind !== 'ok') {
    io.err(SOURCE_TEXT[source.kind]);
    return 1;
  }

  const result = convertWorkbook(source.bytes);
  if (!result.ok) {
    for (const issue of result.issues) io.err(issueLine(issue));
    io.err(
      `Nichts geschrieben: ${String(result.issues.length)} Fehler. Vorlage berichtigen und erneut umwandeln.`,
    );
    return 1;
  }

  const written = await ports.writeFolder(args.dir, result.files, result.omitted);
  if (written.kind !== 'ok') {
    io.err(WRITE_TEXT[written.kind](written.kind === 'dir_missing' ? '' : written.file));
    return 1;
  }

  for (const spec of DATA_SHEETS) {
    const file = result.files.find((f) => f.file === spec.file);
    const removed = written.removed.includes(spec.file) ? ', alte Datei entfernt' : '';
    if (file !== undefined)
      io.out(`geschrieben  ${file.file} (${rowsText(file.rows)}, Blatt ${spec.sheet})`);
    else
      io.out(
        `weggelassen  ${spec.file} (Blatt ${spec.sheet} leer${removed}; der Import lässt diesen Teil unberührt)`,
      );
  }
  if (written.leftovers > 0)
    io.err(
      `Hinweis: ${String(written.leftovers)} alte Zwischendateien (*.old-…) ließen sich nicht löschen; sie stören den Import nicht und dürfen weg.`,
    );
  io.out('Weiter mit dem Probelauf: pnpm --silent onboard --dir "<Kunden-Ordner>"');
  return 0;
}
