// `pnpm check:image <image> <app|ops|backup> [--network <netz>]` — prüft ein gebautes Image (ADR 0059
// Frage 3; Ziel backup: ADR 0062).
//
//   alle Ziele   Einstellungen (Nutzer, Arbeitsordner, Variablen, ONBUILD, Volumes), Bau-Verlauf und
//                Labels ohne Zuweisung von Geheimnissen, Dateiliste unter /app, Schlüssel-Suche im Inhalt,
//                nichts unter /app für den Nutzer des Images beschreibbar, außerhalb von /app nur die
//                erwarteten Ordner beschreibbar und nur die erwarteten Änderungen gegenüber dem Basis-Image
//   app          kein Paketmanager; Fehlstart ohne Umgebung nennt nur Feldnamen; die zwei Befehle der
//                Telefon-KI (VOICE_AGENT_COMMAND_FILES) starten; Start mit migrierter
//                Datenbank antwortet auf /api/health mit 200 (der Server startet nur, wenn alle Migrationen
//                angewandt sind — deshalb vorher das Ziel ops prüfen); SIGTERM beendet den Container mit
//                Exit-Code 0
//   ops          Migrationen genau laut Journal (keine fremde, keine fehlende); läuft nicht als root; der
//                Umbau-Läufer (apps/api/ops/migrate.ts) läuft fehlerfrei
//   backup       läuft als postgres mit dem Einstieg des Sicherungsprogramms; Bau-Verlauf nur oberhalb des
//                PostGIS-Basis-Images bewertet (dessen eigener Verlauf trägt Zuweisungen wie `PGDATA=`);
//                außerhalb von /app nur Node, /backups, das Paket age und die entfernte Paketquelle von
//                PostgreSQL; kein Paketmanager von Node; Fehlstart ohne Umgebung nennt nur Feldnamen.
//                Braucht keine Datenbank und keine Umgebung: Alle Container laufen ohne Netz.
//
// Jede Suche hat einen Anker, der in ihrem Ergebnis stehen muss, und ihr Exit-Code wird ausgewertet: Eine
// gescheiterte Suche bricht ab, statt als „nichts gefunden“ durchzugehen. Jeder angelegte Container wird
// entfernt, auch bei Fehler, Frist, Strg+C oder SIGTERM.
//
// Den Datenbank-Zugang für app und ops liefert die Umgebung des Aufrufers (PGHOST, PGPORT, PGDATABASE,
// dazu für app FLOVU_APP_USER/FLOVU_APP_PASSWORD, für ops FLOVU_MIGRATOR_USER/FLOVU_MIGRATOR_PASSWORD). Die Prüfung
// migriert und startet den Server: Sie bricht vor dem ersten Container ab, wenn PGDATABASE nicht auf
// `_image_check` endet. An die Container gehen nur diese Namen; ihre Werte erscheinen nie in der Ausgabe.
// `--network` hängt die Container in das Netz der Datenbank (in der CI: host). Nicht Teil von
// `pnpm check`: braucht Docker.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createContainerRegistry, verdict } from './containers.mjs';
import { DockerTimeout, assertReference as checkReference, docker } from './docker.mjs';
import {
  BACKUP_OUTSIDE_APP,
  KEY_PATTERNS,
  TARGETS,
  baseImageFromDockerfile,
  checkImageConfig,
  checkThrowawayDatabase,
  diffOutsideApp,
  findForbiddenPaths,
  findMissingRequiredFiles,
  findPackageManagers,
  findMissingMigrations,
  findUnjournaledMigrations,
  historyAboveBase,
  historyFindings,
  keyScanFindings,
  makeRedactor,
  outsideAppChanges,
  parseFileEntries,
  requireAnchor,
  writableFindings,
} from './image-check.mjs';
import { ensurePulled, failureReason } from './pull.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

/**
 * @import { DockerResult } from './docker.mjs'
 * @import { FileEntries, ImageConfig, Target } from './image-check.mjs'
 * @typedef {{ pass: (text: string) => void, fail: (text: string) => void }} Report
 * @typedef {(text: string) => string} Redact
 */
const DB_BASE = ['PGHOST', 'PGPORT', 'PGDATABASE'];
const RUNTIME_ENV = [...DB_BASE, 'FLOVU_APP_USER', 'FLOVU_APP_PASSWORD'];
const MIGRATOR_ENV = [...DB_BASE, 'FLOVU_MIGRATOR_USER', 'FLOVU_MIGRATOR_PASSWORD'];

// Mit diesem Exit-Code meldet `docker run` einen eigenen Fehler, nicht den des Befehls im Container.
const CONTAINER_NOT_STARTED = 125;
const NOT_STARTED_NEXT =
  'Das ist kein Befund am geprüften Image; die Prüfung ist nicht abgeschlossen. Docker prüfen (läuft der Dienst, ist Speicherplatz frei, gibt es das Netz aus --network?), dann den Lauf wiederholen.';
const HEALTH_DEADLINE_MS = 60_000;
const HEALTH_RETRY_MS = 250;
// Ein Fehlstart endet in Sekunden; hängt er, ist das selbst der Befund.
const FAILED_START_TIMEOUT_MS = 30_000;
// Der Server gibt laufenden Anfragen bis zu 10 s (server.ts); danach schickt Docker SIGKILL (Exit 137).
const STOP_GRACE_SECONDS = 15;
const HEALTH_PROBE =
  "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.status === 200 ? 0 : 2), () => process.exit(3))";
