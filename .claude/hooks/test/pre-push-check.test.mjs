import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, HARD_LIMIT_MS, LIMIT_MS, SCRIPT, runQuickCheck } from '../lib/quick-check.mjs';
import {
  REPO,
  clonedRepo,
  commit,
  git,
  newFolder,
  removeFolders,
  removeTemplate,
  write,
} from './throwaway-repo.mjs';

// Der Hook läuft wie unter Claude Code als eigener Prozess. Die Kurzprüfung im Wegwerf-Repo ist ein Ersatz: Sie hält
// Ordner und Argumente fest und endet mit dem Code aus `result.local`.
const HOOK = join(REPO, '.claude/hooks/pre-push-check.mjs');
const STUB = `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
writeFileSync('called.local', JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
process.stderr.write('text of the check\\n');
if (existsSync('note.local')) process.stdout.write('Hinweis: folder is dirty\\n');
process.exitCode = existsSync('result.local') ? Number(readFileSync('result.local', 'utf8')) : 0;
`;
const WORKTREE = '.claude/worktrees/beispiel';

let main;
let worktree;
beforeAll(() => {
  ({ main } = clonedRepo('flovu-pre-push-'));
  write(main, SCRIPT, STUB);
  write(main, '.gitignore', '*.local\n.claude/worktrees/\n.claude/state/\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'project');
  git(main, 'push', '-q', 'origin', 'HEAD:refs/heads/base');
  git(main, 'worktree', 'add', '-q', '-b', 'feat/x', WORKTREE);
  worktree = join(main, WORKTREE);
  commit(worktree, 'own.md', 'own change');
  git(main, 'branch', 'ohne-aenderung');
  git(main, 'branch', 'alt', 'origin/main');
});
afterAll(async () => {
  await removeFolders();
  await removeTemplate();
});
beforeEach(() => {
  for (const folder of [main, worktree])
    for (const name of ['called.local', 'result.local', 'note.local'])
      rmSync(join(folder, name), { force: true });
});

function push(command, { cwd = worktree, tool = 'Bash', projectDir = main } = {}) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      cwd,
      tool_input: { command },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    encoding: 'utf8',
  });
  return result;
}
const called = (folder = worktree) => {
  const file = join(folder, 'called.local');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};
const head = (folder = worktree) => git(folder, 'rev-parse', 'HEAD');

