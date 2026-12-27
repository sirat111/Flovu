import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseCommand } from '../lib/shell-command.mjs';

const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));
const WORKTREE = '.claude/worktrees/beispiel';

function git(cwd, ...args) {
  const identity = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid'];
  const result = spawnSync('git', [...identity, ...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

// Ein sauberer Hauptordner mit einem Arbeitsordner, in dem ungesicherte Änderungen liegen, dazu ein Zweig, dessen
// Commit nirgends sonst steht (`offen`), und einer, der vollständig in `main` ist (`fertig`).
let project;
beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'fluvo-hooks-'));
  git(project, 'init', '-q', '-b', 'main');
  for (const dir of ['apps', 'node_modules']) mkdirSync(join(project, dir));
  writeFileSync(join(project, 'a.md'), 'eins\n');
  writeFileSync(join(project, 'apps/x.md'), 'x\n');
  writeFileSync(join(project, 'node_modules/y.md'), 'y\n');
  writeFileSync(join(project, '.gitignore'), 'node_modules/\n.claude/worktrees/\n');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'basis');
  git(project, 'branch', 'fertig');
  git(project, 'worktree', 'add', '-q', '-b', 'offen', WORKTREE);
  writeFileSync(join(project, WORKTREE, 'a.md'), 'zwei\n');
  git(join(project, WORKTREE), 'commit', '-q', '-am', 'nur hier');
  writeFileSync(join(project, WORKTREE, 'a.md'), 'drei, ungesichert\n');
  writeFileSync(join(project, WORKTREE, 'apps/neu.md'), 'nur hier\n');
});
afterAll(() => rmSync(project, { recursive: true, force: true }));

function guard(command, { cwd = project, tool = 'Bash' } = {}) {
  return spawnSync(process.execPath, [join(HOOKS, 'pre-bash-guard.mjs')], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      cwd,
      tool_input: { command },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  });
}
const dirty = () => join(project, WORKTREE);
const gitCalls = (text, base = '/r') =>
  parseCommand(text, base).filter((call) => call.name === 'git');

describe('parseCommand', () => {
  it('trennt Befehle, folgt Ordnerwechseln und liest `git -C`', () => {
    const calls = gitCalls(
      'cd apps && FOO=1 git -c x=y -C "../docs" status -s; git log',
      'C:/repo',
    );
    expect(
      calls.map(({ dir, args }) => [dir.replaceAll('\\', '/').replace(/^.*(?=C:)/, ''), args]),
    ).toEqual([
      ['C:/repo/docs', ['status', '-s']],
      ['C:/repo/apps', ['log']],
    ]);
  });

  it('hält Text in Anführungszeichen und Heredocs nicht für Befehle', () => {
    const message = 'git commit -m "$(cat <<\'EOF\'\nfix: explain git reset --hard\nEOF\n)"';
    expect(gitCalls(message).map((call) => call.args[0])).toEqual(['commit']);
    const file = "cat > x.md <<'EOF'\ngit clean -fdx\nEOF\ngit status";
    expect(parseCommand(file, '/r').map((call) => call.name)).toEqual(['cat', 'git']);
  });

  it.each([
    'bash -c "git reset --hard"',
    'eval "git reset --hard"',
    'env X=1 bash -c "git reset --hard"',
    'iex "git reset --hard"',
    'Invoke-Expression "git reset --hard"',
    'echo "$(git reset --hard)"',
    "bash <<'EOF'\ngit reset --hard\nEOF",
    'if true; then git reset --hard; fi',
    '(cd x && git reset --hard)',
  ])('findet einen versteckten Befehl: %s', (text) => {
    expect(gitCalls(text).some((call) => call.args.includes('--hard'))).toBe(true);
  });

  it.each([
    'cd "C:\\ordner\\"; git reset --hard',
    'cd C:\\ordner\\; git reset --hard',
    'echo "a `"b"; git reset --hard',
    'git `\n  reset `\r\n  --hard',
    'bash -c \'cd "/x"; git reset --hard\'',
  ])('liest die Schreibweise von PowerShell: %s', (text) => {
    const calls = parseCommand(text, 'C:/repo', true).filter((call) => call.name === 'git');
    expect(calls.map((call) => call.args)).toEqual([['reset', '--hard']]);
  });

  it('hält in PowerShell Anführungszeichen im Text nicht für das Ende des Textes', () => {
    const text = 'git commit -m "Siehe `"git reset --hard`""';
    expect(parseCommand(text, '/r', true).map((call) => call.args)).toEqual([
      ['commit', '-m', 'Siehe "git reset --hard"'],
    ]);
  });

  it('liest den Text für eine andere Shell in deren Schreibweise', () => {
    const inner = 'cd "C:\\ordner\\"; git reset --hard';
    for (const shell of ['pwsh -Command', 'powershell.exe -c', 'iex'])
      expect(gitCalls(`${shell} '${inner}'`).map((call) => call.args)).toEqual([
        ['reset', '--hard'],
      ]);
  });

  it('kennt den Ordner nicht, wenn er in einer Variable steht', () => {
    expect(gitCalls('cd "$ORDNER" && git commit -m x').map((call) => call.dir)).toEqual([null]);
  });
});