const LISTENING_LINE = 'Server listening at';
const MAX_LISTED = 50;

const SERVER_ENTRY = '/app/apps/api/src/server.ts';
// Der Anker jeder Suche unter /app: der Einstieg des Programms, das im Image läuft.
const ENTRY = { app: SERVER_ENTRY, ops: SERVER_ENTRY, backup: '/app/apps/backup/src/main.ts' };
const NODE_BINARY = '/usr/local/bin/node';
// Anker für die Dateien außerhalb von /app im Ziel backup und in seinem Basis-Image, dem Node fehlt.
const POSTGIS_ENTRYPOINT = '/usr/local/bin/docker-entrypoint.sh';
const JOURNAL = '/app/packages/db/migrations/meta/_journal.json';
// Diese Pfade setzt Docker bei jedem Start neu; sie sagen nichts über das Image.
const RUNTIME_FILES = new Set([
  '/etc/hosts',
  '/etc/hostname',
  '/etc/resolv.conf',
  '/etc/mtab',
  '/.dockerenv',
]);
// Gewollt entfernt im Ziel app (Dockerfile): die Paketmanager der Basis.
const REMOVED_IN_APP = [
  '/usr/local/bin/npm',
  '/usr/local/bin/npx',
  '/usr/local/bin/corepack',
  '/usr/local/bin/yarn',
  '/usr/local/bin/yarnpkg',
  '/usr/local/lib/node_modules/npm',
  '/usr/local/lib/node_modules/corepack',
];

class Abort extends Error {}

const registry = createContainerRegistry(async (name) => {
  const result = await docker(['rm', '-f', name]);
  // „No such container“ heißt: schon weg (etwa durch --rm). Alles andere ist ein Rest.
  if (result.code !== 0 && !/no such container/i.test(result.stderr)) {
    throw new Error('Entfernen gescheitert');
  }
});

// Zwischendurch aufräumen; was sich nicht entfernen lässt, bleibt gemerkt und zählt am Ende als Fehler.
async function cleanUp() {
  await registry.removeAll();
}

// Ein Signal setzt nur das Merkmal: Danach entsteht kein neuer Container mehr, der laufende Schritt endet,
// und `main` räumt wie bei jedem Abbruch auf.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (registry.stopped()) return;
    registry.stop();
    console.error('Abbruch von außen — beende den laufenden Schritt und räume die Container ab …');
  });
}

function assertNotInterrupted() {
  if (registry.stopped()) throw new Abort('von außen abgebrochen.');
}

/** @param {string} name */
function track(name) {
  assertNotInterrupted();
  registry.track(name);
}

/**
 * @param {unknown} value
 * @param {string} what
 */
function assertReference(value, what) {
  try {
    return checkReference(value, what);
  } catch (error) {
    throw new Abort(error.message);
  }
}

/**
 * @param {string[]} argv
 * @returns {{ image: string, target: Target, network: string | undefined }}
 */
function parseArgs(argv) {
  const [image, target, ...rest] = argv;
  if (image === undefined || target === undefined) {
    throw new Abort('Aufruf: pnpm check:image <image> <app|ops|backup> [--network <netz>]');
  }
  if (!TARGETS.includes(target))
    throw new Abort(`Unbekanntes Ziel. Erlaubt: ${TARGETS.join(', ')}.`);
  let network;
  if (rest.length === 2 && rest[0] === '--network') network = assertReference(rest[1], '--network');
  else if (rest.length !== 0) throw new Abort('Unbekannte Option. Erlaubt: --network <netz>.');
  if (target === 'backup' && network !== undefined)
    throw new Abort('--network gilt nicht für das Ziel backup: Seine Container laufen ohne Netz.');
  return {
    image: assertReference(image, 'image'),
    target: /** @type {Target} */ (target),
    network,
  };
}

/**
 * @param {string} text
 * @param {number} [lines]
 */
function tail(text, lines = 20) {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} names
 */
function requireEnv(env, names) {
  const missing = names.filter((name) => (env[name] ?? '') === '');
  if (missing.length > 0) throw new Abort(`Umgebung unvollständig (fehlt: ${missing.join(', ')}).`);
}

/** @param {string[]} names */
function envFlags(names) {
  // `-e NAME` ohne Wert: Docker übernimmt den Wert aus der eigenen Umgebung, er steht nie in der Befehlszeile.
  return names.flatMap((name) => ['-e', name]);
}

/** @param {string | undefined} network */
function networkFlags(network) {
  return network === undefined ? [] : ['--network', network];
}

/**
 * @param {string[]} list
 * @param {string} anchor
 * @param {string} what
 */
function anchored(list, anchor, what) {
  try {
    requireAnchor(list, anchor, what);
  } catch (error) {
    throw new Abort(error.message);
  }
}

// Ein Container je Aufruf, mit Namen und gemerkt, damit er auch bei Frist oder Abbruch entfernt wird.
/**
 * @param {string[]} options
 * @param {string} image
 * @param {string[]} command
 * @param {{ timeoutMs?: number }} [limits]
 * @returns {Promise<DockerResult>}
 */
