import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isSentToBuild, parseDockerignore } from './dockerignore.mjs';
import {
  MIGRATION_FILE_GLOB,
  TEST_DIR_NAMES,
  TEST_FILE_GLOBS,
  caseInsensitiveGlob,
  findForbiddenPaths,
  isTestPath,
} from './image-check.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dockerignoreText = readFileSync(join(root, '.dockerignore'), 'utf8');
const dockerignore = dockerignoreText.split(/\r?\n/);

describe('parseDockerignore and isSentToBuild', () => {
  const rules = (text) => parseDockerignore(text);

  it('sends everything without rules and nothing after `*`', () => {
    expect(isSentToBuild(rules(''), 'a/b.ts')).toBe(true);
    expect(isSentToBuild(rules('*'), 'a/b.ts')).toBe(false);
  });

  it('ignores comments and blank lines', () => {
    expect(isSentToBuild(rules('# *\n\n'), 'a.ts')).toBe(true);
  });

  it('frees files with an exception, a single star staying within one folder', () => {
    const r = rules('*\n!a/*.ts');
    expect(isSentToBuild(r, 'a/x.ts')).toBe(true);
    expect(isSentToBuild(r, 'a/b/x.ts')).toBe(false);
    expect(isSentToBuild(r, 'a/x.tsx')).toBe(false);
  });

  it('lets a double star stand for no, one or many folders', () => {
    const r = rules('*\n!a/**/*.ts');
    expect(isSentToBuild(r, 'a/x.ts')).toBe(true);
    expect(isSentToBuild(r, 'a/b/c/x.ts')).toBe(true);
  });

  // Wie Docker: Ein Muster, das einen Ordner trifft, trifft alles darin; die letzte passende Regel gilt.
  it('applies a folder rule to everything below it, the last matching rule winning', () => {
    const r = rules('*\n!a/**/*.ts\n**/test');
    expect(isSentToBuild(r, 'a/test/x.ts')).toBe(false);
    expect(isSentToBuild(rules('*\n**/test\n!a/**/*.ts'), 'a/test/x.ts')).toBe(true);
  });

  it('understands character classes', () => {
    const r = rules('*\n!m/[0-9][0-9]_*.sql\n**/[Tt]est/**');
    expect(isSentToBuild(r, 'm/01_a.sql')).toBe(true);
    expect(isSentToBuild(r, 'm/0a_a.sql')).toBe(false);
    expect(isSentToBuild(rules('*\n!**/*.ts\n**/[Tt]est/**'), 'x/Test/a.ts')).toBe(false);
  });

  it('treats dots and other characters literally', () => {
    expect(isSentToBuild(rules('*\n!a.ts'), 'abts')).toBe(false);
  });
});

describe('.dockerignore', () => {
  // Docker vergleicht mit Groß-/Kleinschreibung; die Muster nennen deshalb jede Schreibweise.
  it.each([...TEST_DIR_NAMES, 'node_modules'])(
    'excludes the folder %s and everything in it, in any case',
    (name) => {
      expect(dockerignore).toContain(`**/${caseInsensitiveGlob(name)}`);
      expect(dockerignore).toContain(`**/${caseInsensitiveGlob(name)}/**`);
    },
  );

  it.each(TEST_FILE_GLOBS)('excludes test files named %s, in any case', (glob) => {
    expect(dockerignore).toContain(`**/${caseInsensitiveGlob(glob)}`);
  });

  it('uses the same migration file pattern as the check', () => {
    expect(dockerignore).toContain(`!packages/db/migrations/${MIGRATION_FILE_GLOB}`);
  });

  it('frees the app symbols only where they lie in the repository', () => {
    const icons = readdirSync(join(root, 'apps/web-staff/public'), { recursive: true });
    expect(icons.every((entry) => /^icons[\\/]/.test(entry) || entry === 'icons')).toBe(true);
    expect(dockerignore).toContain('!apps/web-staff/public/icons/*.png');
  });
});

// Jede versionierte Datei der Bereiche, die ins Image gehören, muss die Positivliste erfassen — sonst fehlt
// sie still im Image. Ausgenommen sind Tests und Testhilfen.
const AREAS = [
  /^apps\/api\/src\//,
  /^apps\/api\/ops\//,
  /^packages\/(?:modules\/)?[^/]+\/src\//,
  /^packages\/db\/migrations\//,
  /^apps\/web-staff\/src\//,
  /^apps\/web-staff\/public\//,
];

// Bewusst nicht im Image: Diese Dateien braucht weder der Server noch der Bau der Tablet-App.
const NOT_IN_IMAGE = {
  // Lizenztext der Schrift Nunito; der Bau bindet ihn nicht ein.
  'apps/web-staff/src/fonts/OFL.txt': 'Lizenztext der Schrift',
};

// Wohin eine Datei im Image gelangt: Quellen unverändert, public/ in die gebaute App, src/ der Tablet-App
// gar nicht (sie wird gebaut).
function imagePath(file) {
  if (file.startsWith('apps/web-staff/src/')) return null;
  if (file.startsWith('apps/web-staff/public/')) {
    return `/app/apps/web-staff/dist/${file.slice('apps/web-staff/public/'.length)}`;
  }
  return `/app/${file}`;
}

describe('positive list', () => {
  it('covers every versioned file of the image areas that is not a test', () => {
    const files = execFileSync(
      'git',
      [
        'ls-files',
        '-z',
        '--',
        'apps/api/src',
        'apps/api/ops',
        'packages',
        'apps/web-staff/src',
        'apps/web-staff/public',
      ],
      { cwd: root, encoding: 'utf8' },
    )
      .split('\0')
      .filter((file) => AREAS.some((area) => area.test(file)))
      .filter((file) => !isTestPath(file))
      .filter((file) => !(file in NOT_IN_IMAGE));
    expect(files.length).toBeGreaterThan(100);

    const rules = parseDockerignore(dockerignoreText);
    const problems = files.flatMap((file) => {
      if (!isSentToBuild(rules, file)) {
        return [`${file}: von .dockerignore nicht freigegeben — Freigabe ergänzen`];
      }
      const target = imagePath(file);
      if (target !== null && findForbiddenPaths([target], 'ops').length > 0) {
        return [`${file}: von tools/image-check verworfen — Positivliste dort ergänzen`];
      }
      return [];
    });
    expect(problems).toEqual([]);
  });

  it('lists only exceptions that exist', () => {
    for (const file of Object.keys(NOT_IN_IMAGE)) {
      expect(() => readFileSync(join(root, file))).not.toThrow();
    }
  });
});
