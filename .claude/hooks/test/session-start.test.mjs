import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  REPO,
  clonedRepo,
  commit,
  git,
  newFolder,
  removeFolders,
  removeTemplate,
  runHook,
  write,
} from './throwaway-repo.mjs';

afterEach(removeFolders);
afterAll(removeTemplate);

const SETTINGS = '.claude/settings.json';

// Ein Ordner, der auf einem Zweig steht, wird nie nachgezogen: So lässt sich die Warnung allein prüfen. Ohne `origin`,
// `origin/main` ist von Hand gesetzt.
function repoOnBranch() {
  const repo = newFolder();
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, SETTINGS, 'first settings', '{}\n');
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

function sessionStart(repo, options) {
  const { status, output } = runHook(repo, options);
  expect(status).toBe(0);
  return output;
}

const WARNING = 'ACHTUNG: Hauptordner';

describe('session start: main folder older than main', () => {
  it('names the branch, the number of commits, the missing change and the manual start of the merge guard', () => {
    const output = sessionStart(
      mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']),
    );

    expect(output).toContain(WARNING);
    expect(output).toContain('Zweig feat/old');
    expect(output).toContain('1 Commit hinter main');
    expect(output).toContain('feat(os): add the new guard');
    expect(output).toContain('node .claude/hooks/pr-merge-guard.mjs <Nummer>');
  });

  it('does not advise the manual start when the merge guard is registered', () => {
    const repo = mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']);
    // Es zählt, was auf der Platte liegt, eingecheckt oder nicht.
    write(repo, SETTINGS, '{ "note": "node .claude/hooks/pr-merge-guard.mjs" }\n');

    const output = sessionStart(repo);
    expect(output).toContain(WARNING);
    expect(output).not.toContain('von Hand');
  });

  it.each([
    ['Einstellungen', SETTINGS],
    ['Hooks', '.claude/hooks/lib/new-guard.mjs'],
    ['Hooks', 'tools/work-packages/work-packages.mjs'],
    ['Hooks', 'tools/work-packages/questions.mjs'],
    ['Agenten', '.claude/agents/planner.md'],
    ['Skills', '.claude/skills/fluvo-voice/SKILL.md'],
    ['Befehle', '.claude/commands/plan.md'],
  ])('says that %s are outdated when %s changed', (kind, file) => {
    const output = sessionStart(mainMovedOn([file, 'feat(os): something new']));

    expect(output).toContain(`Veraltet: ${kind}.`);
    expect(output).toContain('feat(os): something new');
  });

  it('counts the changes it does not list', () => {
    const changes = Array.from({ length: 7 }, (_, i) => [
      `.claude/hooks/h${i}.mjs`,
      `feat(os): hook ${i}`,
    ]);
    const output = sessionStart(mainMovedOn(...changes));

    expect(output).toContain('7 Commits hinter main');
    expect(output).toContain('feat(os): hook 6');
    expect(output).not.toContain('feat(os): hook 1');
    expect(output).toContain('… und 2 weitere');
  });

  it('says that none of it is outdated when main only moved on elsewhere or in the hook tests', () => {
    const output = sessionStart(
      mainMovedOn(['docs/a.md', 'docs: a'], ['.claude/hooks/test/a.test.mjs', 'test(os): a']),
    );

    expect(output).toContain('2 Commits hinter main');
    expect(output).toContain(
      'Einstellungen, Hooks, Agenten, Skills und Befehle sind auf dem Stand von main.',
    );
    expect(output).not.toContain('Veraltet:');
  });

  it('names the other branch even if it has everything from main', () => {
    const repo = mainMovedOn(['.claude/hooks/new-guard.mjs', 'feat(os): add the new guard']);
    git(repo, 'merge', '-q', 'main');
    commit(repo, '.claude/hooks/another.mjs', 'feat(os): my own hook');

    const output = sessionStart(repo);
    expect(output).toContain(WARNING);
    expect(output).toContain('Zweig feat/old');
    expect(output).not.toContain('Veraltet:');
  });

  it('says so when it cannot compare with main', () => {
    expect(sessionStart(repoOnBranch())).toContain('Hauptordner nicht prüfbar');
  });

  it('says so when the folder is not under git', () => {
    expect(sessionStart(newFolder())).toContain('Hauptordner nicht prüfbar');
  });
});

