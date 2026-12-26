// Prüft ein gebautes Image, ohne Docker: Dateiliste, Inhalt nach Schlüsseln, Dateien außerhalb von /app,
// Laufzeit-Einstellungen, Bau-Verlauf, Migrations-Journal und Ziel-Datenbank (ADR 0059 Frage 3; Ziel
// `backup`: ADR 0062). Rein, damit die Regeln ohne Image testbar sind; das Einsammeln macht cli.mjs.
//
// Feste Regeln: Namen und Ordner werden ohne Groß-/Kleinschreibung verglichen; freigegeben wird ein
// konkreter Ort, kein „irgendwo darunter“; dieselben Muster stehen in .dockerignore.
//
// Grenze: Daten im Inhalt einer erlaubten Datei (eine .ts in src, eine Migration im Journal, ein
// Symbol-PNG) erkennt eine Prüfung nach Ort und Dateiart nicht. Die Schlüssel-Suche fängt nur bekannte
// Schlüsselformen; alles andere fängt nur das Review.

import { dockerfileImage } from '../pin-check/pin-check.mjs';

/**
 * @typedef {'app' | 'ops' | 'backup'} Target
 * @typedef {Map<string, string>} FileEntries
 * @typedef {{ path: string, change: string }} Change
 * @typedef {{ added: Record<string, string>, rewritten: string[], removed: string[] }} ExpectedChanges
 * @typedef {{
 *   User?: string, WorkingDir?: string, Env?: string[] | null, OnBuild?: string[] | null,
 *   Volumes?: Record<string, unknown> | null, ExposedPorts?: Record<string, unknown> | null,
 *   Entrypoint?: string[] | null, Cmd?: string[] | null, Labels?: Record<string, string> | null
 * }} ImageConfig
 * @type {string[]}
 */
export const TARGETS = ['app', 'ops', 'backup'];

// Die Workspace-Pakete, die das Server-Image installiert (ein Einheitstest gleicht sie mit
// pnpm-workspace.yaml ab). Nur an diesen Orten und an der Wurzel liegt ein node_modules-Ordner.
export const WORKSPACE_PACKAGES = [
  'apps/api',
  'apps/web-staff',
  'apps/web-operator',
  'packages/core',
  'packages/db',
  'packages/schemas',
  'packages/modules/printing',
  'packages/modules/voice',
];

// Entwicklungswerkzeuge gehören in kein Image. Auch das Umbau-Image `ops` hat nur Laufzeit-Pakete: Der
// Umbau-Läufer (apps/api/ops/migrate.ts, ADR 0064) nutzt den Migrator aus drizzle-orm, nicht drizzle-kit.
const DEV_TOOLS = new Set([
  'typescript',
  'vite',
  'vitest',
  'drizzle-kit',
  'eslint',
  'prettier',
  'playwright',
  '@playwright/test',
  'dependency-cruiser',
  'jsdom',
  'tsx',
  'esbuild',
]);

// Ordner mit Tests und Testdaten; in .dockerignore als `**/<name>` und `**/<name>/**` ausgeschlossen.
export const TEST_DIR_NAMES = [
  'test',
  'tests',
  '__tests__',
  '__fixtures__',
  'fixtures',
  '__mocks__',
  'testdata',
  'seed',
  'seeds',
  'e2e',
  'testing',
  '__snapshots__',
];
const TEST_DIRS = new Set(TEST_DIR_NAMES);
// Testdateien; in .dockerignore als `**/<muster>` ausgeschlossen.
export const TEST_FILE_GLOBS = [
  '*.test.*',
  '*.spec.*',
  '*.test-support.*',
  '*.fixture.*',
  '*.mock.*',
  '*.e2e.*',
];
const TEST_FILE = /\.(?:test|spec|test-support|fixture|mock|e2e)\.[^/]+$/;

/**
 * Liegt die Datei (Pfad relativ zum Repo oder zu /app) in einem Testordner oder ist sie eine Testdatei?
 * @param {string} path
 */
export function isTestPath(path) {
  const segments = path.toLowerCase().split('/');
  const base = segments.at(-1) ?? '';
  return segments.slice(0, -1).some((s) => TEST_DIRS.has(s)) || TEST_FILE.test(base);
}

/**
 * Glob-Muster, das einen Namen in jeder Groß-/Kleinschreibung trifft (für .dockerignore).
 * @param {string} name
 */
export function caseInsensitiveGlob(name) {
  return [...name]
    .map((c) =>
      c.toLowerCase() === c.toUpperCase() ? c : `[${c.toUpperCase()}${c.toLowerCase()}]`,
    )
    .join('');
}

