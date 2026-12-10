import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';

// Importgrenze der Betreiber-App (Regel 2 sinngemäß, ADR 0020, ADR 0071): `apps/web-operator` importiert nur
// @fluvo/schemas, npm-Pakete und eigene Dateien. Sie greift weder in die Tablet-App noch umgekehrt, und sie
// erreicht weder den Kern noch die Datenbank. Die Gegenproben liegen unter __fixtures__; `pnpm depcruise` schließt
// sie aus, hier läuft die echte Konfiguration gezielt über sie.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
const fixture = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

interface Violation {
  readonly rule: { readonly name: string; readonly severity?: string };
}

interface Dependency {
  readonly module: string;
  readonly resolved?: string;
  readonly couldNotResolve?: boolean;
}

interface CruiseOutput {
  readonly summary: {
    readonly violations: readonly Violation[];
    readonly error: number;
  };
  readonly modules: readonly { readonly dependencies: readonly Dependency[] }[];
}

function loadConfig(): IConfiguration {
  // require liefert die dokumentierte Konfigurationsform von dependency-cruiser.
  return require(configPath) as IConfiguration;
}

async function cruiseFixture(target: string): Promise<CruiseOutput> {
  const { options, ...ruleSet } = loadConfig();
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

function dependency(output: CruiseOutput, module: string): Dependency | undefined {
  return output.modules.flatMap((m) => m.dependencies).find((d) => d.module === module);
}

describe('operator app import boundary', () => {
  it('fails the import rules when the operator app imports from the tablet app', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/imports-web-staff'));
    expect(output.summary.violations.map((v) => v.rule.name)).toContain('app-allowed-deps');
    expect(output.summary.error).toBeGreaterThan(0);
  });

  it('fails the import rules when the tablet app imports from the operator app', async () => {
    const output = await cruiseFixture(
      fixture('../../web-staff/__fixtures__/imports-web-operator'),
    );
    // Der Import zielt auf die echte App-Komponente; erst wenn es sie gibt, ist die Gegenprobe echt.
    expect(dependency(output, '../../../web-operator/src/OperatorApp')?.couldNotResolve).not.toBe(
      true,
    );
    expect(output.summary.violations.map((v) => v.rule.name)).toContain('app-allowed-deps');
    expect(output.summary.error).toBeGreaterThan(0);
  });

  it('fails the import rules when the operator app imports @fluvo/core', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/forbidden-core'));
    expect(output.summary.violations.map((v) => v.rule.name)).toContain('app-allowed-deps');
  });

  it('fails the import rules when the operator app imports the operator database access', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/forbidden-db'));
    expect(output.summary.violations.map((v) => v.rule.name)).toContain('app-allowed-deps');
  });

  it('allows the operator app to import @fluvo/schemas and resolves that import', async () => {
    const output = await cruiseFixture(fixture('../__fixtures__/allowed-schemas'));
    expect(output.summary.violations).toHaveLength(0);
    const schemas = dependency(output, '@fluvo/schemas');
    expect(schemas).toBeDefined();
    expect(schemas?.couldNotResolve).not.toBe(true);
    expect(schemas?.resolved).toBeTruthy();
  });
});

describe('schemas entry of the operator app', () => {
  // Der Wurzel-Einstieg von @fluvo/schemas baut alle Schemas des Produkts (Telefon-KI, Einstellungen, Bestellungen).
  // Die Betreiber-App braucht nur die der Betreiber-Sitzung und lädt deshalb nur deren eigenen Einstieg.
  const srcDir = fileURLToPath(new URL('../src', import.meta.url));
  const IMPORT_SOURCE = /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  function appFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return appFiles(full);
      return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
    });
  }

  function importsOf(file: string): string[] {
    return [...readFileSync(file, 'utf8').matchAll(IMPORT_SOURCE)].map((m) => m[1] ?? m[2] ?? '');
  }

  it('never imports the root entry of @fluvo/schemas from its app code', () => {
    const files = appFiles(srcDir);
    expect(files.some((file) => /[\\/]session[\\/]api\.ts$/.test(file))).toBe(true);
    const offenders = files.filter((file) => importsOf(file).includes('@fluvo/schemas'));
    expect(offenders).toEqual([]);
  });

  it('takes the session schemas from their own entry of @fluvo/schemas', () => {
    const imports = appFiles(srcDir).flatMap(importsOf);
    expect(imports).toContain('@fluvo/schemas/operator-session');
  });
});
