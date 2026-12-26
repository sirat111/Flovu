import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Die Wächter laufen wie unter Claude Code als eigener Node-Prozess: JSON über stdin, Exit 2 =
// blockiert. Projektordner ist ein Wegwerf-Verzeichnis, damit das Ereignis-Log des Wächters nicht in
// .claude/state des Repos landet.
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));
// Zur Laufzeit zusammengesetzt, damit diese Datei selbst kein Geheimnis-Muster enthält.
const FAKE_TOKEN = 'ghp_' + 'A'.repeat(36);
const CATALOGUE = readFileSync(join(HOOKS, 'lib.mjs'), 'utf8');

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-hooks-'));
  created.push(dir);
  return dir;
}

function runHook(hook, project, input) {
  return spawnSync(process.execPath, [join(HOOKS, hook)], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  });
}

function writeGuard(project, file, content) {
  return runHook('pre-write-guard.mjs', project, {
    tool_name: 'Write',
    tool_input: { file_path: join(project, file), content },
  });
}

function git(project, ...args) {
  const result = spawnSync('git', args, { cwd: project, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function stagedProject(files) {
  const project = tempProject();
  git(project, 'init', '-q');
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), content);
  }
  // -f: unabhängig von globalen Ignore-Regeln der Maschine (z. B. *.local.json).
  git(project, 'add', '-f', '.');
  return project;
}

function commitGuard(project, command = 'git commit -m "test"') {
  return runHook('pre-bash-guard.mjs', project, { tool_name: 'Bash', tool_input: { command } });
}

