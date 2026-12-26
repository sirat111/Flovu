import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newFolder, removeFolders } from '../../.claude/hooks/test/throwaway-repo.mjs';
import { runJobs } from './runner.mjs';

// Das echte `spawn`, nur mitgezählt.
vi.mock('node:child_process', { spy: true });

let root;
beforeAll(() => {
  root = newFolder('flovu-quick-check-');
  writeFileSync(
    join(root, 'run.mjs'),
    'const [code, text] = process.argv.slice(2); console.log(text); process.exitCode = Number(code);\n',
  );
  writeFileSync(join(root, 'hang.mjs'), 'console.log("started"); setInterval(() => {}, 1000);\n');
  writeFileSync(join(root, 'die.mjs'), 'process.kill(process.pid, "SIGKILL");\n');
});
afterAll(removeFolders);

const job = (name, script, ...args) => ({
  name,
  entry: script,
  args: [script, ...args],
  repair: 'Reparieren',
});
const run = (jobs, limitMs = 20_000) => runJobs(jobs, { root, limitMs });

describe('runJobs', () => {
  it('lässt alle laufen, auch wenn der erste rot ist', async () => {
    const results = await run([
      job('a', 'run.mjs', '1', 'first'),
      job('b', 'run.mjs', '0', 'second'),
      job('c', 'run.mjs', '2', 'third'),
    ]);
    expect(results.map(({ name, state, output }) => [name, state, output.trim()])).toEqual([
      ['a', 'red', 'first'],
      ['b', 'green', 'second'],
      ['c', 'red', 'third'],
    ]);
  });

  // Die Frist richtet sich nach dem Rechner: Der kurze Prozess soll sie auch unter Last sicher schaffen. Der lange läuft
  // bis zu ihrem Ende, deshalb hat der Test mehr Zeit als üblich.
  it('beendet, was zu lange braucht, und sagt es', { timeout: 120_000 }, async () => {
    const quick = job('quick', 'run.mjs', '1', 'finding');
    const [alone] = await run([quick]);
    const results = await run([job('slow', 'hang.mjs'), quick], Math.max(1_000, alone.ms * 10));
    expect(results.map(({ name, state }) => [name, state])).toEqual([
      ['slow', 'incomplete'],
      ['quick', 'red'],
    ]);
    expect(results[0].reason).toContain('Zeitgrenze');
  });

  it('startet nach Ablauf der Zeit nichts mehr und nennt auch das', async () => {
    const jobs = Array.from({ length: 12 }, (_, i) => job(`slow ${i}`, 'hang.mjs'));
    vi.mocked(spawn).mockClear();
    const results = await run(jobs, 1_000);
    expect(results.every(({ state }) => state === 'incomplete')).toBe(true);
    expect(results).toHaveLength(12);
    expect(spawn).toHaveBeenCalledTimes(4);
  });

  it('hält ein abgestürztes Werkzeug nicht für grün und nicht für einen Fund', async () => {
    const [killed, aborted] = await run([
      job('killed', 'die.mjs'),
      job('aborted', 'run.mjs', '134', 'heap out of memory'),
    ]);
    // Windows kennt keine Signale; dort endet der Prozess mit Code 1.
    if (process.platform !== 'win32') expect(killed.state).toBe('incomplete');
    expect(killed.state).not.toBe('green');
    expect(aborted).toMatchObject({ state: 'incomplete' });
    expect(aborted.reason).toContain('134');
  });

  it('nennt ein fehlendes Werkzeug samt Weg', async () => {
    const [result] = await run([job('missing', 'node_modules/typescript/bin/tsc')]);
    expect(result.state).toBe('red');
    expect(result.output).toContain('pnpm install');
  });
});