async function runOnce(options, image, command, { timeoutMs = 120_000 } = {}) {
  const name = registry.newName();
  track(name);
  try {
    // Ein Container lädt nie selbst ein Image nach: Das tut loadBaseImage, mit Wiederholung und Grund.
    const result = await docker(
      ['run', '--rm', '--pull', 'never', '--name', name, ...options, image, ...command],
      { timeoutMs },
    );
    if (result.code === CONTAINER_NOT_STARTED) {
      throw new Abort(
        `Docker hat den Container nicht gestartet: ${failureReason(result)}\n${NOT_STARTED_NEXT}`,
      );
    }
    return result;
  } finally {
    await cleanUp();
  }
}

// Eine Suche, die nicht mit Exit-Code 0 endet, ist gescheitert — kein „nichts gefunden“.
// Ein Ordner, den der Nutzer nicht betreten darf, kann für ihn auch nichts Beschreibbares enthalten; bei
// `allowDenied` gilt find mit Exit-Code 1 deshalb als gelungen, wenn jede Fehlerzeile nur das meldet.
const DENIED = /^find: .*: Permission denied$/;

/**
 * @param {string} what
 * @param {string[]} options
 * @param {string} image
 * @param {string[]} command
 * @param {{ okCodes?: (number | null)[], timeoutMs?: number, allowDenied?: boolean }} [rules]
 */
async function search(
  what,
  options,
  image,
  command,
  { okCodes = [0], timeoutMs = 300_000, allowDenied = false } = {},
) {
  const result = await runOnce(['--network', 'none', ...options], image, command, { timeoutMs });
  const denied =
    allowDenied &&
    result.code === 1 &&
    records(result.stderr, '\n').every((line) => DENIED.test(line.trim()));
  if (!okCodes.includes(result.code) && !denied) {
    throw new Abort(`${what}: Suche gescheitert (Exit-Code ${result.code}).`);
  }
  return result.stdout;
}

/**
 * @param {string} text
 * @param {string} [separator]
 */
const records = (text, separator = '\0') => text.split(separator).filter((r) => r !== '');

/**
 * @param {Report} report
 * @param {string} label
 * @param {string[]} paths
 */
function reportPaths(report, label, paths) {
  for (const path of paths.slice(0, MAX_LISTED)) report.fail(`${label}: ${path}`);
  if (paths.length > MAX_LISTED)
    report.fail(`… und ${paths.length - MAX_LISTED} weitere (${label})`);
}

/**
 * @param {string} image
 * @returns {Promise<ImageConfig>}
 */
async function preflight(image) {
  let server;
  try {
    server = await docker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 30_000 });
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Abort('Docker ist nicht installiert (docker fehlt).');
    throw error;
  }
  if (server.code !== 0 || server.stdout.trim() === '') {
    throw new Abort('Docker-Dienst läuft nicht — Docker Desktop bzw. den Dienst starten.');
  }
  const inspect = await docker(['image', 'inspect', '--format', '{{json .Config}}', image]);
  if (inspect.code !== 0) throw new Abort('Image nicht gefunden — zuerst bauen.');
  return JSON.parse(inspect.stdout);
}

const SERVER_CONFIG_PASSED =
  'Einstellungen: Nutzer ohne Root, Arbeitsordner /app, keine Zugangs-Variablen, kein ONBUILD, kein Volume';
const CONFIG_PASSED = {
  app: SERVER_CONFIG_PASSED,
  ops: SERVER_CONFIG_PASSED,
  backup:
    'Einstellungen: Nutzer postgres, Arbeitsordner /app, Einstieg und Befehl des Sicherungsprogramms, keine Zugangs-Variablen, kein ONBUILD; vom Basis-Image nur Freigabe 5432/tcp und Volume des Datenverzeichnisses',
};

/** @param {Target} target */
function baseImage(target) {
  try {
    return baseImageFromDockerfile(
      readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8'),
      target,
    );
  } catch (error) {
    throw new Abort(error.message);
  }
}

/** @param {string} image */
async function historySteps(image) {
  const history = await docker(['history', '--no-trunc', '--format', '{{.CreatedBy}}', image]);
  if (history.code !== 0) throw new Abort('Bau-Verlauf: Abfrage gescheitert.');
  return records(history.stdout, '\n').map((line) => line.trim());
}

// `docker history` und ein Container lesen nur, was lokal liegt: Das Basis-Image wird vorher nach Digest geholt.
/** @param {Target} target */
async function loadBaseImage(target) {
  const base = baseImage(target);
  const pulled = await ensurePulled(base, {
    docker,
    sleep: delay,
    note: (text) => console.error(text),
    beforeAttempt: assertNotInterrupted,
  });
  if (!pulled.ok) throw new Abort(pulled.reason);
  return base;
}

// Im Ziel backup nur die eigenen Schritte über dem PostGIS-Image; dessen Verlauf ist nicht unser Bau.
/**
 * @param {string} image
 * @param {Target} target
 */
