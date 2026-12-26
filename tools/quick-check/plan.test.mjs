import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { planChecks, typeProjects } from './plan.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const plan = (...paths) =>
  planChecks({ changed: paths.map((path) => ({ path, exists: true })), scripts });
const names = (...paths) => plan(...paths).jobs.map(({ name }) => name);
const WHOLE_REPO = ['Doku-Grenzen', 'Migrationen', 'Ist-Architektur', 'Prozess-Spuren'];
const TYPES = (config) => `Typen (${config})`;

describe('welche Prüfungen eine Änderung braucht', () => {
  it('Doku braucht nur die schnellen Prüfungen über das ganze Repo', () => {
    expect(names('docs/x.md', '.claude/settings.json').sort()).toEqual(
      ['Format', ...WHOLE_REPO].sort(),
    );
  });

  it('Kern-Code braucht Typen, Lint, Format und Modulgrenzen, aber nicht die Oberflächen', () => {
    const jobs = names('packages/core/src/x.ts');
    expect(jobs).toEqual(
      expect.arrayContaining([
        TYPES('tsconfig.typecheck.json'),
        TYPES('e2e/tsconfig.json'),
        'Lint',
        'Format',
        'Modulgrenzen',
      ]),
    );
    expect(jobs).not.toContain(TYPES('apps/web-staff/tsconfig.json'));
    expect(jobs).not.toContain(TYPES('apps/backup/tsconfig.json'));
  });

  it('die Tablet-App braucht nur ihre eigenen Typen', () => {
    expect(names('apps/web-staff/src/x.tsx').filter((name) => name.startsWith('Typen'))).toEqual([
      TYPES('apps/web-staff/tsconfig.json'),
    ]);
  });

  it('ein Werkzeug und ein Hook brauchen die Typen der Werkzeuge, ein Hook nur diese', () => {
    expect(names('tools/numbers/cli.mjs')).toContain(TYPES('tsconfig.tools.json'));
    expect(names('.claude/hooks/lib/git.mjs').filter((name) => name.startsWith('Typen'))).toEqual([
      TYPES('tsconfig.tools.json'),
    ]);
  });

  it('ein gemeinsames Schema oder eine neue Paket-Fassung betrifft alle, die es benutzen', () => {
    const types = (...paths) => names(...paths).filter((name) => name.startsWith('Typen'));
    expect(types('packages/schemas/src/x.ts')).toHaveLength(4);
    for (const file of ['pnpm-lock.yaml', 'package.json', 'tsconfig.base.json']) {
      expect(types(file)).toHaveLength(typeProjects(scripts).length);
    }
  });

  it('gelöschte Dateien zählen für Typen und Grenzen, nicht für Lint und Format', () => {
    const { jobs } = planChecks({
      changed: [{ path: 'packages/core/src/x.ts', exists: false }],
      scripts,
    });
    const found = jobs.map(({ name }) => name);
    expect(found).toEqual(
      expect.arrayContaining([TYPES('tsconfig.typecheck.json'), 'Modulgrenzen']),
    );
    expect(found).not.toContain('Lint');
    expect(found).not.toContain('Format');
  });

  it('gibt Dateinamen als eigene Argumente weiter und teilt lange Listen', () => {
    const paths = Array.from(
      { length: 600 },
      (_, i) => `apps/api/src/${'long-name-'.repeat(8)}${i}.ts`,
    );
    const lint = plan(...paths).jobs.filter(({ name }) => name.startsWith('Lint'));
    expect(lint.length).toBeGreaterThan(1);
    expect(
      lint.flatMap(({ args }) => args).filter((arg) => arg.startsWith('apps/api/src/')),
    ).toEqual(paths);
    // Windows nimmt höchstens 32.767 Zeichen je Befehlszeile.
    for (const { args } of lint) expect(args.join(' ').length).toBeLessThan(30_000);
  });

  it('sagt, was erst die volle Kette prüft, wenn sich Regeln für das ganze Repo ändern', () => {
    expect(plan('eslint.config.mjs').notes.join()).toContain('pnpm lint');
    expect(plan('.prettierignore').notes.join()).toContain('pnpm format:check');
    expect(plan('packages/core/src/x.ts').notes).toEqual([]);
  });
});

describe('passt zu package.json', () => {
  const members = scripts.check.split('&&').map((part) => part.trim().replace(/^pnpm /, ''));
  const everything = planChecks({
    changed: [
      { path: 'package.json', exists: true },
      { path: 'packages/schemas/src/x.ts', exists: true },
    ],
    scripts,
  }).jobs;

  it('jedes Glied von `pnpm check` außer den Tests kommt in der Kurzprüfung vor', () => {
    const covered = new Set(everything.map(({ script }) => script));
    expect(members.filter((member) => !covered.has(member))).toEqual(['check:tests']);
  });

  it('jede Typprüfung aus `pnpm typecheck` ist dabei, eine unbekannte läuft immer', () => {
    expect(typeProjects(scripts)).toHaveLength(scripts.typecheck.split('&&').length);
    const extended = {
      ...scripts,
      typecheck: `${scripts.typecheck} && tsc -p apps/new/tsconfig.json --noEmit`,
    };
    const { jobs } = planChecks({
      changed: [{ path: 'docs/x.md', exists: true }],
      scripts: extended,
    });
    expect(jobs.map(({ name }) => name)).toContain(TYPES('apps/new/tsconfig.json'));
  });

  it(
    'jede Datei, die ein Typ-Teil liest, löst ihn auch aus',
    () => {
      const missed = typeProjects(scripts).flatMap((config) => {
        const list = execFileSync(
          process.execPath,
          ['node_modules/typescript/bin/tsc', '-p', config, '--listFilesOnly'],
          {
            cwd: root,
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
          },
        );
        const files = list
          .split(/\r?\n/)
          .filter((file) => file !== '' && !file.includes('node_modules'))
          .map((file) => relative(root, file).split(sep).join('/'));
        expect(files.length).toBeGreaterThan(0);
        return files
          .filter((file) => !names(file).includes(TYPES(config)))
          .map((file) => `${config}: ${file}`);
      });
      expect(missed).toEqual([]);
    },
    // Alle Programme aufbauen, ohne zu prüfen: unter Last mehr als die übliche Grenze.
    120_000,
  );
});
