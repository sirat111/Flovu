// `pnpm gen:architektur` schreibt den erzeugten Abschnitt von docs/architektur/ist.md neu;
// `pnpm check:architektur` (Teil von `pnpm check`) bricht ab, sobald die Datei nicht mehr zum Repo passt.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DOC_PATH,
  applyGenerated,
  checkDoc,
  collectBlocks,
  renderGenerated,
  ruleNames,
} from './architecture-doc.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** @type {import('./architecture-doc.mjs').RepoFiles} */
const fs = {
  exists: (path) => existsSync(join(root, path)),
  readText: (path) => {
    const full = join(root, path);
    return existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : undefined;
  },
  listDirs: (path) => {
    const full = join(root, path);
    if (!existsSync(full)) return [];
    return readdirSync(full, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules')
      .map((entry) => entry.name);
  },
};

const blocks = collectBlocks(fs);
const generated = renderGenerated(blocks, ruleNames(fs.readText('.dependency-cruiser.cjs') ?? ''));
const doc = fs.readText(DOC_PATH);

if (process.argv.includes('--write')) {
  const next = doc === undefined ? undefined : applyGenerated(doc, generated);
  if (next === undefined) {
    console.error(`${DOC_PATH} fehlt oder hat keine Marken für den erzeugten Abschnitt.`);
    process.exitCode = 1;
  } else {
    writeFileSync(join(root, DOC_PATH), next, 'utf8');
    process.stdout.write(`${DOC_PATH}: erzeugter Abschnitt geschrieben.\n`);
  }
}

const problems = checkDoc(fs.readText(DOC_PATH), blocks, generated, fs);
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error('\nIst-Architektur nachziehen: Agent `architektur-chronist`.');
  process.exitCode = 1;
} else {
  process.stdout.write('Ist-Architektur passt zum Repo.\n');
}
