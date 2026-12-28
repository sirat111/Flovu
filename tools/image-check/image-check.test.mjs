import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { workspacePatterns } from './dockerfile-manifests.mjs';
import {
  KEY_PATTERNS,
  WORKSPACE_PACKAGES,
  baseImageFromDockerfile,
  caseInsensitiveGlob,
  checkImageConfig,
  checkThrowawayDatabase,
  diffOutsideApp,
  findForbiddenPaths,
  findKeyMaterial,
  findPackageManagers,
  findSecretAssignments,
  findMissingMigrations,
  findUnjournaledMigrations,
  historyFindings,
  keyScanFindings,
  makeRedactor,
  parseFileEntries,
  requireAnchor,
  writableFindings,
} from './image-check.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const SERVER = '/app/apps/api/src/server.ts';

// Dateien, die in jedem Image liegen dürfen: TypeScript-Quellen, die gebaute Tablet-App und
// Laufzeit-Pakete. Migrationen gehören nur ins Ziel ops.
const HARMLESS = [
  '/app/apps/api/src/server.ts',
  '/app/apps/api/src/environment.ts',
  '/app/apps/api/src/attest.ts',
  '/app/apps/web-staff/dist/index.html',
  '/app/apps/web-staff/dist/assets/index-3f9a1c.js',
  '/app/node_modules/fastify/package.json',
  '/app/node_modules/.pnpm/fastify@5.0.0/node_modules/fastify/fastify.js',
  '/app/package.json',
];

const DEV_TOOL_FILES = [
  '/app/node_modules/typescript/package.json',
  '/app/node_modules/vite/dist/node/index.js',
  '/app/node_modules/vitest/package.json',
  '/app/node_modules/drizzle-kit/bin.cjs',
  '/app/node_modules/eslint/lib/api.js',
  '/app/node_modules/@playwright/test/index.js',
  '/app/node_modules/.pnpm/vite@5.4.0/node_modules/vite/package.json',
  '/app/node_modules/.pnpm/typescript@5.6.0/node_modules/typescript/lib/tsc.js',
];

// Migrationen, drizzle-Konfiguration und Betreiber-Skripte gehören nur ins Umbau-Image. Das Journal
// der Migrationen liegt in beiden: Das Programm vergleicht damit beim Start den Stand der Datenbank.
const JOURNAL = '/app/packages/db/migrations/meta/_journal.json';
const OPS_ONLY = [
  '/app/packages/db/migrations/0001_initial.sql',
  '/app/packages/db/migrations/0038_session_end_reason_pin_reset.sql',
  '/app/packages/db/migrations/meta/0001_snapshot.json',
  '/app/packages/db/drizzle.config.ts',
  '/app/apps/api/ops/onboard.ts',
  '/app/apps/api/ops/run-onboard.ts',
  '/app/apps/api/ops/streets-import.ts',
  '/app/apps/api/ops/streets-import-args.ts',
  '/app/apps/api/ops/run-streets-import.ts',
  '/app/apps/api/ops/read-street-source.ts',
  '/app/apps/api/ops/streets-import-zones.ts',
];

