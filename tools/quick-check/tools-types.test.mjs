import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { config } = ts.readConfigFile(join(root, 'tsconfig.tools.json'), ts.sys.readFile);
const checked = ts
  .parseJsonConfigFileContent(config, ts.sys, root)
  .fileNames.map((file) => relative(root, file).split(sep).join('/'));

// Noch ohne Typprüfung. Neue Einträge gibt es nicht: Wer einen Ordner typisiert, streicht ihn hier und in der Einstellung.
const OPEN = [
  '.claude/hooks/lib/main-folder.mjs',
  '.claude/hooks/lib/session-state.mjs',
  'tools/backup-demo/**',
  'tools/cockpit/**',
  'tools/db-guard/**',
  'tools/deploy-check/**',
  'tools/doc-budget/**',
  'tools/lint-limits/**',
  'tools/pilot-db/**',
  'tools/proxy-check/**',
  'tools/restore-check/**',
  'tools/risikotests/**',
  'tools/server-check/**',
  'tools/work-packages/**',
];
const NEVER_CHECKED = [
  '**/node_modules/**',
  '**/*.test.mjs',
  '**/*.test-support.mjs',
  '.claude/hooks/test/**',
];

describe('Typprüfung der Werkzeuge und Hooks', () => {
  it('nimmt nur die bekannten Ordner aus', () => {
    expect(config.exclude).toEqual([...NEVER_CHECKED, ...OPEN]);
    expect(OPEN.filter((entry) => !existsSync(join(root, entry.replace('/**', ''))))).toEqual([]);
  });

  it('erfasst alle übrigen, auch neue Ordner', () => {
    expect(config.include).toEqual(['tools/**/*.mjs', '.claude/hooks/**/*.mjs']);
    expect(checked).toEqual(
      expect.arrayContaining([
        '.claude/hooks/pr-merge-guard.mjs',
        '.claude/hooks/lib/git.mjs',
        'tools/merge-gate/cli.mjs',
      ]),
    );
  });

  it('keine erfasste Datei schaltet ihre Prüfung selbst ab', () => {
    expect(
      checked.filter((file) =>
        /@ts-(?:nocheck|ignore|expect-error)/.test(readFileSync(join(root, file), 'utf8')),
      ),
    ).toEqual([]);
  });
});
