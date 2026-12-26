import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Was die Hooks dem Agenten sagen, nennt das Produkt „flovu“ (ADR 0063). Die Muster, an denen die Wächter echte
// Daten erkennen, behalten „fluvo“; die prüft pilot-guards.test.mjs.
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'hooks-brand-'));
  created.push(dir);
  return dir;
}

function runHook(hook, input, env = {}) {
  return spawnSync(process.execPath, [join(HOOKS, hook)], {
    input: JSON.stringify(input),
    env: { ...process.env, CLAUDE_PROJECT_DIR: tempDir(), ...env },
    encoding: 'utf8',
  });
}

describe('hook messages name the product flovu', () => {
  it('a blocked shell command reports as flovu-Hook', () => {
    const result = runHook('pre-bash-guard.mjs', {
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf C:/Users/beispiel/Business_Brain/Business_Brain/wiki' },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('flovu-Hook:');
    expect(result.stderr).toContain('flovu-Repo');
    expect(result.stderr).not.toMatch(/fluvo/i);
  });

  it('a blocked write reports as flovu-Hook', () => {
    const result = runHook('pre-write-guard.mjs', {
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: {
        file_path: 'C:/Users/beispiel/Business_Brain/Business_Brain/index.md',
        content: 'x',
      },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('flovu-Hook:');
    expect(result.stderr).toContain('flovu-Repo');
    expect(result.stderr).not.toMatch(/fluvo/i);
  });

  it('the session start is titled with flovu', () => {
    const result = runHook(
      'session-start.mjs',
      { hook_event_name: 'SessionStart' },
      { FLUVO_BUSINESS_BRAIN: join(tempDir(), 'kein-vault') },
    );
    expect(result.status).toBe(0);
    expect(result.stdout.split('\n')[0]).toBe('# flovu — Stand zu Sitzungsbeginn');
  });
});