describe('findForbiddenPaths', () => {
  it.each(['app', 'ops'])('lets ordinary files pass in target %s', (target) => {
    expect(findForbiddenPaths(HARMLESS, target)).toEqual([]);
  });

  it('returns an empty list for an empty image', () => {
    expect(findForbiddenPaths([], 'app')).toEqual([]);
  });

  it('refuses an unknown target instead of checking less', () => {
    expect(() => findForbiddenPaths(HARMLESS, 'production')).toThrow();
  });

  it('keeps the order of the input and reports every forbidden path once', () => {
    const paths = [
      '/app/.env',
      '/app/apps/api/src/server.ts',
      '/app/certs/server.pem',
      '/app/.env',
    ];
    expect(findForbiddenPaths(paths, 'ops')).toEqual([
      '/app/.env',
      '/app/certs/server.pem',
      '/app/.env',
    ]);
  });

  it.each(['app', 'ops'])('rejects environment files at any depth in target %s', (target) => {
    const envFiles = [
      '/app/.env',
      '/app/.env.local',
      '/app/.env.production',
      '/app/apps/api/.env',
      '/app/apps/api/.env.local',
      // Auch die Vorlage: das Image braucht keine, und sie lädt zum Ausfüllen ein.
      '/app/.env.example',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...envFiles], target)).toEqual(envFiles);
  });

  it.each(['app', 'ops'])('rejects everything below a .git folder in target %s', (target) => {
    const gitFiles = [
      '/app/.git/HEAD',
      '/app/.git/objects/ab/cdef',
      '/app/packages/db/.git/config',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...gitFiles], target)).toEqual(gitFiles);
  });

  it('rejects a .gitignore', () => {
    expect(findForbiddenPaths(['/app/.gitignore'], 'app')).toEqual(['/app/.gitignore']);
  });

  it.each(['app', 'ops'])('rejects backups and dumps in target %s', (target) => {
    const dumps = [
      '/app/fluvo-2026-11-11.dump',
      '/app/backups/fluvo-2026-11-11.dump.gz',
      '/app/packages/db/seed.sql.gz',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...dumps], target)).toEqual(dumps);
  });

  it.each(['app', 'ops'])('rejects backups in every compression in target %s', (target) => {
    const backups = [
      '/app/node_modules/x/fluvo.bak',
      '/app/node_modules/x/fluvo.backup',
      '/app/node_modules/x/fluvo.pgdump',
      '/app/node_modules/x/fluvo.sql.xz',
      '/app/node_modules/x/fluvo.sql.bz2',
      '/app/node_modules/x/fluvo.sql.zst',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...backups], target)).toEqual(backups);
  });

  it.each(['app', 'ops'])('rejects key files in target %s', (target) => {
    const keys = ['/app/certs/server.pem', '/app/apps/api/tls/key.pem'];
    expect(findForbiddenPaths([...HARMLESS, ...keys], target)).toEqual(keys);
  });

  it.each(['app', 'ops'])('rejects certificates and key stores in target %s', (target) => {
    const keys = [
      '/app/node_modules/some-lib/server.crt',
      '/app/node_modules/some-lib/store.p12',
      '/app/node_modules/some-lib/store.pfx',
      '/app/node_modules/some-lib/id.key',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...keys], target)).toEqual(keys);
  });

  it.each(['app', 'ops'])('rejects test folders and test files in target %s', (target) => {
    const tests = [
      '/app/packages/db/test/global-setup.db.ts',
      '/app/apps/api/src/routes/orders.test.ts',
      '/app/apps/api/src/routes/orders.db.test.ts',
      '/app/tools/doc-budget/doc-budget.test.mjs',
      '/app/apps/api/ops/__fixtures__/restaurant.csv',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...tests], target)).toEqual(tests);
  });

  it('rejects an e2e folder of fluvo', () => {
    const e2e = ['/app/e2e/order.spec.ts', '/app/apps/api/src/e2e/flow.ts'];
    expect(findForbiddenPaths([...HARMLESS, ...e2e], 'app')).toEqual(e2e);
  });

  // Namen und Ordner werden ohne Groß-/Kleinschreibung verglichen.
  it.each([
    '/app/apps/api/src/TEST/kunden.ts',
    '/app/apps/api/src/kunden.Test.ts',
    '/app/apps/api/src/kunden.SPEC.ts',
    '/app/apps/api/src/fixtures/kunden.ts',
    '/app/apps/api/src/Fixtures/kunden.ts',
    '/app/apps/api/src/testdata/kunden.ts',
    '/app/apps/api/src/seed/kunden.ts',
    '/app/apps/api/src/seeds/kunden.ts',
    '/app/apps/api/src/__tests__/kunden.ts',
    '/app/apps/api/src/__mocks__/kunden.ts',
    '/app/apps/api/src/tests/kunden.ts',
    '/app/apps/api/src/e2e/a.ts',
    '/app/apps/api/src/E2E/a.ts',
    '/app/apps/api/src/kunden.test-support.ts',
    '/app/apps/api/src/testing/kunden.ts',
    '/app/apps/api/src/__snapshots__/kunden.ts',
    '/app/apps/api/src/kunden.fixture.ts',
    '/app/apps/api/src/kunden.Mock.ts',
    '/app/apps/api/src/flow.e2e.ts',
    '/app/apps/api/src/.hidden/kunden.ts',
    '/app/packages/db/src/.cache/x.ts',
    '/app/apps/api/src/.npmrc',
    '/app/apps/api/src/.ENV',
    '/app/apps/api/src/notes.ENV',
    '/app/apps/api/src/server.PEM',
  ])('rejects %s in both targets', (path) => {
    expect(findForbiddenPaths([SERVER, path], 'app')).toEqual([path]);
    expect(findForbiddenPaths([SERVER, path], 'ops')).toEqual([path]);
  });

  it('matches test folders by whole name only', () => {
    const lookalikes = [
      '/app/apps/api/src/contest/rules.ts',
      '/app/apps/api/src/testing-helpers/none.ts',
      '/app/apps/api/src/latest/index.ts',
    ];
    expect(findForbiddenPaths(lookalikes, 'app')).toEqual([]);
  });

  // Fremde Pakete liefern oft eigene Testordner mit; sie gehören zum Paket, nicht zu fluvo.
  it('does not treat test folders inside node_modules as fluvo tests', () => {
    const thirdParty = [
      '/app/node_modules/some-lib/test/index.js',
      '/app/node_modules/.pnpm/other-lib@1.0.0/node_modules/other-lib/__fixtures__/a.json',
      '/app/node_modules/some-lib/src/parse.test.mjs',
    ];
    expect(findForbiddenPaths(thirdParty, 'app')).toEqual([]);
  });

  // Auch das Umbau-Image hat nur Laufzeit-Pakete: Der Umbau-Läufer nutzt den Migrator aus drizzle-orm,
  // drizzle-kit wird dort nicht gebraucht.
  it.each(['app', 'ops'])('rejects development tools in node_modules in target %s', (target) => {
    expect(findForbiddenPaths([...HARMLESS, ...DEV_TOOL_FILES], target)).toEqual(DEV_TOOL_FILES);
  });

  it('rejects drizzle-kit in target ops, also in the pnpm store', () => {
    const drizzleKit = [
      '/app/node_modules/drizzle-kit/bin.cjs',
      '/app/node_modules/.pnpm/drizzle-kit@0.30.0/node_modules/drizzle-kit/package.json',
      '/app/packages/db/node_modules/drizzle-kit/package.json',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...drizzleKit], 'ops')).toEqual(drizzleKit);
  });

  it('allows the migrator of drizzle-orm in target ops', () => {
    const orm = [
      '/app/node_modules/.pnpm/drizzle-orm@0.44.0/node_modules/drizzle-orm/node-postgres/migrator.js',
      '/app/packages/db/node_modules/drizzle-orm/package.json',
    ];
    expect(findForbiddenPaths([...HARMLESS, ...orm], 'ops')).toEqual([]);
  });

  it('rejects development tools whatever their case', () => {
    const path = '/app/node_modules/TypeScript/package.json';
    expect(findForbiddenPaths([path], 'app')).toEqual([path]);
  });

  // Gesperrt wird der genaue Paketname, nicht ein Wortbestandteil.
  it('does not reject packages whose name merely contains a tool name', () => {
    const relatives = [
      '/app/node_modules/vite-plugin-x/index.js',
      '/app/node_modules/@vitejs/plugin-react/package.json',
      '/app/node_modules/typescript-helpers/index.js',
      '/app/node_modules/eslint-config-none/index.js',
      '/app/node_modules/playwright-lite/index.js',
      '/app/node_modules/.pnpm/vite-plugin-x@1.0.0/node_modules/vite-plugin-x/index.js',
    ];
    expect(findForbiddenPaths(relatives, 'app')).toEqual([]);
  });

  it('allows node_modules at the root and in every workspace package', () => {
    const paths = [
      '/app/node_modules/.pnpm/fastify@5.0.0/node_modules/fastify/fastify.js',
      '/app/apps/api/node_modules/fastify/package.json',
      '/app/packages/db/node_modules/pg/package.json',
      '/app/packages/modules/printing/node_modules/@fluvo/core/package.json',
    ];
    expect(findForbiddenPaths(paths, 'app')).toEqual([]);
  });

  it.each([
    '/app/apps/api/src/node_modules/b.ts',
    '/app/packages/modules/node_modules/x/index.js',
    '/app/apps/other/node_modules/x/index.js',
    '/app/apps/web-staff/src/node_modules/x/index.js',
    '/app/packages/unknown/node_modules/x/index.js',
    '/app/packages/unknown/src/index.ts',
    '/app/apps/other/package.json',
    '/app/packages/modules/other/package.json',
  ])('rejects %s outside the real package places', (path) => {
    expect(findForbiddenPaths([path], 'app')).toEqual([path]);
  });

  it.each([
    '/app/node_modules/x/kunden.csv',
    '/app/node_modules/x/data.sql',
    '/app/node_modules/x/archive.tar',
    '/app/node_modules/x/archive.tgz',
    '/app/node_modules/x/archive.tar.gz',
    '/app/node_modules/x/archive.zip',
    '/app/node_modules/x/report.gz',
    '/app/node_modules/x/data.7z',
    '/app/node_modules/x/fluvo.pgdump',
    '/app/node_modules/x/id_rsa',
    '/app/node_modules/x/store.p12',
    '/app/apps/api/node_modules/x/KUNDEN.CSV',
  ])('rejects %s even inside node_modules', (path) => {
    expect(findForbiddenPaths([path], 'ops')).toEqual([path]);
  });

  it('allows the manifests, the lock file and the loader', () => {
    const files = [
      '/app/pnpm-lock.yaml',
      '/app/pnpm-workspace.yaml',
      '/app/apps/api/package.json',
      '/app/apps/web-staff/package.json',
      '/app/packages/db/package.json',
      '/app/packages/modules/printing/package.json',
      '/app/packages/modules/printing/src/index.ts',
      '/app/packages/db/src/schema/orders.ts',
      '/app/apps/api/demo/enable-ts.mjs',
      '/app/apps/api/demo/ts-extension-resolver.mjs',
    ];
    expect(findForbiddenPaths(files, 'app')).toEqual([]);
  });

  it('rejects other files next to the loader', () => {
    const demo = ['/app/apps/api/demo/demo.ts', '/app/apps/api/demo/demo-fixtures.ts'];
    expect(findForbiddenPaths([...HARMLESS, ...demo], 'app')).toEqual(demo);
  });

  it('allows migrations, drizzle config and operator scripts in target ops', () => {
    expect(findForbiddenPaths([...HARMLESS, ...OPS_ONLY], 'ops')).toEqual([]);
  });

  it('rejects migrations, drizzle config and operator scripts in target app', () => {
    expect(findForbiddenPaths([...HARMLESS, ...OPS_ONLY], 'app')).toEqual(OPS_ONLY);
  });

  it('allows the migration journal in both targets for the start check', () => {
    expect(findForbiddenPaths([...HARMLESS, JOURNAL], 'app')).toEqual([]);
    expect(findForbiddenPaths([...HARMLESS, JOURNAL], 'ops')).toEqual([]);
  });

  it('allows no other file from the meta folder of the migrations in target app', () => {
    const others = [
      '/app/packages/db/migrations/meta/0001_snapshot.json',
      '/app/packages/db/migrations/meta/_journal.json.bak',
      '/app/packages/db/migrations/meta/journal.json',
      '/app/packages/db/migrations/_journal.json',
    ];
    expect(findForbiddenPaths([JOURNAL, ...others], 'app')).toEqual(others);
  });

  it('allows operator scripts only directly in apps/api/ops', () => {
    const nested = '/app/apps/api/ops/sub/run.ts';
    expect(findForbiddenPaths(['/app/apps/api/ops/onboard.ts', nested], 'ops')).toEqual([nested]);
  });

  it('allows the file types the tablet app build produces', () => {
    const dist = [
      '/app/apps/web-staff/dist/index.html',
      '/app/apps/web-staff/dist/sw.js',
      '/app/apps/web-staff/dist/manifest.webmanifest',
      '/app/apps/web-staff/dist/assets/index-BxPtb-ht.css',
      '/app/apps/web-staff/dist/assets/nunito-latin-400.woff2',
      '/app/apps/web-staff/dist/icons/icon-192.png',
    ];
    expect(findForbiddenPaths(dist, 'app')).toEqual([]);
  });

  it('allows the compressed copies next to scripts, styles and the page, and nothing else compressed', () => {
    const places = ['index.html', 'sw.js', 'workbox-2fbc6a65.js', 'assets/index-C_V5v_hd.js'];
    const copies = [...places, 'assets/style-RVKo8PWY.css'].flatMap((file) => [
      `/app/apps/web-staff/dist/${file}.br`,
      `/app/apps/web-staff/dist/${file}.gz`,
    ]);
    expect(findForbiddenPaths(copies, 'app')).toEqual([]);
    expect(findForbiddenPaths(copies, 'ops')).toEqual([]);
    const others = [
      '/app/apps/web-staff/dist/report.br',
      '/app/apps/web-staff/dist/assets/kunden.gz',
      '/app/apps/web-staff/dist/assets/kunden.csv.gz',
      '/app/apps/web-staff/dist/assets/nunito-latin-400.woff2.br',
      '/app/apps/web-staff/dist/assets/index-C_V5v_hd.js.br.gz',
      '/app/apps/web-operator/dist/index.html.br',
    ];
    expect(findForbiddenPaths(others, 'app')).toEqual(others);
  });

  it('allows the hashed bundles, fonts and symbols at their build places', () => {
    const built = [
      '/app/apps/web-staff/dist/index.html',
      '/app/apps/web-staff/dist/manifest.webmanifest',
      '/app/apps/web-staff/dist/sw.js',
      '/app/apps/web-staff/dist/workbox-2fbc6a65.js',
      '/app/apps/web-staff/dist/assets/index-C_V5v_hd.js',
      '/app/apps/web-staff/dist/assets/OwnerPages-RVKo8PWY.css',
      '/app/apps/web-staff/dist/assets/nunito-latin-700-normal-Dort48En.woff2',
      '/app/apps/web-staff/dist/icons/icon-maskable-512.png',
    ];
    expect(findForbiddenPaths(built, 'app')).toEqual([]);
  });

  it.each([
    '/app/apps/web-staff/dist/vite.svg',
    '/app/apps/web-staff/dist/kunden.png',
    '/app/apps/web-staff/dist/extra/kunden.png',
    '/app/apps/web-staff/dist/icons/kunden.csv',
    '/app/apps/web-staff/dist/icons/sub/icon.png',
    '/app/apps/web-staff/dist/assets/kunden.png',
    '/app/apps/web-staff/dist/assets/sub/index.js',
    '/app/apps/web-staff/dist/notes.js.map',
    '/app/apps/web-staff/dist/other.html',
  ])('rejects %s in the public folder', (path) => {
    expect(findForbiddenPaths([path], 'app')).toEqual([path]);
  });

  // Außerhalb von node_modules ist nur erlaubt, was je Bereich ausdrücklich zugelassen ist.
  it.each([
    ['ops', '/app/apps/api/ops/gerichte.csv'],
    ['ops', '/app/apps/api/ops/strassen.csv'],
    ['app', '/app/apps/api/src/kunde-x/restaurant.csv'],
    ['ops', '/app/apps/api/src/kunde-x/restaurant.csv'],
    ['app', '/app/packages/db/src/dump.sql'],
    ['ops', '/app/packages/db/src/dump.sql'],
    ['app', '/app/packages/db/src/backup.tar.gz'],
    ['ops', '/app/apps/api/ops/pilot.pgdump'],
    ['app', '/app/apps/api/src/id_rsa'],
    ['ops', '/app/apps/api/src/id_ed25519.pub'],
    ['app', '/app/apps/api/src/.npmrc'],
    ['ops', '/app/.npmrc'],
    ['ops', '/app/packages/db/migrations/pilot.sql'],
    ['ops', '/app/packages/db/migrations/meta/pilot.sql'],
    ['app', '/app/apps/web-staff/dist/notes.env'],
    ['app', '/app/apps/web-staff/dist/prod.env'],
    ['app', '/app/apps/api/src/.ENV'],
    ['app', '/app/apps/web-staff/dist/export.csv'],
    ['app', '/app/apps/web-staff/dist/assets/data.json'],
    ['app', '/app/apps/web-staff/dist/backup.zip'],
    ['app', '/app/apps/web-staff/dist/archive.tar'],
    ['app', '/app/apps/web-staff/dist/report.gz'],
    ['app', '/app/apps/web-staff/dist/notes.txt'],
    ['app', '/app/apps/api/src/notes.md'],
    ['app', '/app/apps/api/src/config.json'],
    ['app', '/app/apps/api/kunde.csv'],
    ['app', '/app/kunde.csv'],
    ['app', '/app/backups/latest.sql'],
    ['app', '/app/tools/osm-streets/package.json'],
    ['app', '/app/apps/site/package.json'],
    ['ops', '/app/apps/site/package.json'],
    ['ops', '/app/apps/web-staff/src/main.tsx'],
  ])('rejects a file that is not allowed in its area (target %s): %s', (target, path) => {
    expect(findForbiddenPaths([...HARMLESS, path], target)).toEqual([path]);
  });
});