// Name einer Migration, als Muster für .dockerignore und als Ausdruck hier — beide lassen dasselbe zu.
export const MIGRATION_FILE_GLOB = '[0-9][0-9][0-9][0-9]_*.sql';
const MIGRATION_FILE = '[0-9]{4}_[^/]*\\.sql';

// Der Befehl `operator-account` und was er aus seinem Ordner lädt (ADR 0071 Punkt 7): Er läuft im laufenden
// Programm-Container, deshalb liegt er im Programm-Image, als einziger Teil von apps/api/ops. Der Einstieg zuerst.
// operator-command-image.test.mjs gleicht die Liste mit den Importen und dem Dockerfile ab.
export const OPERATOR_COMMAND_FILES = [
  'apps/api/ops/operator-account.ts',
  'apps/api/ops/operator-account-args.ts',
  'apps/api/ops/operator-account-ports.ts',
  'apps/api/ops/operator-account-run.ts',
  'apps/api/ops/operator-account-terminal.ts',
  'apps/api/ops/ops-output.ts',
];

/** @param {string} text */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORKSPACE = `(?:${WORKSPACE_PACKAGES.map(escape).join('|')})`;
const SOURCE_PACKAGES = `(?:${WORKSPACE_PACKAGES.filter((d) => d.startsWith('packages/'))
  .map(escape)
  .join('|')})`;
const SOURCE_TREE = '(?:[^/]+/)*[^/]+\\.ts';

// Die Befehle der Telefon-KI, die Retell rufen (`voice:sync-agent`, `voice:publish-agent`, `voice:restore-agent`), mit allen
// Dateien, die sie brauchen. Sie liegen auch im Programm-Image: Nur das Programm hat auf dem Server einen Ausgang ins Internet
// und den Verwaltungs-Schlüssel. Alle arbeiten als Laufzeitrolle, nie als Migrator.
export const VOICE_AGENT_COMMAND_FILES = [
  'apps/api/ops/local-database.ts',
  'apps/api/ops/ops-output.ts',
  'apps/api/ops/ops-process.ts',
  'apps/api/ops/publish-voice-agent-args.ts',
  'apps/api/ops/publish-voice-agent-write.ts',
  'apps/api/ops/publish-voice-agent.ts',
  'apps/api/ops/restore-voice-agent-write.ts',
  'apps/api/ops/restore-voice-agent.ts',
  'apps/api/ops/run-publish-voice-agent.ts',
  'apps/api/ops/run-restore-voice-agent.ts',
  'apps/api/ops/run-sync-voice-agent.ts',
  'apps/api/ops/sync-voice-agent-args.ts',
  'apps/api/ops/sync-voice-agent-write.ts',
  'apps/api/ops/sync-voice-agent.ts',
  'apps/api/ops/voice-admin-config.ts',
];

// Positivliste je Bereich, Pfade relativ zu /app und kleingeschrieben: Was hier nicht steht, ist ein Fund.
const ALLOWED = {
  common: [
    /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
    new RegExp(`^${WORKSPACE}/package\\.json$`),
    new RegExp(`^apps/api/src/${SOURCE_TREE}$`),
    new RegExp(`^${SOURCE_PACKAGES}/src/${SOURCE_TREE}$`),
    /^apps\/api\/demo\/(?:enable-ts|ts-extension-resolver)\.mjs$/,
    // Genau das, was der Bau der Tablet-App erzeugt, an seinem Ort; der Ordner wird öffentlich ausgeliefert.
    // Neben Seite, Skript und Stil liegt je eine verdichtete Fassung (ADR 0035, Nachtrag).
    /^apps\/web-staff\/dist\/(?:manifest\.webmanifest|(?:index\.html|sw\.js|workbox-[0-9a-f]+\.js)(?:\.br|\.gz)?)$/,
    /^apps\/web-staff\/dist\/assets\/[^/]+\.(?:woff2|(?:js|css)(?:\.br|\.gz)?)$/,
    /^apps\/web-staff\/dist\/icons\/[^/]+\.png$/,
    // Die gebaute Betreiber-App (ADR 0071): nur Seite und Bündel, kein Service Worker, kein Manifest.
    /^apps\/web-operator\/dist\/index\.html$/,
    /^apps\/web-operator\/dist\/assets\/[^/]+\.(?:js|css|woff2)$/,
    // Das Journal der Migrationen: Der Server vergleicht damit beim Start den Stand der Datenbank.
    /^packages\/db\/migrations\/meta\/_journal\.json$/,
  ],
  // Nur das Programm-Image: genau die Dateien des Konto-Befehls und der Befehle der Telefon-KI, kein weiteres
  // Betreiber-Skript.
  app: [
    new RegExp(`^(?:${OPERATOR_COMMAND_FILES.map(escape).join('|')})$`),
    new RegExp(`^(?:${VOICE_AGENT_COMMAND_FILES.map(escape).join('|')})$`),
  ],
  ops: [
    new RegExp(`^packages/db/migrations/${MIGRATION_FILE}$`),
    /^packages\/db\/migrations\/meta\/[0-9]{4}_snapshot\.json$/,
    /^packages\/db\/drizzle\.config\.ts$/,
    /^apps\/api\/ops\/[^/]+\.ts$/,
  ],
  // Das Sicherungs-Image enthält nur sein Programm (ADR 0062): keine gemeinsamen Pakete, keinen Server,
  // keine Migrationen. Die Abfragen haben einen festen Ort.
  backup: [
    /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
    /^apps\/backup\/package\.json$/,
    new RegExp(`^apps/backup/src/${SOURCE_TREE}$`),
    /^apps\/backup\/src\/database\/sql\/[^/]+\.sql$/,
  ],
};