describe('immer gesperrt', () => {
  it.each([
    'git reset --hard',
    'git reset -q --hard HEAD~1',
    'git clean -fdx',
    'git clean -d -f',
    'git clean --force -d',
    'git push --force',
    'git push -f origin x',
    'git push origin +x',
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin x:refs/heads/main',
    'git commit --no-verify -m "x"',
    'git commit -n -m "x"',
    'git stash clear',
    'git stash drop',
    'git stash pop',
    'cd apps; git stash drop',
  ])('%s', (command) => {
    expect(guard(command).status).toBe(2);
    expect(guard(command, { tool: 'PowerShell' }).status).toBe(2);
  });
});

it('sperrt in PowerShell auch hinter einem Pfad, der auf \\ endet', () => {
  const command = 'cd "C:\\ordner\\"; git push --force origin x';
  expect(guard(command, { tool: 'PowerShell' }).status).toBe(2);
});

describe('gesperrt nur, wenn Arbeit verloren ginge', () => {
  it.each([
    'git restore .',
    'git restore --staged --worktree .',
    'git restore :/',
    'git checkout -- .',
    'git checkout .',
    'git checkout -f main',
    'git switch --discard-changes main',
  ])('%s', (command) => {
    const blocked = guard(command, { cwd: dirty() });
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('ungesicherte Änderungen');
    expect(guard(command).status).toBe(0);
  });

  it('git branch -D schaut, ob der Zweig noch woanders steht', () => {
    expect(guard('git branch -D offen').status).toBe(2);
    expect(guard('git branch --delete --force offen').status).toBe(2);
    expect(guard('git branch -D fertig').status).toBe(0);
    expect(guard('git branch -D gibt-es-nicht').status).toBe(0);
  });

  it('zählt einen Zweig nicht als Sicherung, den derselbe Befehl mitlöscht', () => {
    git(project, 'branch', 'offen-kopie', 'offen');
    expect(guard('git branch -D offen-kopie').status).toBe(0);
    expect(guard('git branch -D offen-kopie offen').status).toBe(2);
    git(project, 'branch', '-D', 'offen-kopie');
  });

  it('git worktree remove --force schaut in den Arbeitsordner', () => {
    expect(guard(`git worktree remove --force ${WORKTREE}`).status).toBe(2);
    expect(guard('git worktree remove --force .claude/worktrees/weg').status).toBe(0);
  });

  it('git worktree remove --force findet den Ordner in jeder Schreibweise', () => {
    const full = join(project, WORKTREE).replaceAll('\\', '/');
    expect(
      guard(`git worktree remove --force ${WORKTREE.replaceAll('/', '\\')}`, { tool: 'PowerShell' })
        .status,
    ).toBe(2);
    // Git Bash schreibt `C:/…` als `/c/…`.
    expect(guard(`git worktree remove --force ${full.replace(/^([a-zA-Z]):/, '/$1')}`).status).toBe(
      2,
    );
  });
});