describe('WORKSPACE_PACKAGES', () => {
  it('matches the packages of pnpm-workspace.yaml that the server image installs', () => {
    const patterns = workspacePatterns(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
    const dirs = patterns
      .flatMap((pattern) => {
        if (!pattern.endsWith('/*')) return [pattern];
        const parent = pattern.slice(0, -2);
        return readdirSync(join(root, parent)).map((name) => `${parent}/${name}`);
      })
      .filter((dir) => existsSync(join(root, dir, 'package.json')))
      // Die Werkzeuge unter tools/ laufen nur auf dem Rechner und werden im Image entfernt; der
      // Sicherungs-Container hat sein eigenes Ziel (backup-target.test.mjs). Die Website kommt in kein
      // Image, ihr Auslieferungsweg ist offen (ADR 0078 Punkt 1).
      .filter((dir) => !dir.startsWith('tools/') && dir !== 'apps/backup' && dir !== 'apps/site');
    expect([...WORKSPACE_PACKAGES].sort()).toEqual(dirs.sort());
  });
});

describe('caseInsensitiveGlob', () => {
  it('writes a pattern for every case of each letter', () => {
    expect(caseInsensitiveGlob('e2e_x')).toBe('[Ee]2[Ee]_[Xx]');
  });
});

describe('findUnjournaledMigrations', () => {
  const journal = {
    entries: [
      { idx: 0, tag: '0000_narrow_wolfsbane' },
      { idx: 1, tag: '0001_old_kulan_gath' },
    ],
  };
  const dir = '/app/packages/db/migrations';
  const known = [
    `${dir}/0000_narrow_wolfsbane.sql`,
    `${dir}/0001_old_kulan_gath.sql`,
    `${dir}/meta/_journal.json`,
    `${dir}/meta/0000_snapshot.json`,
    `${dir}/meta/0001_snapshot.json`,
    SERVER,
  ];

  it('accepts files that the journal names', () => {
    expect(findUnjournaledMigrations(known, journal)).toEqual([]);
  });

  it('names every migration and snapshot the journal does not know', () => {
    const extra = [
      `${dir}/0999_pilot_kunden.sql`,
      `${dir}/meta/9999_snapshot.json`,
      `${dir}/0001_OLD_KULAN_GATH_copy.sql`,
    ];
    expect(findUnjournaledMigrations([...known, ...extra], journal)).toEqual(extra);
  });

  it('compares without regard to case', () => {
    expect(findUnjournaledMigrations([`${dir}/0000_NARROW_WOLFSBANE.sql`], journal)).toEqual([]);
  });

  it.each([{}, { entries: [] }, { entries: [{ idx: 0 }] }, null])(
    'refuses a journal it cannot read: %j',
    (bad) => {
      expect(() => findUnjournaledMigrations(known, bad)).toThrow();
    },
  );
});

// Ohne drizzle-kit wendet der Umbau-Läufer die Migrationen aus dem Image an: Jede Migration des Journals
// muss im Ziel ops liegen, sonst bliebe die Datenbank still hinter dem Programm zurück.
describe('findMissingMigrations', () => {
  const journal = {
    entries: [
      { idx: 0, tag: '0000_narrow_wolfsbane' },
      { idx: 1, tag: '0001_old_kulan_gath' },
    ],
  };
  const dir = '/app/packages/db/migrations';
  const complete = [
    `${dir}/0000_narrow_wolfsbane.sql`,
    `${dir}/0001_old_kulan_gath.sql`,
    `${dir}/meta/_journal.json`,
  ];

  it('finds nothing when every migration of the journal is in the image', () => {
    expect(findMissingMigrations(complete, journal)).toEqual([]);
  });

  it('names every migration of the journal that is missing', () => {
    expect(findMissingMigrations([`${dir}/meta/_journal.json`], journal)).toEqual([
      '0000_narrow_wolfsbane',
      '0001_old_kulan_gath',
    ]);
  });

  it('does not count a file of the same name in another folder', () => {
    const elsewhere = [
      `/app/packages/db/0001_old_kulan_gath.sql`,
      `${dir}/meta/0001_old_kulan_gath.sql`,
    ];
    expect(findMissingMigrations([complete[0], ...elsewhere], journal)).toEqual([
      '0001_old_kulan_gath',
    ]);
  });

  it.each([{}, { entries: [] }, { entries: [{ idx: 0 }] }, null])(
    'refuses a journal it cannot read: %j',
    (bad) => {
      expect(() => findMissingMigrations(complete, bad)).toThrow(/Journal/);
    },
  );
});

// Die Muster werden zusammengesetzt, damit diese Datei selbst keinen Schlüssel-Anfang enthält.
const PEM = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
const PEM_PLAIN = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const PEM_OPENSSH = ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' ');
const PGP = ['-----BEGIN', 'PGP PRIVATE KEY BLOCK-----'].join(' ');
const tail = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';
const long = `${tail}O5p6Q7r8`;

