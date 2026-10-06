import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';

// AP-017, Bauschritt B4: der pg-Treiber darf nur innerhalb `packages/db` auftauchen (Regel 10,
// einziger DB-Zugang `withTenant`). Dieser Test wendet die geplante dependency-cruiser-Regel
// `no-direct-pg` auf eine Gegenprobe-Fixture an (`apps/__fixtures__/pg-direct`, importiert `pg`
// direkt ausserhalb `packages/db`). Rot aus dem richtigen Grund, solange `.dependency-cruiser.cjs`
// die Regel `no-direct-pg` noch nicht kennt (Phase 3): dann meldet der Cruise keinen Verstoss
// dieses Namens.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
// Datei ausserhalb `packages/db`, die `pg` direkt importiert → muss `no-direct-pg` verletzen.
const directPgFixture = fileURLToPath(
  new URL('../../../apps/__fixtures__/pg-direct', import.meta.url),
);
// Dasselbe fuer die verwandten Treiber-Pakete → muessen ebenfalls `no-direct-pg` verletzen.
const RELATED_DRIVERS: ReadonlyArray<readonly [string, string]> = [
  ['pg-pool', '../../../apps/__fixtures__/pg-pool-direct'],
  ['pg-native', '../../../apps/__fixtures__/pg-native-direct'],
  ['pg-cursor', '../../../apps/__fixtures__/pg-cursor-direct'],
  ['postgres', '../../../apps/__fixtures__/postgres-direct'],
];
const relatedDriverFixtures: ReadonlyArray<readonly [string, string]> = RELATED_DRIVERS.map(
  ([name, rel]) => [name, fileURLToPath(new URL(rel, import.meta.url))],
);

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

describe('no-direct-pg rule', () => {
  it('flags a file outside packages/db that imports pg directly', async () => {
    const names = await violationNamesFor(directPgFixture);
    expect(names).toContain('no-direct-pg');
  });

  it.each(relatedDriverFixtures)(
    'flags a file outside packages/db that imports %s directly',
    async (_name, fixture) => {
      const names = await violationNamesFor(fixture);
      expect(names).toContain('no-direct-pg');
    },
  );
});
