import { describe, expect, it } from 'vitest';
import {
  BEGIN,
  END,
  applyGenerated,
  checkDoc,
  collectBlocks,
  renderGenerated,
  ruleNames,
} from './architecture-doc.mjs';

// Ein kleines Repo im Speicher: Schlüssel sind Dateipfade, Ordner ergeben sich daraus.
function memoryFs(files) {
  const paths = Object.keys(files);
  return {
    exists: (path) => paths.some((p) => p === path || p.startsWith(`${path}/`)),
    readText: (path) => files[path],
    listDirs: (dir) => [
      ...new Set(
        paths
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => p.slice(dir.length + 1).split('/'))
          .filter((rest) => rest.length > 1)
          .map((rest) => rest[0]),
      ),
    ],
  };
}

const pkg = (name, deps = []) =>
  JSON.stringify({ name, dependencies: Object.fromEntries(deps.map((d) => [d, 'workspace:*'])) });

const repo = () => ({
  'apps/api/package.json': pkg('@x/api', ['@x/core', 'fastify']),
  'apps/api/src/routes/orders.ts': 'export const orderRoutes = 1;',
  'apps/api/src/server.ts': '',
  'packages/core/package.json': pkg('@x/core'),
  'packages/core/src/create-order.ts': 'export function createOrder() {}',
  'packages/modules/printing/package.json': pkg('@x/printing', ['@x/core']),
  'packages/modules/README.md': 'kein Baustein',
});

const row = (path) => `| \`${path}\` | Zweck |`;
const docFor = (generated, rows, extra = '') =>
  `# Ist\n\n${generated}\n\n${rows.map(row).join('\n')}\n${extra}`;
const ALL = ['apps/api', 'packages/core', 'packages/modules/printing'];

describe('collectBlocks', () => {
  it('finds every folder with a package.json and resolves workspace dependencies to paths', () => {
    expect(collectBlocks(memoryFs(repo()))).toEqual([
      { path: 'apps/api', name: '@x/api', dependsOn: ['packages/core'], folders: ['routes'] },
      { path: 'packages/core', name: '@x/core', dependsOn: [], folders: [] },
      {
        path: 'packages/modules/printing',
        name: '@x/printing',
        dependsOn: ['packages/core'],
        folders: [],
      },
    ]);
  });
});

describe('renderGenerated', () => {
  it('lists each rule on its own line and names packages that are no building block', () => {
    const fs = memoryFs({
      ...repo(),
      'apps/api/package.json': pkg('@x/api', ['@x/core', '@x/tool']),
      'tools/sheet/package.json': pkg('@x/tool'),
    });
    const text = renderGenerated(collectBlocks(fs), ['no-circular', 'no-direct-pg']);
    expect(text).toContain('\n- `no-circular`\n- `no-direct-pg`\n');
    expect(text).toContain('Kein Baustein, aber zur Laufzeit eingebunden: `tools/sheet`.');
  });
});

describe('ruleNames', () => {
  it('reads the rule names from the dependency-cruiser config', () => {
    expect(ruleNames("{\n  name: 'no-circular',\n},\n{\n      name: 'no-direct-pg',")).toEqual([
      'no-circular',
      'no-direct-pg',
    ]);
  });
});

describe('applyGenerated', () => {
  it('replaces only the generated section', () => {
    const doc = `vorher\n${BEGIN}\nalt\n${END}\nnachher`;
    expect(applyGenerated(doc, `${BEGIN}\nneu\n${END}`)).toBe(
      `vorher\n${BEGIN}\nneu\n${END}\nnachher`,
    );
  });

  it('refuses a document without markers', () => {
    expect(applyGenerated('ohne Marken', 'neu')).toBeUndefined();
  });
});

describe('checkDoc', () => {
  const fs = memoryFs(repo());
  const blocks = collectBlocks(fs);
  const generated = renderGenerated(blocks, ['no-circular']);

  it('accepts a document whose generated section and descriptions match the repo', () => {
    expect(checkDoc(docFor(generated, ALL), blocks, generated, fs)).toEqual([]);
  });

  it('accepts Windows line endings', () => {
    expect(checkDoc(docFor(generated, ALL).replace(/\n/g, '\r\n'), blocks, generated, fs)).toEqual(
      [],
    );
  });

  it('reports a stale generated section, e.g. after a new building block', () => {
    const grown = memoryFs({ ...repo(), 'packages/db/package.json': pkg('@x/db') });
    const grownBlocks = collectBlocks(grown);
    const problems = checkDoc(
      docFor(generated, ALL),
      grownBlocks,
      renderGenerated(grownBlocks, []),
      grown,
    );
    expect(problems).toContain('Baustein ohne Beschreibung: packages/db');
    expect(problems.some((p) => p.includes('pnpm gen:architektur'))).toBe(true);
  });

  it('reports a description for a building block that no longer exists', () => {
    expect(checkDoc(docFor(generated, [...ALL, 'apps/site']), blocks, generated, fs)).toEqual([
      'Beschreibung für einen Baustein, den es nicht gibt: apps/site',
    ]);
  });

  it('reports a reference to a missing path and to a missing symbol', () => {
    const extra =
      '1. `apps/api/src/routes/gone.ts`\n2. `packages/core/src/create-order.ts:createOrders` `packages/core/src/create-order.ts:create`';
    expect(checkDoc(docFor(generated, ALL, extra), blocks, generated, fs)).toEqual([
      'Verweis auf einen Pfad, den es nicht gibt: apps/api/src/routes/gone.ts',
      'packages/core/src/create-order.ts enthält createOrders nicht mehr.',
      'packages/core/src/create-order.ts enthält create nicht mehr.',
    ]);
  });

  it('accepts a reference to an existing file and symbol', () => {
    const extra = '1. `packages/core/src/create-order.ts:createOrder` in `apps/api/src/routes`';
    expect(checkDoc(docFor(generated, ALL, extra), blocks, generated, fs)).toEqual([]);
  });

  it('reports a reference it cannot check instead of skipping it silently', () => {
    const extra =
      '1. `packages/core/src/create-order.ts:createOrder()` und `apps/api/src/routes#orders`';
    expect(checkDoc(docFor(generated, ALL, extra), blocks, generated, fs)).toEqual([
      'Verweis nicht prüfbar, erwartet `pfad` oder `pfad:Symbol`: packages/core/src/create-order.ts:createOrder()',
      'Verweis nicht prüfbar, erwartet `pfad` oder `pfad:Symbol`: apps/api/src/routes#orders',
    ]);
  });

  it('leaves glob patterns and text outside the repo roots alone', () => {
    const extra = '`apps/api/src/routes/*.ts` und `POST /api/orders` und `tx.execute<…>`';
    expect(checkDoc(docFor(generated, ALL, extra), blocks, generated, fs)).toEqual([]);
  });

  it('accepts a symbol containing a dollar sign as a whole word', () => {
    const withDollar = memoryFs({
      ...repo(),
      'packages/core/src/money.ts': 'export const $cents = 1;',
    });
    const extra = '`packages/core/src/money.ts:$cents`';
    expect(checkDoc(docFor(generated, ALL, extra), blocks, generated, withDollar)).toEqual([]);
  });

  it('reports a missing document and missing markers', () => {
    expect(checkDoc(undefined, blocks, generated, fs)).toHaveLength(1);
    expect(checkDoc('ohne Marken', blocks, generated, fs)).toHaveLength(1);
  });
});