// Die Orte echter Installationen je Ziel: die Wurzel und die installierten Workspace-Pakete.
const SERVER_NODE_MODULES = new RegExp(`^(?:${WORKSPACE}/)?node_modules(?:/|$)`);
const NODE_MODULES = {
  app: SERVER_NODE_MODULES,
  ops: SERVER_NODE_MODULES,
  backup: /^(?:apps\/backup\/)?node_modules(?:\/|$)/,
};

/** @param {Target} target */
const allowedFor = (target) =>
  target === 'backup' ? ALLOWED.backup : [...ALLOWED.common, ...ALLOWED[target]];

// Überall verboten, auch in node_modules.
const BACKUP_FILE = /\.(?:dump|backup|bak|pgdump)(?:\.[^/]*)?$|\.sql\.(?:gz|xz|bz2|zst)$/;
const KEY_FILE = /\.(?:pem|key|p12|pfx|crt)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$|^\.npmrc$/;
const ENV_FILE = /^\.env(?:\..*)?$|\.env$/;
// In node_modules zusätzlich: Daten und Archive gehören in kein Paket, das der Server lädt.
const DATA_FILE = /\.(?:csv|sql|tar|tgz|zip|gz|bz2|xz|zst|7z)$/;

// Paketnamen hinter jedem `node_modules`-Ordner, auch die Ordner des pnpm-Speichers
// (`.pnpm/@scope+name@1.2.3_peer/…`).
/** @param {string[]} segments */
function packageNames(segments) {
  /** @type {string[]} */
  const names = [];
  segments.forEach((segment, i) => {
    if (segment !== 'node_modules') return;
    const first = segments[i + 1];
    if (first === undefined) return;
    if (first === '.pnpm') {
      const entry = segments[i + 2];
      if (entry === undefined) return;
      const versionAt = entry.indexOf('@', 1);
      names.push((versionAt === -1 ? entry : entry.slice(0, versionAt)).replace('+', '/'));
      return;
    }
    const second = segments[i + 2];
    names.push(first.startsWith('@') && second !== undefined ? `${first}/${second}` : first);
  });
  return names;
}

/**
 * @param {string} path
 * @param {Target} target
 */
function isForbidden(path, target) {
  if (!path.startsWith('/app/')) return true;
  const relative = path.slice('/app/'.length).toLowerCase();
  const segments = relative.split('/').filter((s) => s !== '');
  const base = segments.at(-1) ?? '';
  if (segments.some((s) => ENV_FILE.test(s) || s === '.git')) return true;
  if (BACKUP_FILE.test(base) || KEY_FILE.test(base)) return true;
  if (NODE_MODULES[target].test(relative)) {
    if (DATA_FILE.test(base)) return true;
    return packageNames(segments).some((name) => DEV_TOOLS.has(name));
  }
  // Ein node_modules-Ordner an anderer Stelle ist nie eine echte Installation.
  if (segments.includes('node_modules')) return true;
  // Versteckte Dateien und Ordner braucht kein fluvo-Bereich.
  if (segments.some((s) => s.startsWith('.'))) return true;
  // Fremde Pakete bringen eigene Tests mit; geprüft werden nur die Ordner von fluvo.
  if (isTestPath(relative)) return true;
  return !allowedFor(target).some((pattern) => pattern.test(relative));
}

/**
 * Alle verbotenen Pfade in der Reihenfolge der Eingabe; unbekanntes Ziel wirft.
 * @param {string[]} paths
 * @param {Target} target
 */
export function findForbiddenPaths(paths, target) {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  }
  return paths.filter((path) => isForbidden(path, target));
}

