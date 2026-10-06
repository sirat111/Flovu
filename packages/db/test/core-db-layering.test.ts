import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';

// Schichtung core → db (ADR 0020): `core` darf `@fluvo/schemas` und `@fluvo/db` importieren; `db`
// importiert NIE aufwaerts (`core`, `modules`, `apps`). Dieser Test wendet die geplante
// dependency-cruiser-Regel `db-allowed-deps` auf eine Gegenprobe-Fixture an
// (`packages/db/__fixtures__/core-import`, die `@fluvo/core` importiert — die verbotene Richtung
// db → core). Rot aus dem richtigen Grund, solange `.dependency-cruiser.cjs` die Regel
// `db-allowed-deps` noch nicht kennt (Phase 3, B5): dann meldet der Cruise keinen Verstoss dieses
// Namens.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
// Datei INNERHALB `packages/db`, die `@fluvo/core` importiert → muss `db-allowed-deps` verletzen.
const dbToCoreFixture = fileURLToPath(new URL('../__fixtures__/core-import', import.meta.url));

interface Violation {
  readonly rule: { readonly name: string };
}
interface CruiseOutput {
  readonly summary: { readonly violations: readonly Violation[] };
}

function loadConfig(): IConfiguration {
  // Konfigurationsform von dependency-cruiser (dokumentiert).
  return require(configPath) as IConfiguration;
}

async function violationNamesFor(target: string): Promise<readonly string[]> {
  const { options, ...ruleSet } = loadConfig();
  const result = await cruise(
    [target],
    { ...options, validate: true, ruleSet },
    options?.enhancedResolveOptions,
  );
  const output = result.output;
  if (typeof output === 'string') {
    throw new Error('unexpected string output from dependency-cruiser');
  }
  return (output as CruiseOutput).summary.violations.map((v) => v.rule.name);
}

describe('core → db layering rule (ADR 0020)', () => {
  it('flags a file inside packages/db that imports @fluvo/core (db-allowed-deps)', async () => {
    const names = await violationNamesFor(dbToCoreFixture);
    expect(names).toContain('db-allowed-deps');
  });
});
