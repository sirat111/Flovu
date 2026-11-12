// Modulgrenze nach Briefing §5.1: `packages/modules/*` importiert nur `@fluvo/core`,
// `@fluvo/schemas`, `@fluvo/db` sowie npm-Pakete und Node-Builtins — nie ein anderes Modul.
// Module sprechen miteinander ausschließlich über Events des Kerns.
//
// Das Pfadmuster lässt den Zwischenschritt `__fixtures__/` zu, damit der Test
// `packages/modules/test/module-boundary.test.ts` die Regel an absichtlich verbotenen
// Importen nachweisen kann. Echte Module liegen nie unter `__fixtures__/`; für sie gilt die
// Regel unverändert. `pnpm depcruise` schließt `__fixtures__` und die Build-Ausgabe `/dist/` per
// `--exclude` aus: Die nachgeladenen Chunks importieren einander im Kreis, das sagt nichts über den Quelltext.
const MODULE = '^packages/modules/(?:__fixtures__/)?([^/]+)/';
const SAME_MODULE = '^packages/modules/(?:__fixtures__/)?$1/';

// Oberflaechen-Apps (apps/*, ausser apps/api): nur @fluvo/schemas, npm-Pakete und Node-Builtins.
// Die Backend-App apps/api ist ausgenommen (negatives Lookahead). Wie bei MODULE laesst das Muster
// den Zwischenschritt `__fixtures__/` zu, damit `apps/web-staff/test/module-boundary.test.ts` die
// Regel an absichtlich verbotenen Importen nachweist; `pnpm depcruise` schliesst `__fixtures__` aus.
const SURFACE_APP = '^apps/(?!api(?:/|$))([^/]+)/(?:__fixtures__/)?';
const SAME_SURFACE_APP = '^apps/$1/';
// Browser-Code einer Oberflaechen-App (alles unter src/, auch in einem Fixture-Unterordner). Zwei
// einfache Muster statt einer optionalen Gruppe mit Wiederholung, die dependency-cruiser als
// unsicheren regulaeren Ausdruck ablehnt.
const SURFACE_APP_SRC = [
  '^apps/(?!api(?:/|$))[^/]+/src/',
  '^apps/(?!api(?:/|$))[^/]+/__fixtures__/[^/]+/src/',
];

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
      name: 'app-allowed-deps',
      comment:
        'Oberflaechen-Apps (apps/*, ausser apps/api) duerfen nur @fluvo/schemas (Zod/Typen), npm-Pakete und Node-Builtins importieren — nie @fluvo/core oder @fluvo/db (die pg hereinziehen, ADR 0020) und kein anderes Repo-Paket. Backend bleibt apps/api. Regel 2 sinngemaess fuer Apps (ADR 0034).',
      severity: 'error',
      from: { path: SURFACE_APP },
      to: {
        dependencyTypesNot: ['core'],
        // Erlaubt: eigene App-Dateien, @fluvo/schemas sowie npm-Pakete/Node-Builtins.
        pathNot: [SAME_SURFACE_APP, '^packages/schemas/', '(?:^|/)node_modules/'],
      },
    },
    {
      name: 'app-src-no-node-builtins',
      comment:
        'Browser-Code einer Oberflaechen-App (src/) darf keine Node-Builtins importieren — dort laeuft kein Node, ein solcher Import waere Server-Code im Browser. Ausgenommen sind Testdateien (*.test.ts/x, auch unter src/) und alles ausserhalb von src/ wie vite.config.ts (ADR 0034).',
      severity: 'error',
      from: { path: SURFACE_APP_SRC, pathNot: '\\.test\\.tsx?$' },
      to: { dependencyTypes: ['core'] },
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
        'Der Wartungs-Eingang @fluvo/db/maintenance schreibt als Migrator ohne withTenant (ADR 0029). Erlaubt nur in packages/db, Werkzeugen unter tools/, der Vorführung apps/api/demo und den Betreiber-Skripten apps/api/ops — nie in Laufzeitcode (apps/*/src, packages/core/src, packages/modules).',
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
        'Produktionscode (src/) importiert nie Test-Helfer — weder `@fluvo/db/testing` noch sonst etwas unter einem test/-Ordner. Sonst rutschen Test-Seeds und Test-Verbindungen in den Betrieb. Testdateien neben dem Code (*.test.ts/tsx) sind kein Produktionscode und dürfen gemeinsame Helfer aus test/ nutzen.',
      severity: 'error',
      from: { path: '^(?:apps|packages)/.+/src/', pathNot: '\\.test\\.tsx?$' },
      to: { path: '^(?:apps|packages)/.+/test/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
      mainFields: ['main', 'types', 'typings'],
    },
    skipAnalysisNotInRules: true,
  },
};
