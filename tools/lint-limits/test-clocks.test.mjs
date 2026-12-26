import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Gegenprobe: ESLint läuft mit der echten Konfiguration des Repos über erzeugten Quelltext, ohne Dateien auf der Platte.
const root = fileURLToPath(new URL('../..', import.meta.url));
// Das Laden der Konfiguration samt Plugins dauert beim ersten Aufruf einige Sekunden.
const LINT_TIMEOUT_MS = 60_000;

let eslint;
beforeAll(async () => {
  eslint = new ESLint({
    cwd: root,
    ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-syntax',
    // Die Probe-Dateien gehören zu keinem tsconfig; die Regel braucht keine Typen.
    overrideConfig: [
      { files: ['**/*.{ts,tsx}'], languageOptions: { parserOptions: { projectService: false } } },
    ],
  });
  await eslint.calculateConfigForFile(join(root, 'tools/x/probe.test.mjs'));
}, LINT_TIMEOUT_MS);

async function findings(text, file = 'tools/x/probe.test.mjs') {
  const [result] = await eslint.lintText(text, { filePath: join(root, file) });
  // Ein Parserfehler oder eine ausgenommene Datei wäre kein Beleg für „nicht gemeldet“.
  expect(result.messages.filter(({ ruleId }) => ruleId === null)).toEqual([]);
  return result.messages.map(({ message }) => message);
}

describe('a second clock in a test', () => {
  it.each([
    [
      'a child process with its own timeout',
      "spawnSync('git', ['status'], { cwd, timeout: 60_000 });",
    ],
    ['the same through the module name', "childProcess.execFile('git', [], { timeout: 5 }, done);"],
    ['a timer that kills a child process', 'const t = setTimeout(() => child.kill(), 60_000);'],
    ['a signal with its own clock', "spawn('node', [], { signal: AbortSignal.timeout(60_000) });"],
    ['the same in a block', "setTimeout(function () { if (child) child.kill('SIGKILL'); }, 10);"],
  ])('is reported: %s', async (_label, text) => {
    expect(await findings(text)).toEqual([expect.stringContaining('`signal` des Tests')]);
  });

  it.each([
    ['compared at once', 'expect(Date.now() - started).toBeLessThan(5_000);'],
    ['compared in parts', 'expect((Date.now() - started) / 1000).toBeLessThanOrEqual(5);'],
    ['kept in a variable', 'const elapsed = Date.now() - started;'],
    ['assigned later', 'elapsedMs = Date.now() - started;'],
    ['returned', 'function stop() { return performance.now() - begin; }'],
    ['kept in an object', 'const result = { ms: performance.now() - begin };'],
    ['kept in a variable, finer', 'const elapsed = performance.now() - started;'],
    ['divided', 'expect((performance.now() - started) / calls).toBe(1);'],
  ])('is reported: a measured duration %s', async (_label, text) => {
    expect(await findings(text)).toEqual([expect.stringContaining('process.threadCpuUsage()')]);
  });

  it.each([
    'apps/api/test/probe.test.ts',
    'apps/web-staff/src/probe.test.tsx',
    'apps/api/test/helpers/probe.ts',
    'apps/api/test/operator/probe-support.ts',
    'apps/web-staff/src/probe.test-support.tsx',
    'tools/x/probe.test-support.mjs',
    'e2e/probe.spec.ts',
  ])('is reported in %s', async (file) => {
    expect(await findings("spawn('node', [], { timeout: 1 });", file)).toHaveLength(1);
  });

  it.each([
    [
      'the signal of the test',
      "it('x', async ({ signal }) => { spawn('node', [], { cwd, signal }); });",
    ],
    ['the limit of the test itself', "it('x', { timeout: 60_000 }, run);"],
    ['a wait for an event', 'await vi.waitFor(check, { timeout: 10_000 });'],
    ['a child process that is killed on purpose', "child.kill('SIGTERM');"],
    ['computing time', 'expect(process.threadCpuUsage(before).user).toBeLessThan(1_000_000);'],
    ['a point in time in the past', 'const yesterday = new Date(Date.now() - DAY_MS);'],
    ['the same in a variable', 'const cutoff = Date.now() - DAY_MS;'],
    [
      'a point in time that is checked',
      'expect(isExpired(new Date(Date.now() - DAY_MS))).toBe(true);',
    ],
    [
      'a point in time as a limit',
      'expect(row.expiresAt.getTime()).toBeLessThan(Date.now() + DAY_MS);',
    ],
    ['a search with a regular expression', 'const found = /x/.exec(text);'],
  ])('is not %s', async (_label, text) => {
    expect(await findings(text)).toEqual([]);
  });

  it('is allowed outside of tests, where a limit belongs to the program', async () => {
    expect(await findings("spawn('node', [], { timeout: 1 });", 'tools/x/runner.mjs')).toEqual([]);
  });
});