// Pflichtdateien je Ziel, zusätzlich zur Positivliste: Was erlaubt ist, muss nicht da sein. Ohne die Seite der
// Betreiber-App startete der Server mit eingeschaltetem Betreiber-Bereich nicht (ADR 0071 Punkt 1); ohne den
// Konto-Befehl ließe sich auf dem Server kein Konto anlegen (Punkt 7).
/** @type {Record<Target, string[]>} */
const REQUIRED = {
  app: [
    '/app/apps/web-operator/dist/index.html',
    ...OPERATOR_COMMAND_FILES.map((file) => `/app/${file}`),
  ],
  ops: [],
  backup: [],
};

/**
 * Pflichtdateien des Ziels, die in der Dateiliste fehlen; unbekanntes Ziel wirft.
 * @param {string[]} paths
 * @param {Target} target
 */
export function findMissingRequiredFiles(paths, target) {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  }
  const present = new Set(paths);
  return REQUIRED[target].filter((path) => !present.has(path));
}

/** @typedef {{ entries?: { tag: string, idx: number }[] } | null | undefined} Journal */
const MIGRATIONS_DIR = '/app/packages/db/migrations/';

/**
 * Migrationen und Snapshots, die das Journal von drizzle-kit nicht nennt — etwa eine untergeschobene
 * SQL-Datei mit gültigem Namen. Ein unlesbares Journal wirft, statt still nichts zu finden.
 * @param {Journal} journal
 */
function journalEntries(journal) {
  const entries = journal?.entries;
  const valid =
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every((e) => typeof e?.tag === 'string' && Number.isInteger(e?.idx));
  if (!valid) throw new Error('Migrations-Journal unlesbar oder leer.');
  return entries;
}

/**
 * @param {string[]} paths
 * @param {Journal} journal
 */
export function findUnjournaledMigrations(paths, journal) {
  const entries = journalEntries(journal);
  const sql = new Set(entries.map((e) => `${e.tag.toLowerCase()}.sql`));
  const snapshots = new Set(
    entries.map((e) => `meta/${String(e.idx).padStart(4, '0')}_snapshot.json`),
  );
  return paths.filter((path) => {
    if (!path.startsWith(MIGRATIONS_DIR)) return false;
    const relative = path.slice(MIGRATIONS_DIR.length).toLowerCase();
    if (relative === 'meta/_journal.json') return false;
    if (relative.endsWith('.sql') && !relative.includes('/')) return !sql.has(relative);
    if (relative.startsWith('meta/') && relative.endsWith('_snapshot.json')) {
      return !snapshots.has(relative);
    }
    return false;
  });
}

/**
 * Migrationen des Journals, deren SQL-Datei im Image fehlt, in der Reihenfolge des Journals. Der Umbau-Läufer
 * wendet nur an, was im Image liegt: Fehlt eine, bliebe die Datenbank still hinter dem Programm zurück. Ein
 * unlesbares Journal wirft.
 * @param {string[]} paths
 * @param {Journal} journal
 */
export function findMissingMigrations(paths, journal) {
  const entries = journalEntries(journal);
  const present = new Set(paths.map((path) => path.toLowerCase()));
  return entries
    .map((e) => e.tag)
    .filter((tag) => !present.has(`${MIGRATIONS_DIR}${tag.toLowerCase()}.sql`));
}

// Bekannte Schlüsselformen, als erweiterte POSIX-Ausdrücke: dieselben Texte nutzt `grep -E` im Container.
// `-{5}` statt fünf Striche: So trifft das Muster nicht seinen eigenen Text.
export const KEY_PATTERNS = [
  '-{5}BEGIN ([A-Z0-9]+ )*PRIVATE KEY-{5}',
  '-{5}BEGIN PGP PRIVATE KEY BLOCK-{5}',
  '(sk|rk)_(live|test)_[0-9A-Za-z]{16,}',
  'whsec_[0-9A-Za-z]{16,}',
  'gh[opsu]_[0-9A-Za-z]{20,}',
  'github_pat_[0-9A-Za-z_]{20,}',
  'AKIA[0-9A-Z]{16}',
  // Privater age-Schlüssel: öffnet die Sicherungen und gehört nie in ein Image (ADR 0062).
  'AGE-SECRET-KEY-1[0-9A-Z]{50,}',
  // Verbindungs-URL mit Passwort (name:passwort@).
  '(postgres|postgresql|mysql|mongodb|redis|amqp)://[^/:@ ]+:[^/@ ]+@',
  // Anbieter-Schlüssel der Form live_… oder test_… mit mindestens 30 Zeichen, nicht als Wortende.
  '(^|[^0-9A-Za-z_])(live|test)_[0-9A-Za-z]{30,}',
];
const KEY_EXPRESSIONS = KEY_PATTERNS.map((source) => new RegExp(source));

/**
 * Enthält der Text eine bekannte Schlüsselform?
 * @param {string} text
 */
