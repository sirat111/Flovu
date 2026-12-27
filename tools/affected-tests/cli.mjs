// `pnpm test:affected` — die Tests zu dem, was sich gegenüber `origin/main` geändert hat, auch wenn es noch nicht
// eingecheckt ist. Auswahl und Grenzen: affected-tests.mjs. Datenbank-Tests laufen gegen eine Wegwerf-Datenbank.
// Ein schwerer Lauf: nur hinter der Wartehilfe des Skills `fluvo-testlauf` starten.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVitest } from 'vitest/node';
import { baseOf, changedPaths, filesMatching, rootOf } from '../quick-check/changes.mjs';
import { batchesOf, isSwitchedOff, judge, runAffected } from './affected-tests.mjs';

// Wie `pnpm test`; sonst setzte Vite `development`.
process.env.NODE_ENV ??= 'test';

const THROWAWAY = fileURLToPath(new URL('../throwaway-db/cli.mjs', import.meta.url));
const root = rootOf(process.cwd());

const PROJECTS = {
  root,
  watch: false,
  project: ['unit', 'web-staff', 'web-operator'],
};

/** @param {string} path */
const textOf = (path) => readFileSync(join(root, path), 'utf8');
/** @param {string} moduleId */
const pathOf = (moduleId) => relative(root, moduleId).replaceAll('\\', '/');

/** @param {string[]} sources */
async function dependentTests(sources) {
  if (sources.length === 0) return [];
  const related = sources.map((path) => `${root}/${path}`);
  const vitest = await createVitest('test', { ...PROJECTS, related });
  try {
    const specifications = await vitest.getRelevantTestSpecifications();
    return specifications.map(({ moduleId }) => pathOf(moduleId));
  } finally {
    await vitest.close();
  }
}

/**
 * Ein eigener Lauf ohne `related`: Sonst ließe Vitest jeden gewählten Test weg, der nicht über Importe abhängt.
 * @param {string[]} files
 */
async function runWithoutDatabase(files) {
  if (files.length === 0) return { green: true, skipped: 0 };
  const vitest = await createVitest('test', PROJECTS);
  try {
    const { testModules, unhandledErrors } = await vitest.start(files);
    const states = new Map(testModules.map((module) => [pathOf(module.moduleId), module.state()]));
    const { green, skipped, missing } = judge(files, states);
    if (missing.length > 0)
      process.stderr.write(`Gewählt, aber nicht gelaufen: ${missing.join(', ')}\n`);
    return { green: green && unhandledErrors.length === 0, skipped };
  } finally {
    await vitest.close();
  }
}

/**
 * @param {string[]} sources
 * @param {(affected: string[]) => string[]} choose
 */
async function withoutDatabase(sources, choose) {
  const affected = await dependentTests(sources);
  const chosen = choose(affected);
  return {
    ...(await runWithoutDatabase(chosen)),
    chosen: chosen.length,
    left: affected.filter((path) => !chosen.includes(path)).length,
  };
}

/**
 * Dateinamen gehen weiter an eine Shell; was darin gefährlich wäre, weist `tools/throwaway-db` ab.
 * @param {string[]} files
 */
async function withDatabase(files) {
  const batches = batchesOf(files);
  for (const [index, batch] of batches.entries()) {
    const { status, error } = spawnSync(process.execPath, [THROWAWAY, 'test:db', ...batch], {
      cwd: root,
      stdio: 'inherit',
    });
    if (error) process.stderr.write(`${error.message}\n`);
    if (status !== 0) {
      const left = batches.slice(index + 1).flat().length;
      if (left > 0)
        process.stderr.write(`Danach nicht mehr gelaufen: ${left} Datenbank-Testdateien.\n`);
      return false;
    }
  }
  return true;
}

/** @param {string[]} names */
function testsNaming(names) {
  if (names.length === 0) return [];
  return ['*.test.ts', '*.test.tsx', '*.test.mjs']
    .flatMap((pattern) => filesMatching(root, pattern))
    .filter((path) => !path.includes('/__fixtures__/'))
    .filter((path) => {
      const text = textOf(path);
      return !isSwitchedOff(text) && names.some((name) => text.includes(name));
    });
}

const begin = performance.now();
const green = await runAffected({
  changed: changedPaths(root, baseOf(root)),
  dbTests: filesMatching(root, '*.db.test.ts').filter((path) => !isSwitchedOff(textOf(path))),
  toolTests: [
    ...filesMatching(root, 'tools/*.test.mjs'),
    ...filesMatching(root, 'tools/*.test.ts'),
    ...filesMatching(root, '.claude/hooks/*.test.mjs'),
  ],
  testsNaming,
  withoutDatabase,
  withDatabase,
  say: (line) => process.stdout.write(`${line}\n`),
});
process.stdout.write(`Dauer: ${Math.round((performance.now() - begin) / 1000)} s.\n`);
// Einen Fehler, den Vitest beim Schließen gemeldet hat, nicht überschreiben.
if (!green) process.exitCode = 1;
