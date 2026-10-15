import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';

// Wendet die Regeln aus `.dependency-cruiser.cjs` auf eine Gegenprobe-Fixture an, damit ein Test
// belegen kann, dass eine Regel wirklich greift. Bewusst nicht Teil von `@fluvo/db/testing`: nur die
// Regel-Tests brauchen dependency-cruiser.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../../.dependency-cruiser.cjs', import.meta.url));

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

export async function violationNamesFor(target: string): Promise<readonly string[]> {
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
