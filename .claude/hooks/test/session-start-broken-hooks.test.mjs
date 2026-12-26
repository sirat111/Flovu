import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO, newFolder, removeFolders, runHook, write } from './throwaway-repo.mjs';

afterEach(removeFolders);

const WARNING = 'ACHTUNG: Hooks ausgefallen';

const command = (text) => ({
  hooks: { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: text }] }] },
});
const hookAt = (file) => command(`node "$CLAUDE_PROJECT_DIR/${file}"`);

/** Projektordner mit einem eingetragenen Hook `guard.mjs`; `files` liegen in .claude/hooks. */
function projectWith(files, settings = hookAt('.claude/hooks/guard.mjs')) {
  const project = newFolder();
  write(
    project,
    '.claude/settings.json',
    typeof settings === 'string' ? settings : JSON.stringify(settings),
  );
  for (const [file, text] of Object.entries(files)) write(project, `.claude/hooks/${file}`, text);
  return project;
}

function sessionStart(project, options) {
  const { status, output, stderr } = runHook(project, options);
  expect(stderr).toBe('');
  expect(status).toBe(0);
  return output;
}

describe('session start: hooks that do not work', () => {
  it('names a registered hook whose file is missing', () => {
    const output = sessionStart(projectWith({}));

    expect(output).toContain(WARNING);
    expect(output).toContain('.claude/hooks/guard.mjs: Datei fehlt');
  });

  it.each([
    ['has a syntax error', { 'guard.mjs': 'const = 1;\n' }, 'Unexpected token'],
    ['needs a file that is missing', { 'guard.mjs': "import './lib/gone.mjs';\n" }, 'gone.mjs'],
    [
      'needs an export that is missing',
      {
        'guard.mjs': "import { reject } from './lib.mjs';\nreject();\n",
        'lib.mjs': 'export const other = 1;\n',
      },
      'reject',
    ],
  ])('names a hook that %s', (_, files, reason) => {
    const output = sessionStart(projectWith(files));

    expect(output).toContain(WARNING);
    expect(output).toMatch(new RegExp(`\\.claude/hooks/guard\\.mjs: .*${reason}`));
  });

  it('says that the settings cannot be read', () => {
    const output = sessionStart(projectWith({}, '{ "hooks": '));

    expect(output).toContain(WARNING);
    expect(output).toContain('settings.json');
  });

  it('does not pretend to have checked a command it does not understand', () => {
    const output = sessionStart(projectWith({}, command('python guard.py')));

    expect(output).toContain('nicht geprüft: python guard.py');
  });

  it('stays quiet about working hooks and does not run them', () => {
    const project = projectWith({
      'guard.mjs':
        "import { writeFileSync } from 'node:fs';\nimport './lib.mjs';\nwriteFileSync(process.env.TRACE, 'guard');\nawait 1;\n",
      'lib.mjs':
        "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.TRACE, 'lib');\n",
    });
    const trace = join(project, 'trace');

    const output = sessionStart(project, { env: { TRACE: trace } });

    expect(output).toContain('Hooks: alle eingetragenen lassen sich laden.');
    expect(output).not.toContain('ACHTUNG: Hooks');
    expect(existsSync(trace)).toBe(false);
  });
});

describe('session start: the hooks of this repo', () => {
  /** Kopie der echten Hooks samt Einstellungen, an der ein Teil entfernt oder beschädigt wird. */
  function copyOfHooks() {
    const project = newFolder();
    for (const part of ['.claude/hooks', '.claude/settings.json', 'tools/work-packages']) {
      cpSync(join(REPO, part), join(project, part), { recursive: true });
    }
    return { project, hook: join(project, '.claude/hooks/session-start.mjs') };
  }

  it('understands every registered command, and every hook can be loaded', () => {
    const { project, hook } = copyOfHooks();
    const output = sessionStart(project, { hook });

    expect(readFileSync(join(project, '.claude/settings.json'), 'utf8')).toContain(
      'pre-bash-guard.mjs',
    );
    expect(output).toContain('Hooks: alle eingetragenen lassen sich laden.');
    expect(output).not.toContain('nicht geprüft');
  });

  it.each([
    ['lib.mjs', '.claude/hooks/lib.mjs'],
    ['the reader of the packages', 'tools/work-packages/work-packages.mjs'],
    ['the reader of the questions', 'tools/work-packages/questions.mjs'],
    ['the part that reads git', '.claude/hooks/lib/git.mjs'],
    ['the part that pulls', '.claude/hooks/lib/main-folder.mjs'],
    ['the part that shows the state', '.claude/hooks/lib/session-state.mjs'],
    ['the part that checks the hooks', '.claude/hooks/lib/hook-health.mjs'],
  ])('still starts and warns when %s is gone, which the start itself needs', (_, file) => {
    const { project, hook } = copyOfHooks();
    rmSync(join(project, file));

    const output = sessionStart(project, { hook });

    expect(output).toContain('ACHTUNG');
    expect(output).toContain(file.split('/').at(-1));
    expect(output).toContain('Quelle der Wahrheit: docs/briefing.md');
  });

  it('still starts in time and shows the rest when a part never comes to an end', () => {
    const { project, hook } = copyOfHooks();
    const endless =
      'setInterval(() => {}, 1000);\nexport const report = () => new Promise(() => {});\n';
    write(project, '.claude/hooks/lib/main-folder.mjs', endless);

    const output = sessionStart(project, { hook, realClock: true });

    expect(output).toContain('ACHTUNG: Der Stand des Hauptordners fehlt');
    expect(output).toMatch(/main-folder\.mjs ist gescheitert: nach \d+ Sekunden nicht fertig/);
    expect(output).toContain('Hooks: alle eingetragenen lassen sich laden.');
    expect(output).toContain('Quelle der Wahrheit: docs/briefing.md');
  }, 40_000);
});
