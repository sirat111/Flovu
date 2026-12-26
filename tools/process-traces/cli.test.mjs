import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { NUMBER_ROOTS } from './process-traces.mjs';

// `pnpm check:traces` über einem Wegwerf-Ordner: beide Regeln laufen, jede bricht für sich allein ab.

const CLI = fileURLToPath(new URL('./cli.mjs', import.meta.url));
let root;

function check(files) {
  root = mkdtempSync(join(tmpdir(), 'process-traces-'));
  for (const folder of NUMBER_ROOTS) mkdirSync(join(root, folder), { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const result = spawnSync(process.execPath, [CLI, root], { encoding: 'utf8' });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('check:traces', () => {
  it('passes with reserved numbers and technical comments', () => {
    const text = "// ADR 0013: zweite Nummer\nconst phone = '+49 171 39200 20';\n";
    expect(check({ 'apps/api/test/phone.test.ts': text }).code).toBe(0);
  });

  it('stops at a mobile number that can belong to somebody and names a range to use instead', () => {
    const phone = ['0171', '2345678'].join(' ');
    const { code, output } = check({ 'packages/core/test/x.test.ts': `\nconst phone = '${phone}';\n` });
    expect(code).toBe(1);
    expect(output).toContain('packages/core/test/x.test.ts:2');
    expect(output).toContain('0171 39200');
  });

  it('looks for numbers in the browser tests too, but not for traces', () => {
    const phone = ['0171', '2345678'].join(' ');
    const { code, output } = check({ 'e2e/x.spec.ts': `// Runde 2\nconst phone = '${phone}';\n` });
    expect(code).toBe(1);
    expect(output).toContain('e2e/x.spec.ts:2');
    expect(output).not.toContain('e2e/x.spec.ts:1');
  });

  it('stops at a process trace', () => {
    const { code, output } = check({ 'apps/api/src/x.ts': '// AP-032: neu\n' });
    expect(code).toBe(1);
    expect(output).toContain('apps/api/src/x.ts:1');
  });

  it('lets a known open number pass only in its own file', () => {
    const text = "expect(phoneSuffixOf('Tel. 0170 1234567')).toBeNull();\n";
    expect(check({ 'apps/web-staff/src/today/day-search.test.ts': text }).code).toBe(0);
    rmSync(root, { recursive: true, force: true });
    expect(check({ 'apps/web-staff/src/today/other.test.ts': text }).code).toBe(1);
  });
});
