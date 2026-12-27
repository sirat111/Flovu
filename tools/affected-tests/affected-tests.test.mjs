import { describe, expect, it } from 'vitest';
import {
  batchesOf,
  dbTestsFor,
  isSwitchedOff,
  judge,
  nearTests,
  readAsText,
  runAffected,
  sourcesOf,
  toolTestsFor,
} from './affected-tests.mjs';

const there = (...paths) => paths.map((path) => ({ path, exists: true }));

describe('sourcesOf', () => {
  it('nimmt nur vorhandenen Code: Eine package.json zöge sonst alle Tests herein', () => {
    const changed = [
      ...there(
        'packages/core/src/a.ts',
        'packages/core/package.json',
        'docs/a.md',
        'pnpm-lock.yaml',
      ),
      { path: 'packages/core/src/gone.ts', exists: false },
    ];
    expect(sourcesOf(changed)).toEqual(['packages/core/src/a.ts']);
  });

  it('lässt die Einstellungen des Testläufers weg, die ebenfalls alles starten', () => {
    expect(sourcesOf(there('vitest.config.ts', 'apps/web-staff/vite.config.ts'))).toEqual([]);
  });
});

describe('readAsText', () => {
  it('nennt die Namen der Dateien, die kein Import erreicht: Einstellungen, Abläufe, Doku', () => {
    const changed = there(
      'package.json',
      'packages/core/package.json',
      '.github/workflows/ci.yml',
      '.dependency-cruiser.cjs',
      'vitest.config.ts',
      'packages/core/src/create-order.ts',
      'tools/numbers/cli.mjs',
    );
    expect(readAsText(changed)).toEqual([
      'package.json',
      'ci.yml',
      '.dependency-cruiser.cjs',
      'vitest.config.ts',
    ]);
  });

  it('zählt auch eine gelöschte Datei', () => {
    expect(readAsText([{ path: 'deploy/deploy.sh', exists: false }])).toEqual(['deploy.sh']);
  });
});

describe('nearTests', () => {
  it('behält abhängige Tests aus den geänderten Paketen und lässt die übrigen GitHub', () => {
    const affected = [
      'packages/modules/voice/test/speech.test.ts',
      'packages/modules/printing/test/bon.test.ts',
      'apps/api/test/voice.test.ts',
      'packages/core/test/order.test.ts',
    ];
    expect(nearTests(['packages/modules/voice/src/speech/format.ts'], affected)).toEqual([
      'packages/modules/voice/test/speech.test.ts',
    ]);
  });

  it('behält jeden geänderten Test, auch außerhalb eines Pakets', () => {
    const own = 'docs/konzept/oberflaechen/design-system/pruefung/contrast.test.mjs';
    expect(nearTests([own], [own, 'tools/numbers/numbers.test.mjs'])).toEqual([own]);
  });
});

describe('toolTestsFor', () => {
  it('nimmt alle Tests eines geänderten Werkzeugs: Viele starten es als eigenes Programm', () => {
    const tests = [
      'tools/quick-check/cli.test.mjs',
      'tools/numbers/numbers.test.mjs',
      '.claude/hooks/test/lib.test.mjs',
    ];
    expect(toolTestsFor(['tools/quick-check/changes.mjs'], tests)).toEqual([tests[0]]);
    expect(toolTestsFor(['.claude/hooks/log-event.mjs'], tests)).toEqual([tests[2]]);
    expect(toolTestsFor(['packages/core/src/a.ts'], tests)).toEqual([]);
  });
});

describe('dbTestsFor', () => {
  const tests = [
    'packages/core/test/create-order.db.test.ts',
    'packages/core/test/create-order-quote.db.test.ts',
    'packages/core/test/create-orders-list.db.test.ts',
    'apps/api/test/orders.db.test.ts',
    'packages/db/test/rls.db.test.ts',
  ];

  it('findet sie am Namen der geänderten Datei, dazu die geänderten selbst', () => {
    const changed = ['packages/core/src/create-order.ts', 'packages/db/test/rls.db.test.ts'];
    expect(dbTestsFor(changed, tests)).toEqual([
      'packages/core/test/create-order.db.test.ts',
      'packages/core/test/create-order-quote.db.test.ts',
      'packages/db/test/rls.db.test.ts',
    ]);
  });

  it('ordnet Oberflächen, Werkzeuge und Sammeldateien nicht zu', () => {
    const changed = [
      'apps/web-staff/src/orders.ts',
      'tools/x/orders.mjs',
      'packages/core/src/index.ts',
    ];
    expect(dbTestsFor(changed, tests)).toEqual([]);
  });
});