describe('findKeyMaterial', () => {
  it.each([
    PEM,
    PEM_PLAIN,
    PEM_OPENSSH,
    PGP,
    `const k = '${'sk_' + 'live_'}${tail}';`,
    `${'rk_' + 'live_'}${tail}`,
    `${'sk_' + 'test_'}${tail}`,
    `${'whsec' + '_'}${tail}`,
    `${'ghp' + '_'}${tail}`,
    `${'gho' + '_'}${tail}`,
    `${'ghs' + '_'}${tail}`,
    `${'ghu' + '_'}${tail}`,
    `${'github' + '_pat_'}${tail}`,
    `${'AKIA'}ABCDEFGHIJKLMNOP`,
    `url = '${'postgres' + '://'}fluvo_app:${'geheim'}@db:5432/fluvo'`,
    `${'postgresql' + '://'}u:p@h/d`,
    `key: ${'live' + '_'}${long}`,
    `"${'test' + '_'}${long}"`,
    // Privater age-Schlüssel (öffnet die Sicherungen); Zeichen aus dem Bech32-Alphabet, erfunden.
    `${'AGE-SECRET' + '-KEY-1'}${'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L'.repeat(2)}`,
  ])('finds key material: %s', (text) => {
    expect(findKeyMaterial(`line\n${text}\nline`)).toBe(true);
  });

  it.each([
    '-----BEGIN CERTIFICATE-----',
    '-----BEGIN PUBLIC KEY-----',
    'sk_test_abc',
    'const prefix = "sk_live_";',
    'ghp_short',
    'whsec_',
    'AKIA1234',
    'postgres://db:5432/fluvo',
    'postgres://fluvo_app@db/fluvo',
    `contest_${long}`,
    `test_${tail}`,
    // Der öffentliche Empfänger gehört ins System; der Präfix allein ist kein Schlüssel.
    'age1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54khce6mu',
    'AGE-SECRET-KEY-1',
  ])('does not report %s', (text) => {
    expect(findKeyMaterial(text)).toBe(false);
  });

  it('works with grep -E: no constructs outside POSIX extended expressions', () => {
    for (const source of KEY_PATTERNS) {
      expect(source).not.toMatch(/\\[dswbDSWB]|\(\?/);
    }
  });

  it('does not match its own pattern text', () => {
    expect(findKeyMaterial(KEY_PATTERNS.join('\n'))).toBe(false);
  });
});

describe('keyScanFindings', () => {
  it('returns the files with a match, never their content', () => {
    const output = `${SERVER}:0\n/app/apps/api/src/a:b.ts:2\n/app/packages/db/src/x.ts:0\n`;
    expect(keyScanFindings(output, SERVER)).toEqual(['/app/apps/api/src/a:b.ts']);
  });

  it('refuses a scan that did not reach its anchor', () => {
    expect(() => keyScanFindings('/app/packages/db/src/x.ts:0\n', SERVER)).toThrow();
    expect(() => keyScanFindings('', SERVER)).toThrow();
  });
});

describe('requireAnchor', () => {
  it('passes when the anchor is in the list', () => {
    expect(() =>
      requireAnchor(['/usr/local/bin/node'], '/usr/local/bin/node', 'Suche'),
    ).not.toThrow();
  });

  it('throws when a search came back empty or without its anchor', () => {
    expect(() => requireAnchor([], '/usr/local/bin/node', 'Suche')).toThrow(/Suche/);
    expect(() => requireAnchor(['/x'], '/usr/local/bin/node', 'Suche')).toThrow();
  });
});

describe('writableFindings', () => {
  it('returns the writable paths', () => {
    const records = ['W /usr/local/bin/node', 'W /etc/passwd'];
    expect(writableFindings(records, '/usr/local/bin/node')).toEqual([
      '/usr/local/bin/node',
      '/etc/passwd',
    ]);
  });

  it('returns nothing when only the anchor was reached', () => {
    expect(writableFindings(['A /usr/local/bin/node'], '/usr/local/bin/node')).toEqual([]);
  });

  it('throws when the search reached neither a writable path nor its anchor', () => {
    expect(() => writableFindings([], '/usr/local/bin/node')).toThrow();
    expect(() => writableFindings(['W /tmp/x'], '/usr/local/bin/node')).toThrow();
  });
});

describe('findPackageManagers', () => {
  it('names npm, npx, yarn and corepack', () => {
    const paths = [
      '/usr/local/bin/node',
      '/usr/local/bin/npm',
      '/usr/local/bin/npx',
      '/usr/local/bin/corepack',
      '/usr/local/bin/yarn',
      '/usr/local/bin/yarnpkg',
      '/usr/local/lib/node_modules/npm',
      '/usr/local/lib/node_modules/corepack',
      '/opt/yarn-v1.22.22',
    ];
    expect(findPackageManagers(paths)).toEqual(paths.slice(1));
  });

  it('names pnpm and pnpx', () => {
    const paths = [
      '/usr/local/bin/node',
      '/usr/local/bin/pnpm',
      '/usr/local/bin/pnpx',
      '/usr/local/bin/PNPM',
      '/usr/local/lib/node_modules/pnpm',
    ];
    expect(findPackageManagers(paths)).toEqual(paths.slice(1));
  });

  it('lets node and the entrypoint pass', () => {
    const paths = ['/usr/local/bin/node', '/usr/local/bin/docker-entrypoint.sh'];
    expect(findPackageManagers(paths)).toEqual([]);
  });
});

const entry = (path, meta = 'f 644 root root 10 1700000000.0') => `${meta} ${path}`;
const listing = (entries) => `${entries.join('\0')}\0`;

describe('parseFileEntries', () => {
  it('reads NUL-separated entries with type, mode, owner, group, size and time, also with spaces in a path', () => {
    const parsed = parseFileEntries(
      listing([entry('/usr/bin/a b'), entry('/etc/x', 'l 777 root root 4 1.0')]),
    );
    expect(parsed).toEqual(
      new Map([
        ['/usr/bin/a b', 'f 644 root root 10 1700000000.0'],
        ['/etc/x', 'l 777 root root 4 1.0'],
      ]),
    );
  });
});

describe('diffOutsideApp', () => {
  const base = parseFileEntries(
    listing([entry('/usr/local/bin/node'), entry('/usr/local/bin/npm'), entry('/etc/passwd')]),
  );

  it('accepts an image that only removed what is expected', () => {
    const image = parseFileEntries(listing([entry('/usr/local/bin/node'), entry('/etc/passwd')]));
    expect(diffOutsideApp(base, image, ['/usr/local/bin/npm'])).toEqual([]);
  });

  it('names added, changed and unexpectedly removed files', () => {
    const image = parseFileEntries(
      listing([
        entry('/usr/local/bin/node', 'f 755 root root 99 1800000000.0'),
        entry('/usr/local/bin/pnpm'),
        entry('/root/.npmrc'),
      ]),
    );
    expect(diffOutsideApp(base, image, ['/usr/local/bin/npm'])).toEqual([
      { path: '/usr/local/bin/node', change: 'geändert' },
      { path: '/usr/local/bin/pnpm', change: 'neu' },
      { path: '/root/.npmrc', change: 'neu' },
      { path: '/etc/passwd', change: 'entfernt' },
    ]);
  });

  it('names a file whose owner or group changed', () => {
    const image = parseFileEntries(
      listing([
        entry('/usr/local/bin/node', 'f 644 node node 10 1700000000.0'),
        entry('/usr/local/bin/npm'),
        entry('/etc/passwd', 'f 644 root node 10 1700000000.0'),
      ]),
    );
    expect(diffOutsideApp(base, image, [])).toEqual([
      { path: '/usr/local/bin/node', change: 'geändert' },
      { path: '/etc/passwd', change: 'geändert' },
    ]);
  });

  it('compares folders by type, mode and owner, not by size or time', () => {
    const folders = parseFileEntries(
      listing([
        entry('/usr/local/bin', 'd 755 root root 4096 1.0'),
        entry('/etc', 'd 755 root root 4096 1.0'),
      ]),
    );
    const image = parseFileEntries(
      listing([
        entry('/usr/local/bin', 'd 755 root root 8192 2.0'),
        entry('/etc', 'd 755 node root 4096 1.0'),
        entry('/srv/new', 'd 755 root root 4096 3.0'),
      ]),
    );
    expect(diffOutsideApp(folders, image, [])).toEqual([
      { path: '/etc', change: 'geändert' },
      { path: '/srv/new', change: 'neu' },
    ]);
  });

  it('accepts removals below an expected folder', () => {
    const withTree = parseFileEntries(
      listing([entry('/usr/local/bin/node'), entry('/usr/local/lib/node_modules/npm/index.js')]),
    );
    const image = parseFileEntries(listing([entry('/usr/local/bin/node')]));
    expect(diffOutsideApp(withTree, image, ['/usr/local/lib/node_modules/npm'])).toEqual([]);
  });
});

describe('baseImageFromDockerfile', () => {
  it('reads the pinned base image', () => {
    const image = `node:99.9.9-beispiel@sha256:${'a'.repeat(64)}`;
    const text = `FROM ${image} AS node-base\nFROM node-base AS app\n`;
    expect(baseImageFromDockerfile(text)).toBe(image);
  });

  it('refuses a base image without digest', () => {
    expect(() => baseImageFromDockerfile('FROM node:99 AS app\n')).toThrow();
    expect(() => baseImageFromDockerfile('FROM node:99\n')).toThrow();
  });

  it('reads the Dockerfile of this repository', () => {
    const text = readFileSync(join(root, 'Dockerfile'), 'utf8');
    expect(baseImageFromDockerfile(text)).toMatch(
      /^node:24\.[\d.]+-bookworm-slim@sha256:[0-9a-f]{64}$/,
    );
  });
});

const GOOD_CONFIG = {
  User: 'node',
  WorkingDir: '/app',
  Env: [
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'NODE_VERSION=22.11.0',
    'YARN_VERSION=1.22.22',
    'NODE_ENV=production',
  ],
};

describe('checkImageConfig', () => {
  it('accepts a non-root user, /app as working directory and ordinary variables', () => {
    expect(checkImageConfig(GOOD_CONFIG)).toEqual([]);
  });

  it.each(['node', '1000', '1000:1000'])('accepts user %s', (user) => {
    expect(checkImageConfig({ ...GOOD_CONFIG, User: user })).toEqual([]);
  });

  it.each(['', 'root', '0', '0:0', 'root:root'])('rejects user %j', (user) => {
    const violations = checkImageConfig({ ...GOOD_CONFIG, User: user });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ rule: 'user' });
    expect(violations[0].message).toEqual(expect.any(String));
  });

  it('rejects a missing user', () => {
    const { User: _unused, ...withoutUser } = GOOD_CONFIG;
    expect(checkImageConfig(withoutUser)).toEqual([expect.objectContaining({ rule: 'user' })]);
  });

  it.each(['', '/', '/app/apps/api', '/srv/app', '/app/'])(
    'rejects working directory %j',
    (dir) => {
      expect(checkImageConfig({ ...GOOD_CONFIG, WorkingDir: dir })).toEqual([
        expect.objectContaining({ rule: 'workdir' }),
      ]);
    },
  );

  it.each([
    'POSTGRES_PASSWORD',
    'FLOVU_SESSION_SECRET',
    'RETELL_API_TOKEN',
    'FLOVU_OPERATOR_KEY',
    'STRIPE_SECRET_KEY',
    'PGHOST',
    'PGPASSWORD',
    'PGUSER',
    'db_password',
    'SENTRY_DSN',
    'SMTP_AUTH',
    'MAIL_PRIVATE',
    'FLOVU_PRIVATE_KEY_FILE',
  ])('rejects the variable %s', (name) => {
    const violations = checkImageConfig({ ...GOOD_CONFIG, Env: [...GOOD_CONFIG.Env, `${name}=x`] });
    expect(violations).toEqual([expect.objectContaining({ rule: 'env', name })]);
  });

  // Eine Verbindungs-URL trägt Benutzer und Passwort in sich, auch ohne verräterischen Namensteil.
  it('rejects a connection URL in DATABASE_URL', () => {
    const config = { ...GOOD_CONFIG, Env: [...GOOD_CONFIG.Env, 'DATABASE_URL=postgres://x'] };
    expect(checkImageConfig(config)).toEqual([
      expect.objectContaining({ rule: 'env', name: 'DATABASE_URL' }),
    ]);
  });

  it('judges a variable by its name, not by its value', () => {
    const config = { ...GOOD_CONFIG, Env: ['GREETING=PASSWORD-SECRET-TOKEN-KEY', 'LABEL=PGHOST'] };
    expect(checkImageConfig(config)).toEqual([]);
  });

  it('reports a variable without value by its name', () => {
    const config = { ...GOOD_CONFIG, Env: [...GOOD_CONFIG.Env, 'PGPASSWORD'] };
    expect(checkImageConfig(config)).toEqual([
      expect.objectContaining({ rule: 'env', name: 'PGPASSWORD' }),
    ]);
  });

  it('never repeats the value of a variable in its findings', () => {
    const marker = 'erfundener-kontrollwert-7f3a9c';
    const config = {
      User: 'root',
      WorkingDir: '/srv',
      Env: [`FLOVU_SESSION_SECRET=${marker}`, `PGPASSWORD=${marker}`, `PGHOST=${marker}.invalid`],
    };
    const violations = checkImageConfig(config);
    expect(violations.length).toBeGreaterThanOrEqual(5);
    const names = violations.filter((v) => v.rule === 'env').map((v) => v.name);
    expect(names).toEqual(['FLOVU_SESSION_SECRET', 'PGPASSWORD', 'PGHOST']);
    expect(JSON.stringify(violations)).not.toContain(marker);
    for (const v of violations.filter((v) => v.rule === 'env')) {
      expect(v.message).toContain(v.name);
    }
  });

  it('treats a missing variable list as empty', () => {
    const { Env: _unused, ...withoutEnv } = GOOD_CONFIG;
    expect(checkImageConfig(withoutEnv)).toEqual([]);
  });

  it('reports every violation, not only the first', () => {
    const config = { User: '0', WorkingDir: '/', Env: ['PGUSER=x'] };
    expect(checkImageConfig(config).map((v) => v.rule)).toEqual(['user', 'workdir', 'env']);
  });

  it('accepts empty or missing OnBuild and Volumes', () => {
    const good = { User: 'node', WorkingDir: '/app', Env: [] };
    expect(checkImageConfig({ ...good, OnBuild: null, Volumes: null })).toEqual([]);
    expect(checkImageConfig({ ...good, OnBuild: [], Volumes: {} })).toEqual([]);
  });

  it('rejects build triggers', () => {
    const good = { User: 'node', WorkingDir: '/app', Env: [] };
    expect(checkImageConfig({ ...good, OnBuild: ['RUN echo'] })).toEqual([
      expect.objectContaining({ rule: 'onbuild' }),
    ]);
  });

  it('rejects declared volumes', () => {
    const good = { User: 'node', WorkingDir: '/app', Env: [] };
    expect(checkImageConfig({ ...good, Volumes: { '/data': {} } })).toEqual([
      expect.objectContaining({ rule: 'volumes' }),
    ]);
  });

  it('accepts NODE_ENV=production without VITEST in target app', () => {
    expect(checkImageConfig(GOOD_CONFIG, 'app')).toEqual([]);
  });

  it.each([[[]], [['NODE_ENV=development']], [['NODE_ENV=']], [['NODE_ENV']]])(
    'rejects target app without NODE_ENV=production: %j',
    (env) => {
      expect(checkImageConfig({ ...GOOD_CONFIG, Env: env }, 'app')).toEqual([
        expect.objectContaining({ rule: 'node_env' }),
      ]);
    },
  );

  it.each(['VITEST=true', 'VITEST=', 'VITEST'])('rejects %s in target app', (variable) => {
    const config = { ...GOOD_CONFIG, Env: [...GOOD_CONFIG.Env, variable] };
    expect(checkImageConfig(config, 'app')).toEqual([expect.objectContaining({ rule: 'vitest' })]);
  });

  it('does not require NODE_ENV in target ops', () => {
    expect(checkImageConfig({ ...GOOD_CONFIG, Env: [] }, 'ops')).toEqual([]);
  });
});