export function findKeyMaterial(text) {
  return KEY_EXPRESSIONS.some((expression) => expression.test(text));
}

/**
 * Auswertung von `grep -c` (`pfad:anzahl` je durchsuchter Datei): die Pfade mit Treffer, nie Inhalte.
 * Fehlt der Anker in der Ausgabe, hat die Suche nicht gegriffen — das wirft.
 * @param {string} output
 * @param {string} anchor
 */
export function keyScanFindings(output, anchor) {
  const counts = output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const at = line.lastIndexOf(':');
      return { path: line.slice(0, at), count: Number(line.slice(at + 1)) };
    });
  requireAnchor(
    counts.map((c) => c.path),
    anchor,
    'Schlüssel-Suche',
  );
  return counts.filter((c) => c.count > 0).map((c) => c.path);
}

/**
 * Eine Suche ohne ihren Anker ist gescheitert, nicht leer.
 * @param {string[]} list
 * @param {string} anchor
 * @param {string} what
 */
export function requireAnchor(list, anchor, what) {
  if (!list.includes(anchor))
    throw new Error(`${what}: Anker ${anchor} fehlt — Suche gescheitert.`);
}

/**
 * Antworten einer Schreibrechte-Suche (`W <pfad>` beschreibbar, `A <pfad>` Anker erreicht): die
 * beschreibbaren Pfade. Kam die Suche nicht bis zum Anker, ist sie gescheitert — das wirft.
 * @param {string[]} records
 * @param {string} anchor
 */
export function writableFindings(records, anchor) {
  const writable = records.filter((r) => r.startsWith('W ')).map((r) => r.slice(2));
  if (!records.includes(`A ${anchor}`) && !writable.includes(anchor)) {
    throw new Error(`Schreibrechte: Anker ${anchor} fehlt — Suche gescheitert.`);
  }
  return writable;
}

const ENTRY_FIELDS = 6;

/**
 * Ausgabe von `find … -printf '%y %m %u %g %s %T@ %p\0'` als Pfad → Angaben.
 * @param {string} text
 * @returns {FileEntries}
 */
export function parseFileEntries(text) {
  const entries = new Map();
  for (const record of text.split('\0')) {
    if (record === '') continue;
    const parts = record.split(' ');
    entries.set(parts.slice(ENTRY_FIELDS).join(' '), parts.slice(0, ENTRY_FIELDS).join(' '));
  }
  return entries;
}

// Ordner vergleicht man nach Art, Rechten, Eigentümer und Gruppe: Größe und Zeit ändern sich schon, wenn
// darin eine Datei entsteht oder verschwindet.
/** @param {string} meta */
function comparable(meta) {
  const fields = meta.split(' ');
  return fields[0] === 'd' ? fields.slice(0, 4).join(' ') : meta;
}

/**
 * Unterschiede außerhalb von /app zwischen Basis-Image und Ziel-Image: neue, geänderte (auch Eigentümer
 * und Gruppe) und unerwartet entfernte Dateien und Ordner. `expectedRemoved` nennt gewollt entfernte Pfade samt allem darunter.
 * @param {FileEntries} base
 * @param {FileEntries} image
 * @param {string[]} expectedRemoved
 * @returns {Change[]}
 */
export function diffOutsideApp(base, image, expectedRemoved) {
  const changes = [];
  for (const [path, meta] of image) {
    if (!base.has(path)) changes.push({ path, change: 'neu' });
    else if (comparable(/** @type {string} */ (base.get(path))) !== comparable(meta)) {
      changes.push({ path, change: 'geändert' });
    }
  }
  /** @param {string} path */
  const expected = (path) => expectedRemoved.some((e) => path === e || path.startsWith(`${e}/`));
  for (const path of base.keys()) {
    if (!image.has(path) && !expected(path)) changes.push({ path, change: 'entfernt' });
  }
  return changes;
}

// Was der Bau des Ziels `backup` außerhalb von /app gegenüber dem PostGIS-Image ändern darf
// (Dockerfile): Node aus dem Node-Image, der Sicherungsordner, das Paket age samt der Buchhaltung von
// dpkg und apt, und die entfernte Paketquelle von PostgreSQL. Neue Einträge mit Art, Rechten,
// Eigentümer und Gruppe; die Dateien der Buchhaltung bekommen neuen Inhalt, behalten aber ihre Rechte.
/** @type {ExpectedChanges} */
export const BACKUP_OUTSIDE_APP = {
  added: {
    '/usr/local/bin/node': 'f 755 root root',
    '/backups': 'd 700 postgres postgres',
    '/usr/bin/age': 'f 755 root root',
    '/usr/bin/age-keygen': 'f 755 root root',
    '/usr/share/doc/age': 'd 755 root root',
    '/usr/share/doc/age/copyright': 'f 644 root root',
    '/var/lib/dpkg/info/age.list': 'f 644 root root',
    '/var/lib/dpkg/info/age.md5sums': 'f 644 root root',
  },
  rewritten: [
    '/var/lib/dpkg/status',
    '/var/lib/dpkg/status-old',
    '/var/lib/dpkg/lock',
    '/var/lib/dpkg/triggers/Lock',
    '/var/lib/apt/extended_states',
    '/var/log/apt/eipp.log.xz',
    '/var/log/apt/history.log',
    '/var/log/apt/term.log',
    '/var/log/dpkg.log',
  ],
  removed: ['/etc/apt/sources.list.d/pgdg.list'],
};

