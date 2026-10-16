// Modulgrenze nach Briefing §5.1: `packages/modules/*` importiert nur `@fluvo/core`,
// `@fluvo/schemas`, `@fluvo/db` sowie npm-Pakete und Node-Builtins — nie ein anderes Modul.
// Module sprechen miteinander ausschließlich über Events des Kerns.
//
// Das Pfadmuster lässt den Zwischenschritt `__fixtures__/` zu, damit der Test
// `packages/modules/test/module-boundary.test.ts` die Regel an absichtlich verbotenen
// Importen nachweisen kann. Echte Module liegen nie unter `__fixtures__/`; für sie gilt die
// Regel unverändert. `pnpm depcruise` schließt `__fixtures__` per `--exclude` aus.
const MODULE = '^packages/modules/(?:__fixtures__/)?([^/]+)/';
const SAME_MODULE = '^packages/modules/(?:__fixtures__/)?$1/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module',
      comment:
        'Ein Modul importiert ein anderes Modul. Module sprechen nur über Events des Kerns miteinander.',
      severity: 'error',
      from: { path: MODULE },
      to: { path: MODULE, pathNot: SAME_MODULE },
    },
    {
      name: 'module-allowed-deps',
      comment:
        'Module dürfen nur @fluvo/core, @fluvo/schemas, @fluvo/db, npm-Pakete und Node-Builtins importieren.',
      severity: 'error',
      from: { path: MODULE },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [SAME_MODULE, '^packages/(?:core|schemas|db)/', '(?:^|/)node_modules/'],
      },
    },
    {
      name: 'core-allowed-deps',
      comment:
        'packages/core darf nur @fluvo/schemas, @fluvo/db, npm-Pakete und Node-Builtins importieren (ADR 0020: Schichtung core → db, nie in Module oder Apps).',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: ['^packages/core/', '^packages/(?:schemas|db)/', '(?:^|/)node_modules/'],
      },
    },
    {
      name: 'db-allowed-deps',
      comment:
        'packages/db darf nur @fluvo/schemas, npm-Pakete und Node-Builtins importieren — NIE aufwärts (core, modules, apps). ADR 0020: db ist Infrastruktur unter core.',
      severity: 'error',
      from: { path: '^packages/db/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: ['^packages/db/', '^packages/schemas/', '(?:^|/)node_modules/'],
      },
    },
    {
      name: 'no-maintenance-in-runtime',
      comment:
        'Der Wartungs-Eingang @fluvo/db/maintenance schreibt als Migrator ohne withTenant (ADR 0029). Erlaubt nur in packages/db, Werkzeugen unter tools/ und der Vorführung apps/api/demo — nie in Laufzeitcode (apps/*/src, packages/core/src, packages/modules).',
      severity: 'error',
      from: {
        path: [
          '^apps/[^/]+/src/',
          '^packages/core/src/',
          // Gegenprobe-Fixture des Regel-Tests (no-maintenance-in-runtime.test.ts)
          '^packages/core/__fixtures__/maintenance-in-src/src/',
          '^packages/modules/',
        ],
      },
      to: { path: '^packages/db/src/maintenance/' },
    },
    {
      name: 'no-circular',
      comment:
        'Keine zyklischen Abhängigkeiten zwischen Paketen/Modulen (ADR 0020: azyklisch core → db → schemas).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-direct-pg',
      comment:
        'Der pg-Treiber (node-postgres) und verwandte Pakete (pg-pool, pg-native, pg-cursor, postgres) dürfen nur innerhalb packages/db auftauchen (Regel 10: Anbieter hinter Adaptern; einziger DB-Zugang ist withTenant). Direkte Importe außerhalb packages/db sind verboten.',
      severity: 'error',
      from: { pathNot: ['^packages/db/', '(?:^|/)node_modules/'] },
      to: { path: '(?:^|/)(?:pg|pg-pool|pg-native|pg-cursor|postgres)(?:/|$)' },
    },
    {
      name: 'no-testing-helpers-in-src',
      comment:
        'Produktionscode (src/) importiert nie Test-Helfer — weder `@fluvo/db/testing` noch sonst etwas unter einem test/-Ordner. Sonst rutschen Test-Seeds und Test-Verbindungen in den Betrieb.',
      severity: 'error',
      from: { path: '^(?:apps|packages)/.+/src/' },
      to: { path: '^(?:apps|packages)/.+/test/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
      mainFields: ['main', 'types', 'typings'],
    },
    skipAnalysisNotInRules: true,
  },
};
