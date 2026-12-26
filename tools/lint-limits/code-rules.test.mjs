import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Gegenprobe: ESLint läuft mit der echten Konfiguration des Repos über erzeugten Quelltext, ohne Dateien auf der Platte.
const root = fileURLToPath(new URL('../..', import.meta.url));
// Das Laden der Konfiguration samt Plugins dauert beim ersten Aufruf einige Sekunden.
const LINT_TIMEOUT_MS = 60_000;
const RULES = [
  '@typescript-eslint/ban-ts-comment',
  '@typescript-eslint/no-non-null-assertion',
  'no-empty',
  'fluvo/no-swallowed-rejection',
  'fluvo/no-decimal-money',
];
const SRC = 'packages/core/src/probe.ts';
const TEST = 'packages/core/test/probe.test.ts';

let eslint;
beforeAll(async () => {
  eslint = new ESLint({
    cwd: root,
    ruleFilter: ({ ruleId }) => RULES.includes(ruleId),
    // Die Probe-Dateien gehören zu keinem tsconfig; die Regeln brauchen keine Typen.
    overrideConfig: [
      { files: ['**/*.{ts,tsx}'], languageOptions: { parserOptions: { projectService: false } } },
    ],
  });
  await eslint.calculateConfigForFile(join(root, SRC));
}, LINT_TIMEOUT_MS);

async function findings(text, file = SRC) {
  const [result] = await eslint.lintText(text, { filePath: join(root, file) });
  // Ein Parserfehler oder eine ausgenommene Datei wäre kein Beleg für „nicht gemeldet“.
  expect(result.messages.filter(({ ruleId }) => ruleId === null)).toEqual([]);
  return result.messages.map(({ ruleId }) => ruleId);
}

describe('silenced type checks', () => {
  it.each([
    ['ignored', '// @ts-ignore weil es sonst nicht geht\nexport const a = 1;'],
    ['switched off for the file', '// @ts-nocheck\nexport const a = 1;'],
    ['expected without a reason', '// @ts-expect-error\nexport const a = 1;'],
  ])('are reported: %s', async (_label, text) => {
    expect(await findings(text)).toEqual(['@typescript-eslint/ban-ts-comment']);
    expect(await findings(text, TEST)).toEqual(['@typescript-eslint/ban-ts-comment']);
  });

  it('are allowed as an expected error with its reason', async () => {
    expect(
      await findings('// @ts-expect-error -- absichtlich falsche Form\nexport const a = 1;'),
    ).toEqual([]);
  });

  it.each([SRC, TEST, 'e2e/probe.spec.ts', 'apps/web-staff/src/probe.tsx'])(
    'are reported as a non-null assertion in %s',
    async (file) => {
      expect(await findings('export const first = rows[0]!;', file)).toEqual([
        '@typescript-eslint/no-non-null-assertion',
      ]);
    },
  );
});

describe('an empty catch block', () => {
  it.each([SRC, TEST])('is reported in %s', async (file) => {
    expect(await findings('try { run(); } catch {}', file)).toEqual(['no-empty']);
  });

  it('is allowed with its reason inside', async () => {
    expect(
      await findings(
        'try { run(); } catch {\n  // Das Protokoll versagt; ein anderes Ziel gibt es nicht.\n}',
      ),
    ).toEqual([]);
  });
});

