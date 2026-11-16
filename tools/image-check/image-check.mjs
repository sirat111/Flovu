// Prüft ein gebautes Image, ohne Docker: Dateiliste, Inhalt nach Schlüsseln, Dateien außerhalb von /app,
// Laufzeit-Einstellungen, Bau-Verlauf, Migrations-Journal und Ziel-Datenbank (ADR 0059 Frage 3). Rein,
// damit die Regeln ohne Image testbar sind; das Einsammeln macht cli.mjs.
//
// Feste Regeln: Namen und Ordner werden ohne Groß-/Kleinschreibung verglichen; freigegeben wird ein
// konkreter Ort, kein „irgendwo darunter“; dieselben Muster stehen in .dockerignore.
//
// Grenze: Daten im Inhalt einer erlaubten Datei (eine .ts in src, eine Migration im Journal, ein
// Symbol-PNG) erkennt eine Prüfung nach Ort und Dateiart nicht. Die Schlüssel-Suche fängt nur bekannte
// Schlüsselformen; alles andere fängt nur das Review.

export const TARGETS = ['app', 'ops'];

// Die Workspace-Pakete, die das Server-Image installiert (ein Einheitstest gleicht sie mit
// pnpm-workspace.yaml ab). Nur an diesen Orten und an der Wurzel liegt ein node_modules-Ordner.
export const WORKSPACE_PACKAGES = [
  'apps/api',
  'apps/web-staff',
  'packages/core',
  'packages/db',
  'packages/schemas',
  'packages/modules/printing',
];

// Entwicklungswerkzeuge gehören nicht ins Programm-Image. Im Umbau-Image `ops` ist die volle
// Werkzeug-Installation erlaubt, weil drizzle-kit dort die Migrationen ausführt.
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

/** Liegt die Datei (Pfad relativ zum Repo oder zu /app) in einem Testordner oder ist sie eine Testdatei? */
export function isTestPath(path) {
  const segments = path.toLowerCase().split('/');
  const base = segments.at(-1) ?? '';
  return segments.slice(0, -1).some((s) => TEST_DIRS.has(s)) || TEST_FILE.test(base);
}

/** Glob-Muster, das einen Namen in jeder Groß-/Kleinschreibung trifft (für .dockerignore). */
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

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORKSPACE = `(?:${WORKSPACE_PACKAGES.map(escape).join('|')})`;
const SOURCE_PACKAGES = `(?:${WORKSPACE_PACKAGES.filter((d) => d.startsWith('packages/'))
  .map(escape)
  .join('|')})`;
const SOURCE_TREE = '(?:[^/]+/)*[^/]+\\.ts';

// Positivliste je Bereich, Pfade relativ zu /app und kleingeschrieben: Was hier nicht steht, ist ein Fund.
const ALLOWED = {
  common: [
    /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
    new RegExp(`^${WORKSPACE}/package\\.json$`),
    new RegExp(`^apps/api/src/${SOURCE_TREE}$`),
    new RegExp(`^${SOURCE_PACKAGES}/src/${SOURCE_TREE}$`),
    /^apps\/api\/demo\/(?:enable-ts|ts-extension-resolver)\.mjs$/,
    // Genau das, was der Bau der Tablet-App erzeugt, an seinem Ort; der Ordner wird öffentlich ausgeliefert.
    /^apps\/web-staff\/dist\/(?:index\.html|manifest\.webmanifest|sw\.js|workbox-[0-9a-f]+\.js)$/,
    /^apps\/web-staff\/dist\/assets\/[^/]+\.(?:js|css|woff2)$/,
    /^apps\/web-staff\/dist\/icons\/[^/]+\.png$/,
    // Das Journal der Migrationen: Der Server vergleicht damit beim Start den Stand der Datenbank.
    /^packages\/db\/migrations\/meta\/_journal\.json$/,
  ],
  ops: [
    new RegExp(`^packages/db/migrations/${MIGRATION_FILE}$`),
    /^packages\/db\/migrations\/meta\/[0-9]{4}_snapshot\.json$/,
    /^packages\/db\/drizzle\.config\.ts$/,
    /^apps\/api\/ops\/[^/]+\.ts$/,
  ],
};

const NODE_MODULES = new RegExp(`^(?:${WORKSPACE}/)?node_modules(?:/|$)`);

// Überall verboten, auch in node_modules.
const BACKUP_FILE = /\.(?:dump|backup|bak|pgdump)(?:\.[^/]*)?$|\.sql\.(?:gz|xz|bz2|zst)$/;
const KEY_FILE = /\.(?:pem|key|p12|pfx|crt)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$|^\.npmrc$/;
const ENV_FILE = /^\.env(?:\..*)?$|\.env$/;
// In node_modules zusätzlich: Daten und Archive gehören in kein Paket, das der Server lädt.
const DATA_FILE = /\.(?:csv|sql|tar|tgz|zip|gz|bz2|xz|zst|7z)$/;

