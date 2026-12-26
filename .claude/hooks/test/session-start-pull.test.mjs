import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { firstError, report } from '../lib/main-folder.mjs';
import {
  GIT_ENV,
  HOOK_TIMEOUT_MS,
  clonedRepo,
  commit,
  emptyCommits,
  git,
  newFolder,
  removeFolders,
  removeTemplate,
  runHook,
  snapshot,
  startHook,
  temporary,
  write,
} from './throwaway-repo.mjs';

const WARNING = 'ACHTUNG: Hauptordner';

// Ein Test startet rund ein Dutzend Git-Prozesse nacheinander; unter Last waren das schon 17 Sekunden.
vi.setConfig({ testTimeout: 60_000 });

afterEach(removeFolders);
afterEach(() => void vi.unstubAllEnvs());
afterAll(removeTemplate);

const head = (repo, ref = 'HEAD') => git(repo, 'rev-parse', ref);

function start(project, options) {
  const result = runHook(project, options);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result;
}

/** Was über den Hauptordner im Start-Text steht, wenn von der Frist nur noch die Zeit zum Melden übrig ist. */
async function reportInAHurry(main) {
  for (const [name, value] of Object.entries({ ...GIT_ENV, ...temporary(newFolder()) }))
    vi.stubEnv(name, value);
  const lines = await report({ root: main, source: 'startup', limitMs: 3_000 });
  return lines.join('\n');
}

/** Nach dem Start ist alles wie vorher, und der Start-Text warnt mit diesem Grund. */
function expectUntouched(main, reason, options) {
  const before = snapshot(main);
  const { output, ms } = start(main, options);
  expect(snapshot(main)).toEqual(before);
  expect(output).toContain(reason);
  return { output, ms };
}

describe('session start: the main folder follows main', () => {
  it('pulls a folder that is 50 commits behind and leaves unsaved files alone', () => {
    const { github, main } = clonedRepo();
    emptyCommits(github, 48);
    commit(github, '.claude/hooks/new-guard.mjs', 'feat(os): add the new guard');
    commit(github, '.claude/agents/planner.md', 'feat(os): a better planner');
    write(main, 'notes.md', 'mine, not saved');
    write(main, 'draft.md', 'mine, not in git');

    const { output } = start(main);

    expect(head(main)).toBe(head(github));
    expect(git(main, 'branch', '--show-current')).toBe('main');
    expect(existsSync(join(main, '.claude/hooks/new-guard.mjs'))).toBe(true);
    expect(readFileSync(join(main, 'notes.md'), 'utf8')).toBe('mine, not saved');
    expect(readFileSync(join(main, 'draft.md'), 'utf8')).toBe('mine, not in git');
    expect(git(main, 'stash', 'list')).toBe('');
    expect(output).toContain('Hauptordner nachgezogen: 50 Commits');
    expect(output).toContain('Geändert: Hooks, Agenten.');
    expect(output).not.toContain(WARNING);
  });

  it('says in one line that nothing was to do', () => {
    const { main } = clonedRepo();
    const before = snapshot(main);

    const { output } = start(main);

    expect(snapshot(main)).toEqual(before);
    expect(output).toContain('Hauptordner: auf dem Stand von main.');
    expect(output).not.toContain(WARNING);
  });

  it('pulls the main folder when the session runs in a worktree, and leaves the worktree alone', () => {
    const { base, github, main } = clonedRepo();
    const worktree = join(base, 'worktree');
    git(main, 'worktree', 'add', '-q', '-b', 'feat/mine', worktree);
    commit(github, '.claude/skills/a/SKILL.md', 'feat(os): a new skill');
    const before = head(worktree);

    // Die Desktop-App nennt den Hauptordner als Projektordner, die Befehlszeile den Arbeitsordner.
    start(main, { cwd: worktree });
    expect(head(main)).toBe(head(github));

    commit(github, '.claude/skills/b/SKILL.md', 'feat(os): another skill');
    start(worktree, { cwd: worktree });
    expect(head(main)).toBe(head(github));
    expect(head(worktree)).toBe(before);
  });

  it('warns when the session loads its hooks from a worktree that is older than main', () => {
    const { base, github, main } = clonedRepo();
    const worktree = join(base, 'worktree');
    git(main, 'worktree', 'add', '-q', '-b', 'feat/mine', worktree);
    commit(github, '.claude/hooks/new-guard.mjs', 'feat(os): add the new guard');

    const { output } = start(worktree);

    expect(output).toContain('Hauptordner nachgezogen: 1 Commit');
    expect(output).toMatch(/ACHTUNG: Diese Sitzung lädt aus .*worktree, dort veraltet: Hooks\./);
  });

  it('lets two sessions that start at the same time both finish cleanly', async () => {
    const { github, main } = clonedRepo();
    for (let i = 1; i <= 200; i += 1) write(github, `docs/file-${i}.md`, `file ${i}\n`);
    git(github, 'add', '.');
    git(github, 'commit', '-q', '-m', 'docs: many files');

    const results = await Promise.all([startHook(main), startHook(main), startHook(main)]);

    for (const { status, stderr, output } of results) {
      expect(stderr).toBe('');
      expect(status).toBe(0);
      expect(output).not.toContain(WARNING);
      expect(output).toContain('auf dem Stand von main.');
    }
    expect(head(main)).toBe(head(github));
    expect(git(main, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(main, '.git/index.lock'))).toBe(false);
  });
});