describe('findSecretAssignments', () => {
  it('finds nothing in ordinary build steps and labels', () => {
    const texts = [
      'ENV NODE_VERSION=24.22.3',
      'RUN /bin/sh -c ARCH= OPENSSL_ARCH= && dpkgArch="$(dpkg --print-architecture)"',
      'export GNUPGHOME="$(mktemp -d)"',
      'CMD ["node" "--import" "./apps/api/demo/enable-ts.mjs" "apps/api/src/server.ts"]',
      'org.opencontainers.image.version=24-bookworm-slim',
    ];
    expect(findSecretAssignments(texts)).toEqual([]);
  });

  it('names every assignment with a secret word once, in order of appearance', () => {
    const texts = [
      'RUN FLOVU_SESSION_SECRET=abc pnpm build',
      'ENV PGPASSWORD=x DATABASE_URL=postgres://x SENTRY_DSN=y',
      'ARG STRIPE_SECRET_KEY=z',
      'RUN FLOVU_SESSION_SECRET=abc again',
    ];
    expect(findSecretAssignments(texts)).toEqual([
      'FLOVU_SESSION_SECRET',
      'PGPASSWORD',
      'DATABASE_URL',
      'SENTRY_DSN',
      'STRIPE_SECRET_KEY',
    ]);
  });

  it('never returns a value', () => {
    const marker = 'erfundener-kontrollwert-91c2';
    const found = findSecretAssignments([`RUN API_TOKEN=${marker} x`, `db_password=${marker}`]);
    expect(found).toEqual(['API_TOKEN', 'db_password']);
    expect(JSON.stringify(found)).not.toContain(marker);
  });
});