describe('erlaubt', () => {
  it.each([
    'git restore --staged .',
    'git restore a.md',
    'git clean -nd',
    'git push -u origin fix/x',
    'git push origin main-notes',
    'git push --force-with-lease origin x',
    'git stash list',
    'git stash push -u -m "marke"',
    'git stash drop stash@{0}',
    'git branch -d fertig',
    'grep -rn "git push --force" docs',
    'git log --grep="git reset --hard"',
    'git commit -m "docs: explain why git clean -fdx is blocked"',
    'gh pr create --title "x" --body "nie git push --force"',
  ])('%s', (command) => {
    const result = guard(command, { cwd: command.startsWith('git restore') ? dirty() : project });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('Ordner löschen', () => {
  it.each([
    'rm -rf .',
    'rm -rf .git',
    'rm -r -f ../',
    'rm -rf *',
    'Remove-Item -Recurse -Force .git',
    'cd apps && rm -rf ..',
  ])('sperrt %s immer', (command) => expect(guard(command).status).toBe(2));

  it.each([
    'rm -rf apps',
    'rm --recursive apps/',
    'rm -rf apps/*',
    'Remove-Item -Recurse -Force .\\apps',
    'ri -r -fo apps',
    'rm -rf ../beispiel',
  ])('sperrt %s, wenn darin Ungesichertes liegt', (command) => {
    expect(guard(command, { cwd: dirty() }).status).toBe(2);
  });

  it.each([
    'rm -rf apps',
    'rm -rf node_modules',
    'rm -f a.md',
    'rm -rf "$TMP/x"',
    'rm -rf dist',
    'rm -rf ../gibt-es-nicht',
  ])('erlaubt %s, wenn nichts verloren geht', (command) => expect(guard(command).status).toBe(0));
});

describe('Datenbank', () => {
  it.each([
    'truncate orders, order_events',
    'delete from only order_events',
    'delete from public.order_events where true',
    'alter table order_events disable trigger all',
    'alter table orders disable trigger user',
    'drop schema public cascade',
    'drop database fluvo_test',
  ])('sperrt „%s“', (sql) => expect(guard(`psql -c "${sql}"`).status).toBe(2));

  it.each([
    'psql -c "select count(*) from order_events"',
    'psql -c "update orders set note = null where id in (select order_id from order_events)"',
    'git commit -m "docs(core): update order_events reader"',
    'grep -rn "drop schema public cascade" packages',
  ])('erlaubt %s', (command) => expect(guard(command).status).toBe(0));
});

describe('Eintrag in den Einstellungen', () => {
  const settings = JSON.parse(readFileSync(join(dirname(HOOKS), 'settings.json'), 'utf8'));
  const toolsFor = (event, script) =>
    settings.hooks[event]
      .filter((entry) => entry.hooks.some((hook) => hook.command.includes(script)))
      .flatMap((entry) => entry.matcher.split('|'));

  it('jede Sperre ist für ihre Werkzeuge eingetragen', () => {
    expect(toolsFor('PreToolUse', 'pre-bash-guard.mjs')).toEqual(
      expect.arrayContaining(['Bash', 'PowerShell']),
    );
    expect(toolsFor('PreToolUse', 'pre-write-guard.mjs')).toEqual(
      expect.arrayContaining(['Write', 'Edit']),
    );
    expect(toolsFor('PreToolUse', 'pre-read-guard.mjs')).toEqual(
      expect.arrayContaining(['Read', 'Grep', 'Glob']),
    );
    expect(toolsFor('PostToolUse', 'post-edit-checks.mjs')).toEqual(
      expect.arrayContaining(['Write', 'Edit']),
    );
  });
});

describe('Umgebungsdateien', () => {
  const read = (path) =>
    spawnSync(process.execPath, [join(HOOKS, 'pre-read-guard.mjs')], {
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        cwd: project,
        tool_input: { file_path: path },
      }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project },
      encoding: 'utf8',
    }).status;

  it.each([
    'cat .env',
    'cat .ENV',
    'cat ../../../.env',
    'head -3 C:/x/.env.local',
    'grep PORT .env',
    'cp .env /tmp/x',
    'echo A=1 >> .env',
    'source .env',
    'node -e "fs.readFileSync(\'.env\')"',
    'Get-Content .env',
    'gc C:\\x\\.env',
    "[IO.File]::ReadAllText('C:/x/.env')",
  ])('sperrt %s', (command) => expect(guard(command).status).toBe(2));

  it.each([
    'cat .env.example',
    'node --env-file=.env --import ./x.mjs y.ts',
    'node --env-file-if-exists=.env x.ts',
    'ls -la',
    'test -f .env && echo da',
    'git commit -m "docs: say who creates .env"',
    'grep -rn "\\.env" docs',
    'cat src/process.env.ts',
  ])('erlaubt %s', (command) => expect(guard(command).status).toBe(0));

  it('sperrt das Lesen auch außerhalb des Startordners', () => {
    expect([
      read('.env'),
      read('../x/.env'),
      read(join(project, WORKTREE, '.env.production')),
    ]).toEqual([2, 2, 2]);
    expect([read('.env.example'), read('a.md')]).toEqual([0, 0]);
  });
});
