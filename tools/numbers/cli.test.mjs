import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Der Befehl läuft als eigener Prozess in einem Wegwerf-Repo mit echten Zweigen und Arbeitsordnern.
const CLI = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs');

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(repo, ...args) {
  const identity = [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
  ];
  const result = spawnSync('git', [...identity, ...args], { cwd: repo, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(repo, file) {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), file);
}

function commit(repo, ...files) {
  for (const file of files) write(repo, file);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', files.join(' '));
}

function temporary() {
  const dir = mkdtempSync(join(tmpdir(), 'flovu-numbers-'));
  created.push(dir);
  return dir;
}

function repository() {
  const repo = join(temporary(), 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  commit(
    repo,
    'docs/arbeitspakete/AP-010-start.md',
    'docs/decisions/0005-start.md',
    'packages/db/migrations/0003_start.sql',
  );
  return repo;
}

function worktree(repo, branch) {
  const path = join(dirname(repo), branch);
  git(repo, 'worktree', 'add', '-q', '-b', branch, path);
  return path;
}

// Ohne eigene Frist: Mit `signal` endet der Befehl, wenn der Test in seine Zeitgrenze läuft, und nie davor.
let signal;
beforeEach((context) => {
  signal = context.signal;
});

const run = (repo, ...args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: repo, signal });
    let number = '';
    let notes = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (number += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (notes += chunk));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, number: number.trim(), notes }));
  });

describe('number command', () => {
  it('prints the next number of each kind alone on standard output', async () => {
    const repo = repository();
    expect(await run(repo, 'ap')).toMatchObject({ status: 0, number: 'AP-011' });
    expect(await run(repo, 'adr')).toMatchObject({ status: 0, number: '0006' });
    expect(await run(repo, 'migration')).toMatchObject({ status: 0, number: '0004' });
  });

  it('sees numbers on another local branch', async () => {
    const repo = repository();
    git(repo, 'switch', '-q', '-c', 'feat/other');
    commit(repo, 'docs/arbeitspakete/AP-020-anderswo.md');
    git(repo, 'switch', '-q', 'main');
    expect((await run(repo, 'ap')).number).toBe('AP-021');
  });

  it('copes with a branch that has none of the folders', async () => {
    const repo = repository();
    git(repo, 'switch', '-q', '--orphan', 'empty');
    commit(repo, 'other.txt');
    git(repo, 'switch', '-q', 'main');
    expect(await run(repo, 'ap')).toMatchObject({ status: 0, number: 'AP-011' });
  });

  it('still reads the other branches when one has a file where the folder should be', async () => {
    const repo = repository();
    git(repo, 'switch', '-q', '--orphan', 'a-file-instead');
    write(repo, 'docs/decisions/0001-x.md');
    writeFileSync(join(repo, 'docs/arbeitspakete'), `${'0'.repeat(40)} tree 100\nmehr\n`);
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'file');
    git(repo, 'switch', '-q', 'main');
    git(repo, 'switch', '-q', '-c', 'b-package');
    commit(repo, 'docs/arbeitspakete/AP-050-anderswo.md');
    git(repo, 'switch', '-q', 'main');
    expect((await run(repo, 'ap')).number).toBe('AP-051');
  });

  it('sees numbers another clone has pushed, without a fetch by hand', async () => {
    const origin = repository();
    const mine = join(temporary(), 'mine');
    git(origin, 'clone', '-q', origin, mine);
    git(origin, 'switch', '-q', '-c', 'feat/pushed');
    commit(origin, 'docs/decisions/0030-entfernt.md');
    expect((await run(mine, 'adr')).number).toBe('0031');
  });

  it('says so when the remote branches cannot be fetched, and still answers', async () => {
    const repo = repository();
    git(repo, 'remote', 'add', 'origin', join(dirname(repo), 'missing'));
    const { status, number, notes } = await run(repo, 'ap');
    expect({ status, number }).toEqual({ status: 0, number: 'AP-011' });
    expect(notes).toMatch(/entfernte Zweige/i);
  });

  it('sees files another worktree has not committed yet', async () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    write(other, 'docs/arbeitspakete/AP-030-unfertig.md');
    write(other, 'packages/db/migrations/0009_draft.sql');
    expect((await run(repo, 'ap')).number).toBe('AP-031');
    expect((await run(repo, 'migration')).number).toBe('0010');
  });

  it('shares reservations between worktrees and leaves both trees clean', async () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    expect((await run(repo, 'ap')).number).toBe('AP-011');
    expect((await run(other, 'ap')).number).toBe('AP-012');
    expect(git(repo, 'status', '--short')).toBe('');
    expect(git(other, 'status', '--short')).toBe('');
  });

  it('gives callers at the same moment different numbers', async () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    const answers = await Promise.all(
      [repo, other, repo, other, repo, other].map((dir) => run(dir, 'ap')),
    );
    expect(answers.map(({ number }) => number).toSorted()).toEqual([
      'AP-011',
      'AP-012',
      'AP-013',
      'AP-014',
      'AP-015',
      'AP-016',
    ]);
  });

  it('warns that a migration number has a gap below it, and where the missing one is', async () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    write(other, 'packages/db/migrations/0004_draft.sql');
    const { number, notes } = await run(repo, 'migration');
    expect(number).toBe('0005');
    expect(notes).toContain('0004');
    expect(notes).toContain('feat-other');
    expect(notes).toMatch(/lückenlos/);
  });

  it('points to the own reservation when the gap comes from asking twice', async () => {
    const repo = repository();
    expect((await run(repo, 'migration')).number).toBe('0004');
    const { number, notes } = await run(repo, 'migration');
    expect(number).toBe('0005');
    expect(notes).toMatch(/0004.*schon für diesen Ordner reserviert/);
    expect(notes).toContain('migration-5.1');
    expect(notes).not.toMatch(/einmischen/);
  });

  it('shows the state without reserving when no kind is given', async () => {
    const repo = repository();
    await run(repo, 'ap');
    const before = readdirSync(join(repo, '.git', 'flovu-numbers'));
    const { status, number: overview } = await run(repo);
    expect(status).toBe(0);
    expect(overview).toContain('AP-012');
    expect(overview).toMatch(/AP-011.*reserviert/);
    expect(readdirSync(join(repo, '.git', 'flovu-numbers'))).toEqual(before);
  });

  it('refuses an unknown kind and a folder outside a repository', async () => {
    expect((await run(repository(), 'paket')).status).toBe(2);
    expect((await run(temporary(), 'ap')).status).toBe(1);
  });
});
