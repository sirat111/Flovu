import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brokenRules } from './throwaway-import-graph.js';

// Regel 10: Ein Anbieter steckt hinter seinem Adapter. Jedes Paket hat deshalb eine Liste der Fremdpakete, die es
// laden darf; ein neues fällt auf, auch wenn es schon installiert ist.

const uses = (name: string): string => `import thing from '${name}';\nexport const used = thing;\n`;

describe('external packages per workspace package', () => {
  it.each([
    ['stripe', 'packages/core/src/pay.ts', 'external-packages-core'],
    ['retell-sdk', 'packages/modules/voice/src/check-port.ts', 'external-packages-modules'],
    ['stripe', 'apps/api/src/routes/pay.ts', 'external-packages-api'],
    ['stripe', 'apps/api/ops/pay.ts', 'external-packages-api'],
    ['fastify', 'packages/schemas/src/order.ts', 'external-packages-schemas'],
    ['@mollie/api-client', 'packages/db/src/pay.ts', 'external-packages-db'],
    ['stripe', 'apps/backup/src/main.ts', 'external-packages-backup'],
    ['stripe', 'apps/web-staff/src/pay.tsx', 'external-packages-web'],
    ['stripe', 'tools/voice-bench/src/cli.ts', 'external-packages-tools'],
    ['stripe', 'apps/site/src/pay.ts', 'external-packages-site'],
    ['stripe', 'apps/kiosk/src/pay.ts', 'external-packages-unlisted-place'],
  ])('reports %s in %s', async (name, file, rule) => {
    const files = { [file]: uses(name) };
    expect(await brokenRules({ files, installed: [{ name }] })).toEqual([`${rule}: ${file}`]);
  });

  it('reports a package that is not installed', async () => {
    const file = 'apps/api/src/routes/pay.ts';
    expect(await brokenRules({ files: { [file]: uses('stripe') } })).toEqual([
      `external-packages-api: ${file}`,
    ]);
  });

  it('reports a package kept in the folder of the workspace package itself', async () => {
    const file = 'packages/core/src/pay.ts';
    const files = {
      [file]: uses('stripe'),
      'packages/core/node_modules/stripe/package.json': '{ "name": "stripe", "main": "index.js" }',
      'packages/core/node_modules/stripe/index.js': 'module.exports = {};\n',
    };
    expect(await brokenRules({ files })).toEqual([`external-packages-core: ${file}`]);
  });

  it('reports a type-only import, because the shape of the vendor leaks with it', async () => {
    const file = 'packages/core/src/pay.ts';
    const files = { [file]: "import type { Charge } from 'stripe';\nexport type C = Charge;\n" };
    expect(await brokenRules({ files, installed: [{ name: 'stripe' }] })).toEqual([
      `external-packages-core: ${file}`,
    ]);
  });

  it('reports a vendor package in a test too', async () => {
    const file = 'packages/core/test/pay.test.ts';
    expect(
      await brokenRules({ files: { [file]: uses('stripe') }, installed: [{ name: 'stripe' }] }),
    ).toEqual([`external-packages-tests: ${file}`]);
  });

  it('takes only a file next to package.json for a build setting', async () => {
    const files = {
      'apps/api/src/server.config.ts': uses('vite'),
      'apps/web-staff/vite.config.ts': uses('vite'),
    };
    expect(await brokenRules({ files, installed: [{ name: 'vite' }] })).toEqual([
      'external-packages-api: apps/api/src/server.config.ts',
    ]);
  });

  it('does not take a longer name for an allowed one', async () => {
    const file = 'packages/schemas/src/order.ts';
    expect(
      await brokenRules({
        files: { [file]: uses('zod-extra') },
        installed: [{ name: 'zod-extra' }],
      }),
    ).toEqual([`external-packages-schemas: ${file}`]);
  });

  it('allows what each place needs today', async () => {
    const files = {
      'packages/schemas/src/order.ts': uses('zod'),
      'packages/db/src/pool.ts': uses('drizzle-orm'),
      'apps/api/src/routes/orders.ts': uses('fastify'),
      'apps/web-staff/src/App.tsx': uses('react'),
      'packages/core/src/ids.ts':
        "import { randomUUID } from 'node:crypto';\nexport { randomUUID };\n",
      'packages/core/test/ids.test.ts': uses('vitest'),
    };
    const installed = ['zod', 'drizzle-orm', 'fastify', 'react', 'vitest'].map((name) => ({
      name,
    }));
    expect(await brokenRules({ files, installed })).toEqual([]);
  });
});

describe('pnpm depcruise', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'),
  );
  // `JSON.parse` liefert `unknown`; fehlt der Eintrag, scheitern die Tests unten an ihren Mustern.
  const { depcruise } = (manifest as { scripts: { depcruise: string } }).scripts;
  const excluded = new RegExp(/--exclude "([^"]+)"/.exec(depcruise)?.[1] ?? '^$');

  // Sonst wäre ein Fremdpaket, dessen Einstieg unter `dist/` liegt, für jede Regel unsichtbar.
  it.each([
    'node_modules/.pnpm/x@1.0.0/node_modules/x/dist/index.js',
    'packages/core/node_modules/x/dist/index.js',
  ])('looks at an external package whose entry lies in a dist folder: %s', (path) => {
    expect(excluded.test(path)).toBe(false);
  });

  it('leaves out our own build output and the fixtures', () => {
    expect(excluded.test('apps/web-staff/dist/assets/index.js')).toBe(true);
    expect(excluded.test('packages/modules/__fixtures__/alpha/index.ts')).toBe(true);
  });

  it('covers apps, packages and all tools', () => {
    expect(depcruise).toMatch(/^depcruise apps packages tools --config /);
  });
});