/** @param {string} meta */
const kind = (meta) => meta.split(' ').slice(0, 4).join(' ');

/**
 * Unterschiede außerhalb von /app, die `expected` nicht erklärt: neue Einträge außerhalb der Liste,
 * erwartete mit anderer Art, Rechten, Eigentümer oder Gruppe (`abweichend`) oder ohne Eintrag (`fehlt`),
 * geänderte außerhalb der Buchhaltung oder mit neuen Rechten, unerwartet entfernte und gebliebene, die
 * entfernt sein sollten (`nicht entfernt`).
 * @param {FileEntries} base
 * @param {FileEntries} image
 * @param {ExpectedChanges} expected
 */
export function outsideAppChanges(base, image, expected) {
  /** @type {Change[]} */
  const findings = [];
  for (const change of diffOutsideApp(base, image, expected.removed)) {
    const { path } = change;
    const meta = /** @type {string} */ (image.get(path));
    if (change.change === 'neu' && path in expected.added) {
      if (kind(meta) !== expected.added[path]) findings.push({ path, change: 'abweichend' });
    } else if (change.change === 'geändert' && expected.rewritten.includes(path)) {
      if (kind(meta) !== kind(/** @type {string} */ (base.get(path)))) findings.push(change);
    } else {
      findings.push(change);
    }
  }
  for (const path of Object.keys(expected.added)) {
    if (!image.has(path)) findings.push({ path, change: 'fehlt' });
  }
  for (const path of expected.removed) {
    if (image.has(path)) findings.push({ path, change: 'nicht entfernt' });
  }
  return findings;
}

/**
 * Das fremde Image, auf dem das Ziel aufbaut; ohne Tag und Digest wirft es.
 * @param {string} text
 * @param {Target} [target]
 */
export function baseImageFromDockerfile(text, target = 'app') {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  }
  const image = dockerfileImage(text, target);
  if (image === undefined) {
    throw new Error(
      `Dockerfile: Basis-Image von ${target} nicht mit Tag und Digest festgeschrieben.`,
    );
  }
  return image;
}

/**
 * Ersetzt Werte und ihre URL-kodierte Form durch `***`; zu kurze Werte bleiben, sie wären kein Schutz.
 * @param {(string | undefined)[]} values
 * @returns {(text: string) => string}
 */
export function makeRedactor(values) {
  const hidden = [
    ...new Set(
      /** @type {string[]} */ (
        values.filter((value) => typeof value === 'string' && value.length >= 4)
      ).flatMap((value) => [value, encodeURIComponent(value)]),
    ),
  ].sort((a, b) => b.length - a.length);
  return (text) => hidden.reduce((out, value) => out.split(value).join('***'), text);
}

const ROOT_USERS = new Set(['root', '0']);
const SECRET_WORDS = new Set([
  'PASSWORD',
  'PASSWD',
  'PASS',
  'SECRET',
  'TOKEN',
  'KEY',
  'APIKEY',
  'CREDENTIALS',
  'DSN',
  'AUTH',
  'PRIVATE',
]);

// Geurteilt wird nur nach dem Namen. Datenbank-Zugang (PG…, DATABASE_URL) gehört ebenso wie jedes
// Geheimnis in die Datei des Servers, nie ins Image (ADR 0059 Frage 7).
/** @param {string} name */
function isSecretName(name) {
  const upper = name.toUpperCase();
  if (upper.startsWith('PG') || upper === 'DATABASE_URL') return true;
  return upper.split(/[^A-Z0-9]+/).some((word) => SECRET_WORDS.has(word));
}

