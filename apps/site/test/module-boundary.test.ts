import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';
import { astroFilesIn, astroImportViolations, importsOf } from './astro-imports.js';

// Importgrenze der Website (Regel 2 sinngemäß, ADR 0078 Punkt 1): `apps/site` importiert nur @fluvo/schemas,
// npm-Pakete und Node-Builtins — nie den Kern, die Datenbank oder Code aus apps/api. Die Karte kommt per `fetch`. Die
// Gegenproben liegen unter __fixtures__; `pnpm depcruise` schließt sie aus, hier läuft die echte Konfiguration gezielt
// über sie. `.astro`-Dateien liest dependency-cruiser nicht; für sie gilt die eigene Prüfung unten.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
const fixture = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const appRoot = fileURLToPath(new URL('..', import.meta.url));

interface CruiseOutput {
  readonly summary: {
    readonly violations: readonly { readonly rule: { readonly name: string } }[];
    readonly error: number;
  };
  readonly modules: readonly {
    readonly source: string;
    readonly dependencies: readonly {
      readonly module: string;
      readonly resolved?: string;
      readonly couldNotResolve?: boolean;
    }[];
  }[];
}

async function cruiseFixture(target: string): Promise<CruiseOutput> {
  // require liefert die dokumentierte Konfigurationsform von dependency-cruiser.
  const { options, ...ruleSet } = require(configPath) as IConfiguration;
  const result = await cruise(
    [target],
    { ...options, validate: true, ruleSet },
    options?.enhancedResolveOptions,
  );
  if (typeof result.output === 'string') {
    throw new Error('unexpected string output from dependency-cruiser');
  }
  // Bekannter Ergebnis-Shape von dependency-cruiser; gelesen werden summary und modules.
  return result.output as CruiseOutput;
}

const ruleNames = (output: CruiseOutput): string[] =>
  output.summary.violations.map((v) => v.rule.name);

describe('site import boundary', () => {
  it('fails the import rules when the site imports @fluvo/core', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/forbidden-core'));
    expect(ruleNames(output)).toContain('app-allowed-deps');
    expect(output.summary.error).toBeGreaterThan(0);
  });

  it('fails the import rules when the site imports @fluvo/db', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/forbidden-db'));
    expect(ruleNames(output)).toContain('app-allowed-deps');
  });

  it('fails the import rules when the site imports code of apps/api', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/imports-api'));
    const api = output.modules
      .flatMap((m) => m.dependencies)
      .find((d) => d.module === '../../../api/src/proxy');
    // Der Import zielt auf echten Code der API; erst wenn er aufgelöst wird, ist die Gegenprobe echt.
    expect(api?.couldNotResolve).not.toBe(true);
    expect(ruleNames(output)).toContain('app-allowed-deps');
  });

  it('allows the site to import @fluvo/schemas', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/allowed-schemas'));
    expect(output.summary.violations).toHaveLength(0);
  });

  it('does not read .astro files, which is why they get their own check', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/astro-forbidden'));
    expect(output.modules.map((m) => m.source)).toEqual([]);
  });
});

describe('imports in .astro files', () => {
  it('reads static, type and dynamic imports from the frontmatter', () => {
    const text = [
      '---',
      "import A from './a.astro';",
      "import type { B } from '@fluvo/schemas';",
      "import '../styles.css';",
      "const c = await import('@fluvo/db');",
      '---',
      "<p>import x from 'nicht-im-kopf';</p>",
    ].join('\n');
    expect(importsOf(text)).toEqual(['./a.astro', '@fluvo/schemas', '../styles.css', '@fluvo/db']);
  });

  it('reports a forbidden import of @fluvo/db and of apps/api code', () => {
    const files = astroFilesIn(fixture('../__fixtures__/astro-forbidden'));
    const root = fixture('../__fixtures__/astro-forbidden');
    expect(astroImportViolations(files, root).map((v) => v.specifier)).toEqual([
      '@fluvo/db',
      '../../../api/src/proxy',
    ]);
  });

  it('finds no forbidden import in the .astro files of the site and its presences', () => {
    const files = [
      ...astroFilesIn(join(appRoot, 'src')),
      ...astroFilesIn(join(appRoot, 'auftritte')),
    ];
    expect(files.length).toBeGreaterThan(5);
    expect(astroImportViolations(files, appRoot)).toEqual([]);
  });
});