// Paketnamen hinter jedem `node_modules`-Ordner, auch die Ordner des pnpm-Speichers
// (`.pnpm/@scope+name@1.2.3_peer/…`).
function packageNames(segments) {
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

function isForbidden(path, target) {
  if (!path.startsWith('/app/')) return true;
  const relative = path.slice('/app/'.length).toLowerCase();
  const segments = relative.split('/').filter((s) => s !== '');
  const base = segments.at(-1) ?? '';
  if (segments.some((s) => ENV_FILE.test(s) || s === '.git')) return true;
  if (BACKUP_FILE.test(base) || KEY_FILE.test(base)) return true;
  if (NODE_MODULES.test(relative)) {
    if (DATA_FILE.test(base)) return true;
    return target === 'app' && packageNames(segments).some((name) => DEV_TOOLS.has(name));
  }
  // Ein node_modules-Ordner an anderer Stelle ist nie eine echte Installation.
  if (segments.includes('node_modules')) return true;
  // Versteckte Dateien und Ordner braucht kein fluvo-Bereich.
  if (segments.some((s) => s.startsWith('.'))) return true;
  // Fremde Pakete bringen eigene Tests mit; geprüft werden nur die Ordner von fluvo.
  if (isTestPath(relative)) return true;
  const allowed = target === 'ops' ? [...ALLOWED.common, ...ALLOWED.ops] : ALLOWED.common;
  return !allowed.some((pattern) => pattern.test(relative));
}

/** Alle verbotenen Pfade in der Reihenfolge der Eingabe; unbekanntes Ziel wirft. */
export function findForbiddenPaths(paths, target) {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  }
  return paths.filter((path) => isForbidden(path, target));
}

const MIGRATIONS_DIR = '/app/packages/db/migrations/';

/**
 * Migrationen und Snapshots, die das Journal von drizzle-kit nicht nennt — etwa eine untergeschobene
 * SQL-Datei mit gültigem Namen. Ein unlesbares Journal wirft, statt still nichts zu finden.
 */
export function findUnjournaledMigrations(paths, journal) {
  const entries = journal?.entries;
  const valid =
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every((e) => typeof e?.tag === 'string' && Number.isInteger(e?.idx));
  if (!valid) throw new Error('Migrations-Journal unlesbar oder leer.');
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
  // Verbindungs-URL mit Passwort (name:passwort@).
  '(postgres|postgresql|mysql|mongodb|redis|amqp)://[^/:@ ]+:[^/@ ]+@',
  // Anbieter-Schlüssel der Form live_… oder test_… mit mindestens 30 Zeichen, nicht als Wortende.
  '(^|[^0-9A-Za-z_])(live|test)_[0-9A-Za-z]{30,}',
];
const KEY_EXPRESSIONS = KEY_PATTERNS.map((source) => new RegExp(source));

/** Enthält der Text eine bekannte Schlüsselform? */
export function findKeyMaterial(text) {
  return KEY_EXPRESSIONS.some((expression) => expression.test(text));
}

/**
 * Auswertung von `grep -c` (`pfad:anzahl` je durchsuchter Datei): die Pfade mit Treffer, nie Inhalte.
 * Fehlt der Anker in der Ausgabe, hat die Suche nicht gegriffen — das wirft.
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

/** Eine Suche ohne ihren Anker ist gescheitert, nicht leer. */
export function requireAnchor(list, anchor, what) {
  if (!list.includes(anchor))
    throw new Error(`${what}: Anker ${anchor} fehlt — Suche gescheitert.`);
}

/**
 * Antworten einer Schreibrechte-Suche (`W <pfad>` beschreibbar, `A <pfad>` Anker erreicht): die
 * beschreibbaren Pfade. Kam die Suche nicht bis zum Anker, ist sie gescheitert — das wirft.
 */
export function writableFindings(records, anchor) {
  const writable = records.filter((r) => r.startsWith('W ')).map((r) => r.slice(2));
  if (!records.includes(`A ${anchor}`) && !writable.includes(anchor)) {
    throw new Error(`Schreibrechte: Anker ${anchor} fehlt — Suche gescheitert.`);
  }
  return writable;
}

const ENTRY_FIELDS = 6;

/** Ausgabe von `find … -printf '%y %m %u %g %s %T@ %p\0'` als Pfad → Angaben. */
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
function comparable(meta) {
  const fields = meta.split(' ');
  return fields[0] === 'd' ? fields.slice(0, 4).join(' ') : meta;
}

