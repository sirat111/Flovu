// `pnpm image:serve [image]` — startet das gebaute Image `app` für die Vorführung auf diesem Rechner, gegen
// die lokale Datenbank aus docker-compose.yml (Standard-Image: fluvo-app:local).
//
// Docker läuft mit einer eigens gebauten, kleinen Umgebung (serve-env.mjs); der Container bekommt daraus
// nur den Zugang der Laufzeitrolle und den Datenbanknamen, dazu TLS-Pfade und Port — nie die ganze
// Umgebungsdatei, nie den Umbau- oder Superuser-Zugang (ADR 0059 Frage 7). Das mkcert-Zertifikat
// (docs/betrieb-tablet-vorfuehrung.md) wird nur lesbar eingehängt. Der Port ist nur auf diesem Rechner
// erreichbar: https://localhost:8443.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { assertReference, docker } from './docker.mjs';
import { failureReason } from './pull.mjs';
import {
  OPTIONAL_PASSED_THROUGH,
  PASSED_THROUGH,
  dockerEnvironment,
  exitNotice,
  silentLogNotice,
  tlsMountSource,
} from './serve-env.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const PORT = '8443';
const CERT_IN_CONTAINER = '/run/fluvo-tls/cert.pem';
const KEY_IN_CONTAINER = '/run/fluvo-tls/key.pem';
const TLS_FIELDS = ['FLOVU_TLS_CERT_FILE', 'FLOVU_TLS_KEY_FILE'];
// Fester Name: Ein liegengebliebener Container der letzten Vorführung lässt sich so finden und entfernen.
const CONTAINER = 'fluvo-image-serve';

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  console.error(`Abbruch: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length > 1) fail('Aufruf: pnpm image:serve [image]');
/** @type {string} */
let image;
try {
  image = assertReference(args[0] ?? 'fluvo-app:local', 'image');
} catch (error) {
  fail(error.message);
}

const env = process.env;
const missing = [...PASSED_THROUGH, ...TLS_FIELDS].filter((name) => (env[name] ?? '') === '');
if (missing.length > 0) fail(`Umgebung unvollständig (fehlt: ${missing.join(', ')}).`);

// Felder nur beim Namen nennen: Pfade gehören nicht in die Ausgabe.
/** @type {Record<string, string>} */
const sources = {};
for (const name of TLS_FIELDS) {
  const source = tlsMountSource(/** @type {string} */ (env[name]), process.cwd());
  if (!source.ok) fail(`${name}: Pfad mit Komma oder Anführungszeichen wird nicht eingehängt.`);
  if (!existsSync(source.path)) fail(`${name}: Datei nicht gefunden.`);
  sources[name] = source.path;
}

// Im Netz der Compose-Datenbank heißt sie `db` und lauscht auf ihrem Container-Port, nicht auf PGPORT.
const network = assertReference(
  `${env.COMPOSE_PROJECT_NAME || 'fluvo'}_default`,
  'COMPOSE_PROJECT_NAME',
);
const optional = OPTIONAL_PASSED_THROUGH.filter((name) => (env[name] ?? '') !== '');

const dockerArgs = [
  'run',
  '--rm',
  '--pull',
  'never',
  '--name',
  CONTAINER,
  '--network',
  network,
  '--publish',
  `127.0.0.1:${PORT}:${PORT}`,
  '--mount',
  `type=bind,source=${sources.FLOVU_TLS_CERT_FILE},target=${CERT_IN_CONTAINER},readonly`,
  '--mount',
  `type=bind,source=${sources.FLOVU_TLS_KEY_FILE},target=${KEY_IN_CONTAINER},readonly`,
  '-e',
  'FLOVU_HOST=0.0.0.0',
  '-e',
  `FLOVU_PORT=${PORT}`,
  '-e',
  `FLOVU_TLS_CERT_FILE=${CERT_IN_CONTAINER}`,
  '-e',
  `FLOVU_TLS_KEY_FILE=${KEY_IN_CONTAINER}`,
  '-e',
  'PGHOST=db',
  '-e',
  'PGPORT=5432',
  // `-e NAME` ohne Wert: Docker übernimmt den Wert aus seiner Umgebung, er steht nie in der Befehlszeile.
  ...[...PASSED_THROUGH, ...optional].flatMap((name) => ['-e', name]),
  image,
];

const dockerEnv = dockerEnvironment(env);

async function removeContainer() {
  const result = await docker(['rm', '-f', CONTAINER], { env: dockerEnv });
  if (result.code !== 0 && !/no such container/i.test(result.stderr)) {
    console.error(
      `Hinweis: Container ${CONTAINER} ließ sich nicht entfernen — von Hand entfernen.`,
    );
    return false;
  }
  return true;
}

// Gezeigt wird nur, was hier gebaut wurde: Docker lädt nichts nach.
const present = await docker(['image', 'inspect', '--format', '{{.Id}}', image], {
  env: dockerEnv,
});
if (present.code !== 0) {
  fail(`Image ${image} nicht gefunden (${failureReason(present)}). Fehlt es, zuerst bauen.`);
}
if (!(await removeContainer())) process.exit(1);
const silent = silentLogNotice(env);
if (silent !== null) console.error(silent);
process.stdout.write(`Starte ${image} — Adresse https://localhost:${PORT}, beenden mit Strg+C.\n`);
const child = spawn('docker', dockerArgs, {
  stdio: 'inherit',
  windowsHide: true,
  env: dockerEnv,
});
// Strg+C erreicht auch Docker; das reicht SIGINT an den Server weiter, der sauber endet.
let interrupted = false;
process.on('SIGINT', () => {
  interrupted = true;
});
child.on('error', (/** @type {NodeJS.ErrnoException} */ error) =>
  fail(`docker nicht startbar (${error.code ?? error.name}).`),
);
child.on('close', (code) => {
  const notice = exitNotice(code, { interrupted });
  if (notice !== null) console.error(notice);
  // --rm entfernt ihn normalerweise selbst; nach einem harten Abbruch des Docker-Aufrufs nicht.
  void removeContainer().then((removed) => {
    process.exitCode = removed ? (code ?? 1) : 1;
  });
});