describe('batchesOf', () => {
  it('teilt eine Liste, die zu lang für eine Befehlszeile unter Windows ist, ohne etwas zu verlieren', () => {
    const files = Array.from({ length: 200 }, (_, i) => `${'x'.repeat(50)}${i}.db.test.ts`);
    const batches = batchesOf(files);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat()).toEqual(files);
    for (const batch of batches) expect(batch.join(' ').length).toBeLessThan(7000);
  });

  it('lässt eine kurze Liste ganz', () => {
    expect(batchesOf(['a.db.test.ts', 'b.db.test.ts'])).toEqual([['a.db.test.ts', 'b.db.test.ts']]);
  });
});

describe('isSwitchedOff', () => {
  it('erkennt eine ganz abgeschaltete Testdatei: Sie prüft nichts und deckt nichts ab', () => {
    expect(
      isSwitchedOff("import x from 'x';\ndescribe.skip('Kasse', () => {\n  it('a');\n});\n"),
    ).toBe(true);
  });

  it.each([
    "describe('a', () => {\n  describe.skip('b', () => {});\n});\n",
    "describe.skip('a', () => {});\ndescribe('b', () => {});\n",
    "describe.skip('a', () => {});\ndescribe.each([1])('b', () => {});\n",
    "describe.skip('a', () => {});\nit('b', () => {});\n",
  ])('zählt eine Datei mit, in der noch etwas läuft', (text) => {
    expect(isSwitchedOff(text)).toBe(false);
  });
});

describe('judge', () => {
  const files = ['a.test.ts', 'b.test.ts'];
  const states = (a, b) => new Map([['a.test.ts', a], ...(b ? [['b.test.ts', b]] : [])]);

  it('ist grün, wenn jede gewählte Datei bestanden hat oder übersprungen ist', () => {
    expect(judge(files, states('passed', 'passed'))).toEqual({
      green: true,
      skipped: 0,
      missing: [],
    });
    expect(judge(files, states('passed', 'skipped'))).toEqual({
      green: true,
      skipped: 1,
      missing: [],
    });
  });

  it('ist rot bei einem gescheiterten Test, auch in einer nicht gewählten Datei', () => {
    expect(judge(files, states('passed', 'failed')).green).toBe(false);
    expect(judge(files, states('passed', 'passed').set('c.test.ts', 'failed')).green).toBe(false);
  });

  it.each([undefined, 'pending', 'queued'])('ist rot und nennt die Datei bei Stand %s', (state) => {
    expect(judge(files, states('passed', state))).toEqual({
      green: false,
      skipped: 0,
      missing: ['b.test.ts'],
    });
  });
});

