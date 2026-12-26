import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';

// Wendet die Regeln aus `.dependency-cruiser.cjs` auf ein kleines Wegwerf-Repo an. Seine Dateien liegen unter denselben
// Pfaden wie im echten Repo, deshalb brauchen die Regeln keine Sonderfälle für Gegenbeispiele. Fremdpakete sind von Hand
// geschriebene Attrappen in dessen `node_modules`: Nichts wird geladen, auch nicht zur Probe.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));

interface Violation {
  readonly rule: { readonly name: string };
  readonly from: string;
  readonly to: string;
}

export function loadRules(): IConfiguration {
  // require liefert unknown-artig; die Form ist die dokumentierte Konfigurationsform von dependency-cruiser.
  return require(configPath) as IConfiguration;
}

// Pfad ab Repo-Wurzel → Quelltext.
export type Files = Readonly<Record<string, string>>;

export interface Repo {
  readonly files: Files;
  // Als installiert geltende Fremdpakete, abgelegt wie pnpm es tut. `entry`: Einstiegsdatei im Paket.
  readonly installed?: readonly { readonly name: string; readonly entry?: string }[];
  // Pakete des Arbeitsbereichs, die unter ihrem Namen auflösbar sind: Name → Ordner.
  readonly linked?: Readonly<Record<string, string>>;
}

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function link(root: string, name: string, target: string): void {
  const path = join(root, 'node_modules', name);
  mkdirSync(dirname(path), { recursive: true });
  // `junction` braucht unter Windows keine besonderen Rechte; andere Systeme übergehen die Angabe.
  symlinkSync(join(root, target), path, 'junction');
}

function build(root: string, repo: Repo): void {
  for (const [path, text] of Object.entries(repo.files)) write(root, path, text);
  for (const { name, entry = 'index.js' } of repo.installed ?? []) {
    const folder = `node_modules/.pnpm/${name.replace('/', '+')}@1.0.0/node_modules/${name}`;
    write(root, `${folder}/package.json`, JSON.stringify({ name, version: '1.0.0', main: entry }));
    write(root, `${folder}/${entry}`, 'module.exports = {};\n');
    link(root, name, folder);
  }
  for (const [name, target] of Object.entries(repo.linked ?? {})) link(root, name, target);
}

// Die gebrochenen Regeln als „Regel: Datei“, sortiert und je Paar nur einmal.
export async function brokenRules(repo: Repo): Promise<readonly string[]> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'import-graph-')));
  try {
    build(root, repo);
    const { options, ...ruleSet } = loadRules();
    const folders = [...new Set(Object.keys(repo.files).map((path) => path.split('/')[0] ?? ''))];
    const result = await cruise(
      folders,
      { ...options, baseDir: root, validate: true, ruleSet },
      options?.enhancedResolveOptions,
    );
    const output = result.output;
    if (typeof output === 'string') {
      throw new Error('unexpected string output from dependency-cruiser');
    }
    const violations: readonly Violation[] = output.summary.violations;
    return [
      ...new Set(violations.map((v) => `${v.rule.name}: ${v.from.replaceAll('\\', '/')}`)),
    ].sort();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