describe('session start: the state comes from the folder of the session', () => {
  const roadmap = (step) => `| 1 | ${step} | in Arbeit |\n`;
  const handoff = 'docs/handoffs/2026-01-02-first.md';

  function mainAndWorktree() {
    const { base, main } = clonedRepo();
    commit(main, 'docs/roadmap.md', 'docs: roadmap', roadmap('Schritt des Hauptordners'));
    const worktree = join(base, 'worktree');
    git(main, 'worktree', 'add', '-q', '-b', 'feat/mine', worktree);
    commit(worktree, 'docs/roadmap.md', 'docs: my roadmap', roadmap('Schritt des Arbeitsordners'));
    commit(
      worktree,
      'docs/open-questions.md',
      'docs: questions',
      '### Q1 · Frage des Arbeitsordners\n',
    );
    commit(worktree, handoff, 'docs: handoff', '# Übergabe des Arbeitsordners\n');
    commit(
      worktree,
      'docs/arbeitspakete/AP-900-mine.md',
      'docs: package',
      '# AP-900 · Paket des Arbeitsordners\n\n- **Status:** in Arbeit\n- **Rang:** 1 — Nutzen: Probe\n',
    );
    write(worktree, 'unsaved.md', 'x');
    return { base, main, worktree };
  }

  it('counts a question as open when only its own words sound finished', () => {
    const { main, worktree } = mainAndWorktree();
    write(
      worktree,
      'docs/open-questions.md',
      '### Q1 · Kein Leseweg zu erledigten Bestellungen\n### Q2 · Hinweis „Geschlossen“ platzieren\n### Q3 · Frage ✅ beantwortet\n',
    );

    const output = sessionStart(main, { cwd: worktree });

    expect(output).toContain('## Offene Fragen (2)');
    expect(output).toContain('- Q1 · Kein Leseweg');
    expect(output).toContain('- Q2 · Hinweis');
    expect(output).not.toContain('- Q3');
  });

  it('shows roadmap, packages, questions, handoff and git state of the worktree', () => {
    const { main, worktree } = mainAndWorktree();

    const output = sessionStart(main, { cwd: worktree });

    for (const text of ['Schritt des', 'Frage des', 'Übergabe des', 'Paket des']) {
      expect(output).toContain(`${text} Arbeitsordners`);
    }
    expect(output).toContain('## feat/mine');
    expect(output).toContain('?? unsaved.md');
    expect(output).not.toContain('Schritt des Hauptordners');
  });

  it('finds the folder when the session starts further down', () => {
    const { main, worktree } = mainAndWorktree();

    expect(sessionStart(main, { cwd: join(worktree, 'docs', 'handoffs') })).toContain(
      'Schritt des Arbeitsordners',
    );
  });

  it('falls back to the project folder when the folder of the session is gone or belongs to another repo', () => {
    const { base, main, worktree } = mainAndWorktree();
    rmSync(worktree, { recursive: true, force: true });

    for (const cwd of [worktree, join(base, 'github'), base]) {
      expect(sessionStart(main, { cwd })).toContain('Schritt des Hauptordners');
    }
  });
});

describe('session start: the event log', () => {
  it('is ignored by git wherever a hook leaves it, and not checked in', () => {
    const file = '.claude/hooks/.claude/state/events.jsonl';
    // Für eine eingecheckte Datei meldet Git „nicht ignoriert“, auch wenn ein Muster passt.
    expect(spawnSync('git', ['check-ignore', '-q', file], { cwd: REPO }).status).toBe(0);
  });
});
