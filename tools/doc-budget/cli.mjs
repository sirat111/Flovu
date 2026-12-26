// Teil von `pnpm check`: bricht ab, sobald eine Datei über ihre Wortgrenze wächst, eine Nummer doppelt vergeben
// ist oder die Übersicht der Arbeitspakete eine Datei nicht lesen kann. Nahe an einer Wortgrenze warnt es nur.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { duplicateNumbers } from '../numbers/numbers.mjs';
import {
  PACKAGES_DIR,
  headerProblems,
  misnamedFiles,
  readWorkPackages,
  tableRows,
} from '../work-packages/work-packages.mjs';
import { budgets, checkBudgets, nearLimit } from './doc-budget.mjs';

const root = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url));

function readText(file) {
  const path = join(root, file);
  return statSync(path, { throwIfNoEntry: false })?.isFile()
    ? readFileSync(path, 'utf8')
    : undefined;
}

function filesBelow(dir) {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

// Das Archiv zählt mit: Eine Nummer bleibt vergeben, wenn ihre Datei dorthin umzieht.
const NUMBERED_DIRS = [PACKAGES_DIR, 'docs/decisions', 'docs/archiv', 'packages/db/migrations'];

let failed = false;
function fail(lines, advice) {
  if (lines.length === 0) return;
  for (const line of lines) console.error(line);
  console.error(`${advice}\n`);
  failed = true;
}

const limits = budgets(['.claude/rules', '.claude/skills'].flatMap(filesBelow));
fail(
  checkBudgets(limits, readText).map((v) =>
    v.words === null ? `${v.name}: fehlt` : `${v.name}: ${v.words} Wörter, Grenze ${v.limit}`,
  ),
  'Kürzen statt die Grenze anheben: Verlauf gehört in Git, Einzelheiten in `referenz/` des Skills oder nach docs/entwicklung.md.',
);
fail(
  duplicateNumbers(NUMBERED_DIRS.flatMap(filesBelow)).map(
    (d) => `${d.number} doppelt vergeben: ${d.files.join(' und ')}`,
  ),
  'Die Datei, die noch nicht in main ist, bekommt eine neue Nummer: `pnpm number ap|adr|migration`. Verweise mitziehen.',
);
fail(
  misnamedFiles(filesBelow(PACKAGES_DIR).map((file) => file.slice(PACKAGES_DIR.length + 1))).map(
    (name) => `${PACKAGES_DIR}/${name}: fehlt mit diesem Namen in der Übersicht`,
  ),
  'Ein Paket heißt `AP-NNN-kurztitel.md`, eine Begleitdatei `<Art>-AP-NNN-kurztitel.md`.',
);
fail(
  readWorkPackages(root).flatMap(headerProblems),
  `Die Übersicht der Arbeitspakete entsteht aus diesen Kopfzeilen, Muster: ${PACKAGES_DIR}/_vorlage.md.`,
);
const rows = tableRows(readText(`${PACKAGES_DIR}/README.md`) ?? '');
fail(
  rows.length === 0
    ? []
    : [`${PACKAGES_DIR}/README.md: enthält wieder eine Paket-Tabelle (${rows.length} Zeilen)`],
  'Die Übersicht entsteht aus den AP-Dateien (`pnpm backlog`). Fassung von main übernehmen oder ' +
    '`node tools/work-packages/convert-table.mjs` ausführen.',
);

for (const { name, words, limit } of nearLimit(limits, readText)) {
  console.warn(
    `Warnung: ${name} hat ${words} von ${limit} Wörtern (${Math.floor((words / limit) * 100)} %), bald kürzen.`,
  );
}
if (failed) process.exitCode = 1;
else
  process.stdout.write(
    'Doku innerhalb der Wortgrenzen, Nummern eindeutig, Arbeitspakete lesbar.\n',
  );
