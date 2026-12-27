import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertNoLegacyEnv, findLegacyEnvNames, LEGACY_ENV_NAMES } from './legacy-env.mjs';

// Startsperre gegen die alten Einstellungsnamen (ADR 0063). Die Liste gibt es viermal, weil der
// Sicherungs-Container kein Repo-Paket und die Werkzeuge kein TypeScript laden dürfen und der Deploy-Befehl
// auf dem Server kein Node hat. Diese Tests halten die drei Kopien im Code gleich, gleichen sie mit den
// Namen ab, die der Code wirklich liest, und prüfen, dass jeder Einstieg die Sperre aufruft. Die vierte,
// die Textdatei deploy/server/legacy-env-names.txt, hält tools/deploy-check/legacy-names-list.test.mjs gleich.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8');

const LIST_FILES = [
  'packages/schemas/src/legacy-env.ts',
  'apps/backup/src/legacy-env.ts',
  'tools/legacy-env/legacy-env.mjs',
];

// Diese Dateien dürfen alte Namen nennen: die Listen selbst, das Umbenennungs-Skript, der Sitzungs-Hook
// (FLUVO_BUSINESS_BRAIN gehört nur der Entwicklung) und die Hook-Sperre, die den alten Namen des
// Sicherungsordners dauerhaft mit sperrt.
const OLD_NAMES_ALLOWED = new Map([
  ...LIST_FILES.map((file) => [file, null]),
  ['tools/env-rename/env-rename.mjs', null],
  ['.claude/hooks/lib/session-state.mjs', new Set(['FLUVO_BUSINESS_BRAIN'])],
  ['.claude/hooks/pre-bash-guard.mjs', new Set(['FLUVO_BACKUP_DIR'])],
]);

const SCANNED =
  /(\.(ts|tsx|mts|mjs|cjs|js|json|ya?ml|sh|conf|env)|(^|\/)Dockerfile|(^|\/)\.env\.example)$/;
const NOT_SCANNED = [
  /^docs\//,
  /^packages\/db\/migrations\//,
  /(^|\/)test\//,
  /\.test\.[cm]?[jt]sx?$/,
  /(^|\/)__fixtures__\//,
  /^e2e\//,
];

function productionFiles() {
  return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((path) => SCANNED.test(path) && !NOT_SCANNED.some((rule) => rule.test(path)));
}

function listIn(path) {
  return [...read(path).matchAll(/'(FLUVO_[A-Z0-9_]+)'/g)].map((match) => match[1]).sort();
}

// Ein Name endet nie auf `_`; ein Treffer mit einem einzelnen `_` am Ende ist ein Präfix in einem
// Filter, zwei sind die Vite-Konstante `__FLOVU_APP_VERSION__`.
function namesIn(text, prefix) {
  const names = new Set();
  for (const [token] of text.matchAll(new RegExp(`${prefix}[A-Z0-9_]+`, 'g'))) {
    if (token.endsWith('_') && !token.endsWith('__')) continue;
    names.add(token.replace(/_+$/, ''));
  }
  return names;
}

describe('the tools copy of the guard', () => {
  it('finds old names from the list only, sorted, set or empty', () => {
    expect(
      findLegacyEnvNames({
        FLUVO_PORT: '',
        FLUVO_E2E_PORT: '4178',
        FLUVO_BUSINESS_BRAIN: 'C:/vault',
        FLOVU_HOST: '127.0.0.1',
        FLUVO_UNRELATED: 'x',
        FLUVO_HOST: undefined,
      }),
    ).toEqual(['FLUVO_E2E_PORT', 'FLUVO_PORT']);
  });

  it('refuses with the old and the new name, never with the value', () => {
    const marker = 'value-marker-31b7c0';
    expect(() => {
      assertNoLegacyEnv({ FLUVO_BACKUP_DIR: marker });
    }).toThrow(/FLUVO_BACKUP_DIR.*FLOVU_BACKUP_DIR/s);
    try {
      assertNoLegacyEnv({ FLUVO_BACKUP_DIR: marker });
    } catch (error) {
      expect(String(error)).not.toContain(marker);
    }
  });
});