// Vom PostGIS-Basis-Image geerbt und für das Ziel `backup` geduldet: Angaben zur Version und zum
// Datenverzeichnis, kein Zugang. Die Freigabe von 5432/tcp und das Volume des Datenverzeichnisses lassen
// sich im Dockerfile nicht zurücknehmen; im Container läuft kein Postgres, und die Server-Aufstellung
// veröffentlicht keinen Port (ADR 0062 D6).
const BACKUP_INHERITED_ENV = new Set(['PG_MAJOR', 'PG_VERSION', 'PGDATA']);
const BACKUP_INHERITED_PORTS = new Set(['5432/tcp']);
const BACKUP_INHERITED_VOLUMES = new Set(['/var/lib/postgresql/data']);
// Einstellungen des Sicherungsprogramms und TLS zur Datenbank kommen aus der Umgebung des Servers.
const BACKUP_SETTINGS = /^FLOVU_(?:BACKUP|PG_TLS)(?:_|$)/;
const BACKUP_ENTRYPOINT = ['node', 'apps/backup/src/main.ts'];
// Ohne Befehl beim Start läuft der Zeitplan (ADR 0062 D5); der Befehl der Basis startete Postgres.
const BACKUP_CMD = ['serve'];

/**
 * @param {unknown} actual
 * @param {string[]} expected
 */
const sameList = (actual, expected) =>
  Array.isArray(actual) &&
  actual.length === expected.length &&
  actual.every((item, i) => item === expected[i]);

/**
 * @param {string} name
 * @param {Target} target
 */
function forbiddenEnvName(name, target) {
  if (target !== 'backup') return isSecretName(name);
  if (BACKUP_INHERITED_ENV.has(name)) return false;
  return isSecretName(name) || BACKUP_SETTINGS.test(name);
}

/**
 * Regelverstöße der Image-Einstellungen (`docker image inspect` → `Config`). Jeder Fund nennt höchstens
 * den Namen einer Variablen, nie ihren Wert.
 * @param {ImageConfig} config
 * @param {Target} target
 */
export function checkImageConfig(config, target) {
  /** @type {{ rule: string, message: string, name?: string }[]} */
  const violations = [];
  const user = (config.User ?? '').split(':')[0] ?? '';
  if (target === 'backup') {
    // Der Nutzer des Datenbank-Images: Ihm gehört /backups im Image.
    if (!['postgres', 'postgres:postgres'].includes(config.User ?? '')) {
      violations.push({ rule: 'user', message: 'Sicherungs-Image muss als postgres laufen.' });
    }
  } else if (user === '' || ROOT_USERS.has(user.toLowerCase())) {
    violations.push({
      rule: 'user',
      message: 'Image läuft als root; USER auf einen Nutzer ohne Root setzen.',
    });
  }
  if (config.WorkingDir !== '/app') {
    violations.push({ rule: 'workdir', message: 'Arbeitsordner muss /app sein.' });
  }
  for (const entry of config.Env ?? []) {
    const at = entry.indexOf('=');
    const name = at === -1 ? entry : entry.slice(0, at);
    if (forbiddenEnvName(name, target)) {
      violations.push({
        rule: 'env',
        name,
        message: `Variable ${name} gehört nicht ins Image, sondern in die Umgebung des Servers.`,
      });
    }
  }
  // Ein Bau-Auslöser liefe in jedem Image, das hierauf aufbaut; ein Volume legte Daten neben das Image.
  if (Array.isArray(config.OnBuild) && config.OnBuild.length > 0) {
    violations.push({ rule: 'onbuild', message: 'Image trägt ONBUILD-Anweisungen.' });
  }
  const volumes = Object.keys(config.Volumes ?? {});
  const tolerated = target === 'backup' ? BACKUP_INHERITED_VOLUMES : new Set();
  if (volumes.some((volume) => !tolerated.has(volume))) {
    violations.push({ rule: 'volumes', message: 'Image legt Volumes an.' });
  }
  // Das Programm- und das Sicherungs-Image laufen im Betrieb: kein Testkennzeichen, das
  // Standard-Datenbanken freischaltet.
  if (target === 'app' || target === 'backup') {
    const env = config.Env ?? [];
    if (!env.includes('NODE_ENV=production')) {
      violations.push({ rule: 'node_env', message: 'NODE_ENV muss production sein.' });
    }
    if (env.some((entry) => entry === 'VITEST' || entry.startsWith('VITEST='))) {
      violations.push({ rule: 'vitest', message: 'VITEST darf nicht gesetzt sein.' });
    }
  }
  if (target === 'backup') {
    const ports = Object.keys(config.ExposedPorts ?? {});
    if (ports.some((port) => !BACKUP_INHERITED_PORTS.has(port))) {
      violations.push({
        rule: 'ports',
        message: 'Sicherungs-Image gibt einen Port frei (geduldet nur das geerbte 5432/tcp).',
      });
    }
    if (!sameList(config.Entrypoint, BACKUP_ENTRYPOINT)) {
      violations.push({
        rule: 'entrypoint',
        message: `Einstieg muss ${JSON.stringify(BACKUP_ENTRYPOINT)} sein.`,
      });
    }
    if (!sameList(config.Cmd, BACKUP_CMD)) {
      violations.push({ rule: 'cmd', message: `Befehl muss ${JSON.stringify(BACKUP_CMD)} sein.` });
    }
  }
  return violations;
}

