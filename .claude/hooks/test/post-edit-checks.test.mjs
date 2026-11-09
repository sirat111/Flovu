import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Der Prüfer nach dem Schreiben läuft wie unter Claude Code als eigener Node-Prozess: JSON über stdin,
// Exit 2 = Rückmeldung. Das Wegwerf-Projekt hat keine node_modules, also laufen nur die Musterprüfungen
// (kein Prettier, kein tsc, kein dependency-cruiser).
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function checkFile(content) {
  const project = mkdtempSync(join(tmpdir(), 'fluvo-hooks-'));
  created.push(project);
  const file = join(project, 'apps', 'api', 'src', 'example.ts');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return spawnSync(process.execPath, [join(HOOKS, 'post-edit-checks.mjs')], {
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: 'Write',
      tool_input: { file_path: file },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  });
}

describe('post-edit-checks: Personendaten in Logs', () => {
  it.each([
    'logger.info({ delivery_street }, "saved");',
    'logger.info({ delivery_postal_code: input.delivery_postal_code }, "saved");',
    'request.log.warn({ postal_code }, "rejected");',
    'logger.error({ contact_phone }, "failed");',
    'logger.info({ contact_name: row.contact_name }, "read");',
    'throw new Error(`no match for ${customer_name}`);',
    'logger.info({ customerName }, "read");',
    'logger.info({ phone }, "read");',
  ])('meldet %s', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Personendaten');
  });

  it.each([
    'logger.info({ order_id: orderId, tenant_id: tenantId }, "saved");',
    'logger.warn({ err_code: code }, "rejected");',
    'logger.info({ name: "orders" }, "route");',
    'logger.info({ contact_phone }, "checked"); // fluvo-pii-ok: Test',
  ])('lässt %s durch', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });
});
