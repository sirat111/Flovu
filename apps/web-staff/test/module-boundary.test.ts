import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';

// Modulgrenze fuer Oberflaechen-Apps (Regel 2 sinngemaess, ADR 0020): `apps/web-staff` und kuenftige
// Oberflaechen-Apps duerfen nur @fluvo/schemas (plus npm/Node-Builtins) importieren — nie @fluvo/core
// oder @fluvo/db (die pg hereinziehen) und kein anderes Repo-Paket. `apps/api` bleibt die Backend-
// Ausnahme. Dieser Test wendet die dependency-cruiser-Regel `app-allowed-deps` auf zwei Fixtures an.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
// forbidden-core importiert @fluvo/core → Verstoss `app-allowed-deps`.
const forbiddenCoreFixture = fileURLToPath(
  new URL('../__fixtures__/forbidden-core', import.meta.url),
);
// allowed-schemas importiert @fluvo/schemas → erlaubt, muss sauber aufloesen.
const allowedSchemasFixture = fileURLToPath(
  new URL('../__fixtures__/allowed-schemas', import.meta.url),
);
// node-in-src importiert node:fs aus src/ → Verstoss `app-src-no-node-builtins` (Browser-Code).
const nodeInSrcFixture = fileURLToPath(new URL('../__fixtures__/node-in-src', import.meta.url));

interface Violation {
  readonly rule: { readonly name: string };
}

interface Dependency {
  readonly module: string;
  readonly resolved?: string;
  readonly couldNotResolve?: boolean;
}

interface Module {
  readonly source: string;
  readonly dependencies: readonly Dependency[];
}

interface CruiseOutput {
  readonly summary: { readonly violations: readonly Violation[] };
  readonly modules: readonly Module[];
}

function loadConfig(): IConfiguration {
  // require liefert unknown-artig; die Form ist die dokumentierte Konfigurationsform von dependency-cruiser.
  return require(configPath) as IConfiguration;
}

async function cruiseFixture(target: string): Promise<CruiseOutput> {
  const { options, ...ruleSet } = loadConfig();
  const result = await cruise(
    [target],
    {
      ...options,
      // Die cruise-API prueft Regeln nur mit validate: true (die CLI setzt das selbst).
      validate: true,
      ruleSet,
    },
    // Auf die im Konfig hinterlegten Resolver-Optionen zurueckfallen.
    options?.enhancedResolveOptions,
  );
  const output = result.output;
  if (typeof output === 'string') {
    throw new Error('unexpected string output from dependency-cruiser');
  }
  // Bekannter Ergebnis-Shape von dependency-cruiser; wir lesen summary.violations und modules.
  return output as CruiseOutput;
}

async function violationNamesFor(target: string): Promise<readonly string[]> {
  const output = await cruiseFixture(target);
  return output.summary.violations.map((v) => v.rule.name);
}

describe('surface app import boundary', () => {
  let configExists = false;
  beforeAll(() => {
    try {
      loadConfig();
      configExists = true;
    } catch {
      configExists = false;
    }
  });

  it('config .dependency-cruiser.cjs exists', () => {
    expect(configExists).toBe(true);
  });

  it('die Regel app-allowed-deps hat die Schwere error (blockiert, warnt nicht nur)', () => {
    // Eine Grenzregel, die nur 'warn'/'info' ist, laesst den Bruch durch (pnpm depcruise bleibt gruen).
    // Die Modulgrenze zum Kern muss hart sein, darum severity: 'error'.
    const config = loadConfig();
    const rule = config.forbidden?.find((r) => r.name === 'app-allowed-deps');
    expect(rule, 'Regel app-allowed-deps fehlt in .dependency-cruiser.cjs').toBeDefined();
    expect(rule?.severity).toBe('error');
  });

  it('flags a Node builtin imported by browser code under src/ (app-src-no-node-builtins)', async () => {
    // Node-Builtins sind in Tests und vite.config.ts erlaubt, im Browser-Code unter src/ aber nicht:
    // dort laeuft nichts von Node, ein solcher Import waere Server-Code im Browser.
    expect(await violationNamesFor(nodeInSrcFixture)).toContain('app-src-no-node-builtins');
  });

  it('die Regel app-src-no-node-builtins hat die Schwere error', () => {
    const rule = loadConfig().forbidden?.find((r) => r.name === 'app-src-no-node-builtins');
    expect(rule, 'Regel app-src-no-node-builtins fehlt in .dependency-cruiser.cjs').toBeDefined();
    expect(rule?.severity).toBe('error');
  });

  it('flags a surface app importing @fluvo/core (app-allowed-deps)', async () => {
    const names = await violationNamesFor(forbiddenCoreFixture);
    expect(names).toContain('app-allowed-deps');
  });

  it('allows a surface app importing @fluvo/schemas and resolves the import', async () => {
    const output = await cruiseFixture(allowedSchemasFixture);
    // Kein einziger Regelverstoss fuer den erlaubten Import.
    expect(output.summary.violations).toHaveLength(0);
    // Der Import ist tatsaechlich aufgeloest — nicht nur regelkonform, sondern real vorhanden.
    const schemasDep = output.modules
      .flatMap((m) => m.dependencies)
      .find((d) => d.module === '@fluvo/schemas');
    expect(schemasDep).toBeDefined();
    expect(schemasDep?.couldNotResolve).not.toBe(true);
    expect(schemasDep?.resolved).toBeTruthy();
  });
});