describe('the list of old names', () => {
  it('is the same in all three copies', () => {
    const [canonical, ...copies] = LIST_FILES.map(listIn);
    expect(canonical.length).toBeGreaterThan(0);
    for (const copy of copies) expect(copy).toEqual(canonical);
    expect([...LEGACY_ENV_NAMES].sort()).toEqual(canonical);
  });

  it('holds exactly the old twin of every new name the code reads', () => {
    const newNames = new Set();
    for (const path of productionFiles()) {
      for (const name of namesIn(read(path), 'FLOVU_')) newNames.add(name);
    }
    const twins = [...newNames].map((name) => name.replace(/^FLOVU_/, 'FLUVO_')).sort();
    expect(twins).toEqual(listIn(LIST_FILES[0]));
  });

  it('leaves no old name in the code outside the allowed places', () => {
    const stale = [];
    for (const path of productionFiles()) {
      const allowed = OLD_NAMES_ALLOWED.get(path);
      if (allowed === null) continue;
      for (const name of namesIn(read(path), 'FLUVO_')) {
        if (allowed === undefined || !allowed.has(name)) stale.push(`${path}: ${name}`);
      }
    }
    expect(stale).toEqual([]);
  });
});

// Die Fassung kommt beim Bauen an, nicht beim Start — dort kann keine Sperre helfen. Fehlt ein Glied,
// steht im Image still „dev“.
describe('the app version on its way into the image', () => {
  it('goes by one name from the workflow through the Dockerfile into the build', () => {
    expect(read('.github/workflows/image-build.yml')).toMatch(/--build-arg FLOVU_APP_VERSION=/);
    const dockerfile = read('Dockerfile');
    expect(dockerfile).toMatch(/^ARG FLOVU_APP_VERSION=/m);
    expect(dockerfile).toMatch(/FLOVU_APP_VERSION="\$\{FLOVU_APP_VERSION\}" pnpm --filter/);
    expect(dockerfile).toMatch(/^ENV FLOVU_APP_VERSION=\$\{FLOVU_APP_VERSION\}$/m);
    const viteConfig = read('apps/web-staff/vite.config.ts');
    expect(viteConfig).toMatch(/process\.env\.FLOVU_APP_VERSION/);
    expect(viteConfig).toMatch(/__FLOVU_APP_VERSION__/);
    expect(read('apps/web-staff/src/pwa/app-version.ts')).toMatch(/__FLOVU_APP_VERSION__/);
  });
});

// Jeder Prozess, der Einstellungen liest, ruft die Sperre auf, bevor er sie liest.
const ENTRIES = [
  'apps/api/src/server.ts',
  'apps/api/ops/create-tenant.ts',
  'apps/api/ops/migrate.ts',
  'apps/api/ops/onboard.ts',
  'apps/api/ops/register-apply.ts',
  'apps/api/ops/register-printer.ts',
  'apps/api/ops/set-area-code.ts',
  'apps/api/ops/register-voice-agent.ts',
  'apps/api/ops/revoke-voice-agent.ts',
  'apps/api/ops/sync-voice-agent.ts',
  'apps/api/ops/publish-voice-agent.ts',
  'apps/api/ops/restore-voice-agent.ts',
  'apps/api/ops/requeue-dispatch.ts',
  'apps/api/ops/streets-import.ts',
  'apps/api/ops/operator-account.ts',
  'apps/api/demo/demo-betreiber.ts',
  'apps/api/demo/demo-operator-account.ts',
  'apps/api/demo/demo-operator-serve.ts',
  'apps/api/demo/demo-serve.ts',
  'apps/api/demo/demo.ts',
  'apps/api/demo/demo-meldeweg.ts',
  'apps/api/demo/demo-angebote.ts',
  'apps/api/demo/demo-onboarding-strecke.ts',
  'apps/api/demo/demo-voice.ts',
  'apps/api/demo/demo-voice-retell.ts',
  'apps/api/demo/demo-voice-agent.ts',
  'tools/voice-bench/src/cli.ts',
  'apps/api/demo/demo-bon-probe.ts',
  'apps/api/demo/demo-voice-order.ts',
  'apps/api/demo/demo-voice-intake.ts',
  'apps/api/seed/seed.ts',
  'packages/db/drizzle.config.ts',
  'apps/web-staff/vite.config.ts',
  // Die Website liest beim Bau den Ordner der Auftritte und beim Start des Servers die Adresse der API.
  'apps/site/astro.config.ts',
  'apps/site/src/server/runtime.ts',
  'playwright.config.ts',
  'tools/backup-demo/cli.mjs',
  'tools/deploy-check/stack.mjs',
  'tools/db-guard/cli.mjs',
  'tools/db-guard/backup-role.mjs',
  'tools/db-guard/operator-role.mjs',
  'tools/e2e/operator-env-cli.mjs',
  'tools/image-check/cli.mjs',
  'tools/image-check/serve.mjs',
  'tools/pilot-db/cli.mjs',
  'tools/proxy-check/cli.mjs',
  'tools/proxy-check/serve.mjs',
  'tools/restore-check/stack.mjs',
  'tools/server-check/cli.mjs',
  'tools/server-check/stack.mjs',
  'tools/throwaway-db/cli.mjs',
  'tools/e2e/browser-check-cli.mjs',
];

