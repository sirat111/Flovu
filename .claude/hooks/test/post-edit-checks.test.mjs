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

function checkFile(content, folder = '') {
  const project = mkdtempSync(join(tmpdir(), 'fluvo-hooks-'));
  created.push(project);
  if (folder.startsWith('../')) created.push(join(project, folder));
  const file = join(project, folder, 'apps', 'api', 'src', 'example.ts');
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

describe('post-edit-checks: Arbeitsordner', () => {
  it.each([
    ['logger.info({ phone }, "read");', 'Personendaten'],
    ['const total = parseFloat(input);', 'Gleitkomma'],
    ['console.log("x");', 'console.log'],
  ])('meldet %s auch dort', (line, reason) => {
    const result = checkFile(`${line}\n`, '.claude/worktrees/beispiel');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(reason);
    expect(result.stderr).toContain('an apps/api/src/example.ts');
  });

  it('lässt Dateien außerhalb des Projekts in Ruhe', () => {
    expect(checkFile('console.log("x");\n', '../fluvo-hooks-ausserhalb').status).toBe(0);
  });

  it('prüft die eigenen Hooks und Skills weiterhin nicht', () => {
    expect(checkFile('console.log("x");\n', '.claude/worktrees/beispiel/.claude').status).toBe(0);
  });
});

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

// Die Bereinigung im Logger sieht nur Feldnamen; Freitext im Meldungstext, Namen in camelCase und Aufrufe über
// mehrere Zeilen fängt nur dieses Muster.
const FILE = 'apps/api/src/example.ts';

describe('post-edit-checks: Personendaten in mehrzeiligen Logaufrufen', () => {
  it('meldet die Zeile des Aufrufs, wenn das Feld erst in der nächsten Zeile steht', () => {
    const result = checkFile(
      [
        'const x = readInput();',
        'request.log.warn(',
        '  { contact_phone: x },',
        '  "rejected",',
        ');',
        '',
      ].join('\n'),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Personendaten');
    expect(result.stderr).toContain(`${FILE}:2 `);
    expect(result.stderr).not.toContain(`${FILE}:3 `);
  });

  it('meldet ein Feld, das bis zu 8 Zeilen nach dem Aufruf vor der schließenden Klammer steht', () => {
    const result = checkFile(
      [
        'logger.info(',
        '  {',
        '    order_id: orderId,',
        '    tenant_id: tenantId,',
        '    shift_id: shiftId,',
        '    driver_id: driverId,',
        '    delivery_street: street,',
        '  },',
        ');',
        '',
      ].join('\n'),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`${FILE}:1 `);
  });

  it('lässt einen mehrzeiligen Aufruf nur mit IDs durch', () => {
    const result = checkFile(
      [
        'request.log.info(',
        '  { event: "order.created", order_id: orderId, tenant_id: tenantId },',
        '  "order created",',
        ');',
        '',
      ].join('\n'),
    );
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });

  it('lässt einen mehrzeiligen Aufruf mit Kommentar fluvo-pii-ok in der Aufrufzeile durch', () => {
    const result = checkFile(
      [
        'request.log.warn( // fluvo-pii-ok: Test',
        '  { contact_phone: x },',
        '  "rejected",',
        ');',
        '',
      ].join('\n'),
    );
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });

  it('schaut nicht über die schließende Klammer hinaus', () => {
    const result = checkFile(
      ['logger.info({ order_id: orderId }, "saved");', 'const phone = readPhone();', ''].join('\n'),
    );
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });

  // Ein Logaufruf in Zeile 1, der bis Zeile 15 offen bleibt; nur Zeile `phoneLine` trägt ein Personenfeld.
  // Gelesen wird die Aufrufzeile und höchstens 8 Zeilen danach, also bis Zeile 9.
  function longOpenCall(phoneLine) {
    const fields = Array.from({ length: 10 }, (_, i) =>
      i + 3 === phoneLine ? '    phone: x,' : `    slot${i + 3}_id: id${i + 3},`,
    );
    return ['logger.info(', '  {', ...fields, '  },', '  "saved",', ');', ''].join('\n');
  }

  it('meldet ein Feld in der letzten Zeile innerhalb der Grenze, 8 Zeilen nach dem Aufruf', () => {
    const result = checkFile(longOpenCall(9));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Personendaten');
    expect(result.stderr).toContain(`${FILE}:1 `);
  });

  it('meldet nichts, wenn das Feld eines offenen Aufrufs mehr als 8 Zeilen nach dem Aufruf steht', () => {
    const result = checkFile(longOpenCall(10));
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });
});

describe('post-edit-checks: Personendaten in camelCase und weiteren Feldnamen', () => {
  it.each([
    'log.info({ contactPhone });',
    'log.info({ deliveryAddress: a });',
    'log.info({ draft }, "saved");',
    'log.info({ house_number }, "saved");',
    'log.info({ driver_hint }, "saved");',
    'log.info({ floor }, "saved");',
    'log.info({ comment }, "saved");',
    'log.info({ display_name }, "saved");',
    'log.info({ pin }, "saved");',
    'log.info({ token }, "saved");',
    'log.info({ to_number }, "saved");',
    'log.info({ args }, "saved");',
    'log.info({ say }, "saved");',
    'log.info({ cookie }, "saved");',
    'log.info({ password }, "saved");',
    'log.info({ secret }, "saved");',
    'log.info({ position_notes }, "saved");',
    'log.info({ created_by_name }, "saved");',
  ])('meldet %s', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Personendaten');
  });

  it.each([
    'log.info({ event: "x", order_id, tenant_id });',
    'log.info({ event: "x" }, "order created");',
    'log.info({ item_name }, "saved");',
    'log.info({ error_name }, "saved");',
    'log.info({ order_number }, "saved");',
    'log.info({ route }, "saved");',
    'log.info({ contactPhone }, "checked"); // fluvo-pii-ok: Test',
  ])('lässt %s durch', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });
});

describe('post-edit-checks: Freitext im Meldungstext', () => {
  it.each([
    'log.error({ err }, err.message);',
    'log.warn({ event: "x" }, error.message);',
    'log.info(`call from ${phone}`);',
    'log.info(`order for ${label}`);',
    'request.log.warn({ event: "x" }, `rejected ${reason}`);',
    'log.info("call from %s", phone);',
    'log.info("order for %s", label);',
    'log.warn({ event: "x" }, "table %d booked", count);',
  ])('meldet %s', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Personendaten');
  });

  it.each([
    'log.error({ err }, "payment failed");',
    'log.error({ err, order_id }, "order rejected");',
    'log.warn({ event: "x" }, error.message); // fluvo-pii-ok: Test',
  ])('lässt %s durch', (line) => {
    const result = checkFile(`${line}\n`);
    expect(result.stderr).not.toContain('Personendaten');
    expect(result.status).toBe(0);
  });
});
