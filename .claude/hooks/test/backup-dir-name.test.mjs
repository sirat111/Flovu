import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Der Sicherungsordner heißt in der Umgebung seit ADR 0063 FLOVU_BACKUP_DIR. Agenten dürfen ihn unter
// dem neuen wie unter dem alten Namen nicht auflösen — eine alte Umgebungsdatei kann ihn noch tragen.
// Die Fälle mit dem alten Namen stehen unverändert in pilot-guards.test.mjs.
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function shell(tool, command) {
  const project = mkdtempSync(join(tmpdir(), 'hooks-backup-dir-'));
  created.push(project);
  return spawnSync(process.execPath, [join(HOOKS, 'pre-bash-guard.mjs')], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      tool_input: { command },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  });
}

describe.each(['Bash', 'PowerShell'])(
  'pre-bash-guard (%s): Sicherungsordner, neuer Name',
  (tool) => {
    it.each([
      'ls "$FLOVU_BACKUP_DIR"',
      'ls ${FLOVU_BACKUP_DIR}/',
      'Get-ChildItem $env:FLOVU_BACKUP_DIR',
      'dir %FLOVU_BACKUP_DIR%',
      'ls "$flovu_backup_dir"',
    ])('blockiert „%s"', (command) => {
      const result = shell(tool, command);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('nur durch Sirat');
    });

    it('lässt die Suche nach dem Namen im Code durch', () => {
      const result = shell(tool, 'grep -rn FLOVU_BACKUP_DIR tools/pilot-db docs/entwicklung.md');
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    });
  },
);