describe('pre-write-guard: Geheimnisse', () => {
  // .claude/ wird mit dem Betriebssystem nach GitHub gepusht — es gilt dieselbe Regel wie überall.
  it.each([
    '.claude/settings.local.json',
    '.claude/agents/neuer-agent.md',
    '.claude/skills/neu/SKILL.md',
    '.claude/hooks/neuer-hook.mjs',
    'docs/notiz.md',
    'apps/api/src/config.ts',
  ])('blockiert ein Token in %s', (file) => {
    const result = writeGuard(tempProject(), file, `token: ${FAKE_TOKEN}\n`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('GitHub-Token');
  });

  it('lässt den eigenen Musterkatalog durch', () => {
    expect(writeGuard(tempProject(), '.claude/hooks/lib.mjs', CATALOGUE).status).toBe(0);
  });
});

describe('pre-bash-guard: Commit-Prüfung', () => {
  it.each([
    '.claude/settings.local.json',
    '.claude/agents/neuer-agent.md',
    'apps/api/src/config.ts',
  ])('blockiert ein vorgemerktes Token in %s', (file) => {
    const result = commitGuard(stagedProject({ [file]: `token: ${FAKE_TOKEN}\n` }));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('GitHub-Token');
  });

  // `commit -a` nimmt geänderte, getrackte Dateien mit, die (noch) nicht vorgemerkt sind — etwa nach
  // einer Änderung per Shell-Umleitung am Schreib-Wächter vorbei.
  it.each(['git commit -am "test"', 'git commit -a -m "test"', 'git commit --all -m "test"'])(
    'blockiert bei „%s" ein nicht vorgemerktes Token in einer getrackten Datei',
    (command) => {
      const project = stagedProject({ '.claude/agents/agent.md': 'ohne Geheimnis\n' });
      git(
        project,
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-q',
        '-m',
        'basis',
      );
      writeFileSync(join(project, '.claude/agents/agent.md'), `token: ${FAKE_TOKEN}\n`);
      const result = commitGuard(project, command);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('GitHub-Token');
    },
  );

  it('lässt einen Commit ohne Geheimnis durch, auch mit dem Musterkatalog', () => {
    const project = stagedProject({
      '.claude/hooks/lib.mjs': CATALOGUE,
      'docs/notiz.md': 'kein Geheimnis\n',
    });
    expect(commitGuard(project).status).toBe(0);
  });
});

// Fast alle Sitzungen arbeiten in Arbeitsordnern unter .claude/worktrees/, die Hooks laufen aus dem Hauptordner.
describe('Wächter in einem Arbeitsordner', () => {
  const WORKTREE = '.claude/worktrees/beispiel';
  function projectWithWorktree() {
    const project = stagedProject({ 'README.md': 'basis\n' });
    git(
      project,
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-q',
      '-m',
      'basis',
    );
    git(project, 'worktree', 'add', '-q', '-b', 'beispiel', WORKTREE);
    return { project, worktree: join(project, WORKTREE) };
  }
  const commitFrom = (project, cwd, command) =>
    runHook('pre-bash-guard.mjs', project, { cwd, tool_name: 'Bash', tool_input: { command } });

  it('blockiert einen verbotenen Modul-Import', () => {
    const file = join(WORKTREE, 'packages/modules/voice/src/example.ts');
    const result = writeGuard(tempProject(), file, "import { x } from '@fluvo/module-printing';\n");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('packages/modules/voice/src/example.ts');
  });

  it.each([
    ['cwd', 'git commit -m "test"'],
    ['project', 'git -C .claude/worktrees/beispiel commit -m "test"'],
    ['project', 'cd .claude/worktrees/beispiel && git commit -m "test"'],
    ['project', 'cd ".claude/worktrees/beispiel"; git commit -m "test"'],
    ['project', 'Set-Location .claude/worktrees/beispiel; git commit -m "test"'],
  ])('blockiert ein vorgemerktes Token (Start im %s): %s', (start, command) => {
    const { project, worktree } = projectWithWorktree();
    writeFileSync(join(worktree, 'notiz.md'), `token: ${FAKE_TOKEN}\n`);
    git(worktree, 'add', 'notiz.md');
    const result = commitFrom(project, start === 'cwd' ? worktree : project, command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('GitHub-Token');
  });

  it('lässt einen sauberen Commit im Arbeitsordner durch, auch wenn im Hauptordner etwas liegt', () => {
    const { project, worktree } = projectWithWorktree();
    writeFileSync(join(project, 'fremd.md'), `token: ${FAKE_TOKEN}\n`);
    git(project, 'add', 'fremd.md');
    writeFileSync(join(worktree, 'notiz.md'), 'sauber\n');
    git(worktree, 'add', 'notiz.md');
    expect(commitFrom(project, worktree, 'git commit -m "test"').status).toBe(0);
  });

  it('blockiert, wenn der Ordner des Commits nicht erkennbar ist', () => {
    const { project } = projectWithWorktree();
    const result = commitFrom(project, project, 'cd "$ORDNER" && git commit -m "test"');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('ausschreiben');
  });
});

describe('pre-bash-guard: Vormerken und Commit in einem Befehl', () => {
  it.each(['git add -A && git commit -m "test"', 'git add notiz.md; git commit -m "test"'])(
    'blockiert bei „%s“ ein Token, das erst der Befehl selbst vormerkt',
    (command) => {
      const project = stagedProject({ 'README.md': 'basis\n' });
      writeFileSync(join(project, 'notiz.md'), `token: ${FAKE_TOKEN}\n`);
      const result = commitGuard(project, command);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('GitHub-Token');
    },
  );

  it('kommt mit einem Repo im Repo zurecht', () => {
    const project = stagedProject({ 'README.md': 'basis\n' });
    const inner = join(project, 'innen');
    mkdirSync(inner);
    spawnSync('git', ['init', '-q'], { cwd: inner });
    writeFileSync(join(inner, 'x.md'), 'x\n');
    writeFileSync(join(project, 'notiz.md'), `token: ${FAKE_TOKEN}\n`);
    expect(commitGuard(project, 'git add -A && git commit -m "test"').status).toBe(2);
  });

  it('lässt ihn ohne Geheimnis durch und übergeht Dateien, die er nicht vormerkt', () => {
    const project = stagedProject({ 'README.md': 'basis\n' });
    writeFileSync(join(project, 'notiz.md'), 'sauber\n');
    expect(commitGuard(project, 'git add -A && git commit -m "test"').status).toBe(0);
    writeFileSync(join(project, 'fremd.md'), `token: ${FAKE_TOKEN}\n`);
    expect(commitGuard(project, 'git add notiz.md && git commit -m "test"').status).toBe(0);
  });
});
