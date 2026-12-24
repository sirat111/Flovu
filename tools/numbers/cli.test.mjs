import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Der Befehl läuft als eigener Prozess in einem Wegwerf-Repo mit echten Zweigen und Arbeitsordnern.
const CLI = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs');

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(repo, ...args) {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false'];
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

function run(repo, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8', timeout: 60_000 });
  return { status: result.status, number: result.stdout.trim(), notes: result.stderr };
}

const runLater = (repo, ...args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: repo });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', () => resolve(output.trim()));
  });

describe('number command', () => {
  it('prints the next number of each kind alone on standard output', () => {
    const repo = repository();
    expect(run(repo, 'ap')).toMatchObject({ status: 0, number: 'AP-011' });
    expect(run(repo, 'adr')).toMatchObject({ status: 0, number: '0006' });
    expect(run(repo, 'migration')).toMatchObject({ status: 0, number: '0004' });
  });

  it('sees numbers on another local branch', () => {
    const repo = repository();
    git(repo, 'switch', '-q', '-c', 'feat/other');
    commit(repo, 'docs/arbeitspakete/AP-020-anderswo.md');
    git(repo, 'switch', '-q', 'main');
    expect(run(repo, 'ap').number).toBe('AP-021');
  });

  it('copes with a branch that has none of the folders', () => {
    const repo = repository();
    git(repo, 'switch', '-q', '--orphan', 'empty');
    commit(repo, 'other.txt');
    git(repo, 'switch', '-q', 'main');
    expect(run(repo, 'ap')).toMatchObject({ status: 0, number: 'AP-011' });
  });

  it('still reads the other branches when one has a file where the folder should be', () => {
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
    expect(run(repo, 'ap').number).toBe('AP-051');
  });

  it('sees numbers another clone has pushed, without a fetch by hand', () => {
    const origin = repository();
    const mine = join(temporary(), 'mine');
    git(origin, 'clone', '-q', origin, mine);
    git(origin, 'switch', '-q', '-c', 'feat/pushed');
    commit(origin, 'docs/decisions/0030-entfernt.md');
    expect(run(mine, 'adr').number).toBe('0031');
  });

  it('says so when the remote branches cannot be fetched, and still answers', () => {
    const repo = repository();
    git(repo, 'remote', 'add', 'origin', join(dirname(repo), 'missing'));
    const { status, number, notes } = run(repo, 'ap');
    expect({ status, number }).toEqual({ status: 0, number: 'AP-011' });
    expect(notes).toMatch(/entfernte Zweige/i);
  });

  it('sees files another worktree has not committed yet', () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    write(other, 'docs/arbeitspakete/AP-030-unfertig.md');
    write(other, 'packages/db/migrations/0009_draft.sql');
    expect(run(repo, 'ap').number).toBe('AP-031');
    expect(run(repo, 'migration').number).toBe('0010');
  });

  it('shares reservations between worktrees and leaves both trees clean', () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    expect(run(repo, 'ap').number).toBe('AP-011');
    expect(run(other, 'ap').number).toBe('AP-012');
    expect(git(repo, 'status', '--short')).toBe('');
    expect(git(other, 'status', '--short')).toBe('');
  });

  it('gives callers at the same moment different numbers', async () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    const numbers = await Promise.all([repo, other, repo, other, repo, other].map((dir) => runLater(dir, 'ap')));
    expect(numbers.toSorted()).toEqual(['AP-011', 'AP-012', 'AP-013', 'AP-014', 'AP-015', 'AP-016']);
  });

  it('warns that a migration number has a gap below it, and where the missing one is', () => {
    const repo = repository();
    const other = worktree(repo, 'feat-other');
    write(other, 'packages/db/migrations/0004_draft.sql');
    const { number, notes } = run(repo, 'migration');
    expect(number).toBe('0005');
    expect(notes).toContain('0004');
    expect(notes).toContain('feat-other');
    expect(notes).toMatch(/lückenlos/);
  });

  it('points to the own reservation when the gap comes from asking twice', () => {
    const repo = repository();
    expect(run(repo, 'migration').number).toBe('0004');
    const { number, notes } = run(repo, 'migration');
    expect(number).toBe('0005');
    expect(notes).toMatch(/0004.*schon für diesen Ordner reserviert/);
    expect(notes).toContain('migration-5.1');
    expect(notes).not.toMatch(/einmischen/);
  });

  it('shows the state without reserving when no kind is given', () => {
    const repo = repository();
    run(repo, 'ap');
    const before = readdirSync(join(repo, '.git', 'flovu-numbers'));
    const { status, number: overview } = run(repo);
    expect(status).toBe(0);
    expect(overview).toContain('AP-012');
    expect(overview).toMatch(/AP-011.*reserviert/);
    expect(readdirSync(join(repo, '.git', 'flovu-numbers'))).toEqual(before);
  });

  it('refuses an unknown kind and a folder outside a repository', () => {
    expect(run(repository(), 'paket').status).toBe(2);
    expect(run(temporary(), 'ap').status).toBe(1);
  });
});
