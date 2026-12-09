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

// Oberflaechen-Apps (apps/*, ausser apps/api und apps/backup): nur @fluvo/schemas, npm-Pakete und
// Node-Builtins. Die Backend-App apps/api und der Sicherungs-Container apps/backup sind ausgenommen
// (negatives Lookahead); fuer apps/backup gilt die eigene Regel backup-allowed-deps (ADR 0062 D4).
// Wie bei MODULE laesst das Muster
// den Zwischenschritt `__fixtures__/` zu, damit `apps/web-staff/test/module-boundary.test.ts` die
// Regel an absichtlich verbotenen Importen nachweist; `pnpm depcruise` schliesst `__fixtures__` aus.
const NOT_SURFACE = '(?!(?:api|backup)(?:/|$))';
const SURFACE_APP = `^apps/${NOT_SURFACE}([^/]+)/(?:__fixtures__/)?`;
const SAME_SURFACE_APP = '^apps/$1/';
// Browser-Code einer Oberflaechen-App (alles unter src/, auch in einem Fixture-Unterordner). Zwei
// einfache Muster statt einer optionalen Gruppe mit Wiederholung, die dependency-cruiser als
// unsicheren regulaeren Ausdruck ablehnt.
const SURFACE_APP_SRC = [
  `^apps/${NOT_SURFACE}[^/]+/src/`,
  `^apps/${NOT_SURFACE}[^/]+/__fixtures__/[^/]+/src/`,
];
// Sicherungs-Container (ADR 0062 D4): der pg-Treiber nur im Adapter-Ordner, die S3-Bibliothek nur im
// Speicher-Adapter. Gegenprobe-Fixtures liegen unter apps/backup/__fixtures__/ und fallen nicht darunter.
const BACKUP_APP = '^apps/backup/';
const BACKUP_PG_ADAPTER = '^apps/backup/src/database/';
const BACKUP_S3_ADAPTER = '^apps/backup/src/storage/s3\\.ts$';
// Betreiber-Bereich (ADR 0069 A): sein Datenbank-Zugang und der Code, der ihn benutzen darf. Die echten Orte
// stehen in OPERATOR_PLACES (exportiert und in packages/db/test/operator-import-rule.test.ts belegt). Die Regeln
// zählen zusätzlich Orte unter __fixtures__ dazu, damit derselbe Test sie an Gegenproben nachweisen kann; `pnpm
// depcruise` schließt __fixtures__ aus, dort wirken sie also nie.
const OPERATOR_DB = '^packages/db/src/operator/';
const OPERATOR_FEATURE_CODE = [
  '^packages/modules/billing/src/operator/',
  '^packages/core/src/operator-auth/',
  '^apps/api/src/operator/',
  '^apps/api/ops/operator-',
];
const OPERATOR_PLACES = {
  // Betreiber-Code: der Zugang selbst und alles, was ihn benutzen soll. Er erreicht den Restaurant-Weg nie.
  operatorCode: [OPERATOR_DB, ...OPERATOR_FEATURE_CODE],
  // Wer den Zugang erreichen darf: der Betreiber-Code und die Tests von packages/db, nicht aber deren Helfer,
  // die als @fluvo/db/testing an Tests anderer Pakete hinausgehen. Dazu die Tests des Betreiber-Codes in Kern und API
  // (ADR 0070); sie sind selbst kein Betreiber-Code.
  mayReachOperatorDb: [
    OPERATOR_DB,
    '^packages/db/test/(?!helpers/)',
    ...OPERATOR_FEATURE_CODE,
    '^packages/core/test/operator-auth/',
    '^apps/api/test/operator/',
    // Der Abschnitt der Vorführung zur Betreiber-Anmeldung: Er legt ein Konto über den Befehl an und zeigt das
    // Protokoll, wie die Tests oben.
    '^apps/api/demo/demo-operator-',
  ],
};
// Einhängestelle der Betreiber-Wege (ADR 0070): `app.ts` hängt `/api/operator` ein, `server.ts` liest beim Start die
// Einstellungen des Bereichs. Beide dürfen nur den Betreiber-Ordner der API unmittelbar importieren, nichts anderes
// vom Betreiber-Code (Regel operator-mount-only-through-api-folder). Wer die App baut — Server, Tests und Vorführung —
// erreicht den Betreiber-Zugang damit zwangsläufig über app.ts; dieser eine Weg ist erlaubt, jeder andere nicht
// (Regeln operator-db-unreachable-outside-operator-code und operator-code-imported-only-by-operator-places).
const OPERATOR_MOUNT = ['^apps/api/src/app\\.ts$', '^apps/api/src/server\\.ts$'];
const APP_BUILDERS = [...OPERATOR_MOUNT, '^apps/api/test/', '^apps/api/demo/'];
// Konto-Schreibfunktionen des Betreiber-Bereichs (ADR 0070 Punkt 6): `@fluvo/core/operator-account-admin`. Nur die
// Befehle auf dem Server (apps/api/ops/operator-*) duerfen sie erreichen, nie der Web-Teil.
const OPERATOR_ACCOUNT_ADMIN = '^packages/core/src/operator-auth/account-admin/';
const OPERATOR_FIXTURES = {
  operatorCode: [
    '^apps/api/__fixtures__/operator-restaurant-path/',
    '^apps/api/__fixtures__/[^/]+/src/operator/',
    '^apps/api/__fixtures__/[^/]+/ops/operator-',
    '^packages/db/__fixtures__/[^/]+/src/operator/',
  ],
  mayReachOperatorDb: [
    '^apps/api/__fixtures__/[^/]+/src/operator/',
    '^packages/db/__fixtures__/[^/]+/test/(?!helpers/)',
  ],
};
// Positivliste: Was Betreiber-Code (der Zugang selbst eingeschlossen) in packages/db über beliebig viele Schritte
// erreichen darf. Alles andere dort ist verboten — with-tenant, der Laufzeit-Pool pool.ts, der Restaurant-Eingang
// index.ts, der Wartungs-Eingang maintenance/ und die Test-Helfer unter test/. Ein neuer Eintrag braucht eine
// Begründung wie die hier.
const OPERATOR_DB_REACHABLE = [
  // Der Betreiber-Eingang @fluvo/db/operator mit seinem eigenen Pool (fluvo_operator) und dem Protokoll-Helfer.
  OPERATOR_DB,
  // Pool-Erzeugung, Zeitlimits, Fehlerprotokoll und Transaktion ohne den Laufzeit-Pool; der Betreiber-Pool baut
  // darauf auf, damit er Verbindungen bei Fehlern genauso verwirft wie der Laufzeit-Pool.
  '^packages/db/src/pool-core\\.ts$',
  // TLS zur Datenbank (Q32): Der Betreiber-Pool verbindet sich mit denselben Einstellungen wie jeder andere Weg.
  '^packages/db/src/database-tls\\.ts$',
  // Tabellen-Beschreibungen für drizzle und den Typ Tx. Sie öffnen keinen Zugang; was die Rolle lesen darf,
  // entscheidet die Datenbank.
  '^packages/db/src/schema/',
];
// Ein Paket des Arbeitsbereichs nach pnpm-workspace.yaml: apps/*, packages/modules/*, die übrigen packages/* und
// tools/osm-streets, das einzige Werkzeug dort und das einzige, das `pnpm depcruise` mitprüft. Die Gruppe ist der
// Ordner des Pakets. pnpm zählt nur Ordner mit package.json; das Muster nimmt jeden Ordner dieser Ebene (etwa auch
// packages/modules/test) und grenzt damit eher strenger ab.
const WORKSPACE_PACKAGE =
  '^(apps/[^/]+|packages/modules/[^/]+|packages/(?!modules/)[^/]+|tools/osm-streets)/';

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
      name: 'backup-allowed-deps',
      comment:
        'Der Sicherungs-Container apps/backup importiert nur eigene Dateien, npm-Pakete und Node-Builtins — nie ein Repo-Paket (core, db, schemas, Module) und nie apps/api. Er ist Betrieb, kein zweiter fluvo-Dienst (ADR 0062 D4).',
      severity: 'error',
      from: { path: BACKUP_APP },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [BACKUP_APP, '(?:^|/)node_modules/'],
      },
    },
    {
      name: 's3-only-in-storage-adapter',
      comment:
        'Die S3-Bibliothek (@aws-sdk/*) darf nur im Speicher-Adapter apps/backup/src/storage/s3.ts auftauchen (Regel 10: Anbieter hinter Adaptern, ADR 0062).',
      severity: 'error',
      from: { pathNot: [BACKUP_S3_ADAPTER, '(?:^|/)node_modules/'] },
      to: { path: '(?:^|/)@aws-sdk/' },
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
      name: 'no-tools-in-runtime',
      comment:
        'Werkzeuge unter tools/ laufen nur auf dem Rechner des Betreibers und fehlen im Image. Laufzeitcode, Betreiber-Skripte und Pakete importieren sie nie; erlaubt bleiben Vorführung und Tests.',
      severity: 'error',
      from: { path: ['^apps/[^/]+/src/', '^apps/api/ops/', '^packages/'] },
      to: { path: '^tools/' },
    },
    {
      name: 'operator-code-only-via-operator-db',
      comment:
        'Betreiber-Code erreicht die Datenbank nur über @fluvo/db/operator (fluvo_operator), nie über den Restaurant-Weg @fluvo/db mit withTenant, getDb und runInTransaction oder einen anderen Eingang von packages/db (ADR 0069 A). Braucht er etwas von dort (etwa sql), reicht es @fluvo/db/operator weiter.',
      severity: 'error',
      from: {
        path: [...OPERATOR_FEATURE_CODE, '^apps/api/__fixtures__/operator-restaurant-path/'],
      },
      to: { path: '^packages/db/', pathNot: OPERATOR_DB },
    },
    {
      name: 'operator-db-unreachable-outside-operator-code',
      comment:
        'Der Betreiber-Zugang @fluvo/db/operator meldet sich als fluvo_operator an (ADR 0069 A). Erreichen dürfen ihn — unmittelbar oder über beliebig viele Schritte — nur sein eigener Ordner packages/db/src/operator, die Tests von packages/db (nicht deren Helfer, die als @fluvo/db/testing hinausgehen), der Betreiber-Ordner des Abrechnungs-Moduls packages/modules/billing/src/operator, die Betreiber-Anmeldung packages/core/src/operator-auth, der Betreiber-Ordner apps/api/src/operator und die Betreiber-Skripte apps/api/ops/operator-*. Sonst kein Ort, auch nicht über einen Betreiber-Ort oder eine Testdatei, die ihn weiterreicht, und nicht als Weiterreichung an anderer Stelle in packages/db. Die spätere Einhängestelle der Betreiber-Routen kommt mit den Routen.',
      severity: 'error',
      from: {
        pathNot: [
          ...OPERATOR_PLACES.mayReachOperatorDb,
          ...OPERATOR_FIXTURES.mayReachOperatorDb,
          ...APP_BUILDERS,
          '(?:^|/)node_modules/',
        ],
      },
      to: { path: OPERATOR_DB, reachable: true },
    },
    {
      name: 'operator-code-imported-only-by-operator-places',
      comment:
        'Ergänzt die Regel über beliebig viele Schritte um die, die die App bauen (app.ts, server.ts, Tests und Vorführung): Sie erreichen den Betreiber-Zugang zwangsläufig über die Einhängestelle app.ts. Unmittelbar importieren darf Betreiber-Code (Zugang, Abrechnung, Anmeldung im Kern, Betreiber-Ordner der API, Betreiber-Befehle) deshalb nur, wer ihn erreichen darf, und die Einhängestelle selbst (ADR 0070). Jede andere Kette in den Betreiber-Code fiele an ihrem letzten Glied auf.',
      severity: 'error',
      from: {
        pathNot: [
          ...OPERATOR_PLACES.mayReachOperatorDb,
          ...OPERATOR_FIXTURES.mayReachOperatorDb,
          ...OPERATOR_FIXTURES.operatorCode,
          ...OPERATOR_MOUNT,
          '(?:^|/)node_modules/',
        ],
      },
      to: { path: OPERATOR_PLACES.operatorCode },
    },
    {
      name: 'operator-mount-only-through-api-folder',
      comment:
        'Die Einhängestelle app.ts und der Server-Start server.ts importieren vom Betreiber-Code nur den Betreiber-Ordner der API (apps/api/src/operator), nie den Zugang @fluvo/db/operator, die Anmeldung im Kern oder die Befehle unmittelbar (ADR 0070).',
      severity: 'error',
      from: { path: OPERATOR_MOUNT },
      to: { path: OPERATOR_PLACES.operatorCode, pathNot: '^apps/api/src/operator/' },
    },
    {
      name: 'operator-code-reaches-only-allowed-db',
      comment:
        'Betreiber-Code, auch der Zugang packages/db/src/operator selbst, erreicht in packages/db über beliebig viele Schritte nur die Positivliste: den Betreiber-Eingang, pool-core.ts (ohne Laufzeit-Pool), database-tls.ts und das Schema. Nie with-tenant, pool.ts (getDb, getPool, runInTransaction), den Restaurant-Eingang packages/db/src/index.ts, den Wartungs-Eingang oder die Test-Helfer — auch nicht über ein Hilfsmodul, einen relativen Pfad oder @fluvo/core und ein Modul, die auf dem Restaurant-Eingang aufbauen (ADR 0069 A).',
      severity: 'error',
      from: { path: [...OPERATOR_PLACES.operatorCode, ...OPERATOR_FIXTURES.operatorCode] },
      to: { path: '^packages/db/', pathNot: OPERATOR_DB_REACHABLE, reachable: true },
    },
    {
      name: 'operator-account-admin-only-from-commands',
      comment:
        'Server und Befehl melden sich beide als fluvo_operator an; die Datenbank kann sie nicht unterscheiden (ADR 0070 Punkt 6). Konten anlegen, entsperren, abschalten und Passwort oder Code neu setzen gibt es deshalb nur per Befehl auf dem Server: Die Konto-Schreibfunktionen @fluvo/core/operator-account-admin erreicht der Web-Teil apps/api/src über keinen Weg, auch nicht über eine Datei, die sie weiterreicht. Erlaubt sind nur die Befehle apps/api/ops/operator-*.',
      severity: 'error',
      from: { path: ['^apps/api/src/', '^apps/api/__fixtures__/[^/]+/src/'] },
      to: { path: OPERATOR_ACCOUNT_ADMIN, reachable: true },
    },
    {
      name: 'operator-client-stays-out-of-test-helpers',
      comment:
        'Die Test-Verbindung als fluvo_operator (packages/db/test/helpers/operator-client.ts) erreicht kein anderer Helfer, auch nicht über Zwischenschritte. Sonst ginge sie über den Index als @fluvo/db/testing an Tests und die Vorführung anderer Pakete hinaus (ADR 0069 A).',
      severity: 'error',
      from: {
        path: ['^packages/db/test/helpers/', '^packages/db/__fixtures__/[^/]+/test/helpers/'],
        pathNot: '/operator-client\\.ts$',
      },
      to: {
        path: [
          '^packages/db/test/helpers/operator-client\\.ts$',
          '^packages/db/__fixtures__/[^/]+/test/helpers/operator-client\\.ts$',
        ],
        reachable: true,
      },
    },
    {
      name: 'no-relative-import-into-other-package',
      comment:
        'Ein anderes Paket des Arbeitsbereichs wird nur über seinen Namen importiert (@fluvo/db, @fluvo/db/operator …), nie über einen relativen Pfad in seinen Ordner. Sonst ginge der Import an den Eingängen (exports) des Pakets vorbei, und Regeln, die dort ansetzen, sähen ihn nicht.',
      severity: 'error',
      from: { path: WORKSPACE_PACKAGE },
      to: { dependencyTypes: ['local'], pathNot: ['^$1/', '(?:^|/)node_modules/'] },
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
        'Der pg-Treiber (node-postgres), verwandte Pakete (pg-pool, pg-native, pg-cursor, postgres) und die Treiber-Eingänge von drizzle (drizzle-orm/node-postgres, postgres-js, pg-proxy, pglite, neon*, vercel-postgres), über die eine Datei eine eigene Verbindung öffnet, dürfen nur innerhalb packages/db auftauchen (Regel 10: Anbieter hinter Adaptern; einziger DB-Zugang ist withTenant). Direkte Importe außerhalb packages/db sind verboten; der Abfrage-Baukasten drizzle-orm selbst öffnet keine Verbindung und bleibt erlaubt. Einzige Ausnahme: apps/backup/src/database/, der Adapter des Sicherungs-Containers mit der nur lesenden Rolle fluvo_backup (ADR 0062).',
      severity: 'error',
      from: { pathNot: ['^packages/db/', BACKUP_PG_ADAPTER, '(?:^|/)node_modules/'] },
      to: {
        path: [
          '(?:^|/)(?:pg|pg-pool|pg-native|pg-cursor|postgres)(?:/|$)',
          '(?:^|/)drizzle-orm/(?:node-postgres|postgres-js|pg-proxy|pglite|neon[^/]*|vercel-postgres)(?:/|$)',
        ],
      },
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

// Nicht Teil der Konfiguration von dependency-cruiser (es liest nur `forbidden` und `options`): die echten
// Betreiber-Orte, für den Mustertest in packages/db/test/operator-import-rule.test.ts.
Object.defineProperty(module.exports, 'operatorPlaces', {
  value: OPERATOR_PLACES,
  enumerable: false,
});
Object.defineProperty(module.exports, 'operatorDbReachable', {
  value: OPERATOR_DB_REACHABLE,
  enumerable: false,
});
// Einhängestelle und wer die App baut, für den Mustertest in packages/db/test/operator-mount-rule.test.ts.
Object.defineProperty(module.exports, 'operatorMount', {
  value: { mount: OPERATOR_MOUNT, appBuilders: APP_BUILDERS },
  enumerable: false,
});