describe('a swallowed rejection', () => {
  it.each([
    ['an empty handler', 'run().catch(() => {});'],
    ['an empty function', 'run().catch(function () {});'],
    ['a handler that names the error and drops it', 'run().catch((error) => {});'],
    ['an empty handler whose promise is kept', 'const done = run().catch(() => {});'],
    ['the second handler of then', 'run().then(next, () => {});'],
    ['undefined that nobody reads', 'run().catch(() => undefined);'],
    ['the same with await', 'await run().catch(() => undefined);'],
    ['the same with void', 'void run().catch(() => null);'],
    ['the same after an optional call', 'await body?.cancel().catch(() => void 0);'],
    [
      'a reason that belongs to the statement before',
      '// Aufräumen.\nstop();\nrun().catch(() => {});',
    ],
    ['a remark at the end of the line before', 'stop(); // Aufräumen.\nrun().catch(() => {});'],
    [
      'void as the value of a function',
      'export const onClick = () => void save().catch(() => undefined);',
    ],
    ['a handler that only returns', 'run().catch(() => { return; });'],
    ['undefined before a finally', 'run().catch(() => undefined).finally(close);'],
  ])('is reported: %s', async (_label, text) => {
    expect(await findings(text)).toEqual(['fluvo/no-swallowed-rejection']);
  });

  it.each(['apps/web-staff/src/probe.tsx', 'tools/x/cli.mjs', 'apps/api/demo/probe.ts'])(
    'is reported in %s',
    async (file) => {
      expect(await findings('run().catch(() => {});', file)).toEqual([
        'fluvo/no-swallowed-rejection',
      ]);
    },
  );

  it.each([
    [
      'its reason above the statement',
      '// Schon beendet: nichts mehr zu tun.\nawait run().catch(() => undefined);',
    ],
    [
      'its reason above an exported function',
      '// Schon beendet: nichts mehr zu tun.\nexport const close = () => handle.close().catch(() => {});',
    ],
    [
      'its reason inside the handler',
      'run().catch(() => {\n  // Schon beendet: nichts mehr zu tun.\n});',
    ],
    ['a handler that does something', 'run().catch((error) => { report(error); });'],
    ['a handler passed by name', 'run().catch(report);'],
    ['a stand-in value that is read', 'const answer = await run().catch(() => undefined);'],
    ['a stand-in value that is returned', 'export const ask = () => run().catch(() => null);'],
    ['a value that is not a function', 'const schema = z.string().catch(undefined);'],
    ['a then with one handler', 'run().then(() => {});'],
  ])('is not %s', async (_label, text) => {
    expect(await findings(text)).toEqual([]);
  });

  it('is left alone in tests, where cleaning up may fail quietly', async () => {
    expect(await findings('await client.end().catch(() => {});', TEST)).toEqual([]);
  });
});

describe('money with decimals', () => {
  it.each([
    ['multiplied', 'export const gross = net_cents * 1.19;'],
    ['multiplied from the left', 'export const tax = 0.07 * row.priceCents;'],
    ['divided', 'export const net = totalCents / 1.19;'],
    ['rounded afterwards', 'export const gross = Math.round((lineCents + feeCents) * 1.07);'],
    ['in place', 'totalCents *= 1.19;'],
    ['as a value', 'export const item = { price_cents: 9.5 };'],
    ['as a constant', 'export const FEE_CENTS = 249.99;'],
    ['as a new value', 'feeCents = 2.5;'],
    ['by its German name', 'export const brutto = preis * 1.19;'],
    ['by a rate written as a sum', 'export const gross = net_cents * (1 + 0.19);'],
    ['by a rate written as a fraction', 'export const tax = net_cents * (19 / 100);'],
    ['by a negative rate', 'export const discount = net_cents * -0.1;'],
    ['added', 'export const sum = feeCents + 0.5;'],
    ['as a negative value', 'export const item = { price_cents: -9.5 };'],
    ['behind a type', 'export const item = { price_cents: 9.5 as Cents };'],
    ['as a default', 'export const add = (feeCents = 2.5) => feeCents;'],
    ['as a class field', 'export class Fee { feeCents = 2.5; }'],
  ])('is reported: %s', async (_label, text) => {
    expect(await findings(text)).toEqual(['fluvo/no-decimal-money']);
  });

  it.each([
    ['whole numbers', 'export const sum = unit_price_cents * quantity + 250;'],
    ['the display of an amount', 'export const text = (cents / 100).toFixed(2);'],
    ['a whole number written with a point', 'export const doubled = cents * 2.0;'],
    ['other decimals', 'export const fade = seconds * 0.5;'],
    ['a percentage', 'export const recent = percent * 1.5;'],
    ['a name that only runs into the word', 'export const wait = recentSeconds * 1.5;'],
    ['a whole number written as a fraction', 'export const doubled = cents * (200 / 100);'],
  ])('is not %s', async (_label, text) => {
    expect(await findings(text)).toEqual([]);
  });

  it('is left alone in tests, which show that such a value is refused', async () => {
    expect(await findings('expect(read({ price_cents: 9.5 })).toBe(false);', TEST)).toEqual([]);
  });
});