// Nur Windows kennt diese Art der Sperre. So hält auch das Git einer zweiten startenden Sitzung die Datei, die es gerade
// schreibt.
describe.runIf(process.platform === 'win32')(
  'session start: a file that is held open for a moment',
  () => {
    /** Hält `notes.md`, die der Hook ersetzen will; `looks` zählt, wie oft er nachsieht, ob sie frei ist. */
    async function heldFile() {
      const { base, github, main } = clonedRepo();
      commit(github, 'notes.md', 'docs: newer notes');
      const open = `$f = [IO.File]::Open('${join(main, 'notes.md')}', 'Open', 'Read', 'Read'); 'open'; [Console]::In.ReadLine(); $f.Close()`;
      const holder = spawn('powershell', ['-NoProfile', '-Command', open], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      await once(holder.stdout, 'data');
      const trace = join(base, 'git-trace.txt');
      writeFileSync(trace, '');
      return {
        github,
        main,
        trace,
        looks: () =>
          readFileSync(trace, 'utf8').match(/ -z HEAD refs\/remotes\/origin\/main/g)?.length ?? 0,
        release: async () => {
          holder.stdin.end('\n');
          await once(holder, 'close');
        },
      };
    }

    /** Startet den Hook, tut `meanwhile`, sobald er zum zweiten Mal nachsieht, und gibt die Datei dann frei. */
    async function startWhileHeld({ main, trace, looks, release }, meanwhile = () => undefined) {
      let ended = false;
      const hook = startHook(main, { GIT_TRACE: trace }).finally(() => (ended = true));
      try {
        await vi.waitFor(() => expect(ended || looks() > 1).toBe(true), {
          timeout: 40_000,
          interval: 20,
        });
        meanwhile();
      } finally {
        await release();
      }
      return (await hook).output;
    }

    it('looks again and pulls as soon as the file is free', async () => {
      const held = await heldFile();

      const output = await startWhileHeld(held);

      expect(output).toContain('Hauptordner nachgezogen: 1 Commit');
      expect(output).not.toContain(WARNING);
      expect(head(held.main)).toBe(head(held.github));
    });

    it('leaves another branch alone that was checked out in the meantime', async () => {
      const held = await heldFile();
      const before = head(held.main);

      const output = await startWhileHeld(held, () =>
        git(held.main, 'switch', '-q', '-c', 'feat/fresh'),
      );

      expect(head(held.main)).toBe(before);
      expect(output).toContain('dort wurde gerade der Zweig gewechselt');
    });

    it('looks only once when there is hardly any time left', async () => {
      const { main, trace, looks, release } = await heldFile();
      vi.stubEnv('GIT_TRACE', trace);
      try {
        expect(await reportInAHurry(main)).toContain(
          'ein Programm hält dort Dateien offen: notes.md',
        );
        expect(looks()).toBe(1);
      } finally {
        await release();
      }
    });
  },
);

describe('session start: a pull whose result cannot be read', () => {
  it('says so instead of blaming the branch', () => {
    const { github, main } = clonedRepo();
    commit(github, 'notes.md', 'docs: newer notes');
    write(main, '.git/hooks/post-merge', '#!/bin/sh\ngit update-ref -d refs/remotes/origin/main\n');
    chmodSync(join(main, '.git/hooks/post-merge'), 0o755);

    const { output } = start(main);

    expect(output).toContain(WARNING);
    expect(output).toContain('Grund: der Stand nach dem Nachziehen ließ sich nicht lesen.');
  });
});

describe('session start: a pull that takes too long', () => {
  /** Git braucht zum Nachziehen länger, als der Hook wartet. */
  function slowPull(seconds) {
    const { github, main } = clonedRepo();
    write(github, '.gitattributes', '*.slow filter=slow\n');
    write(github, 'big.slow', 'big\n');
    write(github, 'zz-last.md', 'last\n');
    git(github, 'add', '.');
    git(github, 'commit', '-q', '-m', 'docs: a slow file');
    git(main, 'config', 'filter.slow.smudge', `sleep ${seconds}; cat`);
    return { github, main };
  }

  // Der Hook wartet nicht mehr; Git muss trotzdem bis zum Ende kommen.
  const pulled = (main, github) =>
    vi.waitFor(() => expect(head(main)).toBe(head(github)), { timeout: 15_000, interval: 250 });

  it('does not hold up the start, and is never cut off half way', async () => {
    const { github, main } = slowPull(7);
    const temp = newFolder();

    const { output, ms } = start(main, { realClock: true, env: temporary(temp) });

    expect(ms).toBeLessThan(HOOK_TIMEOUT_MS);
    expect(output).toContain('noch nicht fertig');
    expect(readdirSync(temp)).toEqual([]);
    await pulled(main, github);
    expect(git(main, 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(main, 'zz-last.md'), 'utf8').trim()).toBe('last');
  }, 40_000);

  it('waits only as long as there is time left to name the reason', async () => {
    const { github, main } = slowPull(4);

    expect(await reportInAHurry(main)).toContain('noch nicht fertig');

    await pulled(main, github);
  }, 40_000);
});

describe('session start: a git that never answers', () => {
  // Hängt, solange die Datei da ist, also auch nicht über das Aufräumen hinaus; höchstens 20 Sekunden.
  const hangWhile = (file) =>
    `i=0; while [ -e "${file}" ] && [ $i -lt 200 ]; do sleep 0.1; i=$((i+1)); done`;

  it('costs only the state of the repo, not the whole text', () => {
    const { base, main } = clonedRepo();
    const [worktree, hold] = [join(base, 'worktree'), join(base, 'hold')];
    git(main, 'worktree', 'add', '-q', '-b', 'feat/mine', worktree);
    git(main, 'config', 'extensions.worktreeConfig', 'true');
    git(
      worktree,
      'config',
      '--worktree',
      'core.fsmonitor',
      `${hangWhile(hold.replaceAll('\\', '/'))}; :`,
    );
    writeFileSync(hold, '');

    const { output, ms } = start(main, { realClock: true, cwd: worktree });
    rmSync(hold);

    expect(ms).toBeLessThan(HOOK_TIMEOUT_MS);
    expect(output).toContain('Hauptordner: auf dem Stand von main.');
    expect(output).toContain('ACHTUNG: Der Stand des Repos fehlt');
    expect(output).toContain('Quelle der Wahrheit: docs/briefing.md');
  }, 40_000);

  // Unter Windows lässt sich dem Hook kein eigenes `git` unterschieben.
  it.skipIf(process.platform === 'win32')(
    'costs only the word on the main folder, not the whole text',
    () => {
      const { base, main } = clonedRepo();
      const [hold, bin] = [join(base, 'hold'), join(base, 'bin')];
      write(
        bin,
        'git',
        `#!/bin/sh\ncase "$*" in *'worktree list'*) ${hangWhile(hold)};; esac\nPATH="$REAL_PATH" exec git "$@"\n`,
      );
      chmodSync(join(bin, 'git'), 0o755);
      writeFileSync(hold, '');
      const env = { PATH: `${bin}${delimiter}${process.env.PATH}`, REAL_PATH: process.env.PATH };

      const { output, ms } = start(main, { realClock: true, env });
      rmSync(hold);

      expect(ms).toBeLessThan(HOOK_TIMEOUT_MS);
      expect(output).toContain('ACHTUNG: Der Stand des Hauptordners fehlt');
      expect(output).toContain('Git in');
      expect(output).toContain('Quelle der Wahrheit: docs/briefing.md');
    },
    40_000,
  );
});

describe('session start: the main folder stays as it is', () => {
  it('when a file that is not in git is in the way', () => {
    const { github, main } = clonedRepo();
    commit(github, 'docs/plan.md', 'docs: the plan');
    write(main, 'docs/plan.md', 'my own plan');

    const { output } = expectUntouched(main, 'docs/plan.md');

    expect(output).toContain(WARNING);
    expect(output).toContain('1 Commit hinter main');
    expect(output).toContain('ungesicherte Dateien im Weg');
    expect(readFileSync(join(main, 'docs/plan.md'), 'utf8')).toBe('my own plan');
  });

  it('when a file with unsaved changes is in the way, even if git is set to stash by itself', () => {
    const { github, main } = clonedRepo();
    commit(github, 'notes.md', 'docs: newer notes');
    write(main, 'notes.md', 'mine, not saved');
    git(main, 'config', 'merge.autostash', 'true');

    const { output } = expectUntouched(main, 'notes.md');

    expect(output).toContain(WARNING);
    expect(readFileSync(join(main, 'notes.md'), 'utf8')).toBe('mine, not saved');
  });

  it('when an ignored file is in the way, which git would overwrite without asking', () => {
    const { github, main } = clonedRepo();
    commit(github, 'keys.local', 'chore: a file that is ignored elsewhere');
    write(main, 'keys.local', 'only here');

    const { output } = expectUntouched(main, 'keys.local');

    expect(output).toContain(WARNING);
    expect(readFileSync(join(main, 'keys.local'), 'utf8')).toBe('only here');
  });

  it('when another branch is checked out, whose own main does not move either', () => {
    const { github, main } = clonedRepo();
    git(main, 'switch', '-q', '-c', 'feat/telephone');
    commit(github, '.claude/hooks/new-guard.mjs', 'feat(os): add the new guard');
    commit(github, '.claude/commands/plan.md', 'feat(os): a better plan command');

    const { output } = expectUntouched(main, 'feat/telephone');

    expect(output).toContain(WARNING);
    expect(output).toContain('2 Commits hinter main');
    expect(output).toContain('Veraltet: Hooks, Befehle.');
  });

  it('when no branch is checked out', () => {
    const { github, main } = clonedRepo();
    git(main, 'switch', '-q', '--detach');
    commit(github, 'docs/a.md', 'docs: a');

    expect(expectUntouched(main, 'keinem Zweig').output).toContain(WARNING);
  });

  it('when it has commits that main does not have', () => {
    const { github, main } = clonedRepo();
    commit(main, 'own.md', 'my own commit');
    commit(github, 'docs/a.md', 'docs: a');

    expect(expectUntouched(main, 'eigene Commits').output).toContain(WARNING);
  });

  it('when its history has nothing in common with main, and does not guess what is outdated', () => {
    const { github, main } = clonedRepo();
    git(main, 'switch', '-q', '--orphan', 'feat/fresh');
    commit(main, 'own.md', 'a fresh start');
    commit(github, '.claude/hooks/new-guard.mjs', 'feat(os): add the new guard');

    const { output } = expectUntouched(main, 'feat/fresh');

    expect(output).toContain('Was davon veraltet ist, ließ sich nicht feststellen.');
  });

  it('when another git command holds the folder', () => {
    const { github, main } = clonedRepo();
    commit(github, 'docs/a.md', 'docs: a');
    const lock = join(main, '.git/index.lock');
    writeFileSync(lock, '');

    const { output, ms } = expectUntouched(main, 'index.lock', { realClock: true });

    expect(output).toContain(WARNING);
    expect(existsSync(lock)).toBe(true);
    expect(ms).toBeLessThan(HOOK_TIMEOUT_MS);
  });

  it('and names the lock even when there is hardly any time left', async () => {
    const { github, main } = clonedRepo();
    commit(github, 'docs/a.md', 'docs: a');
    writeFileSync(join(main, '.git/index.lock'), '');

    expect(await reportInAHurry(main)).toContain('index.lock');
  });

  // Nur Windows kennt diese Art der Sperre. Git merkt sie erst, wenn es andere Dateien schon ersetzt hat.
  it.runIf(process.platform === 'win32')('when a program holds one of the files open', async () => {
    const { github, main } = clonedRepo();
    commit(github, 'docs/b.md', 'docs: b', 'old\n');
    start(main);
    for (const name of ['a', 'b', 'c']) write(github, `docs/${name}.md`, 'new\n');
    write(github, 'notes.md', 'new\n');
    git(github, 'add', '.');
    git(github, 'commit', '-q', '-m', 'docs: all new');
    const open = `$f = [IO.File]::Open('${join(main, 'docs/b.md')}', 'Open', 'Read', 'Read'); 'open'; [Console]::In.ReadLine(); $f.Close()`;
    const holder = spawn('powershell', ['-NoProfile', '-Command', open], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    await once(holder.stdout, 'data');

    try {
      const { output } = expectUntouched(main, 'docs/b.md');
      expect(output).toContain(WARNING);
    } finally {
      holder.stdin.end('\n');
      await once(holder, 'close');
    }
    start(main);
    expect(head(main)).toBe(head(github));
  });

  it('in the copy with real data', () => {
    const { github, main } = clonedRepo('fluvo-pilot-');
    commit(github, 'docs/a.md', 'docs: a');
    const known = head(main, 'refs/remotes/origin/main');

    expectUntouched(main, 'Pilot-Kopie');
    expect(head(main, 'refs/remotes/origin/main')).toBe(known);
  });

  it('when a running session only shortens its history', () => {
    const { github, main } = clonedRepo();
    commit(github, 'docs/a.md', 'docs: a');

    expectUntouched(main, 'Hauptordner', { input: { source: 'compact' } });
  });
});

describe('session start: no answer from GitHub', () => {
  it('starts without a connection and says so', () => {
    const { main } = clonedRepo();
    git(main, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/flovu.git');

    const { output } = expectUntouched(main, 'GitHub ist nicht erreichbar');

    // Ob es Neueres gibt, weiß der Hook dann nicht und darf es nicht behaupten.
    expect(output).not.toContain('Hauptordner: auf dem Stand von main.');
  });

  it('still warns about what it already knows to be missing', () => {
    const { github, main } = clonedRepo();
    commit(github, '.claude/settings.json', 'feat(os): register it', '{ "hooks": {} }\n');
    git(main, 'fetch', '-q', 'origin');
    git(main, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/flovu.git');

    const { output } = expectUntouched(main, 'GitHub ist nicht erreichbar');

    expect(output).toContain(WARNING);
    expect(output).toContain('Veraltet: Einstellungen.');
  });

  it('gives up on a server that never answers', async () => {
    const { main } = clonedRepo();
    // Nimmt die Verbindung an und schweigt.
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    git(main, 'remote', 'set-url', 'origin', `http://127.0.0.1:${server.address().port}/flovu.git`);

    try {
      const { ms } = expectUntouched(
        main,
        'der Abruf von GitHub war nach 3 Sekunden nicht fertig',
        { realClock: true },
      );
      expect(ms).toBeLessThan(HOOK_TIMEOUT_MS);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('never shows access data from the address', () => {
    const text =
      "fatal: repository 'https://name:hidden-word@example.invalid/flovu.git/' not found\n";

    expect(firstError(text)).toBe(
      "fatal: repository 'https://example.invalid/flovu.git/' not found",
    );
  });

  it('starts without git', () => {
    const { main } = clonedRepo();
    const noPath = Object.fromEntries(
      Object.keys(process.env)
        .filter((name) => /^path$/i.test(name))
        .map((name) => [name, '']),
    );

    expect(start(main, { env: noPath }).output).toContain('Hauptordner nicht prüfbar');
  });
});
