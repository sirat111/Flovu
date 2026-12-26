// Reine Bausteine von `pnpm check:throwaway`: Zugangsdaten, Docker-Aufruf, Umgebung der Prüfkette und
// das Lesen der Docker-Ausgaben. Kein Docker, kein Prozess, kein Dateisystem — das macht workflow.mjs.
import { randomBytes as cryptoRandomBytes } from 'node:crypto';
import { withoutDockerOverrides } from '../image-check/docker.mjs';

// Was gegen die Wegwerf-Datenbank laufen darf: die Prüfkette (Standard), eine Vorführung, die keine
// Umgebungsdatei liest (Meldeweg, Tagespreis-Angebote, Prüf-Funktionen und Bestellung des Anrufmanagers KI), die
// Ende-zu-Ende-Tests (Testdaten und Server ohne Umgebungsdatei, Playwright wählt den Start über
// FLOVU_TEST_ENV_SOURCE), die Datenbank-Tests allein
// (um einen roten Fall ohne die ganze Kette zu wiederholen) oder die App mit denselben Testdaten zum
// Ansehen im Browser (läuft, bis sie beendet wird; danach wird die Datenbank entfernt), wahlweise mit einem
// angemeldeten Drucker, mit Rückruf-Zetteln der Telefon-KI oder mit eingeschaltetem Betreiber-Bereich samt Vorführ-Konto.
/**
 * @typedef {ReturnType<typeof createCredentials>} Credentials
 * @typedef {{ name: string, ownerPid: number }} OwnedContainer
 */
export const THROWAWAY_SCRIPTS = [
  'check',
  'demo:meldeweg',
  'demo:betreiber',
  'demo:angebote',
  'demo:onboarding',
  'demo:voice',
  'demo:voice-retell',
  'demo:voice-agent',
  'demo:voice-agent-sync',
  'demo:voice-after-call',
  'demo:voice-inbound',
  'demo:voice-order',
  'demo:voice-intake',
  'test:e2e',
  'test:db',
  'test:coverage',
  'serve:e2e:env',
  'serve:printer:env',
  'serve:callbacks:env',
  'serve:betreiber:env',
];

// Ein Pfadstück aus Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich, das nicht mit einem Punkt beginnt.
// Mehr lässt der Aufruf nicht an den Test-Läufer durch: pnpm hängt die Argumente an die Befehlszeile des
// Skripts, die eine Shell ausführt. Darum nur diese Zeichen und Schrägstriche, kein `..`.
const SEGMENT = '[A-Za-z0-9_-][A-Za-z0-9._-]*';

// Je Skript, welche Dateien folgen dürfen: Spec-Dateien unter `e2e/`, wahlweise mit Zeile
// (`e2e/heute.spec.ts:42`), für Playwright; Datenbank-Testdateien unter `apps/` oder `packages/` für Vitest.
/** @type {Record<string, RegExp>} */
const FILE_ARGS = {
  'test:e2e': new RegExp(`^e2e/(?:${SEGMENT}/)*${SEGMENT}\\.spec\\.ts(?::\\d+)?$`),
  'test:db': new RegExp(`^(?:apps|packages)/(?:${SEGMENT}/)*${SEGMENT}\\.db\\.test\\.ts$`),
};

/**
 * Skript und durchgereichte Argumente aus den Aufruf-Argumenten. Das Skript muss in der Liste stehen; nur
 * `test:e2e` (Spec-Dateien unter `e2e/`) und `test:db` (`.db.test.ts`-Dateien unter `apps/` oder
 * `packages/`) nehmen weitere Argumente an, Windows-Trenner werden zu `/`. Ein führendes `--` (wie bei
 * `pnpm … -- …`) wird übergangen. Sonst `null`.
 * @param {string[]} args
 * @returns {{ script: string, extra: string[] } | null}
 */
export function invocationFromArgs(args) {
  if (args.length === 0) return { script: 'check', extra: [] };
  const [script, ...rest] = args;
  if (!THROWAWAY_SCRIPTS.includes(script)) return null;
  const extra = (rest[0] === '--' ? rest.slice(1) : rest).map((arg) => arg.replace(/\\/g, '/'));
  if (extra.length === 0) return { script, extra };
  const fileArg = Object.hasOwn(FILE_ARGS, script) ? FILE_ARGS[script] : undefined;
  if (fileArg === undefined) return null;
  if (!extra.every((arg) => fileArg.test(arg) && !arg.split('/').includes('..'))) return null;
  return { script, extra };
}

/**
 * Das pnpm-Skript aus den Aufruf-Argumenten; nur Werte aus der Liste, sonst `null`.
 * @param {string[]} args
 */
export function scriptFromArgs(args) {
  return invocationFromArgs(args)?.script ?? null;
}

