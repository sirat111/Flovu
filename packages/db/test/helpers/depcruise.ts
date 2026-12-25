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
  readonly from: string;
}
interface CruiseOutput {
  readonly summary: { readonly violations: readonly Violation[] };
}

function loadConfig(): IConfiguration {
  // Konfigurationsform von dependency-cruiser (dokumentiert).
  return require(configPath) as IConfiguration;
}

async function cruiseOnce(target: string): Promise<readonly Violation[]> {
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
  return (output as CruiseOutput).summary.violations;
}

// Je Testdatei ein Durchlauf je Ziel: Mehrere Tests fragen dasselbe Ziel nach verschiedenen Regeln, und ein Durchlauf
// liest mit seinen Abhängigkeiten den halben Kern.
const cruised = new Map<string, Promise<readonly Violation[]>>();

function violations(target: string): Promise<readonly Violation[]> {
  const known = cruised.get(target) ?? cruiseOnce(target);
  cruised.set(target, known);
  return known;
}

export async function violationNamesFor(target: string): Promise<readonly string[]> {
  return (await violations(target)).map((v) => v.rule.name);
}

// Regel und verletzendes Modul (Pfad ab dem Repo-Wurzelordner, mit Schrägstrich): Bei einer Regel über mehrere
// Schritte zeigt erst das Modul, ob der Anfang der Kette gemeldet wird und nicht nur ein Glied dazwischen.
export async function violationsFor(
  target: string,
): Promise<readonly { readonly rule: string; readonly from: string }[]> {
  return (await violations(target)).map((v) => ({
    rule: v.rule.name,
    from: v.from.replaceAll('\\', '/'),
  }));
}
