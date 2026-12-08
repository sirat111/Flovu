import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { writeNewFile } from './new-file.js';
import { isInAnyRepo, REPO_ROOT, samePath } from './repo-path.js';
import { TEMPLATE_PATH, templateWorkbook } from './sheets.js';

// `pnpm onboard:template --out <Datei.xlsx>`: schreibt eine leere Erfassungsvorlage, meist in den Ordner eines neuen
// Kunden. Eine vorhandene Datei wird nie überschrieben; im Repo entsteht nur die Vorlage selbst unter ihrem festen
// Pfad (zum Erneuern nach einer Änderung an den Spalten), sonst nichts.

const USAGE = 'Aufruf: pnpm --silent onboard:template --out <Datei.xlsx>';

function outOf(argv: readonly string[]): string | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: { out: { type: 'string', multiple: true } },
      strict: true,
      allowPositionals: true,
    });
    const out = values.out;
    if (positionals.length > 0 || out?.length !== 1) return undefined;
    const [path] = out;
    return path === undefined || path.trim() === '' || !path.toLowerCase().endsWith('.xlsx')
      ? undefined
      : path;
  } catch {
    return undefined;
  }
}

async function main(): Promise<number> {
  const out = outOf(process.argv.slice(2));
  if (out === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const isRepoTemplate = samePath(out, join(REPO_ROOT, TEMPLATE_PATH));
  if (!isRepoTemplate && isInAnyRepo(out)) {
    process.stderr.write(
      'Abbruch: Die Datei läge in einem Repo. Kundendaten gehören in einen Ordner außerhalb, z. B. C:\\Users\\<du>\\Kunden\\<kunde>.\n',
    );
    return 1;
  }
  const written = await writeNewFile(out, templateWorkbook(), { replace: isRepoTemplate });
  if (written !== 'ok') {
    process.stderr.write(
      written === 'exists'
        ? 'Abbruch: Die Datei gibt es schon; sie wird nicht überschrieben.\n'
        : 'Abbruch: Die Datei ließ sich nicht schreiben (Ordner vorhanden?).\n',
    );
    return 1;
  }
  process.stdout.write('Leere Erfassungsvorlage geschrieben. Anleitung im ersten Blatt.\n');
  return 0;
}

process.exitCode = await main();