const SERVES_APP = /^serve:/;

/**
 * Der Port der App aus der Umgebung des Aufrufers (`FLOVU_PORT`), nur für die Skripte, die sie zum Ansehen starten:
 * `{ ok: true, port }`, ohne Angabe oder für andere Skripte `port: undefined`. Die Meldung nennt nie den Wert.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} script
 * @returns {{ ok: true, port: string | undefined } | { ok: false, reason: string }}
 */
export function servePortFrom(env, script) {
  const raw = SERVES_APP.test(script) ? env.FLOVU_PORT : undefined;
  if (raw === undefined || raw === '') return { ok: true, port: undefined };
  // Nur Dezimalziffern: Number() nähme auch '0x1052', '3e3' oder ' 3100' an.
  const port = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (port >= 1 && port <= 65535) return { ok: true, port: raw };
  return { ok: false, reason: 'FLOVU_PORT muss eine Portnummer von 1 bis 65535 sein.' };
}

// Dieselbe Namensregel wie der Lösch-Schutz der DB-Tests: endet auf `_test`, nie mit `pilot`.
export const THROWAWAY_DATABASE = 'fluvo_throwaway_test';

// Woran ein Lauf seine Container wiedererkennt — und an der Prozess-Kennung, ob ihr Besitzer noch lebt.
export const OWNER_LABEL = 'fluvo.throwaway-db.owner-pid';
// Prozess-Kennungen gelten nur auf einem Betriebssystem: Ein Lauf aus WSL am selben Docker Desktop hat
// Kennungen, die unter Windows nichts bedeuten. Abgeräumt wird deshalb nur auf derselben Plattform.
export const PLATFORM_LABEL = 'fluvo.throwaway-db.platform';

// Muss zu ENV_SOURCE_FLAG in packages/db/test/helpers/test-env-source.ts passen (ein Test gleicht ab).
export const ENV_SOURCE_FLAG = 'FLOVU_TEST_ENV_SOURCE';
export const ENV_SOURCE_FLAG_VALUE = 'environment';

// Abgeräumt wird nur, was Label UND diesen Namensanfang trägt — nie ein fremder Container.
export const CONTAINER_NAME_PREFIX = 'fluvo-throwaway-db-';
const APP_USER = 'fluvo_app';
const MIGRATOR_USER = 'fluvo_migrator';
const BACKUP_USER = 'fluvo_backup';
const OPERATOR_USER = 'fluvo_operator';
const DATA_DIR = '/var/lib/postgresql/data';
// Das Image führt die Skripte in diesem Ordner beim ersten Start in Namensreihenfolge aus.
const INIT_DIR = '/docker-entrypoint-initdb.d';
const PASSWORD_BYTES = 16;

// Die Werte liest das Image (Superuser) bzw. das Rollen-Skript; Docker bekommt nur die Namen.
export const CONTAINER_ENV_NAMES = [
  'POSTGRES_PASSWORD',
  'FLOVU_DB_NAME',
  'FLOVU_APP_USER',
  'FLOVU_APP_PASSWORD',
  'FLOVU_MIGRATOR_USER',
  'FLOVU_MIGRATOR_PASSWORD',
  'FLOVU_BACKUP_USER',
  'FLOVU_BACKUP_PASSWORD',
  'FLOVU_OPERATOR_USER',
  'FLOVU_OPERATOR_PASSWORD',
];

// Eine Wegwerf-Datenbank braucht keine Absturzsicherheit; ohne fsync laufen die DB-Tests schneller.
const SERVER_OPTIONS = [
  '-c',
  'fsync=off',
  '-c',
  'synchronous_commit=off',
  '-c',
  'full_page_writes=off',
];

/**
 * Fünf verschiedene Passwörter mit je 128 Bit Zufall, nur für diesen Lauf.
 * @param {(size: number) => Buffer} [randomBytes]
 */
export function createCredentials(randomBytes = cryptoRandomBytes) {
  const password = () => randomBytes(PASSWORD_BYTES).toString('hex');
  return {
    superuserPassword: password(),
    appPassword: password(),
    migratorPassword: password(),
    backupPassword: password(),
    operatorPassword: password(),
  };
}

export function newContainerName() {
  return `${CONTAINER_NAME_PREFIX}${cryptoRandomBytes(6).toString('hex')}`;
}

const PINNED_IMAGE = /^\s*image:\s*(\S+:[^@\s]+@sha256:[0-9a-f]{64})\s*$/;

/**
 * Das Image der Entwicklungs-Datenbank aus docker-compose.yml — nur mit Tag und Digest.
 * @param {string} composeText
 * @returns {{ ok: true, image: string } | { ok: false, reason: string }}
 */
