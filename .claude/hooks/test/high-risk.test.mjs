import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LOCAL_RULES, combineRules, highRiskReasons } from '../lib/high-risk.mjs';

const file = (path, extra = {}) => ({
  path,
  previous: null,
  status: 'modified',
  changes: 2,
  patch: null,
  ...extra,
});
const testFile = (patch, extra = {}) =>
  file('packages/core/test/price.test.ts', { patch, ...extra });
const reasons = (files, options = {}) =>
  highRiskReasons({ files, rules: LOCAL_RULES, changedManifests: [], ...options }).map(
    (r) => r.reason,
  );

describe('Pfade der Stufe „hoch“', () => {
  it.each([
    ['.github/workflows/ci.yml', 'Prüfregeln'],
    ['tools/merge-gate/cli.mjs', 'Prüfregeln'],
    ['tools/lint-limits/frozen-limits.mjs', 'Prüfregeln'],
    ['tools/doc-budget/doc-budget.mjs', 'Prüfregeln'],
    ['tools/numbers/numbers.mjs', 'Prüfregeln'],
    ['tools/work-packages/work-packages.mjs', 'Prüfregeln'],
    ['.claude/hooks/pre-bash-guard.mjs', 'Prüfregeln'],
    ['.claude/hooks/lib/high-risk-paths.json', 'Prüfregeln'],
    ['.claude/settings.json', 'Prüfregeln'],
    ['.claude/rules/testing.md', 'Prüfregeln'],
    ['vitest.config.ts', 'Prüfregeln'],
    ['pnpm-workspace.yaml', 'Prüfregeln'],
    ['docs/briefing.md', 'Prüfregeln'],
    ['.claude/skills/fluvo-testlauf/SKILL.md', 'Prüfregeln'],
    ['.claude/skills/fluvo-multi-tenant/SKILL.md', 'Prüfregeln'],
    ['packages/db/test/helpers/tenants.ts', 'Prüfregeln'],
    ['packages/db/test/global-setup.db.ts', 'Prüfregeln'],
    ['apps/web-staff/test/setup.ts', 'Prüfregeln'],
    ['eslint.config.mjs', 'Prüfregeln'],
    ['tsconfig.base.json', 'Prüfregeln'],
    ['apps/web-staff/tsconfig.json', 'Prüfregeln'],
    ['packages/db/migrations/0099_new.sql', 'Datenbank und Mandantentrennung'],
    ['packages/db/src/pool.ts', 'Datenbank und Mandantentrennung'],
    ['packages/core/src/operator-auth/sessions.ts', 'Anmeldung und Rechte'],
    ['packages/core/src/sign-in.ts', 'Anmeldung und Rechte'],
    ['packages/core/src/scrypt-store.ts', 'Anmeldung und Rechte'],
    ['packages/core/src/cancel-right.ts', 'Anmeldung und Rechte'],
    ['packages/core/src/entitlement.ts', 'Anmeldung und Rechte'],
    ['apps/api/src/plugins/auth.ts', 'Anmeldung und Rechte'],
    ['apps/api/src/site-key.ts', 'Anmeldung und Rechte'],
    ['apps/api/src/site-gate.ts', 'Anmeldung und Rechte'],
    ['packages/core/src/order-pricing.ts', 'Geld'],
    ['packages/core/src/close-business-day.ts', 'Geld'],
    ['apps/api/src/operator/areas/contract.ts', 'Geld'],
    ['apps/api/src/routes/settlements.ts', 'Geld'],
    ['packages/core/src/record-collection.ts', 'Geld'],
    ['packages/core/src/website-order.ts', 'Geld'],
    ['packages/schemas/src/website-order.ts', 'Geld'],
    ['packages/core/src/erase-customer-data.ts', 'Personendaten'],
    ['apps/api/src/log-sanitize.ts', 'Personendaten'],
    ['apps/api/src/error-report/index.ts', 'Personendaten'],
    ['packages/modules/voice/src/index.ts', 'Telefon-KI'],
    ['deploy/server/proxy/dynamic/fluvo.yml', 'Auslieferung auf den Server'],
    ['Dockerfile', 'Auslieferung auf den Server'],
  ])('%s gehört zu %s', (path, reason) => {
    expect(
      highRiskReasons({ files: [file(path)], rules: LOCAL_RULES, changedManifests: [] }),
    ).toEqual([{ reason, path }]);
  });

  it.each([
    'docs/arbeitspakete/AP-001-rufumleitung-test.md',
    'docs/.github/x.md',
    'tools/merge-gate-alt/x.mjs',
    'tools/cockpit/server.mjs',
    'apps/web-staff/src/App.tsx',
    'packages/core/src/menu-item-suggestions.ts',
    'packages/core/src/combo-suggestions.ts',
    'packages/core/src/offer-reads.ts',
    'package.json',
    'pnpm-lock.yaml',
  ])('%s gehört nicht dazu', (path) => expect(reasons([file(path)])).toEqual([]));

  it('zählt bei einer Umbenennung auch den alten Ort', () => {
    const moved = file('docs/ci.yml', { status: 'renamed', previous: '.github/workflows/ci.yml' });
    expect(reasons([moved])).toEqual(['Prüfregeln']);
  });

  it('hält an, wenn GitHub die Dateiliste abschneidet', () => {
    const many = Array.from({ length: 3000 }, (_, i) => file(`docs/${i}.md`));
    expect(reasons(many)).toEqual(['Zu viele Dateien']);
    expect(reasons(many.slice(1))).toEqual([]);
  });

  it('enthält keinen Eintrag, der ins Leere zeigt', () => {
    const tracked = execFileSync('git', ['ls-files'], { maxBuffer: 1 << 26 })
      .toString()
      .trim()
      .split('\n');
    const dead = Object.entries(LOCAL_RULES).flatMap(([reason, globs]) =>
      globs.filter(
        (glob) =>
          !tracked.some(
            (path) =>
              highRiskReasons({
                files: [file(path)],
                rules: { [reason]: [glob] },
                changedManifests: [],
              }).length > 0,
          ),
      ),
    );
    expect(dead).toEqual([]);
  });

  it('vereint zwei Listen: Was eine von beiden schützt, bleibt geschützt', () => {
    const rules = combineRules({ Geld: ['a.ts'] }, { Geld: ['b.ts'], Neu: ['c.ts'] });
    expect(
      ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map(
        (path) => highRiskReasons({ files: [file(path)], rules, changedManifests: [] }).length,
      ),
    ).toEqual([1, 1, 1, 0]);
  });
});