describe('wann geprüft wird', () => {
  it.each([
    ['git push'],
    ['git push -u origin feat/x'],
    ['git push -u origin HEAD'],
    ['git push origin HEAD:refs/heads/feat/x 2>&1 | tail -5'],
    ['git push -o ci.skip origin feat/x'],
    ['git push origin "$(git branch --show-current)"'],
    ['git fetch origin && git push'],
    ['git push && gh pr create --draft --fill'],
    ['if ($?) { git push origin feat/x }', { tool: 'PowerShell' }],
    ['$out = git push origin feat/x', { tool: 'PowerShell' }],
    ['$out=git push', { tool: 'PowerShell' }],
    ['if($?){git push}', { tool: 'PowerShell' }],
    ['if ($ok) { git status } else { git push }', { tool: 'PowerShell' }],
    ['&{git push}', { tool: 'PowerShell' }],
    ['git status`\r\ngit push', { tool: 'PowerShell' }],
    ['cmd /c "git push"', { tool: 'PowerShell' }],
    ['cmd //c "git push"'],
    ["powershell -Command - <<'EOF'\nif ($?) {git push}\nEOF"],
    [`git -C ${WORKTREE} push`, { cwd: 'main' }],
    [`cd ${WORKTREE} && git push`, { cwd: 'main' }],
    [`Set-Location ${WORKTREE}; git push`, { cwd: 'main', tool: 'PowerShell' }],
    [`Set-Location "${WORKTREE}\\"; git push`, { cwd: 'main', tool: 'PowerShell' }],
  ])('%j prüft den Arbeitsordner und seinen Commit', (command, { cwd, tool } = {}) => {
    const result = push(command, { cwd: cwd === 'main' ? main : worktree, tool });
    expect(result.status).toBe(0);
    expect(called()?.args).toEqual(['--push', head()]);
    expect(called().cwd.replaceAll('\\', '/')).toMatch(/\.claude\/worktrees\/beispiel$/);
    expect(called(main)).toBeNull();
  });

  it('prüft vom Hauptordner aus den genannten Zweig', () => {
    push('git push origin feat/x', { cwd: main });
    expect(called(main)?.args).toEqual(['--push', head()]);
  });

  it.each([
    'git push origin --delete feat/x',
    'git push -d origin feat/x',
    'git push origin :feat/x',
    'git push --dry-run',
    'git push origin ohne-aenderung',
    'git commit -m "docs: explain git push"',
    'grep -rn "git push" docs',
    'git log origin/main..HEAD',
    'ls',
  ])('%s kostet keine Zeit', (command) => {
    const result = push(command);
    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
    expect(called()).toBeNull();
  });

  it.each([
    "git commit -m @'\ndocs: $out = git push\nif ($?) { git push }\n'@",
    '$text = "docs: explain git push"; git commit -m $text',
    'if ($?) { git commit -m "docs: cmd /c git push" }',
  ])('%j nennt den Befehl in PowerShell nur', (command) => {
    const result = push(command, { tool: 'PowerShell' });
    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
    expect(called()).toBeNull();
  });

  it('überlässt der Befehls-Sperre, was sie ohnehin anhält', () => {
    expect(push('git push --force').status).toBe(0);
    expect(called()).toBeNull();
  });

  it('prüft zwei Zweige desselben Ordners in einem Lauf', () => {
    git(main, 'branch', 'zweiter', 'feat/x');
    const second = git(main, 'commit-tree', '-p', 'zweiter', '-m', 'second', 'zweiter^{tree}');
    git(main, 'update-ref', 'refs/heads/zweiter', second);
    push('git push origin feat/x; git push origin zweiter');
    expect(called()?.args).toEqual(['--push', head(), second]);
  });

  it('führt nie Code aus einem fremden Repo aus', () => {
    const { main: foreign } = clonedRepo('flovu-pre-push-foreign-');
    write(foreign, SCRIPT, STUB);
    commit(foreign, 'own.md', 'own change');
    expect(push('git push', { cwd: foreign }).status).toBe(0);
    expect(called(foreign)).toBeNull();
  });
});