export function pinnedPostgisImage(composeText) {
  const line = composeText.split(/\r?\n/).find((l) => /^\s*image:/.test(l));
  if (line === undefined) return { ok: false, reason: 'docker-compose.yml nennt kein Image.' };
  const image = PINNED_IMAGE.exec(line)?.[1];
  if (image === undefined) {
    return {
      ok: false,
      reason: 'Das Image in docker-compose.yml ist nicht mit Tag und Digest gepinnt.',
    };
  }
  return { ok: true, image };
}

/** @param {string} script */
function initMount(script) {
  // Ein Komma oder Anführungszeichen im Pfad würde die --mount-Angabe zerlegen.
  if (/[,"]/.test(script))
    throw new Error('Pfad eines Einrichtungs-Skripts enthält ein Komma oder Anführungszeichen.');
  const fileName = script.split(/[\\/]/).pop();
  return ['--mount', `type=bind,source=${script},target=${INIT_DIR}/${fileName},readonly`];
}

/** @param {{ name: string, image: string, ownerPid: number, initScripts: string[], platform?: string }} options */
export function dockerRunArgs({ name, image, ownerPid, initScripts, platform = process.platform }) {
  const mounts = initScripts.flatMap(initMount);
  return [
    // Ohne --rm: Scheitert die Einrichtung, bleibt das Protokoll für die Meldung lesbar. Entfernt
    // wird der Container in jedem Fall vom Ablauf selbst.
    'run',
    '--detach',
    '--name',
    name,
    '--label',
    `${OWNER_LABEL}=${ownerPid}`,
    '--label',
    `${PLATFORM_LABEL}=${platform}`,
    // Datenverzeichnis nur im Arbeitsspeicher: nichts bleibt auf der Platte, kein Volume.
    '--tmpfs',
    `${DATA_DIR}:rw`,
    // Freier Port, nur von diesem Rechner erreichbar.
    '--publish',
    '127.0.0.1::5432',
    ...mounts,
    // `-e NAME` ohne Wert: Docker nimmt den Wert aus der eigenen Umgebung, er steht nie in der Befehlszeile.
    ...CONTAINER_ENV_NAMES.flatMap((envName) => ['-e', envName]),
    image,
    ...SERVER_OPTIONS,
  ];
}

/**
 * Umgebung des `docker run`: die Werte, die der Container über `-e NAME` liest, ohne DOCKER_*.
 * @param {NodeJS.ProcessEnv} parent
 * @param {{ credentials: Credentials, database: string }} options
 */
export function dockerProcessEnv(parent, { credentials, database }) {
  return {
    ...withoutDockerOverrides(parent),
    POSTGRES_PASSWORD: credentials.superuserPassword,
    FLOVU_DB_NAME: database,
    FLOVU_APP_USER: APP_USER,
    FLOVU_APP_PASSWORD: credentials.appPassword,
    FLOVU_MIGRATOR_USER: MIGRATOR_USER,
    FLOVU_MIGRATOR_PASSWORD: credentials.migratorPassword,
    FLOVU_BACKUP_USER: BACKUP_USER,
    FLOVU_BACKUP_PASSWORD: credentials.backupPassword,
    FLOVU_OPERATOR_USER: OPERATOR_USER,
    FLOVU_OPERATOR_PASSWORD: credentials.operatorPassword,
  };
}

// Alles, was eine andere Datenbank meinen oder den Lauf verstellen könnte: libpq-Werte (PG*), die
// Zugangswerte der Umgebungsdatei, das Compose-Projekt, Docker-Ziele.
/** @param {string} name */
function isDatabaseRelated(name) {
  const upper = name.toUpperCase();
  // Wählt nur den Port des Ende-zu-Ende-Servers, nicht die Datenbank.
  if (upper === 'FLOVU_E2E_PORT') return false;
  return (
    upper.startsWith('PG') ||
    upper.startsWith('FLOVU_') ||
    // Auch die alten Namen (ADR 0063): eine alte Umgebungsdatei darf die Wegwerf-Datenbank nicht umlenken.
    upper.startsWith('FLUVO_') ||
    upper.startsWith('POSTGRES') ||
    upper.startsWith('COMPOSE_') ||
    upper.startsWith('DOCKER_') ||
    upper === 'DATABASE_URL'
  );
}

const ENV_FILE_OPTION = /^--env-file(-if-exists)?(=|$)/;

// Eine Umgebungsdatei über NODE_OPTIONS brächte deren Werte doch noch in jeden Node-Prozess der
// Prüfkette. Alle übrigen Angaben (etwa eine Speichergrenze) bleiben.
/** @param {string} nodeOptions */
function withoutEnvFileOptions(nodeOptions) {
  const parts = nodeOptions.split(/\s+/).filter((part) => part !== '');
  const kept = [];
  for (let i = 0; i < parts.length; i += 1) {
    const match = ENV_FILE_OPTION.exec(parts[i]);
    if (match === null) kept.push(parts[i]);
    else if (match[2] === '') i += 1; // `--env-file pfad`: der Pfad gehört dazu.
  }
  return kept.length === parts.length ? nodeOptions : kept.join(' ');
}

/**
 * Umgebung von `pnpm check`: nur die Wegwerf-Datenbank, dazu das Kennzeichen für load-env.ts und der geprüfte Port der
 * App, wenn eine startet (servePortFrom).
 * @param {NodeJS.ProcessEnv} parent
 * @param {{ port: number, credentials: Credentials, database: string, servePort: string | undefined }} options
 */
export function checkChainEnv(parent, { port, credentials, database, servePort }) {
  /** @type {NodeJS.ProcessEnv} */
  const kept = {};
  for (const [name, value] of Object.entries(parent)) {
    if (isDatabaseRelated(name)) continue;
    if (name.toUpperCase() === 'NODE_OPTIONS' && typeof value === 'string') {
      const options = withoutEnvFileOptions(value);
      if (options !== '') kept[name] = options;
      continue;
    }
    kept[name] = value;
  }
  return {
    ...kept,
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGDATABASE: database,
    FLOVU_APP_USER: APP_USER,
    FLOVU_APP_PASSWORD: credentials.appPassword,
    FLOVU_MIGRATOR_USER: MIGRATOR_USER,
    FLOVU_MIGRATOR_PASSWORD: credentials.migratorPassword,
    FLOVU_BACKUP_USER: BACKUP_USER,
    FLOVU_BACKUP_PASSWORD: credentials.backupPassword,
    FLOVU_OPERATOR_USER: OPERATOR_USER,
    FLOVU_OPERATOR_PASSWORD: credentials.operatorPassword,
    [ENV_SOURCE_FLAG]: ENV_SOURCE_FLAG_VALUE,
    ...(servePort === undefined ? {} : { FLOVU_PORT: servePort }),
  };
}

/** @param {string} text */
const lines = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

const BINDING = /^(127\.0\.0\.1|\[::1\]):(\d+)$/;

/**
 * Ausgabe von `docker port <name> 5432/tcp`: nur Loopback-Bindungen, der Port der IPv4-Zeile.
 * @param {string} text
 * @returns {{ ok: true, port: number } | { ok: false, reason: string }}
 */
export function parseDockerPort(text) {
  const bindings = lines(text);
  if (bindings.length === 0) return { ok: false, reason: 'Docker nennt keinen Port.' };
  let port;
  for (const binding of bindings) {
    const match = BINDING.exec(binding);
    if (match === null) {
      return { ok: false, reason: 'Der Port ist nicht nur auf 127.0.0.1 gebunden.' };
    }
    const value = Number(match[2]);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      return { ok: false, reason: 'Docker nennt keinen gültigen Port.' };
    }
    if (match[1] === '127.0.0.1') port ??= value;
  }
  if (port === undefined) return { ok: false, reason: 'Docker nennt keine Bindung an 127.0.0.1.' };
  return { ok: true, port };
}

/**
 * Ausgabe von `docker ps --format '{{.Names}}\t{{.Label …}}'`: Name und Besitzer je Zeile.
 * @param {string} text
 * @returns {OwnedContainer[]}
 */
export function parseOwnedContainers(text) {
  return lines(text).flatMap((line) => {
    const [name, pid] = line.split('\t');
    if (name === undefined || pid === undefined || !/^[0-9]+$/.test(pid.trim())) return [];
    const ownerPid = Number(pid.trim());
    return ownerPid > 0 ? [{ name: name.trim(), ownerPid }] : [];
  });
}

/**
 * Container früherer Läufe, deren Prozess nicht mehr lebt — nie der eigene, nie ein fremder Name.
 * @param {OwnedContainer[]} containers
 * @param {{ ownPid: number, isAlive: (pid: number) => boolean }} options
 */
export function selectOrphans(containers, { ownPid, isAlive }) {
  return containers
    .filter((c) => c.name.startsWith(CONTAINER_NAME_PREFIX))
    .filter((c) => c.ownerPid !== ownPid && !isAlive(c.ownerPid))
    .map((c) => c.name);
}

const MAX_EXIT_CODE = 255;

/**
 * Exit-Code für die aufrufende Shell. Fehlt der Code (Prozess durch ein Signal beendet) oder liegt er
 * außerhalb 0–255 (Windows-Codes wie 0xC000013A), käme in einer POSIX-Shell modulo 256 womöglich 0
 * an — dann gilt 1.
 * @param {number | null} code
 */
export function exitCodeFor(code) {
  return code !== null && Number.isInteger(code) && code >= 0 && code <= MAX_EXIT_CODE ? code : 1;
}
