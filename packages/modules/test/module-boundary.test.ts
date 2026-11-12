import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';

// Modulgrenze: `modules/*` darf nur core/schemas/db (plus npm/Node-Builtins) importieren,
// nie ein anderes Modul und nichts ausserhalb der Modulwelt (z. B. `apps/`).
// Dieser Test wendet die dependency-cruiser-Regeln `no-cross-module` und `module-allowed-deps`
// auf die Fixtures an.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));
// alpha importiert ein anderes Modul (bravo) → Verstoss `no-cross-module`.
const crossModuleFixture = fileURLToPath(new URL('../__fixtures__/alpha', import.meta.url));
// delta importiert eine Repo-Datei ausserhalb der erlaubten Deps → Verstoss `module-allowed-deps`.
const disallowedDepFixture = fileURLToPath(new URL('../__fixtures__/delta', import.meta.url));
// charlie importiert @fluvo/core → erlaubt, muss sauber aufloesen.
const allowedFixture = fileURLToPath(new URL('../__fixtures__/charlie', import.meta.url));
// Wurzel der echten Module; `__fixtures__` und `test` sind keine Module.
const modulesRoot = fileURLToPath(new URL('..', import.meta.url));
const NOT_A_MODULE = new Set(['__fixtures__', 'test', 'node_modules']);
// Workspace-Pakete, von denen ein Modul abhaengen darf (Regel 2).
const ALLOWED_WORKSPACE_DEPS = new Set(['@fluvo/core', '@fluvo/schemas', '@fluvo/db']);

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

function realModuleNames(): string[] {
  return readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_A_MODULE.has(entry.name))
    .map((entry) => entry.name)
    .sort();
}

interface ModuleManifest {
  readonly name: string;
  readonly workspaceDeps: readonly string[];
}

function fieldNames(manifest: unknown, field: string): string[] {
  if (typeof manifest !== 'object' || manifest === null) return [];
  const deps: unknown = Reflect.get(manifest, field);
  return typeof deps === 'object' && deps !== null ? Object.keys(deps) : [];
}

function readManifest(moduleName: string): ModuleManifest {
  const manifest: unknown = JSON.parse(
    readFileSync(join(modulesRoot, moduleName, 'package.json'), 'utf8'),
  );
  const name =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'name') : undefined;
  const workspaceDeps = ['dependencies', 'devDependencies', 'peerDependencies']
    .flatMap((field) => fieldNames(manifest, field))
    .filter((dep) => dep.startsWith('@fluvo/'));
  return { name: typeof name === 'string' ? name : '', workspaceDeps };
}

async function violationNamesFor(target: string): Promise<readonly string[]> {
  const output = await cruiseFixture(target);
  return output.summary.violations.map((v) => v.rule.name);
}

describe('module boundary rules', () => {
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

  it('flags a module importing another module (no-cross-module)', async () => {
    const names = await violationNamesFor(crossModuleFixture);
    expect(names).toContain('no-cross-module');
  });

  it('flags a module importing outside the allowed deps (module-allowed-deps)', async () => {
    const names = await violationNamesFor(disallowedDepFixture);
    expect(names).toContain('module-allowed-deps');
  });

  it('allows a module importing @fluvo/core and resolves the import', async () => {
    const output = await cruiseFixture(allowedFixture);
    // Kein einziger Regelverstoss fuer den erlaubten Import.
    expect(output.summary.violations).toHaveLength(0);
    // Der Import ist tatsaechlich aufgeloest — nicht nur regelkonform, sondern real vorhanden.
    const coreDep = output.modules
      .flatMap((m) => m.dependencies)
      .find((d) => d.module === '@fluvo/core');
    expect(coreDep).toBeDefined();
    expect(coreDep?.couldNotResolve).not.toBe(true);
    expect(coreDep?.resolved).toBeTruthy();
  });
});

describe('real modules keep the boundary', () => {
  const printingSource = fileURLToPath(new URL('../printing/src', import.meta.url));

  it('the printing module exists as package @fluvo/module-printing', () => {
    expect(realModuleNames()).toContain('printing');
    const manifest = readManifest('printing');
    expect(manifest.name).toBe('@fluvo/module-printing');
    expect(manifest.workspaceDeps).toContain('@fluvo/core');
  });

  it('no real module depends on a workspace package besides core, schemas and db', () => {
    const names = realModuleNames();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const outside = readManifest(name).workspaceDeps.filter(
        (dep) => !ALLOWED_WORKSPACE_DEPS.has(dep),
      );
      expect({ module: name, outside }).toEqual({ module: name, outside: [] });
    }
  });

  it('the source of the printing module breaks no boundary rule and resolves its imports', async () => {
    const output = await cruiseFixture(printingSource);
    // dependency-cruiser nennt Pfade unter Windows mit Rueckstrich.
    const posix = (path: string): string => path.split(sep).join('/');
    const own = output.modules.filter((m) =>
      posix(m.source).startsWith('packages/modules/printing/'),
    );
    // Der Einstieg ist wirklich gelesen worden, nicht nur ein leerer Ordner.
    expect(own.map((m) => posix(m.source))).toContain('packages/modules/printing/src/index.ts');
    expect(output.summary.violations).toHaveLength(0);
    const ownDeps = own.flatMap((m) => m.dependencies);
    expect(ownDeps.filter((d) => d.couldNotResolve === true).map((d) => d.module)).toEqual([]);
    expect(ownDeps.find((d) => d.module === '@fluvo/core')?.resolved).toBeTruthy();
  });
});
