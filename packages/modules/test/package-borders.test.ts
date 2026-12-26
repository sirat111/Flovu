import { describe, expect, it } from 'vitest';
import { brokenRules, loadRules } from './throwaway-import-graph.js';

const imports = (path: string): string => `import * as other from '${path}';\nexport { other };\n`;

describe('a voice provider is reached only through its connection point', () => {
  const RETELL = 'packages/modules/voice/src/providers/retell/index.ts';
  const provider = { [RETELL]: 'export const name = "retell";\n' };

  it.each([
    ['packages/modules/voice/src/check-port.ts', './providers/retell/index.js'],
    ['packages/modules/voice/src/speech/format.ts', '../providers/retell/index.js'],
    ['packages/modules/voice/test/probe.test.ts', '../src/providers/retell/index.js'],
  ])('reports %s', async (file, path) => {
    expect(await brokenRules({ files: { ...provider, [file]: imports(path) } })).toEqual([
      `provider-only-through-connection-point: ${file}`,
    ]);
  });

  it('reports one provider reading from another', async () => {
    const file = 'packages/modules/voice/src/providers/other/index.ts';
    expect(
      await brokenRules({ files: { ...provider, [file]: imports('../retell/index.js') } }),
    ).toEqual([`providers-do-not-know-each-other: ${file}`]);
  });

  it('allows the entry of the module and files of the same provider', async () => {
    const files = {
      ...provider,
      'packages/modules/voice/src/index.ts': imports('./providers/retell/index.js'),
      'packages/modules/voice/src/providers/retell/admin.ts': imports('./index.js'),
    };
    expect(await brokenRules({ files })).toEqual([]);
  });
});

describe('packages/schemas depends on nothing in the repo', () => {
  const CORE = {
    'packages/core/package.json': JSON.stringify({
      name: '@fluvo/core',
      type: 'module',
      exports: { '.': './src/index.ts', './business-date': './src/business-date.ts' },
    }),
    'packages/core/src/index.ts': 'export const core = 1;\n',
    'packages/core/src/business-date.ts': 'export const day = 1;\n',
  };
  const linked = { '@fluvo/core': 'packages/core' };
  const file = 'packages/schemas/src/order.ts';

  it.each(['@fluvo/core', '@fluvo/core/business-date'])('reports %s', async (name) => {
    expect(await brokenRules({ files: { ...CORE, [file]: imports(name) }, linked })).toEqual([
      `schemas-allowed-deps: ${file}`,
    ]);
  });

  it('allows its own files', async () => {
    const files = { [file]: imports('./tax.js'), 'packages/schemas/src/tax.ts': 'export {};\n' };
    expect(await brokenRules({ files })).toEqual([]);
  });
});

describe('tools do not reach into packages by path', () => {
  const NAMES = { 'packages/db/src/names.ts': 'export const a = 1;\n' };

  it.each([
    ['tools/x/cli.mjs', '../../packages/db/src/names.ts'],
    ['tools/x/cli.test.mjs', '../../packages/db/src/names.ts'],
    ['tools/onboard-sheet/src/cli.ts', '../../../packages/db/src/names.js'],
  ])('reports %s', async (file, path) => {
    expect(await brokenRules({ files: { ...NAMES, [file]: imports(path) } })).toContain(
      `tools-no-path-into-packages: ${file}`,
    );
  });

  it('allows a listed tool only its listed target', async () => {
    const tool = 'tools/restore-check/restore-plan.mjs';
    const files = {
      'apps/backup/src/names.ts': 'export const a = 1;\n',
      'apps/backup/src/main.ts': 'export const b = 1;\n',
    };
    const reach = (target: string): Promise<readonly string[]> =>
      brokenRules({ files: { ...files, [tool]: imports(`../../apps/backup/src/${target}.ts`) } });
    expect(await reach('names')).toEqual([]);
    expect(await reach('main')).toEqual([`tools-path-exception-restore-check: ${tool}`]);
  });
});

it('every import rule blocks and does not only warn', () => {
  const rules = loadRules().forbidden ?? [];
  expect(rules.length).toBeGreaterThan(0);
  expect(rules.filter((rule) => rule.severity !== 'error').map((rule) => rule.name)).toEqual([]);
});

describe('test doubles of a module', () => {
  it('are reported in code that runs, and allowed in tests and demos', async () => {
    const double = '../../../packages/modules/voice/src/testing/fake.js';
    const files = {
      'packages/modules/voice/src/testing/fake.ts': 'export const fake = 1;\n',
      'packages/modules/voice/src/testing/index.ts': "export { fake } from './fake.js';\n",
      'packages/modules/voice/src/call.ts': "export { fake } from './testing/fake.js';\n",
      'packages/modules/voice/test/call.test.ts':
        "export { fake } from '../src/testing/fake.js';\n",
      'apps/api/src/server.ts': `export { fake } from '${double}';\n`,
    };
    expect(await brokenRules({ files })).toEqual([
      'no-relative-import-into-other-package: apps/api/src/server.ts',
      'no-test-doubles-in-src: apps/api/src/server.ts',
      'no-test-doubles-in-src: packages/modules/voice/src/call.ts',
    ]);
  });

  it('may not load helpers from a test folder themselves', async () => {
    const files = {
      'packages/modules/voice/src/testing/fake.ts': "export { seed } from '../../test/seed.js';\n",
      'packages/modules/voice/test/seed.ts': 'export const seed = 1;\n',
    };
    expect(await brokenRules({ files })).toEqual([
      'no-testing-helpers-in-src: packages/modules/voice/src/testing/fake.ts',
    ]);
  });
});