/**
 * Unterschiede außerhalb von /app zwischen Basis-Image und Ziel-Image: neue, geänderte (auch Eigentümer
 * und Gruppe) und unerwartet entfernte Dateien und Ordner. `expectedRemoved` nennt gewollt entfernte Pfade samt allem darunter.
 */
export function diffOutsideApp(base, image, expectedRemoved) {
  const changes = [];
  for (const [path, meta] of image) {
    if (!base.has(path)) changes.push({ path, change: 'neu' });
    else if (comparable(base.get(path)) !== comparable(meta)) {
      changes.push({ path, change: 'geändert' });
    }
  }
  const expected = (path) => expectedRemoved.some((e) => path === e || path.startsWith(`${e}/`));
  for (const path of base.keys()) {
    if (!image.has(path) && !expected(path)) changes.push({ path, change: 'entfernt' });
  }
  return changes;
}

/** Das gepinnte Basis-Image aus `ARG NODE_IMAGE=…`; ohne Digest wirft es. */
export function baseImageFromDockerfile(text) {
  const match = /^ARG NODE_IMAGE=(\S+@sha256:[0-9a-f]+)\s*$/m.exec(text);
  if (match === null) throw new Error('Dockerfile: ARG NODE_IMAGE mit Digest fehlt.');
  return match[1];
}

/** Ersetzt Werte und ihre URL-kodierte Form durch `***`; zu kurze Werte bleiben, sie wären kein Schutz. */
export function makeRedactor(values) {
  const hidden = [
    ...new Set(
      values
        .filter((value) => typeof value === 'string' && value.length >= 4)
        .flatMap((value) => [value, encodeURIComponent(value)]),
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
function isSecretName(name) {
  const upper = name.toUpperCase();
  if (upper.startsWith('PG') || upper === 'DATABASE_URL') return true;
  return upper.split(/[^A-Z0-9]+/).some((word) => SECRET_WORDS.has(word));
}

/**
 * Regelverstöße der Image-Einstellungen (`docker image inspect` → `Config`). Jeder Fund nennt höchstens
 * den Namen einer Variablen, nie ihren Wert.
 */
export function checkImageConfig(config, target) {
  const violations = [];
  const user = (config.User ?? '').split(':')[0] ?? '';
  if (user === '' || ROOT_USERS.has(user.toLowerCase())) {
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
    if (isSecretName(name)) {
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
  if (config.Volumes && Object.keys(config.Volumes).length > 0) {
    violations.push({ rule: 'volumes', message: 'Image legt Volumes an.' });
  }
  // Das Programm-Image läuft im Betrieb: kein Testkennzeichen, das Standard-Datenbanken freischaltet.
  if (target === 'app') {
    const env = config.Env ?? [];
    if (!env.includes('NODE_ENV=production')) {
      violations.push({ rule: 'node_env', message: 'NODE_ENV muss production sein.' });
    }
    if (env.some((entry) => entry === 'VITEST' || entry.startsWith('VITEST='))) {
      violations.push({ rule: 'vitest', message: 'VITEST darf nicht gesetzt sein.' });
    }
  }
  return violations;
}

const ASSIGNMENT = /(?:^|[^A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]*)=/g;

/**
 * Namen aller Zuweisungen mit Geheimnis-Wort in Bau-Verlauf und Labels (`NAME=…`), je Name einmal, in der
 * Reihenfolge des Auftretens. Werte kommen nie zurück.
 */
export function findSecretAssignments(texts) {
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

// Im Programm-Image braucht niemand einen Paketmanager; er lüde nur fremden Code nach.
const PACKAGE_MANAGER = [
  /^\/usr\/local\/bin\/(?:npm|npx|corepack|yarn|yarnpkg|pnpm|pnpx)$/,
  /^\/usr\/local\/lib\/node_modules\/(?:npm|corepack|pnpm)$/,
  /^\/opt\/yarn-[^/]+$/,
];

/** Pfade von npm, npx, yarn, pnpm und corepack. */
export function findPackageManagers(paths) {
  return paths.filter((path) =>
    PACKAGE_MANAGER.some((pattern) => pattern.test(path.toLowerCase())),
  );
}

const THROWAWAY_DATABASE = /^[a-z0-9]+(?:_[a-z0-9]+)*_image_check$/;

// Die Image-Prüfung migriert und startet den Server gegen die Datenbank. Sie läuft deshalb nur gegen
// eine erkennbare Wegwerf-Datenbank (`…_image_check`), nie gegen Entwicklung, Tests oder Pilot. Der
// Name ist Infrastruktur-Konfiguration, kein Personenbezug, und darf in der Meldung stehen.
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