describe('runAffected', () => {
  const setup = (over = {}) => {
    const lines = [];
    const calls = [];
    const deps = {
      changed: there('packages/core/src/create-order.ts'),
      dbTests: ['packages/core/test/create-order.db.test.ts'],
      toolTests: ['tools/numbers/numbers.test.mjs', 'tools/quick-check/cli.test.mjs'],
      testsNaming: () => [],
      withoutDatabase: async (sources, choose) => {
        const chosen = choose(['packages/core/test/a.test.ts', 'apps/api/test/b.test.ts']);
        calls.push(['ohne', sources, chosen]);
        return { green: true, chosen: chosen.length, skipped: 0, left: 1 };
      },
      withDatabase: async (files) => {
        calls.push(['mit', files]);
        return true;
      },
      say: (line) => lines.push(line),
      ...over,
    };
    return { calls, lines, run: () => runAffected(deps) };
  };

  it('fährt beide Teile und sagt, was GitHub noch prüft', async () => {
    const { calls, lines, run } = setup();
    expect(await run()).toBe(true);
    expect(calls).toEqual([
      ['ohne', ['packages/core/src/create-order.ts'], ['packages/core/test/a.test.ts']],
      ['mit', ['packages/core/test/create-order.db.test.ts']],
    ]);
    expect(lines.at(-1)).toContain('grün: 1 Testdatei ohne, 1 mit Datenbank');
    expect(lines.join('\n')).toContain('1 Testdatei aus anderen Paketen');
    expect(lines.join('\n')).toContain('GitHub');
  });

  it('zählt einen Werkzeug-Test nicht doppelt, der auch über Importe abhängt', async () => {
    const own = 'tools/quick-check/cli.test.mjs';
    const { calls, lines, run } = setup({
      changed: there('tools/quick-check/changes.mjs'),
      withoutDatabase: async (sources, choose) => {
        const chosen = choose([own, 'tools/numbers/numbers.test.mjs']);
        calls.push(chosen);
        return { green: true, chosen: chosen.length, skipped: 0, left: 1 };
      },
    });
    expect(await run()).toBe(true);
    expect(calls).toEqual([[own]]);
    expect(lines.join('\n')).toContain('1 Testdatei aus anderen Paketen');
  });

  it('fährt den zweiten Teil auch, wenn der erste rot ist, und meldet rot', async () => {
    const { calls, lines, run } = setup({
      withoutDatabase: async () => ({ green: false, chosen: 3, skipped: 0, left: 0 }),
    });
    expect(await run()).toBe(false);
    expect(calls).toEqual([['mit', ['packages/core/test/create-order.db.test.ts']]]);
    expect(lines.at(-1)).toContain('rot: Tests ohne Datenbank');
  });

  it('meldet rote Datenbank-Tests', async () => {
    const { lines, run } = setup({ withDatabase: async () => false });
    expect(await run()).toBe(false);
    expect(lines.at(-1)).toContain('rot: Tests mit Datenbank');
  });

  it.each([
    'packages/db/migrations/0099_new.sql',
    'docker/postgres/init/01-roles.sh',
    'packages/core/src/order-transitions.ts',
    'apps/api/src/routes/auth.ts',
    'packages/modules/voice/src/speech/format.ts',
    'packages/db/test/helpers/seed.ts',
    'packages/db/test/global-setup.db.ts',
    'apps/api/ops/run-onboard.ts',
    'apps/api/seed/menu.ts',
  ])('nennt %s, wenn kein Datenbank-Test dazugehört', async (path) => {
    const { lines, run } = setup({ changed: there(path), dbTests: [] });
    expect(await run()).toBe(true);
    const warning = lines.find((line) => line.startsWith('Kein Datenbank-Test zugeordnet'));
    expect(warning).toContain(path);
    expect(warning).toContain('pnpm check:throwaway test:db');
  });

  it.each([
    'apps/web-staff/src/orders.ts',
    'packages/schemas/src/order.ts',
    'tools/numbers/cli.mjs',
    'docs/a.md',
  ])('verlangt für %s keinen Datenbank-Test', async (path) => {
    const { lines, run } = setup({ changed: there(path), dbTests: [] });
    await run();
    expect(lines.join('\n')).not.toContain('Kein Datenbank-Test zugeordnet');
  });

  it('warnt je Datei: Der Test der einen deckt die andere nicht ab', async () => {
    const { lines, run } = setup({
      changed: there('packages/core/src/sign-in.ts', 'packages/db/migrations/0099_new.sql'),
      dbTests: ['packages/core/test/sign-in.db.test.ts'],
    });
    expect(await run()).toBe(true);
    const warning = lines.find((line) => line.startsWith('Kein Datenbank-Test zugeordnet'));
    expect(warning).toContain('0099_new.sql');
    expect(warning).not.toContain('sign-in');
  });

  it('nennt jede Datei ohne Datenbank-Test, die Migrationen zuerst', async () => {
    const paths = Array.from({ length: 9 }, (_, i) => `apps/api/src/part-${i}.ts`);
    const migration = 'packages/db/migrations/0099_new.sql';
    const { lines, run } = setup({
      changed: there(...paths, 'packages/db/migrations/meta/_journal.json', migration),
      dbTests: [],
    });
    await run();
    const warning = lines.find((line) => line.startsWith('Kein Datenbank-Test zugeordnet'));
    expect(warning?.match(/(?:apps|packages)\/\S+/g)).toEqual([migration, ...paths]);
  });

  it('nennt die übrigen Datenbank-Tests immer als nicht gelaufen', async () => {
    const { lines, run } = setup();
    await run();
    expect(lines.join('\n')).toMatch(/Nicht gelaufen:[^\n]*übrigen Datenbank-Tests/);
  });

  it('nennt übersprungene Testdateien', async () => {
    const { lines, run } = setup({
      withoutDatabase: async () => ({ green: true, chosen: 3, skipped: 2, left: 0 }),
    });
    await run();
    expect(lines.join('\n')).toMatch(/Nicht gelaufen: 2 Testdateien übersprungen/);
  });

  it.each([
    ['packages/core/src/sign-in.ts', ['mit', ['packages/core/test/sign-in.db.test.ts']]],
    ['tools/numbers/reserve.mjs', ['ohne', [], ['tools/numbers/numbers.test.mjs']]],
  ])('fährt die Tests zu gelöschtem Code: %s', async (path, call) => {
    const { calls, run } = setup({
      changed: [{ path, exists: false }],
      dbTests: ['packages/core/test/sign-in.db.test.ts'],
    });
    expect(await run()).toBe(true);
    expect(calls).toContainEqual(call);
  });

  it('nennt es nicht grün, wenn kein einziger Test lief', async () => {
    const { lines, run } = setup({
      changed: [{ path: 'packages/core/src/order-history.ts', exists: false }],
      dbTests: [],
      withoutDatabase: async () => ({ green: true, chosen: 0, skipped: 0, left: 0 }),
    });
    expect(await run()).toBe(true);
    expect(lines.at(-1)).toMatch(/^Kein Test gelaufen/);
    expect(lines.join('\n')).not.toContain('grün');
  });

  it('verspricht Browser-Tests auf GitHub nur bei geänderter Oberfläche', async () => {
    const { lines, run } = setup();
    await run();
    expect(lines.join('\n')).toMatch(/Browser-Tests[^.]*nur bei geänderter Oberfläche/);
  });

  it('nimmt Tests mit, die eine geänderte Einstellung als Text lesen, auch mit Datenbank', async () => {
    const asked = [];
    const { calls, run } = setup({
      changed: there('package.json'),
      testsNaming: (names) => {
        asked.push(...names);
        return ['tools/legacy-env/legacy-env.test.mjs', 'apps/api/test/scripts.db.test.ts'];
      },
      withoutDatabase: async (sources, choose) => {
        calls.push([sources, choose([])]);
        return { green: true, chosen: 1, skipped: 0, left: 0 };
      },
    });
    expect(await run()).toBe(true);
    expect(asked).toEqual(['package.json']);
    expect(calls).toEqual([
      [[], ['tools/legacy-env/legacy-env.test.mjs']],
      ['mit', ['apps/api/test/scripts.db.test.ts']],
    ]);
  });

  it.each([
    'vitest.config.ts',
    'packages/core/package.json',
    'pnpm-lock.yaml',
    'tsconfig.base.json',
  ])('sagt bei %s, dass alle übrigen Tests betroffen sein können', async (path) => {
    const { lines, run } = setup({
      changed: there(path),
      testsNaming: () => ['tools/legacy-env/legacy-env.test.mjs'],
    });
    await run();
    expect(lines.join('\n')).toMatch(/Nicht gelaufen:[^\n]*alle übrigen Tests/);
  });

  it('behauptet bei einer Datei ohne Zuordnung nicht, es brauche keine Tests', async () => {
    const { calls, lines, run } = setup({ changed: there('apps/web-staff/src/owner/hours.css') });
    expect(await run()).toBe(true);
    expect(calls).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/^Kein Test gelaufen/)]);
  });

  it('startet bei reiner Doku nichts', async () => {
    const { calls, lines, run } = setup({ changed: there('docs/a.md') });
    expect(await run()).toBe(true);
    expect(calls).toEqual([]);
    expect(lines).toHaveLength(1);
  });
});