async function ownHistorySteps(image, target) {
  const steps = await historySteps(image);
  if (target !== 'backup') return steps;
  const baseSteps = await historySteps(await loadBaseImage(target));
  try {
    return historyAboveBase(steps, baseSteps);
  } catch (error) {
    throw new Abort(error.message);
  }
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {ImageConfig} config
 * @param {Target} target
 */
async function checkConfigAndHistory(report, image, config, target) {
  const violations = checkImageConfig(config, target);
  for (const v of violations) report.fail(`Einstellung (${v.rule}): ${v.message}`);
  if (violations.length === 0) report.pass(CONFIG_PASSED[target]);

  const steps = await ownHistorySteps(image, target);
  let found;
  try {
    found = historyFindings(steps, config.Labels);
  } catch (error) {
    throw new Abort(error.message);
  }
  for (const name of found.assigned) report.fail(`Bau-Verlauf oder Label weist ${name} zu`);
  // Gemeldet werden Schritt-Nummer (1 = jüngster Schritt) und Label-Name, nie der Inhalt.
  for (const step of found.keySteps)
    report.fail(`Bau-Verlauf: Schritt ${step} enthält eine Schlüsselform`);
  for (const label of found.keyLabels) report.fail(`Label ${label} enthält eine Schlüsselform`);
  if (found.assigned.length + found.keySteps.length + found.keyLabels.length === 0)
    report.pass(
      `Bau-Verlauf (${steps.length} ${target === 'backup' ? 'eigene Schritte über dem Basis-Image' : 'Schritte'}) und Labels: keine Zuweisung von Geheimnissen, keine der ${KEY_PATTERNS.length} geprüften Schlüsselformen`,
    );
}

/**
 * @param {string} image
 * @param {Target} target
 */
async function listApp(image, target) {
  // Als root, damit kein Ordner wegen fehlender Rechte aus der Liste fällt.
  const out = await search('Dateiliste', ['--user', '0', '--entrypoint', 'find'], image, [
    '/app',
    '(',
    '-type',
    'f',
    '-o',
    '-type',
    'l',
    ')',
    '-print0',
  ]);
  const paths = records(out);
  anchored(paths, ENTRY[target], 'Dateiliste');
  return paths;
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {Target} target
 * @param {string[]} paths
 */
async function checkFiles(report, image, target, paths) {
  const forbidden = findForbiddenPaths(paths, target);
  reportPaths(report, 'Verbotene Datei', forbidden);
  if (forbidden.length === 0)
    report.pass(`Dateiliste: ${paths.length} Einträge unter /app, nichts Verbotenes`);
  const missingRequired = findMissingRequiredFiles(paths, target);
  reportPaths(report, 'Pflichtdatei fehlt', missingRequired);
  if (missingRequired.length === 0) report.pass('Dateiliste: alle Pflichtdateien vorhanden');

  // Als der Nutzer des Images. Der Anker ist package.json: entweder als beschreibbar gemeldet oder als
  // Zeichen, dass die Suche bis dorthin kam.
  const out = await search('Schreibrechte', ['--entrypoint', 'find'], image, [
    '/app',
    '(',
    '-writable',
    '-printf',
    'W %p\\0',
    ')',
    '-o',
    '(',
    '-path',
    '/app/package.json',
    '-printf',
    'A %p\\0',
    ')',
  ]);
  const writable = anchoredWritable(records(out), '/app/package.json');
  reportPaths(report, 'Für den Nutzer beschreibbar', writable);
  if (writable.length === 0) report.pass('Unter /app ist nichts für den Nutzer beschreibbar');
}

/**
 * @param {string[]} entries
 * @param {string} anchor
 */
function anchoredWritable(entries, anchor) {
  try {
    return writableFindings(entries, anchor);
  } catch (error) {
    throw new Abort(error.message);
  }
}

// Außerhalb von /app darf der Nutzer des Images nur in die Ordner für flüchtige Daten und sein Zuhause
// schreiben; sonst könnte er etwa seinen eigenen Interpreter ersetzen. /app prüft checkFiles.
// /run/lock (und /var/lock, der darauf zeigt) ist im Debian-Basis-Image wie /tmp für alle beschreibbar
// (Sticky-Bit) — ein Ort für Sperrdateien, kein Programm.
const WRITABLE_OUTSIDE_APP = [
  '/tmp',
  '/var/tmp',
  '/run/lock',
  '/var/lock',
  '/proc',
  '/sys',
  '/dev',
  '/app',
];
// Dazu je Ziel das Zuhause des Nutzers; im Sicherungs-Image der Sicherungsordner und die Ordner, die das
// PostGIS-Basis-Image dem Nutzer postgres gibt (Zuhause samt Datenverzeichnis, Sockets, Einstellungen
// und Protokoll eines Postgres, das hier nie läuft). Keiner liegt im Suchpfad für Programme.
const WRITABLE_BY_TARGET = {
  app: ['/home/node'],
  ops: ['/home/node'],
  backup: [
    '/backups',
    '/var/lib/postgresql',
    '/run/postgresql',
    '/etc/postgresql',
    '/var/log/postgresql',
  ],
};
const WRITABLE_PASSED = {
  app: '/tmp, /var/tmp, /run/lock und /home/node',
  ops: '/tmp, /var/tmp, /run/lock und /home/node',
  backup: '/tmp, /var/tmp, /run/lock, /backups und den Postgres-Ordnern des Basis-Images',
};

/**
 * @param {Report} report
 * @param {string} image
 * @param {Target} target
 */
async function checkWritableOutsideApp(report, image, target) {
  const pruned = [...WRITABLE_OUTSIDE_APP, ...WRITABLE_BY_TARGET[target]].flatMap((path, i) =>
    i === 0 ? ['-path', path] : ['-o', '-path', path],
  );
  const out = await search(
    'Schreibrechte außerhalb von /app',
    ['--entrypoint', 'find'],
    image,
    [
      '/',
      '-xdev',
      '(',
      ...pruned,
      ')',
      '-prune',
      '-o',
      '(',
      '-writable',
      '-printf',
      'W %p\\0',
      ')',
      '-o',
      '(',
      '-path',
      NODE_BINARY,
      '-printf',
      'A %p\\0',
      ')',
    ],
    { allowDenied: true },
  );
  const writable = anchoredWritable(records(out), NODE_BINARY);
  reportPaths(report, 'Für den Nutzer beschreibbar (außerhalb von /app)', writable);
  if (writable.length === 0)
    report.pass(
      `Außerhalb von /app ist für den Nutzer nichts beschreibbar außer ${WRITABLE_PASSED[target]}`,
    );
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {Target} target
 */
async function checkKeyMaterial(report, image, target) {
  // grep -c meldet jede durchsuchte Datei mit ihrer Trefferzahl; Exit-Code 1 heißt „kein Treffer“, 2 Fehler.
  const out = await search(
    'Schlüssel-Suche',
    ['--user', '0', '--entrypoint', 'grep'],
    image,
    ['-rcE', '--exclude-dir=node_modules', ...KEY_PATTERNS.flatMap((p) => ['-e', p]), '/app'],
    { okCodes: [0, 1] },
  );
  let found;
  try {
    found = keyScanFindings(out, ENTRY[target]);
  } catch (error) {
    throw new Abort(error.message);
  }
  reportPaths(report, 'Schlüssel-Form im Inhalt', found);
  if (found.length === 0)
    report.pass(
      `Schlüssel-Suche außerhalb von node_modules: keine der ${KEY_PATTERNS.length} geprüften Schlüsselformen`,
    );
}

/**
 * @param {string} image
 * @param {string} anchor
 */
async function listOutsideApp(image, anchor) {
  const out = await search(
    'Dateien außerhalb von /app',
    ['--user', '0', '--entrypoint', 'find'],
    image,
    [
      '/',
      '-xdev',
      '(',
      '-path',
      '/app',
      '-o',
      '-path',
      '/proc',
      '-o',
      '-path',
      '/sys',
      '-o',
      '-path',
      '/dev',
      ')',
      '-prune',
      '-o',
      '(',
      '-type',
      'f',
      '-o',
      '-type',
      'l',
      '-o',
      '-type',
      'd',
      ')',
      '-printf',
      '%y %m %u %g %s %T@ %p\\0',
    ],
  );
  const entries = parseFileEntries(out);
  anchored([...entries.keys()], anchor, 'Dateien außerhalb von /app');
  for (const path of RUNTIME_FILES) entries.delete(path);
  return entries;
}

/**
 * @param {FileEntries} base
 * @param {FileEntries} own
 * @param {Target} target
 */
function changesOutsideApp(base, own, target) {
  if (target === 'backup') return outsideAppChanges(base, own, BACKUP_OUTSIDE_APP);
  const yarn = [...base.keys()]
    .filter((p) => /^\/opt\/yarn-[^/]+\//.test(p))
    .map((p) => p.split('/').slice(0, 3).join('/'));
  const expected = target === 'app' ? [...REMOVED_IN_APP, ...new Set(yarn)] : [];
  return diffOutsideApp(base, own, expected);
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {Target} target
 */
async function checkOutsideApp(report, image, target) {
  const anchor = target === 'backup' ? POSTGIS_ENTRYPOINT : NODE_BINARY;
  const base = await listOutsideApp(await loadBaseImage(target), anchor);
  const own = await listOutsideApp(image, anchor);
  const changes = changesOutsideApp(base, own, target);
  reportPaths(
    report,
    'Außerhalb von /app gegenüber der Basis',
    changes.map((c) => `${c.path} (${c.change})`),
  );
  if (changes.length === 0)
    report.pass(
      target === 'backup'
        ? `Außerhalb von /app: ${own.size} Dateien und Ordner, gegenüber dem PostGIS-Image nur Node, /backups, das Paket age und die entfernte Paketquelle`
        : `Außerhalb von /app: ${own.size} Dateien und Ordner, nichts gegenüber der Basis verändert (Inhalt, Rechte, Eigentümer)`,
    );
}

/**
 * @param {Report} report
 * @param {string} image
 */
async function checkNoPackageManager(report, image) {
  const out = await search('Paketmanager', ['--user', '0', '--entrypoint', 'find'], image, [
    '/usr/local/bin',
    '/usr/local/lib',
    '/opt',
    '-mindepth',
    '1',
    '-maxdepth',
    '2',
    '-print0',
  ]);
  const paths = records(out);
  anchored(paths, NODE_BINARY, 'Paketmanager');
  const found = findPackageManagers(paths);
  reportPaths(report, 'Paketmanager im Image', found);
  if (found.length === 0)
    report.pass('Kein Paketmanager (npm, npx, yarn, pnpm, corepack) im Image');
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {string[]} paths
 */
async function checkJournal(report, image, paths) {
  const out = await search('Migrations-Journal', ['--entrypoint', 'cat'], image, [JOURNAL]);
  let unjournaled;
  let missing;
  try {
    const journal = JSON.parse(out);
    unjournaled = findUnjournaledMigrations(paths, journal);
    missing = findMissingMigrations(paths, journal);
  } catch (error) {
    throw new Abort(`Migrations-Journal: ${error.message}`);
  }
  reportPaths(report, 'Nicht im Migrations-Journal', unjournaled);
  if (unjournaled.length === 0) report.pass('Migrationen und Snapshots: alle im Journal');
  reportPaths(report, 'Migration des Journals fehlt im Image', missing);
  if (missing.length === 0) report.pass('Jede Migration des Journals liegt im Image');
}

// Fehlstarts je Ziel: Umgebung, Feldnamen, die die Ausgabe nennen muss, und Befehl beim Start (ohne
// Angabe der des Images).
/**
 * @typedef {{ label: string, env: string[], expect: string[], command?: string[] }} FailedStart
 * @param {Target} target
 * @param {string} marker
 * @returns {FailedStart[]}
 */
function failedStartCases(target, marker) {
  if (target === 'backup') return backupFailedStartCases(marker);
  return [
    { label: 'leere Umgebung', env: [], expect: ['PGHOST', 'FLOVU_APP_PASSWORD'] },
    {
      label: 'ungültige Server-Felder',
      env: [`FLOVU_PORT=${marker}`, `FLOVU_LOG_LEVEL=${marker}`],
      expect: ['FLOVU_PORT', 'FLOVU_LOG_LEVEL'],
    },
    {
      label: 'ungültige Datenbank-Felder',
      env: [`PGPORT=${marker}`, `FLOVU_APP_PASSWORD=${marker}`],
      expect: ['PGPORT', 'PGHOST'],
    },
    ...(target === 'app' ? operatorCommandFailedStartCases(marker) : []),
  ];
}

// Der Konto-Befehl des Betreiber-Bereichs liegt im Programm-Image (ADR 0071 Punkt 7). Lädt er dort, prüft er seine
// Umgebung vor jedem Zugriff und nennt nur Feldnamen; so belegt der Fehlstart, dass er samt allem, was er lädt, im
// Image liegt.
const OPERATOR_COMMAND = [
  'node',
  '--import',
  './apps/api/demo/enable-ts.mjs',
  'apps/api/ops/operator-account.ts',
  'status',
  '--login',
  'pruef-konto',
];

/**
 * @param {string} marker
 * @returns {FailedStart[]}
 */
function operatorCommandFailedStartCases(marker) {
  return [
    {
      label: 'Konto-Befehl, leere Umgebung',
      env: [],
      command: OPERATOR_COMMAND,
      expect: ['PGHOST', 'FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD'],
    },
    {
      label: 'Konto-Befehl, ungültiger Schlüssel des zweiten Faktors',
      env: [
        'PGHOST=db',
        'PGPORT=5432',
        'PGDATABASE=fluvo',
        'FLOVU_OPERATOR_USER=fluvo_operator',
        `FLOVU_OPERATOR_PASSWORD=${marker}`,
        `FLOVU_OPERATOR_TOTP_KEY=${marker}`,
      ],
      command: OPERATOR_COMMAND,
      expect: ['FLOVU_OPERATOR_TOTP_KEY'],
    },
  ];
}

// Das Sicherungsprogramm prüft seine Umgebung beim Start (apps/backup/src/config.ts) und nennt je
// Problem nur Namen und Regel. Auch ein gültiger Wert (Passwort, Zugangsschlüssel) erscheint nie.
/**
 * @param {string} marker
 * @returns {FailedStart[]}
 */
function backupFailedStartCases(marker) {
  return [
    {
      label: 'leere Umgebung, Zeitplan',
      env: [],
      expect: [
        'FLOVU_BACKUP_DB_HOST',
        'FLOVU_BACKUP_DB_PASSWORD',
        'FLOVU_BACKUP_AGE_RECIPIENT',
        'FLOVU_BACKUP_STORAGE',
      ],
    },
    {
      label: 'leere Umgebung, Sicherung vor einem Deploy',
      env: [],
      command: ['once'],
      expect: ['FLOVU_BACKUP_DB_HOST', 'FLOVU_BACKUP_PROBE_PASSWORD'],
    },
    {
      label: 'ungültige Felder',
      env: [
        `FLOVU_BACKUP_DB_PORT=${marker}`,
        `FLOVU_BACKUP_AGE_RECIPIENT=${marker}`,
        `FLOVU_BACKUP_HEARTBEAT_URL=${marker}`,
      ],
      expect: ['FLOVU_BACKUP_DB_PORT', 'FLOVU_BACKUP_AGE_RECIPIENT', 'FLOVU_BACKUP_HEARTBEAT_URL'],
    },
    {
      label: 'gültige Geheimnisse, übrige Felder fehlen',
      env: [
        `FLOVU_BACKUP_DB_PASSWORD=${marker}`,
        `FLOVU_BACKUP_PROBE_PASSWORD=${marker}`,
        `FLOVU_BACKUP_S3_SECRET_ACCESS_KEY=${marker}`,
      ],
      expect: ['FLOVU_BACKUP_DB_HOST', 'FLOVU_BACKUP_PROBE_HOST'],
    },
  ];
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {Target} target
 */
async function checkFailedStart(report, image, target) {
  const marker = `kontrollwert-${randomBytes(8).toString('hex')}`;
  for (const c of failedStartCases(target, marker)) {
    const run = await runOnce(
      ['--network', 'none', ...c.env.flatMap((e) => ['-e', e])],
      image,
      c.command ?? [],
      { timeoutMs: FAILED_START_TIMEOUT_MS },
    );
    const output = `${run.stdout}\n${run.stderr}`;
    const problems = [];
    if (run.code === 0) problems.push('Exit-Code 0');
    if (output.includes(marker)) problems.push('Kontrollwert steht in der Ausgabe');
    const unnamed = c.expect.filter((name) => !output.includes(name));
    if (unnamed.length > 0) problems.push(`Feld nicht genannt: ${unnamed.join(', ')}`);
    if (problems.length === 0)
      report.pass(`Fehlstart (${c.label}): Exit-Code ${run.code}, nur Feldnamen`);
    else report.fail(`Fehlstart (${c.label}): ${problems.join('; ')}`);
  }
}

// Die Befehle der Telefon-KI laufen auf dem Server im Programm-Container. Ohne Argumente enden sie mit ihrer
// Aufruf-Zeile und Exit-Code 2; so weit kommt ein Befehl nur, wenn alle seine Dateien im Image liegen. Ohne Netz.
const VOICE_AGENT_COMMANDS = [
  ['apps/api/ops/sync-voice-agent.ts', 'Aufruf: pnpm voice:sync-agent'],
  ['apps/api/ops/publish-voice-agent.ts', 'Aufruf: pnpm voice:publish-agent'],
  ['apps/api/ops/restore-voice-agent.ts', 'Aufruf: pnpm voice:restore-agent'],
];

/**
 * @param {Report} report
 * @param {string} image
 */
async function checkVoiceAgentCommands(report, image) {
  for (const [entry, usage] of VOICE_AGENT_COMMANDS) {
    const run = await runOnce(
      ['--network', 'none'],
      image,
      ['node', '--import', './apps/api/demo/enable-ts.mjs', entry],
      { timeoutMs: FAILED_START_TIMEOUT_MS },
    );
    if (run.code === 2 && run.stderr.includes(usage)) report.pass(`Befehl ${entry} startet`);
    else report.fail(`Befehl ${entry} startet nicht (Exit-Code ${run.code})`);
  }
}

/** @param {string} name */
async function isRunning(name) {
  const state = await docker(['inspect', '--format', '{{.State.Running}}', name]);
  return state.code === 0 && state.stdout.trim() === 'true';
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {string | undefined} network
 * @param {Redact} redact
 */
async function checkHealthAndStop(report, image, network, redact) {
  const name = registry.newName();
  track(name);
  const startedAt = Date.now();
  try {
    const started = await docker([
      'run',
      '-d',
      // Wie runOnce: Das Image liegt hier, preflight hat es abgefragt.
      '--pull',
      'never',
      '--name',
      name,
      ...networkFlags(network),
      ...envFlags(RUNTIME_ENV),
      image,
    ]);
    if (started.code !== 0)
      throw new Abort(`Container startet nicht: ${redact(tail(started.stderr, 5))}`);
    let healthyAfterMs;
    while (Date.now() - startedAt < HEALTH_DEADLINE_MS) {
      assertNotInterrupted();
      const probe = await docker(['exec', name, 'node', '-e', HEALTH_PROBE], { timeoutMs: 10_000 });
      if (probe.code === 0) {
        healthyAfterMs = Date.now() - startedAt;
        break;
      }
      if (!(await isRunning(name))) break;
      await delay(HEALTH_RETRY_MS);
    }
    const logs = await docker(['logs', name]);
    const output = `${logs.stdout}\n${logs.stderr}`;
    if (healthyAfterMs === undefined) {
      report.fail(
        `/api/health antwortet nicht mit 200 (Container beendet oder Frist von ${HEALTH_DEADLINE_MS / 1000} s erreicht)`,
      );
      process.stderr.write(`${redact(tail(output))}\n`);
      return;
    }
    // Mit dem Netz des Rechners könnte ein fremder Dienst auf dem Port antworten: Der eigene Server muss
    // laufen und selbst gelauscht haben.
    if (!(await isRunning(name)) || !output.includes(LISTENING_LINE)) {
      report.fail(
        '/api/health: 200 kam nicht vom eigenen Server (Container beendet oder nie gelauscht)',
      );
      process.stderr.write(`${redact(tail(output))}\n`);
      return;
    }
    report.pass(`/api/health antwortet mit 200 nach ${healthyAfterMs} ms (ab docker run)`);

    const stopAt = Date.now();
    const stopped = await docker(['stop', '--timeout', String(STOP_GRACE_SECONDS), name], {
      timeoutMs: 60_000,
    });
    const stopMs = Date.now() - stopAt;
    const exit = await docker(['inspect', '--format', '{{.State.ExitCode}}', name]);
    const exitCode = exit.stdout.trim();
    if (stopped.code === 0 && exitCode === '0') {
      report.pass(`SIGTERM: Container endet nach ${stopMs} ms mit Exit-Code 0`);
    } else {
      report.fail(
        `SIGTERM: Exit-Code ${exitCode || 'unbekannt'} nach ${stopMs} ms (Frist ${STOP_GRACE_SECONDS} s)`,
      );
    }
  } finally {
    await cleanUp();
  }
}

/**
 * @param {Report} report
 * @param {string} image
 * @param {string | undefined} network
 * @param {Redact} redact
 */
async function checkOps(report, image, network, redact) {
  const who = await runOnce(['--network', 'none', '--entrypoint', 'id'], image, ['-u']);
  if (who.code === 0 && /^[0-9]+$/.test(who.stdout.trim()) && who.stdout.trim() !== '0')
    report.pass(`Nutzer ohne Root (uid ${who.stdout.trim()})`);
  else report.fail('Container läuft als root oder Nutzer nicht feststellbar');

  // Derselbe Aufruf wie auf dem Server (ADR 0064): der Umbau-Läufer mit dem Migrator aus drizzle-orm.
  const migrate = await runOnce(
    [...networkFlags(network), ...envFlags(MIGRATOR_ENV)],
    image,
    ['node', '--import', './apps/api/demo/enable-ts.mjs', 'apps/api/ops/migrate.ts'],
    { timeoutMs: 300_000 },
  );
  if (migrate.code === 0) report.pass('Umbau-Läufer (apps/api/ops/migrate.ts) läuft fehlerfrei');
  else {
    report.fail(`Umbau-Läufer endet mit Exit-Code ${migrate.code}`);
    process.stderr.write(`${redact(tail(`${migrate.stdout}\n${migrate.stderr}`))}\n`);
  }
}

let failures = 0;
/** @type {Report} */
const report = {
  pass: (text) => process.stdout.write(`ok    ${text}\n`),
  fail: (text) => {
    failures += 1;
    process.stdout.write(`FEHLER ${text}\n`);
  },
};

// Das Sicherungs-Image braucht für seine Prüfung keine Datenbank, keine Umgebung und kein Netz.
/** @param {string} image */
async function checkBackup(image) {
  const config = await preflight(image);
  await checkConfigAndHistory(report, image, config, 'backup');
  const paths = await listApp(image, 'backup');
  await checkFiles(report, image, 'backup', paths);
  await checkWritableOutsideApp(report, image, 'backup');
  await checkKeyMaterial(report, image, 'backup');
  await checkOutsideApp(report, image, 'backup');
  await checkNoPackageManager(report, image);
  await checkFailedStart(report, image, 'backup');
}

/**
 * @param {string} image
 * @param {Target} target
 * @param {string | undefined} network
 */
async function main(image, target, network) {
  if (target === 'backup') return checkBackup(image);
  requireEnv(process.env, target === 'app' ? RUNTIME_ENV : MIGRATOR_ENV);
  // Vor dem ersten Container: Diese Prüfung migriert und schreibt.
  const guard = checkThrowawayDatabase(process.env);
  if (!guard.ok) throw new Abort(guard.reason);
  const redact = makeRedactor([...RUNTIME_ENV, ...MIGRATOR_ENV].map((name) => process.env[name]));

  const config = await preflight(image);
  await checkConfigAndHistory(report, image, config, target);
  const paths = await listApp(image, target);
  await checkFiles(report, image, target, paths);
  await checkWritableOutsideApp(report, image, target);
  await checkKeyMaterial(report, image, target);
  await checkOutsideApp(report, image, target);
  if (target === 'app') {
    await checkNoPackageManager(report, image);
    await checkFailedStart(report, image, target);
    await checkVoiceAgentCommands(report, image);
    await checkHealthAndStop(report, image, network, redact);
  } else {
    await checkJournal(report, image, paths);
    await checkOps(report, image, network, redact);
  }
}

/** @param {Partial<NodeJS.ErrnoException> | undefined} error */
function describeError(error) {
  // Eigene Abbrüche tragen eine verständliche Meldung; Unerwartetes nur mit Fehlertyp und Code.
  if (error instanceof Abort) return error.message;
  if (error instanceof DockerTimeout) return `Frist überschritten (${error.message}).`;
  return `unerwarteter Fehler (${error?.name ?? 'unbekannt'}${error?.code ? `, ${error.code}` : ''}).`;
}

async function run() {
  let target = 'unbekannt';
  try {
    const args = parseArgs(process.argv.slice(2));
    target = args.target;
    await main(args.image, args.target, args.network);
  } catch (error) {
    console.error(`Abbruch: ${describeError(error)}`);
    failures += 1;
  }
  // Zweimal: Ein Container, der im Moment eines Signals gerade entstand, ist beim zweiten Mal sicher erfasst.
  await cleanUp();
  const leftover = await registry.removeAll();
  const result = verdict({ target, failures, leftover, interrupted: registry.stopped() });
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  process.exitCode = result.exitCode;
}

await run();