const ASSIGNMENT = /(?:^|[^A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)=/g;

/**
 * Namen aller Zuweisungen mit Geheimnis-Wort in Bau-Verlauf und Labels (`NAME=…`), je Name einmal, in der
 * Reihenfolge des Auftretens. Werte kommen nie zurück.
 * @param {string[]} texts
 */
export function findSecretAssignments(texts) {
  /** @type {string[]} */
  const names = [];
  for (const text of texts) {
    for (const match of text.matchAll(ASSIGNMENT)) {
      const name = match[1];
      if (isSecretName(name) && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/**
 * Funde in Bau-Verlauf und Labels: Zuweisungen mit Geheimnis-Wort (Namen), Bau-Schritte (Nummer ab 1)
 * und Labels (Name) mit einer Schlüsselform. Werte kommen nie zurück; ein leerer Verlauf wirft.
 * @param {string[]} steps
 * @param {Record<string, string> | null | undefined} labels
 */
export function historyFindings(steps, labels) {
  if (steps.length === 0) throw new Error('Bau-Verlauf leer — Abfrage gescheitert.');
  const labelEntries = Object.entries(labels ?? {});
  const labelTexts = labelEntries.map(([key, value]) => `${key}=${value}`);
  return {
    assigned: findSecretAssignments([...steps, ...labelTexts]),
    keySteps: steps.flatMap((step, i) => (findKeyMaterial(step) ? [i + 1] : [])),
    keyLabels: labelEntries
      .filter(([key, value]) => findKeyMaterial(`${key}=${value}`))
      .map(([key]) => key),
  };
}

/**
 * Die Bau-Schritte über dem Basis-Image (jüngster zuerst, wie `docker history`). Der Verlauf eines
 * fremden Basis-Images trägt eigene Zuweisungen (etwa `PGDATA=` oder `key=` beim Einrichten der
 * Paketquelle); bewertet wird nur, was der eigene Bau darüber legt. Endet der Verlauf nicht genau mit dem
 * der Basis, oder liegt kein eigener Schritt darüber, wirft es.
 * @param {string[]} steps
 * @param {string[]} baseSteps
 */
export function historyAboveBase(steps, baseSteps) {
  if (baseSteps.length === 0) throw new Error('Bau-Verlauf der Basis leer — Abfrage gescheitert.');
  const own = steps.length - baseSteps.length;
  if (own < 0 || baseSteps.some((step, i) => steps[own + i] !== step)) {
    throw new Error('Bau-Verlauf: Image baut nicht auf dem erwarteten Basis-Image auf.');
  }
  if (own === 0) throw new Error('Bau-Verlauf: kein eigener Schritt über dem Basis-Image.');
  return steps.slice(0, own);
}

// Im Programm-Image braucht niemand einen Paketmanager; er lüde nur fremden Code nach.
const PACKAGE_MANAGER = [
  /^\/usr\/local\/bin\/(?:npm|npx|corepack|yarn|yarnpkg|pnpm|pnpx)$/,
  /^\/usr\/local\/lib\/node_modules\/(?:npm|corepack|pnpm)$/,
  /^\/opt\/yarn-[^/]+$/,
];

/**
 * Pfade von npm, npx, yarn, pnpm und corepack.
 * @param {string[]} paths
 */
export function findPackageManagers(paths) {
  return paths.filter((path) =>
    PACKAGE_MANAGER.some((pattern) => pattern.test(path.toLowerCase())),
  );
}

const THROWAWAY_DATABASE = /^[a-z0-9]+(?:_[a-z0-9]+)*_image_check$/;

// Die Image-Prüfung migriert und startet den Server gegen die Datenbank. Sie läuft deshalb nur gegen
// eine erkennbare Wegwerf-Datenbank (`…_image_check`), nie gegen Entwicklung, Tests oder Pilot. Der
// Name ist Infrastruktur-Konfiguration, kein Personenbezug, und darf in der Meldung stehen.
/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkThrowawayDatabase(env) {
  const database = env.PGDATABASE ?? '';
  if (database.toLowerCase().includes('pilot')) {
    return {
      ok: false,
      reason: `PGDATABASE="${database}" enthält „pilot“ — nie gegen eine Pilot-Datenbank.`,
    };
  }
  if (!THROWAWAY_DATABASE.test(database)) {
    return {
      ok: false,
      reason: `PGDATABASE="${database}" ist keine Wegwerf-Datenbank (Name muss auf _image_check enden).`,
    };
  }
  return { ok: true };
}
