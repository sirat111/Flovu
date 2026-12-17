import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Die Abläufe sehen nur Exit-Code und $GITHUB_OUTPUT der CLI; genau das wird hier am echten Prozess geprüft,
// für `decide` in Wegwerf-Repos mit echten Merge-Commits.

const CLI = fileURLToPath(new URL('./cli.mjs', import.meta.url));

/**
 * Die Umgebung ohne geerbte Werte der Abläufe und ohne Git-Variablen des Aufrufers (etwa GIT_DIR aus einem
 * Hook); die Tests setzen danach nur ihre eigenen.
 */
function cleanEnv(extra) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith('MERGE_GATE_') && !name.startsWith('GIT_') && name !== 'GITHUB_OUTPUT',
    ),
  );
  return { ...env, ...extra };
}

describe('gate', () => {
  const gate = (vars) =>
    spawnSync(process.execPath, [CLI, 'gate'], { env: cleanEnv(vars), encoding: 'utf8' });

  it.each([
    ['success', 'success', 'true'],
    ['success', 'skipped', 'false'],
  ])('ends with 0 for %s/%s/%s', (changes, run, needed) => {
    const result = gate({
      MERGE_GATE_CHANGES: changes,
      MERGE_GATE_RUN: run,
      MERGE_GATE_NEEDED: needed,
    });
    expect(result.status).toBe(0);
    expect(result.stdout.trim().length).toBeGreaterThan(0);
  });

  it.each([
    ['success', 'skipped', 'true'],
    ['success', 'failure', 'true'],
    ['success', 'cancelled', 'true'],
    ['failure', 'skipped', 'false'],
    ['cancelled', 'skipped', 'false'],
    ['skipped', 'skipped', 'false'],
    ['success', 'skipped', ''],
  ])('ends with 1 for %s/%s/%s', (changes, run, needed) => {
    const result = gate({
      MERGE_GATE_CHANGES: changes,
      MERGE_GATE_RUN: run,
      MERGE_GATE_NEEDED: needed,
    });
    expect(result.status).toBe(1);
    expect(result.stderr.trim().length).toBeGreaterThan(0);
  });

  it('ends with 1 without any variable', () => {
    expect(gate({}).status).toBe(1);
  });
});

describe('decide', () => {
  let dir;
  let gitEnv;
  const TO_MAIN = {
    MERGE_GATE_EVENT: 'pull_request',
    MERGE_GATE_BASE_REF: 'main',
    MERGE_GATE_DEFAULT_BRANCH: 'main',
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'merge-gate-'));
    gitEnv = {
      GIT_CONFIG_GLOBAL: join(dir, 'no-global-config'),
      GIT_CONFIG_NOSYSTEM: '1',
      // Nicht über den Wegwerf-Ordner hinaus nach einem Repo suchen.
      GIT_CEILING_DIRECTORIES: dirname(dir),
    };
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  function git(cwd, ...args) {
    const result = spawnSync(
      'git',
      [
        '-c',
        'user.name=Merge Gate Test',
        '-c',
        'user.email=merge-gate@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { cwd, env: cleanEnv(gitEnv), encoding: 'utf8' },
    );
    if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr}`);
  }

  function commitFiles(repo, files, message) {
    for (const file of files) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), `${message}\n`);
    }
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', message);
  }

  /**
   * Ein Repo, dessen HEAD ein echter Merge-Commit ist: `files` kommen vom Zweig (oder dessen Änderung macht
   * `change`), `base` liegt schon vorher auf main, und main ist weitergelaufen.
   */
  function mergedRepo(files, { base = [], change } = {}) {
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    commitFiles(repo, ['base.txt', ...base], 'base');
    git(repo, 'checkout', '-q', '-b', 'feature');
    if (change === undefined) {
      commitFiles(repo, files, 'feature');
    } else {
      change(repo);
      git(repo, 'commit', '-q', '-m', 'feature');
    }
    git(repo, 'checkout', '-q', 'main');
    // Code nur auf main: Er darf nicht als Änderung des Pull Requests zählen.
    commitFiles(repo, ['src/main-only.ts'], 'main moves on');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
    return repo;
  }

  function decide(cwd, vars = TO_MAIN) {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, [CLI, 'decide'], {
      cwd,
      env: cleanEnv({ ...gitEnv, ...vars, GITHUB_OUTPUT: output }),
      encoding: 'utf8',
    });
    return { status: result.status, written: readFileSync(output, 'utf8') };
  }

  it('skips both for a merge commit that only changes docs', () => {
    expect(decide(mergedRepo(['docs/roadmap.md', 'README.md']))).toEqual({
      status: 0,
      written: 'check=false\ne2e=false\n',
    });
  });

  it('runs the check chain for a merge commit with code', () => {
    expect(decide(mergedRepo(['docs/roadmap.md', 'packages/core/src/x.ts'])).written).toBe(
      'check=true\ne2e=false\n',
    );
  });

  it('runs the browser run for a merge commit with a file from its path list', () => {
    expect(decide(mergedRepo(['e2e/orders.spec.ts'])).written).toBe('check=true\ne2e=true\n');
  });

  // Git erkennt eine Umbenennung von sich aus und nennte dann nur den neuen Namen; der alte zählt aber mit.
  it('counts the old name of a file moved into the docs', () => {
    const repo = mergedRepo([], {
      base: ['e2e/orders.spec.ts'],
      change: (r) => {
        mkdirSync(join(r, 'docs'));
        git(r, 'mv', 'e2e/orders.spec.ts', 'docs/orders.md');
      },
    });
    expect(decide(repo).written).toBe('check=true\ne2e=true\n');
  });

  it('runs both for a commit without a second parent', () => {
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    commitFiles(repo, ['docs/a.md'], 'first');
    commitFiles(repo, ['docs/b.md'], 'second');
    expect(decide(repo).written).toBe('check=true\ne2e=true\n');
  });

  it('runs both outside a Git repository', () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    expect(decide(plain)).toEqual({ status: 0, written: 'check=true\ne2e=true\n' });
  });

  it('runs both for a pull request against another branch', () => {
    const repo = mergedRepo(['docs/roadmap.md']);
    expect(decide(repo, { ...TO_MAIN, MERGE_GATE_BASE_REF: 'release' }).written).toBe(
      'check=true\ne2e=true\n',
    );
  });

  it('runs both outside a pull request', () => {
    const repo = mergedRepo(['docs/roadmap.md']);
    expect(decide(repo, { MERGE_GATE_EVENT: 'push' }).written).toBe('check=true\ne2e=true\n');
  });

  // Windows lässt weder ein Leerzeichen am Ende noch einen Zeilenumbruch im Dateinamen zu; die reine
  // Funktion deckt beide Fälle dort weiter ab.
  describe.skipIf(process.platform === 'win32')('unusual file names', () => {
    it('keeps a space at the end of a name', () => {
      expect(decide(mergedRepo(['docs/x.md '])).written).toBe('check=true\ne2e=false\n');
    });

    it('keeps a line break inside a name', () => {
      expect(decide(mergedRepo(['docs/a\nb.md'])).written).toBe('check=false\ne2e=false\n');
    });
  });
});
