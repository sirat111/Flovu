// `pnpm proxy:serve [image]` — Vorführung auf diesem Rechner: das gebaute Image `app` (Standard
// fluvo-app:local) in der Betriebsart `proxy` hinter dem Türsteher aus deploy/proxy (ADR 0061), gegen die
// lokale Datenbank aus docker-compose.yml.
//
// Aufbau wie auf dem Server: ein eigenes Netz für Türsteher und Programm, das Programm zusätzlich im Netz
// der Datenbank. Das Programm glaubt nur der festen Adresse des Türstehers und weist alle anderen ab. Der
// Container bekommt aus der Umgebung nur Zugang der Laufzeitrolle und Datenbanknamen (wie
// `pnpm image:serve`). Sind FLOVU_TLS_CERT_FILE und FLOVU_TLS_KEY_FILE gesetzt (mkcert,
// docs/betrieb-tablet-vorfuehrung.md), zeigt der Türsteher dieses Zertifikat, sonst sein eigenes
// Standard-Zertifikat (Warnung im Browser). Erreichbar nur auf diesem Rechner unter einem eigenen Namen unter
// `.localhost` (Browser leiten ihn auf den eigenen Rechner): fluvo beantwortet in der Betriebsart `proxy` nur
// seinen Rechnernamen (FLOVU_PUBLIC_HOST), und der Browser merkt sich HSTS nur für diesen Namen, nicht für
// `localhost`. Strg+C räumt alles ab.
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertReference, docker } from '../image-check/docker.mjs';
import {
  OPTIONAL_PASSED_THROUGH,
  PASSED_THROUGH,
  dockerEnvironment,
  tlsMountSource,
} from '../image-check/serve-env.mjs';
import { SERVER_COMPOSE, readPins } from '../pin-check/pin-check.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROXY_DIR = join(ROOT, 'deploy', 'proxy');
const NETWORK = 'fluvo-proxy-serve';
const SUBNET = '10.156.0.0/24';
const PROXY_ADDRESS = '10.156.0.2';
const APP_ADDRESS = '10.156.0.3';
const APP = 'fluvo-proxy-serve-app';
const PROXY = 'fluvo-proxy-serve-traefik';
const HTTPS_PORT = '8443';
const HTTP_PORT = '8080';
// Erfundener Rechnername der Vorführung (FLOVU_PUBLIC_HOST).
const PUBLIC_HOST = 'flovu-proxy.localhost';
// Eigener Name des Betreiber-Bereichs in den Wegen des Türstehers (ADR 0071 Punkt 1), ebenso erfunden.
const OPERATOR_HOST = 'betrieb.flovu-proxy.localhost';
const TLS_FIELDS = ['FLOVU_TLS_CERT_FILE', 'FLOVU_TLS_KEY_FILE'];

