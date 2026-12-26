import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { newFolder, removeFolders } from '../../.claude/hooks/test/throwaway-repo.mjs';

const RUN_ALL = fileURLToPath(new URL('./run-all.mjs', import.meta.url));
const { scripts } = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
);

afterEach(removeFolders);

// Windows unterscheidet bei Umgebungsvariablen keine Großschreibung, Vitest reicht sie dort groß weiter: Ein bloßes
// Überschreiben ließe das echte pnpm stehen.
function environment(pnpm) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'npm_execpath'),
  );
  return pnpm === undefined ? env : { ...env, npm_execpath: pnpm };
}

/**
 * Ein Ersatz für pnpm: nennt das Skript und endet mit dem Code, den `codes` dafür vorsieht. Die Namen gibt es in
 * package.json nicht: Das echte pnpm würde sonst diese Tests in sich selbst starten.
 */
function run(codes, ...names) {
  const dir = newFolder('flovu-run-all-');
  const pnpm = join(dir, 'pnpm.cjs');
  writeFileSync(
    pnpm,
    `const name = process.argv[2]; console.log('ran ' + name); process.exitCode = ${JSON.stringify(codes)}[name];\n`,
  );
  return spawnSync(process.execPath, [RUN_ALL, ...names], {
    encoding: 'utf8',
    env: environment(pnpm),
  });
}

describe('mehrere Skripte nacheinander, alle bis zum Ende', () => {
  it('fährt das zweite auch, wenn das erste rot ist, und bleibt rot', () => {
    const result = run({ 'fake:a': 1, 'fake:b': 0 }, 'fake:a', 'fake:b');
    expect(result.stdout).toMatch(/ran fake:a\r?\n[\s\S]*ran fake:b/);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('rot: fake:a ');
    expect(result.stderr).not.toContain('fake:b');
  });

  it.each([
    [{ 'fake:a': 0, 'fake:b': 0 }, 0],
    [{ 'fake:a': 0, 'fake:b': 1 }, 1],
    [{ 'fake:a': 7, 'fake:b': 3 }, 1],
    // So beendet sich ein abgestürzter Prozess unter Windows; Linux behält davon nur das letzte Byte.
    [{ 'fake:a': 3221226505, 'fake:b': 0 }, 1],
  ])('%o endet mit %i', (codes, expected) =>
    expect(run(codes, 'fake:a', 'fake:b').status).toBe(expected),
  );

  it('hört nach Strg+C auf und bleibt rot', () => {
    const result = run(
      { 'fake:a': process.platform === 'win32' ? 0xc000013a : 130, 'fake:b': 0 },
      'fake:a',
      'fake:b',
    );
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain('ran fake:b');
  });

  it('ohne Skript oder ohne pnpm ist es nie grün', () => {
    expect(run({}).status).not.toBe(0);
    expect(
      spawnSync(process.execPath, [RUN_ALL, 'fake:a'], { env: environment() }).status,
    ).not.toBe(0);
  });
});

describe('pnpm check', () => {
  const members = scripts.check.split('&&').map((part) => part.trim());

  it('enthält jede Prüfung genau einmal, Billiges vor Teurem, die Tests am Ende', () => {
    expect(members).toEqual([
      'pnpm check:docs',
      'pnpm check:migrations',
      'pnpm check:architektur',
      'pnpm check:traces',
      'pnpm depcruise',
      'pnpm format:check',
      'pnpm typecheck',
      'pnpm lint',
      'pnpm check:tests',
    ]);
  });

  it('fährt Unit- und Datenbank-Tests über den Läufer, der beim ersten Rot nicht aufhört', () => {
    expect(scripts['check:tests']).toBe('node tools/quick-check/run-all.mjs test test:db');
  });
});
