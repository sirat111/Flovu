import { describe, expect, it } from 'vitest';
import { LOCAL_RULES } from '../../.claude/hooks/lib/high-risk.mjs';
import {
  DB_AREAS,
  dbTestsFor,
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
        return { green: true, chosen: chosen.length, left: 1 };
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
        return { green: true, chosen: chosen.length, left: 1 };
      },
    });
    expect(await run()).toBe(true);
    expect(calls).toEqual([[own]]);
    expect(lines.join('\n')).toContain('1 Testdatei aus anderen Paketen');
  });

  it('fährt den zweiten Teil auch, wenn der erste rot ist, und meldet rot', async () => {
    const { calls, lines, run } = setup({
      withoutDatabase: async () => ({ green: false, chosen: 3, left: 0 }),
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
    ['packages/db/migrations/0099_new.sql', 'Datenbank und Mandantentrennung'],
    ['packages/core/src/day-summary.ts', 'Geld'],
    ['apps/api/src/routes/auth.ts', 'Anmeldung und Rechte'],
    ['packages/modules/voice/src/speech/format.ts', 'Telefon-KI'],
  ])('warnt, wenn zu %s kein Datenbank-Test gehört', async (path, area) => {
    const { lines, run } = setup({ changed: there(path), dbTests: [] });
    expect(await run()).toBe(true);
    expect(lines.join('\n')).toMatch(new RegExp(`${area}[^\\n]*pnpm check:throwaway test:db`));
  });

  it('warnt je Bereich: Ein Test für die Anmeldung deckt die Migration daneben nicht ab', async () => {
    const { lines, run } = setup({
      changed: there('packages/core/src/sign-in.ts', 'packages/db/migrations/0099_new.sql'),
      dbTests: ['packages/core/test/sign-in.db.test.ts'],
    });
    expect(await run()).toBe(true);
    const warning = lines.find((line) => line.startsWith('Kein Datenbank-Test zugeordnet'));
    expect(warning).toContain('Datenbank und Mandantentrennung');
    expect(warning).not.toContain('Anmeldung und Rechte');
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
        return { green: true, chosen: 1, left: 0 };
      },
    });
    expect(await run()).toBe(true);
    expect(asked).toEqual(['package.json']);
    expect(calls).toEqual([
      [[], ['tools/legacy-env/legacy-env.test.mjs']],
      ['mit', ['apps/api/test/scripts.db.test.ts']],
    ]);
  });

  it('startet bei reiner Doku nichts', async () => {
    const { calls, lines, run } = setup({ changed: there('docs/a.md') });
    expect(await run()).toBe(true);
    expect(calls).toEqual([]);
    expect(lines).toHaveLength(1);
  });

  it('nennt nur Bereiche, die es in der Liste der Merge-Regel gibt', () => {
    expect(Object.keys(LOCAL_RULES)).toEqual(expect.arrayContaining(DB_AREAS));
  });
});