function fail(message) {
  console.error(`Abbruch: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length > 1) fail('Aufruf: pnpm proxy:serve [image]');
let image;
try {
  image = assertReference(args[0] ?? 'fluvo-app:local', 'image');
} catch (error) {
  fail(error.message);
}

const traefikImage = readPins(ROOT).traefik;
if (traefikImage === undefined) {
  fail(`${SERVER_COMPOSE}: Image des Türstehers nicht mit Tag und Digest festgeschrieben.`);
}

const env = process.env;
const missing = PASSED_THROUGH.filter((name) => (env[name] ?? '') === '');
if (missing.length > 0) fail(`Umgebung unvollständig (fehlt: ${missing.join(', ')}).`);
const dockerEnv = dockerEnvironment(env);

// Zertifikat nur, wenn beide Dateien gesetzt sind; Felder nur beim Namen nennen, nie Pfade.
const tlsSources = {};
const tlsSet = TLS_FIELDS.filter((name) => (env[name] ?? '') !== '');
if (tlsSet.length === TLS_FIELDS.length) {
  for (const name of TLS_FIELDS) {
    const source = tlsMountSource(env[name], process.cwd());
    if (!source.ok) fail(`${name}: Pfad mit Komma oder Anführungszeichen wird nicht eingehängt.`);
    if (!existsSync(source.path)) fail(`${name}: Datei nicht gefunden.`);
    tlsSources[name] = source.path;
  }
}

const composeNetwork = assertReference(
  `${env.COMPOSE_PROJECT_NAME || 'fluvo'}_default`,
  'COMPOSE_PROJECT_NAME',
);
const optional = OPTIONAL_PASSED_THROUGH.filter((name) => (env[name] ?? '') !== '');

const READY_DEADLINE_MS = 60_000;
const READY_RETRY_MS = 500;

const run = (dockerArgs) =>
  docker(dockerArgs, { env: dockerEnv, timeoutMs: 120_000 });
async function must(dockerArgs) {
  const result = await run(dockerArgs);
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n').slice(-3).join('\n');
    throw new Error(`docker ${dockerArgs[0]} fehlgeschlagen:\n${detail}`);
  }
  return result.stdout.trim();
}

// Was sich nicht entfernen lässt, wird mit Namen gemeldet; was gar nicht da ist, ist kein Fehler.
async function remove(dockerArgs, label) {
  try {
    const result = await run(dockerArgs);
    if (
      result.code === 0 ||
      /no such (container|network)|not found/i.test(result.stderr)
    )
      return true;
  } catch {
    // Frist überschritten oder Docker nicht startbar: unten mit Namen gemeldet.
  }
  console.error(
    `Hinweis: ${label} ließ sich nicht entfernen — von Hand: docker ${dockerArgs.join(' ')}`,
  );
  return false;
}

async function removeAll() {
  await remove(['rm', '--force', PROXY], `Container ${PROXY}`);
  await remove(['rm', '--force', APP], `Container ${APP}`);
  await remove(['network', 'rm', NETWORK], `Netz ${NETWORK}`);
}

// Eigene Kopie der Wege: das Zertifikat der Vorführung liegt daneben, nie im Repo. Für andere lesbar, weil
// der Türsteher nicht als Besitzer des Ordners läuft (auf Linux legt mkdtemp ihn nur für den Besitzer an).
const dynamicDir = mkdtempSync(join(tmpdir(), 'fluvo-proxy-serve-'));
chmodSync(dynamicDir, 0o755);

let cleaning;
function cleanUp() {
  cleaning ??= (async () => {
    await removeAll();
    rmSync(dynamicDir, { recursive: true, force: true });
  })();
  return cleaning;
}

function writeDynamic() {
  copyFileSync(
    join(PROXY_DIR, 'dynamic', 'fluvo.yml'),
    join(dynamicDir, 'fluvo.yml'),
  );
  chmodSync(join(dynamicDir, 'fluvo.yml'), 0o644);
  if (Object.keys(tlsSources).length !== TLS_FIELDS.length) return [];
  const file = join(dynamicDir, 'local-certificate.yml');
  writeFileSync(
    file,
    [
      'tls:',
      '  stores:',
      '    default:',
      '      defaultCertificate:',
      '        certFile: /run/fluvo-tls/cert.pem',
      '        keyFile: /run/fluvo-tls/key.pem',
      '',
    ].join('\n'),
  );
  chmodSync(file, 0o644);
  return [
    '--mount',
    `type=bind,source=${tlsSources.FLOVU_TLS_CERT_FILE},target=/run/fluvo-tls/cert.pem,readonly`,
    '--mount',
    `type=bind,source=${tlsSources.FLOVU_TLS_KEY_FILE},target=/run/fluvo-tls/key.pem,readonly`,
  ];
}

async function startApp() {
  await must(['network', 'create', '--subnet', SUBNET, NETWORK]);
  await must([
    'create',
    '--name',
    APP,
    '--network',
    composeNetwork,
    '-e',
    'FLOVU_TRANSPORT=proxy',
    '-e',
    `FLOVU_TRUSTED_PROXY=${PROXY_ADDRESS}`,
    '-e',
    'FLOVU_HOST=0.0.0.0',
    '-e',
    `FLOVU_PUBLIC_HOST=${PUBLIC_HOST}`,
    '-e',
    'FLOVU_PORT=3000',
    '-e',
    'PGHOST=db',
    '-e',
    'PGPORT=5432',
    // `-e NAME` ohne Wert: Docker übernimmt den Wert aus seiner Umgebung, er steht nie in der Befehlszeile.
    ...[...PASSED_THROUGH, ...optional].flatMap((name) => ['-e', name]),
    image,
  ]);
  await must([
    'network',
    'connect',
    '--ip',
    APP_ADDRESS,
    '--alias',
    'fluvo',
    NETWORK,
    APP,
  ]);
  await must(['start', APP]);
}

async function startProxy(certMounts) {
  await must([
    'run',
    '--detach',
    '--name',
    PROXY,
    '--network',
    NETWORK,
    '--ip',
    PROXY_ADDRESS,
    '--user',
    '65534:65534',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--publish',
    `127.0.0.1:${HTTPS_PORT}:8443`,
    '--publish',
    `127.0.0.1:${HTTP_PORT}:8080`,
    '-e',
    `FLOVU_PUBLIC_HTTPS_PORT=${HTTPS_PORT}`,
    // Die Vorführung startet den Betreiber-Bereich nicht; der Name hält nur seine Wege vom Restaurant-Namen fern.
    '-e',
    `FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`,
    '-e',
    'FLOVU_OPERATOR_ALLOW=0.0.0.0/0,::/0',
    '--mount',
    `type=bind,source=${join(PROXY_DIR, 'traefik.yml')},target=/etc/traefik/traefik.yml,readonly`,
    '--mount',
    `type=bind,source=${dynamicDir},target=/etc/traefik/dynamic,readonly`,
    ...certMounts,
    traefikImage,
  ]);
}

// Bereit heißt: über den Türsteher antwortet fluvo selbst (Gesundheitsprüfung 200), nicht nur der Türsteher.
function healthThroughProxy() {
  return new Promise((resolve) => {
    const req = httpsRequest(
      `https://127.0.0.1:${HTTPS_PORT}/api/health`,
      { rejectUnauthorized: false, timeout: 5_000, headers: { host: PUBLIC_HOST } },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function waitUntilReady() {
  const deadline = Date.now() + READY_DEADLINE_MS;
  while (Date.now() < deadline) {
    if (await healthThroughProxy()) return;
    const running = await run([
      'inspect',
      '--format',
      '{{.State.Running}}',
      APP,
      PROXY,
    ]);
    if (running.code !== 0 || running.stdout.includes('false')) break;
    await delay(READY_RETRY_MS);
  }
  const proxyLog = await run(['logs', '--tail', '10', PROXY]);
  const appLog = await run(['logs', '--tail', '10', APP]);
  throw new Error(
    `fluvo antwortet über den Türsteher nicht.\nTürsteher:\n${proxyLog.stdout}${proxyLog.stderr}\n` +
      `Programm:\n${appLog.stdout}${appLog.stderr}`,
  );
}

// Reste einer früheren Vorführung (feste Namen) zuerst entfernen.
await removeAll();
try {
  const certMounts = writeDynamic();
  await startApp();
  await startProxy(certMounts);
  await waitUntilReady();
} catch (error) {
  console.error(
    `Abbruch: ${error instanceof Error ? error.message : 'unbekannt'}`,
  );
  await cleanUp();
  process.exit(1);
}

process.stdout.write(
  `fluvo hinter dem Türsteher: https://${PUBLIC_HOST}:${HTTPS_PORT} (Port ${HTTP_PORT} lehnt /api ab und ` +
    'leitet Seiten um). Beenden mit Strg+C.\n',
);

// Im Vordergrund laufen die Zeilen des Programms mit; Strg+C beendet sie und räumt ab.
const logs = spawn('docker', ['logs', '--follow', '--since', '0s', APP], {
  stdio: 'inherit',
  windowsHide: true,
  env: dockerEnv,
});

// Endet die Ausgabe von selbst, sagt der Zustand des Programms, warum: beendet (mit Exit-Code) oder nur die
// Ausgabe abgerissen, während das Programm weiterläuft.
async function endReason() {
  const state = await run(['inspect', '--format', '{{.State.Running}} {{.State.ExitCode}}', APP]);
  const [running, exit] = state.stdout.trim().split(' ');
  if (state.code !== 0) return { code: 1, notice: 'Zustand des Programms nicht lesbar.' };
  if (running === 'true') return { code: 1, notice: 'Die Ausgabe des Programms brach ab.' };
  const code = Number.isInteger(Number(exit)) ? Number(exit) : 1;
  if (code === 0) return { code: 0, notice: undefined };
  return {
    code,
    notice: `Das Programm endete mit Exit-Code ${code}; die Ursache steht in den Zeilen darüber.`,
  };
}

// Strg+C erreicht auch `docker logs`; endet es zuerst, darf das nicht als abgerissene Ausgabe gelten.
let signalled = false;
let stopping = false;
async function stop(interrupted, failed = false) {
  if (stopping) return;
  stopping = true;
  logs.kill();
  let code = failed ? 1 : 0;
  try {
    if (!interrupted && !signalled) {
      const reason = await endReason();
      code = reason.code;
      if (reason.notice !== undefined) console.error(reason.notice);
    }
  } catch {
    code = 1;
    console.error('Zustand des Programms nicht lesbar.');
  }
  try {
    await cleanUp();
  } catch {
    console.error('Hinweis: Aufräumen unvollständig — Namen fluvo-proxy-serve-* von Hand entfernen.');
    code = 1;
  }
  process.exit(code);
}
function onSignal() {
  signalled = true;
  void stop(true).catch(() => process.exit(1));
}
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);
logs.on('error', () => {
  console.error('docker logs ließ sich nicht starten.');
  void stop(true, true).catch(() => process.exit(1));
});
logs.on('close', () => void stop(false).catch(() => process.exit(1)));