describe('was das Ergebnis bewirkt', () => {
  const withResult = (code) => {
    write(worktree, 'result.local', String(code));
    return push('git push');
  };

  it('grün: hochladen, ohne ein Wort', () => {
    const result = withResult(EXIT.green);
    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
  });

  it('grün mit Hinweis: hochladen, das Modell erfährt den Hinweis', () => {
    write(worktree, 'note.local', '');
    const result = withResult(EXIT.green);
    expect(result.status).toBe(0);
    const { systemMessage, hookSpecificOutput } = JSON.parse(result.stdout);
    expect(systemMessage).toBeUndefined();
    expect(hookSpecificOutput.additionalContext).toBe('Hinweis: folder is dirty');
  });

  it('rot: angehalten, mit der Fundliste', () => {
    const result = withResult(EXIT.findings);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Hochladen angehalten');
    expect(result.stderr).toContain('text of the check');
  });

  it('ein Teil ist abgestürzt oder zu langsam: hochladen, aber Sirat und das Modell erfahren es', () => {
    const result = withResult(EXIT.incomplete);
    expect(result.status).toBe(0);
    const { systemMessage, hookSpecificOutput } = JSON.parse(result.stdout);
    expect(systemMessage).toContain('nicht vollständig');
    expect(hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(hookSpecificOutput.additionalContext).toContain('text of the check');
    expect(hookSpecificOutput).not.toHaveProperty('permissionDecision');
  });

  it.each([1, 134])(
    'die Kurzprüfung selbst ist abgestürzt (Code %i): angehalten, weil niemand die Inhalte geprüft hat',
    (code) => {
      const result = withResult(code);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('abgestürzt');
      expect(result.stderr).toContain('text of the check');
    },
  );

  describe('ein älterer Zweig, der die Kurzprüfung noch nicht hat', () => {
    let old;
    beforeAll(() => {
      git(main, 'worktree', 'add', '-q', '--detach', '.claude/worktrees/alt', 'alt');
      old = join(main, '.claude/worktrees/alt');
    });

    it('geht durch, mit Hinweis, dass nur die Inhalte geprüft sind', () => {
      commit(old, 'old.md', 'old change');
      const result = push('git push origin HEAD:alt', { cwd: old });
      expect([result.status, result.stderr]).toEqual([0, '']);
      expect(JSON.parse(result.stdout).systemMessage).toContain('nur verbotene Inhalte');
    });

    it('wird bei einem Schlüssel angehalten', () => {
      commit(old, 'old.md', 'add', `token: ${'ghp_' + 'A'.repeat(36)}\n`);
      const result = push('git push origin HEAD:alt', { cwd: old });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('GitHub-Token');
    });
  });

  it('prüft einen Tag mit Nachricht auch, wenn GitHub seinen Commit schon hat', () => {
    git(main, 'tag', '-a', 'v1', '-m', 'release', 'origin/main');
    // `--tags` lädt nur Tags hoch, nicht den ausgecheckten Zweig.
    for (const command of ['git push origin v1', 'git push --tags']) {
      push(command);
      expect(called()?.args).toEqual(['--push', git(main, 'rev-parse', 'v1')]);
    }
    git(main, 'tag', '-d', 'v1');
  });

  it('hält an, wenn im Ordner des Push kein lesbares Repo liegt', () => {
    const result = push('git push', { cwd: newFolder('flovu-no-repo-') });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('kein lesbares Git-Repo');
  });

  it('hält an, wenn der Hauptordner nicht lesbar ist', () => {
    const result = push('git push', { projectDir: newFolder('flovu-no-repo-') });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Hauptordner');
  });

  it('hält an, wenn der Ordner nicht erkennbar ist', () => {
    const result = push('cd "$ORDNER" && git push');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('ausschreiben');
  });

  it.each([
    'git commit -am "x" && git push',
    'git add -A; git commit -m "x"; git push',
    'git merge origin/main && git push',
    'git switch main && git push',
    'git tag -a v2 -m x && git push origin v2',
  ])('hält „%s“ an: Geprüft wäre der Stand davor', (command) => {
    const result = push(command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('eigenen Befehl');
    expect(called()).toBeNull();
  });

  it('ein Commit in einem anderen Ordner stört nicht', () => {
    expect(push(`git -C ${main.replaceAll('\\', '/')} commit -m x; git push`).status).toBe(0);
    expect(called()).not.toBeNull();
  });
});

describe('Zeitgrenzen', () => {
  it('beendet eine hängende Kurzprüfung samt ihren Kindern', async () => {
    const { main: root } = clonedRepo('flovu-pre-push-hang-');
    mkdirSync(join(root, 'out'));
    write(
      root,
      'child.mjs',
      "import { writeFileSync } from 'node:fs';\nlet n = 0;\nsetInterval(() => writeFileSync('out/beat.txt', String((n += 1))), 50);\n",
    );
    write(
      root,
      SCRIPT,
      "import { spawn } from 'node:child_process';\nspawn(process.execPath, ['child.mjs'], { stdio: 'ignore' });\nsetInterval(() => {}, 1000);\n",
    );
    const result = await runQuickCheck({ root, tips: ['HEAD'], limitMs: 3_000 });
    expect(result.outcome).toBe('hung');
    const beat = () => readFileSync(join(root, 'out/beat.txt'), 'utf8');
    const last = beat();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(beat()).toBe(last);
  });

  it('die Kurzprüfung endet vor dem Hook, der Hook vor Claude Code', () => {
    const { hooks } = JSON.parse(readFileSync(join(REPO, '.claude/settings.json'), 'utf8'));
    const entries = hooks.PreToolUse.filter((group) =>
      group.hooks.some(({ command }) => command.includes('pre-push-check.mjs')),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].matcher.split('|')).toEqual(expect.arrayContaining(['Bash', 'PowerShell']));
    const [hook] = entries[0].hooks.filter(({ command }) => command.includes('pre-push-check.mjs'));
    expect(hook.command).toBe('node "$CLAUDE_PROJECT_DIR/.claude/hooks/pre-push-check.mjs"');
    expect(hook.async ?? hook.asyncRewake ?? false).toBe(false);
    expect(LIMIT_MS).toBeLessThan(120_000);
    expect(HARD_LIMIT_MS).toBeGreaterThan(LIMIT_MS);
    // Läuft Claude Code die Zeit ab, geht der Befehl ohne jede Meldung durch.
    expect(hook.timeout * 1000).toBeGreaterThan(HARD_LIMIT_MS + 10_000);
  });
});
