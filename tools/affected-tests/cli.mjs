// `pnpm test:affected` — die Tests zu dem, was sich gegenüber `origin/main` geändert hat, auch wenn es noch nicht
// eingecheckt ist. Auswahl und Grenzen: affected-tests.mjs. Datenbank-Tests laufen gegen eine Wegwerf-Datenbank.
// Ein schwerer Lauf: nur hinter der Wartehilfe des Skills `fluvo-testlauf` starten.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVitest } from 'vitest/node';
import { baseOf, changedPaths, filesMatching, rootOf } from '../quick-check/changes.mjs';
import { runAffected } from './affected-tests.mjs';

const THROWAWAY = fileURLToPath(new URL('../throwaway-db/cli.mjs', import.meta.url));
const root = rootOf(process.cwd());

const PROJECTS = { root, watch: false, project: ['unit', 'web-staff', 'web-operator'] };

/** @param {string[]} sources */
async function dependentTests(sources) {
  if (sources.length === 0) return [];
  const related = sources.map((path) => `${root}/${path}`);
  const vitest = await createVitest('test', { ...PROJECTS, related });
  try {
    const specifications = await vitest.getRelevantTestSpecifications();
    return specifications.map(({ moduleId }) => relative(root, moduleId).replaceAll('\\', '/'));
  } finally {
    await vitest.close();
  }
}

/**
 * Ein eigener Lauf ohne `related`: Sonst ließe Vitest jeden gewählten Test weg, der nicht über Importe abhängt.
 * @param {string[]} files
 */
async function runWithoutDatabase(files) {
  const vitest = await createVitest('test', PROJECTS);
  try {
    const { testModules, unhandledErrors } = await vitest.start(files);
    return (
      testModules.length >= files.length &&
      unhandledErrors.length === 0 &&
      testModules.every((module) => module.ok())
    );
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
    green: chosen.length === 0 || (await runWithoutDatabase(chosen)),
    chosen: chosen.length,
    left: affected.filter((path) => !chosen.includes(path)).length,
  };
}

/** @param {string[]} files */
async function withDatabase(files) {
  const { status } = spawnSync(process.execPath, [THROWAWAY, 'test:db', ...files], {
    cwd: root,
    stdio: 'inherit',
  });
  return status === 0;
}

/** @param {string[]} names */
function testsNaming(names) {
  if (names.length === 0) return [];
  return ['*.test.ts', '*.test.tsx', '*.test.mjs']
    .flatMap((pattern) => filesMatching(root, pattern))
    .filter((path) => !path.includes('/__fixtures__/'))
    .filter((path) => {
      const text = readFileSync(join(root, path), 'utf8');
      return names.some((name) => text.includes(name));
    });
}

const begin = performance.now();
const green = await runAffected({
  changed: changedPaths(root, baseOf(root)),
  dbTests: filesMatching(root, '*.db.test.ts'),
  toolTests: [
    ...filesMatching(root, 'tools/*.test.mjs'),
    ...filesMatching(root, '.claude/hooks/*.test.mjs'),
  ],
  testsNaming,
  withoutDatabase,
  withDatabase,
  say: (line) => process.stdout.write(`${line}\n`),
});
process.stdout.write(`Dauer: ${Math.round((performance.now() - begin) / 1000)} s.\n`);
process.exitCode = green ? 0 : 1;