describe('geschwächte Prüfung', () => {
  it('meldet geänderte Skripte und neue Pakete in package.json', () => {
    expect(
      reasons([file('package.json')], { changedManifests: ['packages/db/package.json'] }),
    ).toEqual(['Skripte oder neue Pakete']);
  });

  it('meldet eine gelöschte oder zu Nicht-Test umbenannte Testdatei', () => {
    expect(reasons([testFile(null, { status: 'removed' })])).toEqual(['Test gelöscht']);
    const renamed = file('packages/core/test/price.ts', {
      status: 'renamed',
      previous: 'packages/core/test/price.test.ts',
    });
    expect(reasons([renamed])).toEqual(['Test gelöscht']);
  });

  it.each([
    'it.skip(',
    'describe.skip(',
    'test.todo(',
    'it.only(',
    'it.skipIf(slow)(',
    'test.fixme(',
  ])('meldet eine neue Marke %s', (mark) =>
    expect(
      reasons([testFile(`@@ -1 +1 @@\n+  ${mark}'x', () => {});\n+  it('y', () => {});`)]),
    ).toEqual(['Test übersprungen']),
  );

  it.each([
    "it('x', { skip: true }, f);",
    "it('x', { timeout: 5, todo: true }, f);",
    'ctx.skip();',
    'context.skip();',
    '  skip();',
  ])('meldet auch die Form %s', (line) =>
    expect(reasons([testFile(`@@ -0,0 +1,2 @@\n+  ${line}\n+  it('y', f);`)])).toEqual([
      'Test übersprungen',
    ]),
  );

  it('hält Text und fremde Felder nicht für eine Marke', () => {
    const lines = [
      "it('runs read-only: a write is rejected', f);",
      "it('fails: 503', f);",
      'queue.skip(3);',
      'list.map(skipEmpty);',
    ];
    expect(
      reasons([testFile(`@@ -0,0 +1,4 @@\n${lines.map((line) => `+  ${line}`).join('\n')}`)]),
    ).toEqual([]);
  });

  it.each([
    'docs/price.test.ts',
    'packages/core/__fixtures__/price.test.ts',
    'packages/core/dist/price.test.ts',
  ])('meldet einen Test, der nach %s verschoben nicht mehr läuft', (path) => {
    const moved = file(path, {
      status: 'renamed',
      previous: 'packages/core/test/price.test.ts',
      changes: 0,
    });
    expect(reasons([moved])).toEqual(['Test gelöscht']);
  });

  it('meldet, wenn insgesamt weniger geprüft wird', () => {
    const fewer = testFile(
      '@@ -1,2 +1 @@\n-  expect(a).toBe(1);\n-  expect.soft(b).toBe(2);\n+  expect(a).toBe(1);',
    );
    expect(reasons([fewer])).toEqual(['Weniger Erwartungen']);
    const elsewhere = file('packages/core/test/total.test.ts', {
      patch: '@@ -0,0 +1 @@\n+  expect(b).toBe(2);',
    });
    expect(reasons([fewer, elsewhere])).toEqual([]);
    expect(
      reasons([testFile('@@ -1 +1 @@\n-  expect(a).toBe(1);\n+  // expect(a).toBe(1);')]),
    ).toEqual(['Weniger Erwartungen']);
  });

  it.each([
    '/* eslint-disable max-lines */',
    '// eslint-disable-next-line no-empty',
    '// @ts-expect-error',
    '// @ts-nocheck',
    '// fluvo-pii-ok: x',
  ])('meldet %s im Code', (line) => {
    const code = (patch) => file('packages/core/src/menu-reads.ts', { patch });
    expect(reasons([code(`@@ -0,0 +1 @@\n+${line}`)])).toEqual(['Prüfung im Code abgeschaltet']);
    expect(reasons([code(`@@ -1 +1 @@\n-${line}\n+  ${line}`)])).toEqual([]);
  });

  it('meldet keine Marke, die nur verschoben oder entfernt wurde', () => {
    expect(reasons([testFile("@@ -1 +1 @@\n-  it.skip('x', f);\n+    it.skip('x', f);")])).toEqual(
      [],
    );
    expect(reasons([testFile("@@ -1 +1 @@\n-  it.skip('x', f);\n+  it('x', f);")])).toEqual([]);
  });

  it('meldet, wenn insgesamt weniger Testfälle übrig bleiben', () => {
    const fewer = testFile("@@ -1,2 +1 @@\n-  it('a', f);\n-  it('b', f);\n+  it('c', f);");
    expect(reasons([fewer])).toEqual(['Weniger Testfälle']);
    const elsewhere = file('packages/core/test/total.test.ts', {
      patch: "@@ -0,0 +1 @@\n+  test('d', f);",
    });
    expect(reasons([fewer, elsewhere])).toEqual([]);
  });

  it.each([
    [
      "@@ -1 +1 @@\n-  it.each(['a', 'b', 'c'])('%s', f);\n+  it.each(['a'])('%s', f);",
      ['Weniger Testfälle'],
    ],
    ["@@ -1,2 +0,0 @@\n-    ['a', 1],\n-    ['b', 2],", ['Weniger Testfälle']],
    ["@@ -1 +1 @@\n-  it('a', f);\n+  // it('a', f);", ['Weniger Testfälle']],
    [
      "@@ -1,2 +1,4 @@\n-  it('a', f);\n-  it('b', f);\n+  it.each([\n+    'a',\n+    'b',\n+  ])('%s', f);",
      [],
    ],
    ["@@ -1,2 +1 @@\n-  it('a', f);\n-  it('b', f);\n+  it.each(['a', 'b'])('%s', f);", []],
  ])('zählt die Zeilen einer Testtabelle mit (%#)', (patch, expected) => {
    expect(reasons([testFile(patch)])).toEqual(expected);
  });

  it('meldet eine Teständerung, deren Inhalt GitHub nicht mitliefert', () => {
    expect(reasons([testFile(null, { changes: 9000 })])).toEqual(['Test nicht lesbar']);
    expect(
      reasons([
        testFile(null, {
          status: 'renamed',
          previous: 'packages/core/test/old.test.ts',
          changes: 0,
        }),
      ]),
    ).toEqual([]);
  });

  it('hält reine Ergänzungen von Tests nicht auf', () => {
    expect(reasons([testFile("@@ -0,0 +1 @@\n+  it('a', f);", { status: 'added' })])).toEqual([]);
  });
});
