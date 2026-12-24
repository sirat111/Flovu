import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Der Hook läuft wie unter Claude Code als eigener Node-Prozess. Projektordner ist ein Wegwerf-Repo;
// `origin/main` wird darin von Hand gesetzt, es gibt kein Netz.
const HOOK = join(dirname(dirname(fileURLToPath(import.meta.url))), 'session-start.mjs');

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(repo, ...args) {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false'];
  const result = spawnSync('git', [...identity, ...args], { cwd: repo, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function commit(repo, file, subject) {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), subject);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', subject);
}

function repoOnBranch() {
  const repo = mkdtempSync(join(tmpdir(), 'flovu-session-start-'));
  created.push(repo);
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, '.claude/hooks/lib.mjs', 'first hooks');
  git(repo, 'branch', 'feat/old');
  return repo;
}

// `main` geht mit diesen Dateien weiter, der Ordner bleibt auf dem älteren Zweig.
function mainMovedOn(...changes) {
  const repo = repoOnBranch();
  for (const [file, subject] of changes) commit(repo, file, subject);
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(repo, 'switch', '-q', 'feat/old');
  return repo;
}

function sessionStart(repo) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: repo }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo, FLUVO_BUSINESS_BRAIN: join(repo, 'none') },
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  return result.stdout;
}

const OUTDATED = 'Hooks veraltet';

describe('session start: hooks older than main', () => {
  it('names the branch, the missing change and the manual start of the merge guard', () => {
    const output = sessionStart(mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']));

    expect(output).toContain(OUTDATED);
    expect(output).toContain('Zweig feat/old');
    expect(output).toContain('feat(os): add the new guard');
    expect(output).toContain('node .claude/hooks/pr-merge-guard.mjs <Nummer>');
  });

  it('does not advise the manual start when the merge guard is registered', () => {
    const repo = mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']);
    commit(repo, '.claude/settings.json', '"command": "node .claude/hooks/pr-merge-guard.mjs"');

    const output = sessionStart(repo);
    expect(output).toContain(OUTDATED);
    expect(output).not.toContain('von Hand');
  });

  it('also notices a hook that is only missing in the settings', () => {
    expect(sessionStart(mainMovedOn(['.claude/settings.json', 'feat(os): register it']))).toContain(OUTDATED);
  });

  it('also notices a change to the reader of the packages, which the hooks load', () => {
    const output = sessionStart(mainMovedOn(['tools/work-packages/work-packages.mjs', 'fix(os): read a header']));
    expect(output).toContain(OUTDATED);
  });

  it('counts the changes it does not list', () => {
    const changes = Array.from({ length: 7 }, (_, i) => [`.claude/hooks/h${i}.mjs`, `feat(os): hook ${i}`]);
    const output = sessionStart(mainMovedOn(...changes));

    expect(output).toContain('feat(os): hook 6');
    expect(output).not.toContain('feat(os): hook 1');
    expect(output).toContain('… und 2 weitere');
  });

  it('stays quiet when main only moved on elsewhere or in the hook tests', () => {
    const output = sessionStart(
      mainMovedOn(['docs/a.md', 'docs: a'], ['.claude/hooks/test/a.test.mjs', 'test(os): a']),
    );

    expect(output).not.toContain('Hooks');
  });

  it('stays quiet when the branch has everything from main and more', () => {
    const repo = mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']);
    git(repo, 'merge', '-q', 'main');
    commit(repo, '.claude/hooks/another.mjs', 'feat(os): my own hook');

    expect(sessionStart(repo)).not.toContain('Hooks');
  });

  it('says so when it cannot compare with main', () => {
    expect(sessionStart(repoOnBranch())).toContain('Stand der Hooks nicht prüfbar');
  });
});
