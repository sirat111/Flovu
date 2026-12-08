import { lstat, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { FILL_ISSUE_TEXT, fillWorkbook } from './fill.js';
import { writeNewFile } from './new-file.js';
import { isInAnyRepo } from './repo-path.js';

// `pnpm onboard:fill --json <Karte.json> --out <erfassung.xlsx>`: schreibt die Erfassungsvorlage, gefüllt mit dem, was
// der Skill „Karte erfassen“ aus einer öffentlichen Quelle gelesen hat. Beide Dateien liegen im Kunden-Ordner
// außerhalb des Repos; eine vorhandene Vorlage wird nie überschrieben. Ausgaben nennen keinen Pfad und keinen Inhalt.

const USAGE = 'Aufruf: pnpm --silent onboard:fill --json <Karte.json> --out <erfassung.xlsx>';
const MAX_JSON_BYTES = 5 * 1024 * 1024;

function argsOf(argv: readonly string[]): { json: string; out: string } | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: {
        json: { type: 'string', multiple: true },
        out: { type: 'string', multiple: true },
      },
      strict: true,
      allowPositionals: true,
    });
    if (positionals.length > 0 || values.json?.length !== 1 || values.out?.length !== 1)
      return undefined;
    const [json] = values.json;
    const [out] = values.out;
    if (json === undefined || out === undefined || json.trim() === '' || out.trim() === '')
      return undefined;
    return out.toLowerCase().endsWith('.xlsx') ? { json, out } : undefined;
  } catch {
    return undefined;
  }
}

async function readJson(
  path: string,
): Promise<{ ok: true; value: unknown } | { ok: false; why: string }> {
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { ok: false, why: 'Die JSON-Datei fehlt oder ist keine Datei.' };
    if (info.size > MAX_JSON_BYTES) return { ok: false, why: 'Die JSON-Datei ist zu groß.' };
    const text = await readFile(path, 'utf8');
    return { ok: true, value: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) };
  } catch (error) {
    return error instanceof SyntaxError
      ? { ok: false, why: 'Die JSON-Datei ist kein gültiges JSON.' }
      : { ok: false, why: 'Die JSON-Datei fehlt oder ist nicht lesbar.' };
  }
}

async function main(): Promise<number> {
  const args = argsOf(process.argv.slice(2));
  if (args === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (isInAnyRepo(args.json) || isInAnyRepo(args.out)) {
    process.stderr.write(
      'Abbruch: Eine Datei läge in einem Repo. Kundendaten gehören in den Kunden-Ordner außerhalb.\n',
    );
    return 1;
  }
  const json = await readJson(args.json);
  if (!json.ok) {
    process.stderr.write(`Abbruch: ${json.why}\n`);
    return 1;
  }
  const result = fillWorkbook(json.value);
  if (!result.ok) {
    for (const issue of result.issues) {
      const where = [
        issue.sheet === null ? undefined : `Blatt ${issue.sheet}`,
        issue.row === null ? undefined : `Zeile ${String(issue.row)}`,
      ].filter((part) => part !== undefined);
      process.stderr.write(`Fehler  ${[...where, FILL_ISSUE_TEXT[issue.reason]].join(' · ')}\n`);
    }
    process.stderr.write(`Nichts geschrieben: ${String(result.issues.length)} Fehler.\n`);
    return 1;
  }
  const written = await writeNewFile(args.out, result.bytes, { replace: false });
  if (written !== 'ok') {
    process.stderr.write(
      written === 'exists'
        ? 'Abbruch: Die Vorlage gibt es schon; sie wird nicht überschrieben.\n'
        : 'Abbruch: Die Vorlage ließ sich nicht schreiben (Ordner vorhanden?).\n',
    );
    return 1;
  }
  process.stdout.write(
    'Erfassungsvorlage geschrieben. Gelbe und rote Zellen prüfen, Fragen unter „Offene Fragen“ klären.\n',
  );
  return 0;
}

process.exitCode = await main();