// Werkzeuge, die keine Einstellungen lesen, der TypeScript-Lader und das Umbenennungs-Skript, das
// gerade bei alten Namen laufen muss.
const NO_GUARD_NEEDED = new Set([
  'apps/api/demo/enable-ts.mjs',
  'tools/process-traces/cli.mjs',
  'tools/doc-budget/cli.mjs',
  'tools/migration-safety/cli.mjs',
  // Liest nur Ordner und package.json-Dateien des Repos: keine Einstellung, keine Datenbank, keine Umgebungsdatei.
  'tools/architecture-doc/cli.mjs',
  // Lesen nur Dateinamen, Kopfzeilen der Arbeitspakete und Git: keine Einstellung, keine Datenbank.
  'tools/numbers/cli.mjs',
  'tools/work-packages/cli.mjs',
  // Liest nur Dateien und Git: keine Einstellung, keine Datenbank, keine Umgebungsdatei.
  'tools/quick-check/cli.mjs',
  // Startet nur die pnpm-Skripte `test` und `test:db` nacheinander und liest selbst keine Einstellung.
  'tools/quick-check/run-all.mjs',
  // Startet nur Vitest; die Datenbank-Tests laufen über tools/throwaway-db/cli.mjs, das selbst prüft.
  'tools/affected-tests/cli.mjs',
  // Liest nur die Läufe bei GitHub über die `gh`-CLI: keine Einstellung, keine Datenbank, keine Umgebungsdatei.
  'tools/flaky-tests/cli.mjs',
  'tools/env-rename/cli.mjs',
  // Packt nur den Kunden-Ordner in eine Zeile: keine Einstellung, keine Datenbank, keine Umgebungsdatei.
  'apps/api/ops/onboard-pack.ts',
  // Zählt nur die Namen einer Karte im Kunden-Ordner: keine Einstellung, keine Datenbank, keine Umgebungsdatei.
  'apps/api/ops/measure-menu-names.ts',
  // Vorlage schreiben, füllen und in CSV umwandeln: nur Dateien im Kunden-Ordner, keine Einstellung, keine Datenbank.
  'tools/onboard-sheet/src/template-cli.ts',
  'tools/onboard-sheet/src/fill-cli.ts',
  'tools/onboard-sheet/src/convert-cli.ts',
]);

describe('every entry point', () => {
  it.each(ENTRIES)('%s calls the guard before reading settings', (path) => {
    expect(read(path)).toMatch(/assertNoLegacyEnv\(process\.env\)/);
  });

  it('the backup container checks the old names when it loads its settings', () => {
    expect(read('apps/backup/src/config.ts')).toMatch(/findLegacyEnvNames\(env\)/);
  });

  it('covers every script in package.json that starts a program of the repo', () => {
    const scripts = JSON.parse(read('package.json')).scripts;
    const started = new Set();
    for (const command of Object.values(scripts)) {
      for (const [path] of command.matchAll(/(?:apps|tools|packages)\/[\w./-]+\.(?:ts|mjs)/g)) {
        started.add(path);
      }
    }
    const uncovered = [...started].filter(
      (path) => !ENTRIES.includes(path) && !NO_GUARD_NEEDED.has(path),
    );
    expect(uncovered).toEqual([]);
  });
});