describe('historyFindings', () => {
  const key = `${'sk_' + 'live_'}${tail}`;

  it('names secret assignments and the build steps and labels that carry key material', () => {
    const steps = ['USER node', `RUN |1 BUILD_INFO=${key} /bin/sh -c true`, 'ENV PGPASSWORD=x'];
    const labels = { 'org.example.note': key, version: '1' };
    const found = historyFindings(steps, labels);
    expect(found).toEqual({
      assigned: ['PGPASSWORD'],
      keySteps: [2],
      keyLabels: ['org.example.note'],
    });
    expect(JSON.stringify(found)).not.toContain(key);
  });

  it('finds nothing in ordinary steps', () => {
    expect(historyFindings(['USER node', 'WORKDIR /app'], null)).toEqual({
      assigned: [],
      keySteps: [],
      keyLabels: [],
    });
  });

  it('refuses an empty history', () => {
    expect(() => historyFindings([], {})).toThrow();
  });
});

describe('makeRedactor', () => {
  it('hides a value and its URL-encoded form', () => {
    const redact = makeRedactor(['p@ss word/1']);
    expect(redact('a p@ss word/1 b p%40ss%20word%2F1 c')).toBe('a *** b *** c');
  });

  it('ignores values too short to be a secret', () => {
    expect(makeRedactor(['ab', undefined, ''])('ab cd')).toBe('ab cd');
  });
});

// Die Image-Prüfung migriert und schreibt: nur gegen eine erkennbare Wegwerf-Datenbank.
describe('checkThrowawayDatabase', () => {
  it.each(['fluvo_image_check', 'ci_image_check'])('accepts %s', (name) => {
    expect(checkThrowawayDatabase({ PGDATABASE: name })).toEqual({ ok: true });
  });

  it.each([
    undefined,
    '',
    'fluvo',
    'fluvo_test',
    'fluvo_pilot',
    'fluvo_pilot_image_check',
    'image_check',
    'fluvo_image_check_x',
    'FLUVO_IMAGE_CHECK',
  ])('rejects %j', (name) => {
    const result = checkThrowawayDatabase(name === undefined ? {} : { PGDATABASE: name });
    expect(result.ok).toBe(false);
    expect(result.reason).toEqual(expect.any(String));
  });
});
