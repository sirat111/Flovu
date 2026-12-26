// `pnpm check:deploy` — führt deploy/server/deploy.sh und rollback.sh gegen echtes Docker aus, auf einem
// Wegwerf-„Server“: lokal gebaute Images, frisch erzeugte Wegwerf-Geheimnisse und Zustandsordner im
// Temp-Ordner, eigener Projektname. Nicht Teil von `pnpm check`: braucht Docker und baut Images.
//
// Ablauf: Wegwerf-Zertifikat, Fassung A (erstes Deployment) → solange es liegt, fragt der Türsteher keine
// Zertifikatsstelle → es weicht, die Adresse zeigt noch nicht hierher: kein Zertifikat, klare Meldung, auch wenn der
// Türsteher mit einem Ersatz-Zertifikat antwortet → sie zeigt hierher: er holt ein echtes, für beide Rechnernamen →
// Fassung B → das Lebenszeichen durch den Türsteher zeigt B →
// Fassung C (Programm wird nie gesund) scheitert, B läuft weiter → Rückroll → A läuft, die Warnung zur
// umgebauten Datenbank erscheint genau dann, wenn seit A umgebaut wurde → ein alter Einstellungsname in der
// Server-Umgebungsdatei bricht vor jedem Schritt ab → eine Erlaubnisliste in einer Zeilenform, die Compose womöglich
// anders liest als die Skripte: recreate-proxy.sh bricht ab, wenn Compose sie verschluckt, sonst trägt der neue Türsteher
// genau den engen Wert (der Schritt sagt, was gilt) → Fassungen D und E (das Programm von B unter neuem Digest): Nach D
// bleibt alles, nach E räumt deploy.sh die Images älterer Fassungen weg, außer einem, das ein angehaltener Container noch
// hält; Fremdes bleibt, und status.sh nennt denselben Stand wie die letzte Zeile von deploy.sh. A und B unterscheiden sich
// nur in FLOVU_APP_VERSION; die steckt im ausgelieferten Programm-Bundle, so zeigt die Antwort selbst, welche Fassung läuft.
//
// Der Wegwerf-„Server“ bekommt eine Kopie von deploy/ und docker/postgres/init wie ein Server seinen
// Checkout; Skripte und Aufstellung laufen aus dieser Kopie. Der erste Start geht den Weg des Ernstfalls
// (docs/betrieb-ernstfall.md): Das Wegwerf-Zertifikat legt temporary-certificate.sh an. Geändert ist in der Kopie nur die
// Zertifikatsstelle des Türstehers samt dem Vertrauen in sie: eine Attrappe neben ihm (acme-stub.mjs) statt Let's Encrypt,
// das für die erfundenen Rechnernamen keines ausstellt. Für einen Schritt weicht zudem die strenge SNI. Dass Let's Encrypt
// selbst eines ausstellt, zeigt erst ein echter Server.
//
// Die Images müssen lokal mit Digest ansprechbar sein, ohne Registry: Das kann der containerd-Bildspeicher
// von Docker (in der CI per daemon.json eingeschaltet). Deshalb `--no-pull`; und `--allow-swap`, weil
// Entwicklungsrechner und CI-Runner Auslagerung haben. Unter Windows fehlt der Git-Bash `flock`; ein
// Platzhalter nimmt die Sperre an, geprüft wird sie in den Unit-Tests.
//
// Kein Geheimnis und kein Wert der Server-Umgebungsdatei in der Ausgabe; abgeräumt werden Container, Netze,
// Volumes und der Temp-Ordner — immer, auch bei Abbruch. Die gebauten Images bleiben für den nächsten Lauf, bis auf das
// Programm von C, das das Aufräumen von deploy.sh selbst entfernt (der nächste Lauf baut es aus dem Zwischenspeicher neu).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docker, withoutDockerOverrides } from '../image-check/docker.mjs';
import { assertNoLegacyEnv, LEGACY_ENV_NAMES } from '../legacy-env/legacy-env.mjs';
import {
  ageRecipientFrom,
  composeEnvironment,
  leakFindings,
  secretFiles,
  throwawayCertificate,
  throwawaySecrets,
  throwawayTotpKey,
} from '../server-check/stack-plan.mjs';
import { findBash, posix, scriptSearchPath } from './bash.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ONE_OUTPUT = posix(join(ROOT, 'tools', 'deploy-check', 'one-output.sh'));
// Was ein Server vom Repo braucht; relativ zur Kopie wie im Repo.
const SERVER_FILES = ['deploy', join('docker', 'postgres', 'init')];
const BASH = findBash();

const suffix = randomBytes(4).toString('hex');
const project = `fluvo-deploy-check-${suffix}`;
// Erkennbar erfundener Rechnername; der Türsteher zeigt dafür sein eigenes Zertifikat.
const PUBLIC_HOST = 'app.deploy-check.test';
// Eigener Name des Betreiber-Bereichs (ADR 0071 Punkt 1), ebenso erfunden.
const OPERATOR_HOST = 'betrieb.deploy-check.test';
const VERSIONS = { A: `deploy-check-a-${suffix}`, B: `deploy-check-b-${suffix}` };
const TAGS = {
  A: 'fluvo-app:deploy-check-a',
  B: 'fluvo-app:deploy-check-b',
  C: 'fluvo-app:deploy-check-c',
  D: 'fluvo-app:deploy-check-d',
  E: 'fluvo-app:deploy-check-e',
  ops: 'fluvo-ops:deploy-check',
  backup: 'fluvo-backup:deploy-check',
};

// Attrappe der Zertifikatsstelle im Netz des Türstehers; der Name in caServer ist ihr Name in diesem Netz.
const CA = {
  container: `${project}-zertifikatsstelle`,
  alias: 'zertifikatsstelle',
  directory: 'https://zertifikatsstelle:14000/directory',
  script: '/stub/acme-stub.mjs',
  // Ihr Zertifikat im Ordner FLOVU_ACME_DIR, den der Türsteher als /acme liest.
  trusted: 'zertifikatsstelle.pem',
};
// Aussteller des Wegwerf-Zertifikats (deploy/server/temporary-certificate.sh).
const THROWAWAY_ISSUER = 'flovu-wegwerf-zertifikat';
// Aussteller des Zertifikats, das der Türsteher ohne strenge SNI zeigt, wenn er für einen Namen keines hat.
const SUBSTITUTE_ISSUER = 'TRAEFIK DEFAULT CERT';

const BUILD_TIMEOUT_MS = 1_800_000;
// Erstes Deployment: Datenbank und Probe richten sich ein, bevor gesichert wird.
const WAIT_SECONDS = 300;
const SCRIPT_TIMEOUT_MS = 1_800_000;

const state = {
  tmp: undefined,
  serverEnv: undefined,
  releases: {},
  images: {},
  caStarted: false,
  // Ohne eigene FLOVU_*, COMPOSE_* und DOCKER_* der Shell: Compose zöge sie den Dateien vor.
  composeEnv: composeEnvironment(withoutDockerOverrides(process.env), {}),
};
let secretValues = {};

// Kein Geheimnis in der Ausgabe, auch nicht in einer weitergereichten Fehlermeldung von Docker.
function redact(text) {
  let out = String(text);
  for (const value of Object.values(secretValues)) {
    if (value !== '') out = out.replaceAll(value, '•••');
  }
  return out;
}

function fail(message) {
  throw new Error(redact(message));
}

const tail = (text) => text.trim().split('\n').slice(-3).join('\n');

async function run(args, { allowFail = false, timeoutMs } = {}) {
  const result = await docker(args, {
    env: state.composeEnv,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (result.code !== 0 && !allowFail) {
    fail(`docker ${args.slice(0, 3).join(' ')} fehlgeschlagen:\n${tail(result.stderr)}`);
  }
  return result;
}

// Compose wie das Skript: Server-Umgebungsdatei und Release-Datei, dazu der eigene Projektname.
function compose(release, args, options) {
  return run(
    [
      'compose',
      '-p',
      project,
      '-f',
      state.composeFile,
      '--env-file',
      state.serverEnv,
      '--env-file',
      state.releases[release],
      ...args,
    ],
    options,
  );
}

// --- Aufbau ----------------------------------------------------------------------------------------

async function buildImages() {
  const builds = [
    ['app', TAGS.A, ['--build-arg', `FLOVU_APP_VERSION=${VERSIONS.A}`]],
    ['app', TAGS.B, ['--build-arg', `FLOVU_APP_VERSION=${VERSIONS.B}`]],
    ['ops', TAGS.ops, []],
    ['backup', TAGS.backup, []],
  ];
  for (const [target, tag, extra] of builds) {
    console.log(`…      Image ${tag} bauen`);
    await run(['build', '--target', target, ...extra, '-t', tag, ROOT], {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
  }
  // Fassung C: das Programm von B, das startet, aber nie antwortet — die Gesundheitsprüfung schlägt fehl.
  const context = join(state.tmp, 'broken-app');
  mkdirSync(context);
  writeFileSync(
    join(context, 'Dockerfile'),
    `FROM ${TAGS.B}\nCMD ["node", "-e", "setInterval(() => {}, 3600000)"]\n`,
  );
  console.log(`…      Image ${TAGS.C} bauen (nie gesund)`);
  await run(['build', '-t', TAGS.C, context], { timeoutMs: BUILD_TIMEOUT_MS });
  // Fassungen D und E: das Programm von B, je mit eigenem Digest — genug Fassungen, damit deploy.sh aufräumt.
  for (const name of ['D', 'E']) {
    const dir = join(state.tmp, `app-${name}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'Dockerfile'), `FROM ${TAGS.B}\nLABEL flovu.deploy-check="${name}"\n`);
    console.log(`…      Image ${TAGS[name]} bauen`); // fluvo-pii-ok: Name eines Wegwerf-Images
    await run(['build', '-t', TAGS[name], dir], { timeoutMs: BUILD_TIMEOUT_MS });
  }
}

// `<repo>@sha256:…` eines lokalen Images. Ohne containerd-Bildspeicher haben lokal gebaute Images keinen.
async function digestOf(tag) {
  const out = await run(['image', 'inspect', '--format', '{{json .RepoDigests}}', tag]);
  const repo = tag.slice(0, tag.indexOf(':'));
  const digests = JSON.parse(out.stdout.trim()) ?? [];
  const match = digests.find((entry) => new RegExp(`^${repo}@sha256:[0-9a-f]{64}$`).test(entry));
  if (match === undefined) {
    fail(
      `${tag}: kein lokaler Digest — Docker mit containerd-Bildspeicher nötig ` +
        '(daemon.json: "features": {"containerd-snapshotter": true}).',
    );
  }
  return match;
}

async function ageRecipient() {
  // Der private Schlüssel landet nur in dieser Ausgabe und wird verworfen; die Sicherungen sind Wegwerf.
  const result = await run([
    'run',
    '--rm',
    '--network',
    'none',
    '--entrypoint',
    'age-keygen',
    TAGS.backup,
  ]);
  const recipient = ageRecipientFrom(`${result.stdout}\n${result.stderr}`);
  if (recipient === undefined) fail('age-keygen lieferte keinen öffentlichen Schlüssel');
  return recipient;
}

const envText = (pairs) =>
  Object.entries(pairs)
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');

// Die Kopie des Repos für den Wegwerf-„Server“. Die Zertifikatsstelle und das Vertrauen in sie stehen in der Kopie, nicht
// in einem Override: deploy.sh soll genau eine compose.yml lesen, wie auf dem Server.
function serverCopy() {
  const copy = join(state.tmp, 'repo');
  for (const part of SERVER_FILES) cpSync(join(ROOT, part), join(copy, part), { recursive: true });
  state.serverDir = join(copy, 'deploy', 'server');
  state.composeFile = join(state.serverDir, 'compose.yml');
  const settings = join(state.serverDir, 'proxy', 'traefik.yml');
  const parts = readFileSync(settings, 'utf8').split(/^ {4}acme:\r?\n/m);
  if (parts.length !== 2) fail('proxy/traefik.yml: Zertifikatsstelle nicht genau einmal gefunden');
  const stub = [`      caServer: ${CA.directory}`, `      caCertificates: [/acme/${CA.trusted}]`];
  writeFileSync(settings, parts.join(['    acme:', ...stub, ''].join('\n')));
  // Der Türsteher läuft nicht als Besitzer der Kopie.
  chmodSync(settings, 0o644);
  // Der Attrappe traut im Container auch wget, wie auf einem Server der echten Zertifikatsstelle.
  const environment = readFileSync(state.composeFile, 'utf8').split(
    /^(?= {6}FLOVU_HSTS_SECONDS:)/m,
  );
  if (environment.length !== 2)
    fail('compose.yml: Umgebung des Türstehers nicht genau einmal gefunden');
  writeFileSync(state.composeFile, environment.join(`      SSL_CERT_FILE: /acme/${CA.trusted}\n`));
  const dynamic = join(state.serverDir, 'proxy', 'dynamic');
  for (const file of readdirSync(dynamic)) chmodSync(join(dynamic, file), 0o644);
  chmodSync(dynamic, 0o755);
}

async function setUp() {
  const secretsDir = join(state.tmp, 'secrets');
  const acmeDir = join(state.tmp, 'acme');
  const stateDir = join(state.tmp, 'state');
  mkdirSync(secretsDir, { mode: 0o700 });
  mkdirSync(stateDir, { mode: 0o700 });
  mkdirSync(acmeDir);
  // Der Türsteher läuft als 65532; der Wegwerf-Ordner gehört dem Aufrufer.
  chmodSync(acmeDir, 0o777);

  const secrets = throwawaySecrets(randomBytes);
  const totpKey = throwawayTotpKey(randomBytes);
  secretValues = { ...secrets, totpKey };
  for (const [file, text] of Object.entries(secretFiles(secrets, await ageRecipient(), totpKey))) {
    writeFileSync(join(secretsDir, file), text, { mode: 0o600 });
  }

  const ports = await Promise.all([freePort(), freePort()]);
  const serverEnvValues = {
    FLOVU_SECRETS_DIR: posix(secretsDir),
    FLOVU_ACME_DIR: posix(acmeDir),
    FLOVU_PUBLIC_HOST: PUBLIC_HOST,
    FLOVU_OPERATOR_HOST: OPERATOR_HOST,
    FLOVU_PUBLIC_HTTP_PORT: String(ports[0]),
    FLOVU_PUBLIC_HTTPS_PORT: String(ports[1]),
  };
  state.serverEnv = posix(join(state.tmp, 'server.env'));
  writeFileSync(state.serverEnv, envText(serverEnvValues));

  const ops = await digestOf(TAGS.ops);
  const backup = await digestOf(TAGS.backup);
  state.images.ops = ops;
  state.images.backup = backup;
  for (const name of ['A', 'B', 'C', 'D', 'E']) {
    const file = posix(join(state.tmp, `release-${name}.env`));
    state.images[name] = await digestOf(TAGS[name]);
    writeFileSync(
      file,
      envText({
        FLOVU_APP_IMAGE: state.images[name],
        FLOVU_OPS_IMAGE: ops,
        FLOVU_BACKUP_IMAGE: backup,
      }),
    );
    state.releases[name] = file;
  }

  // Unter Windows fehlt `flock` in der Git-Bash (siehe oben); unter Linux gilt das echte.
  const bin = join(state.tmp, 'bin');
  mkdirSync(bin);
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'flock'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  }
  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  state.scriptEnv = {
    ...state.composeEnv,
    [pathKey]: scriptSearchPath({ bash: BASH, first: [bin] }),
    COMPOSE_PROJECT_NAME: project,
    FLOVU_DEPLOY_STATE_DIR: posix(stateDir),
    FLOVU_DEPLOY_ENV_FILE: state.serverEnv,
    FLOVU_DEPLOY_WAIT_SECONDS: String(WAIT_SECONDS),
    // Git-Bash machte aus dem Namen `/CN=…` für openssl sonst einen Windows-Pfad.
    ...(process.platform === 'win32' ? { MSYS2_ARG_CONV_EXCL: '/CN=' } : {}),
  };
  state.stateDir = stateDir;
  serverCopy();
  const { cert, key } = await throwawayCertificate(run, TAGS.backup, CA.alias);
  state.caFiles = {
    'acme-stub.mjs': join(ROOT, 'tools', 'deploy-check', 'acme-stub.mjs'),
    'ca-cert.pem': join(acmeDir, CA.trusted),
    'ca-key.pem': join(state.tmp, 'ca-key.pem'),
  };
  // Lesbar für die Nutzer in den Containern; der Schlüssel gilt nur für diesen Lauf.
  writeFileSync(state.caFiles['ca-cert.pem'], cert, { mode: 0o644 });
  writeFileSync(state.caFiles['ca-key.pem'], key, { mode: 0o644 });
  // Werte, die nie in der Ausgabe oder den Zustandsdateien stehen dürfen.
  state.forbidden = {
    ...secrets,
    secretsDir: serverEnvValues.FLOVU_SECRETS_DIR,
    acmeDir: serverEnvValues.FLOVU_ACME_DIR,
    publicHost: PUBLIC_HOST,
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// --- Skripte ---------------------------------------------------------------------------------------

/** Startet deploy.sh oder rollback.sh; liefert { code, output } mit stdout und stderr in der Reihenfolge des Skripts. */
function script(path, args = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(BASH, [path, ...args], {
      cwd: state.tmp,
      env: { ...state.scriptEnv, ...env, BASH_ENV: ONE_OUTPUT },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill(), SCRIPT_TIMEOUT_MS);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

const deploy = (release) =>
  script(posix(join(state.serverDir, 'deploy.sh')), [
    '--no-pull',
    '--allow-swap',
    state.releases[release],
  ]);
const rollback = () => script(posix(join(state.serverDir, 'rollback.sh')));
const status = () => script(posix(join(state.serverDir, 'status.sh')));
const recreateProxy = () => script(posix(join(state.serverDir, 'recreate-proxy.sh')));
const temporaryCertificate = (verb, env) =>
  script(posix(join(state.serverDir, 'temporary-certificate.sh')), [verb], env);

function stateFile(name) {
  const path = join(state.stateDir, name);
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

function logLines() {
  return (stateFile('deploy.log') ?? '').split('\n').filter((line) => line !== '');
}

// Die Ausgabe des Skripts erscheint nur bei einem Befund, und dann ohne Geheimnisse.
function scriptFindings(label, result, expectOk) {
  const findings = leakFindings(`Ausgabe ${label}`, result.output, state.forbidden);
  const stateText = ['release.env', 'release.previous.env', 'deploy.log']
    .map((name) => stateFile(name) ?? '')
    .join('\n');
  findings.push(...leakFindings(`Zustandsdateien nach ${label}`, stateText, state.forbidden));
  if (expectOk && result.code !== 0) findings.push(`${label} endete mit ${result.code}`);
  if (!expectOk && result.code === 0) findings.push(`${label} endete ohne Fehler`);
  if (findings.length > 0) {
    console.error(`  Ausgabe ${label}:\n${redact(result.output).replace(/^/gm, '    ')}`);
  }
  return findings;
}

function releaseIs(name, file) {
  return readFileSync(state.releases[name], 'utf8') === (stateFile(file) ?? '');
}

// --- Prüfungen der laufenden Fassung ---------------------------------------------------------------

// Eine Seite durch den Türsteher, im Container des Türstehers an seinem eigenen Eingang — derselbe Weg wie
// das Lebenszeichen des Skripts. Den Rechnernamen setzt die Shell im Container ein.
async function throughProxy(release, path) {
  if (!/^\/[A-Za-z0-9._/-]*$/.test(path)) fail('ungültiger Pfad');
  const result = await compose(
    release,
    [
      'exec',
      '-T',
      'proxy',
      'sh',
      '-c',
      'exec wget -q -T 10 -O - --no-check-certificate "https://${FLOVU_PUBLIC_HOST:?}:8443$0"',
      path,
    ],
    { allowFail: true },
  );
  return result.code === 0 ? result.stdout : undefined;
}

// Welche Fassung das ausgelieferte Programm nennt: Die Fassung steht im Einstiegs-Bundle der Oberfläche.
async function servedVersion(release) {
  const index = await throughProxy(release, '/');
  if (index === undefined) return undefined;
  const scripts = [...index.matchAll(/<script[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)].map(
    (m) => m[1],
  );
  for (const path of scripts) {
    const bundle = (await throughProxy(release, path)) ?? '';
    const found = Object.entries(VERSIONS).find(([, version]) => bundle.includes(version));
    if (found !== undefined) return found[0];
  }
  return 'keine';
}

async function runningFindings(expected, release) {
  const findings = [];
  const health = await throughProxy(release, '/api/health');
  if (health === undefined) findings.push('/api/health durch den Türsteher: keine Antwort 200');
  const served = await servedVersion(release);
  if (served !== expected)
    findings.push(`ausgeliefert wird Fassung ${served ?? 'keine'}, erwartet ${expected}`);
  const id = (await compose(release, ['ps', '-q', 'app'])).stdout.trim().split('\n')[0] ?? '';
  const image = id === '' ? '' : (await run(['inspect', '-f', '{{.Image}}', id])).stdout.trim();
  if (image === '' || !state.images[expected].endsWith(`@${image}`))
    findings.push(`Container app läuft nicht mit dem Image von ${expected}`);
  return findings;
}

// --- Zertifikat ------------------------------------------------------------------------------------

async function startCertificateAuthority() {
  state.caStarted = true;
  await run([
    ...['run', '-d', '--name', CA.container, '--network', `${project}_public`],
    ...['--network-alias', CA.alias, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL'],
    ...Object.entries(state.caFiles).flatMap(([name, source]) => [
      '--mount',
      `type=bind,source=${source},target=/stub/${name},readonly`,
    ]),
    ...['--entrypoint', 'node', TAGS.backup, CA.script],
  ]);
  await waitFor('Attrappe der Zertifikatsstelle startet nicht', async () =>
    (await authorityLog()).includes('bereit'),
  );
}

// Zeilen der Attrappe: Aufträge, Ausstellungen und Ablehnungen mit den erfundenen Rechnernamen.
async function authorityLog() {
  const out = (await run(['logs', CA.container])).stdout;
  return out.split('\n').filter((line) => line !== '');
}
const authorityExec = (args) => run(['exec', CA.container, ...args]);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(problem, done, seconds = 60) {
  for (let left = seconds; !(await done()); left -= 1) {
    if (left <= 0) fail(problem);
    await pause(1000);
  }
}

// Welches Zertifikat der Türsteher unter einem Namen zeigt, mit echtem Verbindungsaufbau von nebenan.
async function shownCertificate(name) {
  return JSON.parse((await authorityExec(['node', CA.script, 'peer', name])).stdout);
}

// Hält die Zertifikatsstelle, solange die Adresse „woanders hinzeigt“, von der Ausstellung ab.
const authorityRefuses = (on) =>
  authorityExec(on ? ['touch', '/tmp/refuse'] : ['rm', '-f', '/tmp/refuse']);

// --- Ablauf ----------------------------------------------------------------------------------------

async function checkTemporaryCertificate() {
  return scriptFindings('temporary-certificate create', await temporaryCertificate('create'), true);
}

// Der Türsteher fragt für einen Namen nur an, wenn er kein Zertifikat dafür hat. Erst nach dem ersten Deployment prüfbar:
// Vorher gibt es das Netz nicht, in dem die Attrappe steht. Für die Zeit davor zählt sein Protokoll: Ein Versuch ohne
// erreichbare Zertifikatsstelle stünde dort als Fehler.
async function checkNoRequestYet() {
  const findings = [];
  const log = await compose('A', ['logs', '--no-color', 'proxy']);
  if (/acme/i.test(`${log.stdout}${log.stderr}`)) {
    findings.push(
      'Türsteher versuchte mit Wegwerf-Zertifikat ein echtes zu holen (sein Protokoll)',
    );
  }
  await startCertificateAuthority();
  findings.push(
    ...scriptFindings('recreate-proxy mit Wegwerf-Zertifikat', await recreateProxy(), true),
  );
  await pause(5000);
  for (const name of [PUBLIC_HOST, OPERATOR_HOST]) {
    if ((await shownCertificate(name)).issuer !== THROWAWAY_ISSUER) {
      findings.push(`${name}: Türsteher zeigt nicht das Wegwerf-Zertifikat`);
    }
  }
  if ((await authorityLog()).some((line) => line.startsWith('auftrag'))) {
    findings.push('Türsteher bestellte trotz Wegwerf-Zertifikat ein echtes');
  }
  const again = await temporaryCertificate('create');
  findings.push(
    ...scriptFindings('temporary-certificate create neben laufender Fassung', again, false),
  );
  return findings;
}

async function checkAddressElsewhere() {
  await authorityRefuses(true);
  const result = await temporaryCertificate('remove', { FLOVU_DEPLOY_WAIT_SECONDS: '15' });
  const findings = scriptFindings(
    'temporary-certificate remove (Adresse zeigt woanders hin)',
    result,
    false,
  );
  if (!/Kein echtes Zertifikat/.test(result.output))
    findings.push('Meldung nennt das fehlende Zertifikat nicht');
  if (!(await authorityLog()).includes(`abgelehnt ${PUBLIC_HOST}`)) {
    findings.push('Türsteher fragte die Zertifikatsstelle nicht an');
  }
  // Ohne passendes Zertifikat nimmt er keine Verbindung an, auch nicht mit einem eigenen.
  if ((await shownCertificate(PUBLIC_HOST)).answered)
    findings.push('Türsteher antwortet ohne echtes Zertifikat');
  return findings;
}

// Gleich nach dem Start antwortet der Türsteher manchmal kurz mit einem Ersatz-Zertifikat, bevor die strenge SNI gilt.
// Ohne sie tut er es dauerhaft: So trifft die Probe diesen Fall jedes Mal. Als echtes Zertifikat darf er nie durchgehen.
async function checkSubstituteCertificate() {
  await authorityRefuses(true);
  const routes = join(state.serverDir, 'proxy', 'dynamic', 'fluvo.yml');
  const strict = readFileSync(routes, 'utf8');
  const loose = strict.replace(/^( +sniStrict:) true$/m, '$1 false');
  if (loose === strict) fail('proxy/dynamic/fluvo.yml: strenge SNI nicht gefunden');
  writeFileSync(routes, loose);
  const result = await temporaryCertificate('remove', { FLOVU_DEPLOY_WAIT_SECONDS: '15' });
  writeFileSync(routes, strict);
  const findings = scriptFindings(
    'temporary-certificate remove (Ersatz-Zertifikat)',
    result,
    false,
  );
  if (!/Kein echtes Zertifikat/.test(result.output))
    findings.push('Meldung nennt das fehlende Zertifikat nicht');
  if ((await shownCertificate(PUBLIC_HOST)).issuer !== SUBSTITUTE_ISSUER) {
    findings.push('Türsteher zeigt kein Ersatz-Zertifikat; der Schritt prüft so nichts');
  }
  if ((await throughProxy('A', '/api/health')) === undefined) {
    findings.push('/api/health antwortet nicht mit Ersatz-Zertifikat; der Schritt prüft so nichts');
  }
  return findings;
}

// Kein Warten beim Restaurant-Namen: Meldet das Skript Erfolg, muss sein Zertifikat schon da sein.
async function checkRealCertificate() {
  await authorityRefuses(false);
  const findings = scriptFindings(
    'temporary-certificate remove',
    await temporaryCertificate('remove'),
    true,
  );
  if (!(await shownCertificate(PUBLIC_HOST)).trusted) {
    findings.push('Restaurant-Name: kein Zertifikat der Zertifikatsstelle');
  }
  await waitFor(
    'Betreiber-Name: kein Zertifikat der Zertifikatsstelle',
    async () => (await shownCertificate(OPERATOR_HOST)).trusted,
  );
  // Hier zählt die Liste der Probe; auf einem Server die im Image. Fehlte sie dort, bemerkte es erst der Ernstfall.
  const list = await compose(
    'A',
    ['exec', '-T', 'proxy', 'grep', '-q', 'BEGIN CERTIFICATE', '/etc/ssl/cert.pem'],
    {
      allowFail: true,
    },
  );
  if (list.code !== 0)
    findings.push('Image des Türstehers ohne Liste vertrauter Zertifikatsstellen');
  findings.push(...(await runningFindings('A', 'A')));
  return findings;
}

// Danach erstellten mehrere Schritte den Türsteher neu; das Zertifikat liegt im Ordner FLOVU_ACME_DIR und bleibt.
async function checkCertificateKept() {
  const findings = [];
  const issued = (await authorityLog()).filter((line) => line.startsWith('ausgestellt'));
  for (const name of [PUBLIC_HOST, OPERATOR_HOST]) {
    if (!(await shownCertificate(name)).trusted)
      findings.push(`${name}: echtes Zertifikat verloren`);
    const count = issued.filter((line) => line === `ausgestellt ${name}`).length;
    if (count !== 1) findings.push(`${name}: ${count} Zertifikate ausgestellt, erwartet 1`);
  }
  return findings;
}

async function checkFirstDeploy() {
  const result = await deploy('A');
  const findings = scriptFindings('deploy A', result, true);
  // Leere Datenbank: Die Sicherung meldet „nichts zu sichern“, erst danach wird umgebaut.
  if (!/Datenbank noch ohne Umbau/.test(result.output)) {
    findings.push('Sicherung meldete beim ersten Deployment nicht „Datenbank noch ohne Umbau“');
  }
  if (!releaseIs('A', 'release.env')) findings.push('release.env ist nicht A');
  if (stateFile('release.previous.env') !== undefined)
    findings.push('release.previous.env nach dem ersten Deployment');
  const [line] = logLines();
  const migrations = Number(/migrations=(\d+)/.exec(line ?? '')?.[1] ?? '0');
  if (logLines().length !== 1 || !/ deploy ok /.test(line ?? ''))
    findings.push('deploy.log: keine Zeile „deploy ok“');
  if (migrations === 0) findings.push('erstes Deployment ohne angewandte Migration');
  findings.push(...(await runningFindings('A', 'A')));
  return findings;
}

async function checkSecondDeploy() {
  const result = await deploy('B');
  const findings = scriptFindings('deploy B', result, true);
  if (!releaseIs('B', 'release.env')) findings.push('release.env ist nicht B');
  if (!releaseIs('A', 'release.previous.env')) findings.push('release.previous.env ist nicht A');
  findings.push(...(await runningFindings('B', 'B')));
  return findings;
}

async function checkBrokenDeploy() {
  const result = await deploy('C');
  const findings = scriptFindings('deploy C', result, false);
  if (!/\b\d+ Migration/.test(result.output))
    findings.push('Meldung nennt keine Zahl angewandter Migrationen');
  if (!releaseIs('B', 'release.env')) findings.push('release.env ist nicht mehr B');
  if (!releaseIs('A', 'release.previous.env'))
    findings.push('release.previous.env ist nicht mehr A');
  if (!/ deploy fehler /.test(logLines().at(-1) ?? ''))
    findings.push('deploy.log: keine Zeile „deploy fehler“');
  findings.push(...(await runningFindings('B', 'B')));
  return findings;
}

async function checkRollback() {
  // Seit A angewandte Migrationen nach dem Protokoll; die Warnung muss genau dann erscheinen.
  const lines = logLines();
  const sinceA = lines
    .slice(lines.findLastIndex((line) => line.includes(` ok app=${state.images.A} `)) + 1)
    .filter((line) => / deploy /.test(line))
    .reduce((sum, line) => sum + Number(/migrations=(\d+)/.exec(line)?.[1] ?? '0'), 0);
  const result = await rollback();
  const findings = scriptFindings('rollback', result, true);
  const warned = /Datenbank bleibt umgebaut/.test(result.output);
  if (warned !== sinceA > 0) {
    findings.push(
      `Warnung zur umgebauten Datenbank ${warned ? 'ohne' : 'trotz'} Migrationen seit A (${sinceA})`,
    );
  }
  if (sinceA > 0 && !new RegExp(`\\b${sinceA} Migration`).test(result.output)) {
    findings.push('Warnung nennt die Zahl der Migrationen nicht');
  }
  console.log(
    `info   seit A ${sinceA} Migration(en) angewandt, Warnung ${warned ? 'erschienen' : 'nicht erschienen'}`,
  );
  if (!releaseIs('A', 'release.env')) findings.push('release.env ist nicht A');
  if (!releaseIs('B', 'release.previous.env')) findings.push('release.previous.env ist nicht B');
  if (!/ rollback ok /.test(logLines().at(-1) ?? ''))
    findings.push('deploy.log: keine Zeile „rollback ok“');
  findings.push(...(await runningFindings('A', 'A')));
  return findings;
}

async function checkLegacyName() {
  const before = { current: stateFile('release.env'), previous: stateFile('release.previous.env') };
  const linesBefore = logLines().length;
  const original = readFileSync(state.serverEnv, 'utf8');
  // Alter Zwilling eines Namens, den Türsteher und Programm wirklich lesen, mit dem Wert, den er hätte.
  const legacyName = LEGACY_ENV_NAMES.find((name) => name.endsWith('_PUBLIC_HOST'));
  writeFileSync(state.serverEnv, `${original}${legacyName}=${PUBLIC_HOST}\n`);
  let result;
  try {
    result = await deploy('B');
  } finally {
    writeFileSync(state.serverEnv, original);
  }
  const findings = scriptFindings('deploy mit altem Namen', result, false);
  if (!result.output.includes(legacyName)) findings.push('Meldung nennt den alten Namen nicht');
  if (
    stateFile('release.env') !== before.current ||
    stateFile('release.previous.env') !== before.previous
  ) {
    findings.push('Zustandsdateien geändert');
  }
  if (logLines().length !== linesBefore)
    findings.push('deploy.log geändert, obwohl vor jedem Schritt abgebrochen');
  findings.push(...(await runningFindings('A', 'A')));
  return findings;
}

// Zeilenformen, die alle Form-Regeln der Skripte bestehen, die Compose aber womöglich anders liest (dieselben wie
// ALLOW_READ_BY_COMPOSE in operator-allow-cases.test-support.mjs, dort nur nachgebaut). Adresse aus dem Bereich für
// Dokumentation.
const ALLOW_NARROW = '192.0.2.10/32';
const ALLOW_DEFAULT = '0.0.0.0/0,::/0';
const ALLOW_READ_BY_COMPOSE = [
  {
    label: 'Rückstrich vor dem schließenden einfachen Anführungszeichen',
    lines: ["DEPLOY_CHECK_NOTE='abc\\'", `FLOVU_OPERATOR_ALLOW=${ALLOW_NARROW}`, "#'"],
  },
  {
    label: 'BOM am Dateianfang vor einem Wert in Anführungszeichen über mehrere Zeilen',
    lines: ['\uFEFFDEPLOY_CHECK_NOTE="abc', `FLOVU_OPERATOR_ALLOW=${ALLOW_NARROW}`, '"'],
    first: true,
  },
];

// Was Compose dem Türsteher gäbe: der Wert, `undefined` ohne ihn, `null`, wenn Compose die Datei ablehnt.
async function composeAllow() {
  const result = await compose('A', ['config', '--format', 'json', 'proxy'], { allowFail: true });
  if (result.code !== 0) return null;
  return JSON.parse(result.stdout).services?.proxy?.environment?.FLOVU_OPERATOR_ALLOW;
}

async function proxyContainer() {
  return (await compose('A', ['ps', '-q', 'proxy'])).stdout.trim().split('\n')[0] ?? '';
}

// FLOVU_OPERATOR_ALLOW in der Umgebung des laufenden Türstehers; die übrigen Einträge bleiben ungezeigt.
async function carriedAllow(id) {
  if (id === '') return undefined;
  const env = (await run(['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', id]))
    .stdout;
  const line = env.split('\n').find((entry) => entry.startsWith('FLOVU_OPERATOR_ALLOW='));
  return line?.slice(line.indexOf('=') + 1).replace(/\r$/, '');
}

// Beide möglichen Wahrheiten: Verschluckt Compose die Zeile (oder lehnt es die Datei ab), muss recreate-proxy.sh vor dem
// Neuerstellen abbrechen, und der Türsteher bleibt derselbe Container. Liest Compose sie wie das Skript, trägt der neue
// Türsteher genau den engen Wert; danach wird er ohne die Zeile wieder neu erstellt.
async function checkAllowReadByCompose() {
  const findings = [];
  const original = readFileSync(state.serverEnv, 'utf8');
  for (const form of ALLOW_READ_BY_COMPOSE) {
    const lines = `${form.lines.join('\n')}\n`;
    writeFileSync(state.serverEnv, form.first ? `${lines}${original}` : `${original}${lines}`);
    let resolved;
    let before;
    let result;
    let after;
    try {
      resolved = await composeAllow();
      before = await proxyContainer();
      result = await recreateProxy();
      after = await proxyContainer();
    } finally {
      writeFileSync(state.serverEnv, original);
    }
    const label = `recreate-proxy (${form.label})`;
    if (resolved === ALLOW_NARROW) {
      console.log(`info   ${form.label}: Compose liest die Zeile wie das Skript`);
      findings.push(...scriptFindings(label, result, true));
      if ((await carriedAllow(after)) !== ALLOW_NARROW)
        findings.push(`${label}: Türsteher trägt nicht den engen Wert`);
      findings.push(...scriptFindings('recreate-proxy ohne Zeile', await recreateProxy(), true));
      if ((await carriedAllow(await proxyContainer())) !== ALLOW_DEFAULT) {
        findings.push('recreate-proxy ohne Zeile: Türsteher trägt nicht die Vorgabe');
      }
    } else if (resolved === ALLOW_DEFAULT || resolved === null) {
      console.log(
        `info   ${form.label}: ${resolved === null ? 'Compose lehnt die Datei ab' : 'Compose verschluckt die Zeile (Vorgabe, alle erlaubt)'}`,
      );
      findings.push(...scriptFindings(label, result, false));
      if (resolved !== null && !/Docker liest die Zeile anders als geprüft/.test(result.output)) {
        findings.push(`${label}: Meldung nennt den Abgleich mit Compose nicht`);
      }
      if (after !== before) findings.push(`${label}: Türsteher trotz Abbruch neu erstellt`);
    } else {
      findings.push(
        `${form.label}: Compose gäbe dem Türsteher weder den engen Wert noch die Vorgabe`,
      );
    }
  }
  findings.push(...(await runningFindings('A', 'A')));
  return findings;
}

// Die Zeile, mit der deploy.sh und rollback.sh nach Erfolg enden: Zeit und Images wie in der letzten Zeile von deploy.log.
function expectedStateLine(kind) {
  const match = /^(\S+) (deploy|rollback) ok app=(\S+) ops=(\S+) backup=(\S+) /.exec(
    logLines().at(-1) ?? '',
  );
  if (match === null) return undefined;
  return `Stand: ${kind} ${match[1]} app=${match[3]} ops=${match[4]} backup=${match[5]}`;
}
const lastLine = (output) =>
  output
    .split(/\r?\n/)
    .filter((line) => line !== '')
    .at(-1);

// Ein Image auf dem Rechner, nach Name mit Digest.
async function imagePresent(ref) {
  return (
    (await run(['image', 'inspect', '--format', '{{.Id}}', ref], { allowFail: true })).code === 0
  );
}

// Fremde Images der Aufstellung (Datenbank, Türsteher), wörtlich aus compose.yml.
function foreignImages() {
  const text = readFileSync(state.composeFile, 'utf8');
  return [
    ...new Set(
      [...text.matchAll(/^\s*image: ([a-z0-9./_-]+:[^@\s]+@sha256:[0-9a-f]{64})\s*$/gm)].map(
        (m) => m[1],
      ),
    ),
  ];
}

// Hält das Programm von B in einem angehaltenen Container fest; deploy.sh darf es dann nicht entfernen.
const HOLDER = `${project}-haelt-b`;

async function appRunsWith(name, release) {
  const findings = [];
  if ((await throughProxy(release, '/api/health')) === undefined)
    findings.push('/api/health durch den Türsteher: keine Antwort 200');
  const id = (await compose(release, ['ps', '-q', 'app'])).stdout.trim().split('\n')[0] ?? '';
  const image = id === '' ? '' : (await run(['inspect', '-f', '{{.Image}}', id])).stdout.trim();
  if (image === '' || !state.images[name].endsWith(`@${image}`))
    findings.push(`Container app läuft nicht mit dem Image von ${name}`);
  return findings;
}

// deploy.log steht jetzt bei A (erfolgreich), B, C (gescheitert), A (Rückweg). Nach D sind es drei Fassungen (D, A, B):
// Nichts wird entfernt. Nach E zählen E, D und A; älter sind C (gescheitert) und B. C verschwindet, B hält ein angehaltener
// Container fest. Ops- und Sicherungs-Image teilen alle Fassungen, Datenbank und Türsteher stehen nicht in deploy.log:
// Sie bleiben.
async function checkCleanup() {
  const findings = [];
  const foreign = foreignImages();
  if (foreign.length !== 2)
    findings.push(`compose.yml: ${foreign.length} fremde Images gefunden, erwartet 2`);

  const d = await deploy('D');
  findings.push(...scriptFindings('deploy D', d, true));
  if (!/Aufräumen: keine alten Fassungen/.test(d.output))
    findings.push('deploy D: Aufräumen meldet nicht „keine alten Fassungen“');
  if (lastLine(d.output) !== expectedStateLine('Auslieferung'))
    findings.push('deploy D: letzte Zeile ist nicht die Stand-Zeile aus deploy.log');
  for (const name of ['A', 'B', 'C']) {
    if (!(await imagePresent(state.images[name]))) findings.push(`nach D: Image von ${name} fehlt`);
  }

  await run(['create', '--name', HOLDER, '--network', 'none', state.images.B]);
  state.holderCreated = true;
  const e = await deploy('E');
  findings.push(...scriptFindings('deploy E', e, true));
  // --allow-swap warnt auf jedem Entwicklungsrechner; hier zählt nur das Aufräumen.
  if (/WARNUNG: Aufräumen/.test(e.output)) findings.push('deploy E: Warnung beim Aufräumen');
  if (!e.output.includes(`Aufräumen: entfernt ${state.images.C}`))
    findings.push('deploy E: Image von C nicht als entfernt gemeldet');
  if (!e.output.includes(`Aufräumen: ${state.images.B} bleibt, ein Container benutzt es.`)) {
    findings.push('deploy E: Image von B nicht als „bleibt, ein Container benutzt es“ gemeldet');
  }
  if (await imagePresent(state.images.C)) findings.push('nach E: Image von C ist noch da');
  for (const name of ['A', 'B', 'D', 'E', 'ops', 'backup']) {
    if (!(await imagePresent(state.images[name]))) findings.push(`nach E: Image von ${name} fehlt`);
  }
  for (const ref of foreign) {
    if (!(await imagePresent(ref)))
      findings.push(`nach E: fremdes Image ${ref.split('@')[0]} fehlt`);
  }
  if (lastLine(e.output) !== expectedStateLine('Auslieferung'))
    findings.push('deploy E: letzte Zeile ist nicht die Stand-Zeile aus deploy.log');
  findings.push(...(await appRunsWith('E', 'E')));

  const shown = await status();
  findings.push(...scriptFindings('status.sh', shown, true));
  if (lastLine(shown.output) !== lastLine(e.output))
    findings.push('status.sh nennt einen anderen Stand als deploy E');
  if (findings.length > 0) {
    for (const [label, result] of [
      ['deploy D', d],
      ['deploy E', e],
      ['status.sh', shown],
    ]) {
      console.error(`  Ausgabe ${label}:\n${redact(result.output).replace(/^/gm, '    ')}`);
    }
  }
  return findings;
}

async function cleanUp() {
  if (state.holderCreated) {
    const removed = await run(['rm', HOLDER], { allowFail: true }).catch(() => undefined);
    if (removed?.code !== 0) console.error(`Hinweis: Container ${HOLDER} von Hand entfernen.`); // fluvo-pii-ok: Name eines Wegwerf-Containers
  }
  // Vor dem Projekt: Die Attrappe hängt in dessen Netz und hielte es fest.
  if (state.caStarted) {
    const removed = await run(['rm', '-f', CA.container], { allowFail: true }).catch(
      () => undefined,
    );
    if (removed?.code !== 0)
      console.error(`Hinweis: Container ${CA.container} von Hand entfernen.`);
  }
  if (state.composeFile !== undefined) {
    // Bleibt etwas stehen, belegt es die festen Subnetze für den nächsten Lauf: melden, aber den eigentlichen
    // Fehler des Laufs nicht verdecken.
    const down = await compose(
      'A',
      ['--profile', 'ops', 'down', '--volumes', '--remove-orphans', '--timeout', '10'],
      { allowFail: true },
    ).catch(() => undefined);
    if (down === undefined || down.code !== 0) {
      console.error(
        `Hinweis: Abräumen des Projekts ${project} scheiterte; Container, Netze und Volumes von Hand prüfen ` +
          `(docker ps -a, docker network ls, docker volume ls).`,
      );
    }
  }
  if (state.tmp !== undefined) {
    try {
      rmSync(state.tmp, { recursive: true, force: true });
    } catch (error) {
      console.error(
        `Hinweis: Temp-Ordner ließ sich nicht ganz entfernen (${error.code ?? 'unbekannt'}).`,
      );
    }
  }
}

const results = [];
async function step(label, check) {
  console.log(`…      ${label}`);
  const findings = await check();
  results.push(...findings);
  if (findings.length === 0) console.log(`ok     ${label}`);
  else console.error(`FEHLER ${label}:\n  ${findings.map(redact).join('\n  ')}`);
  return findings.length === 0;
}

let exitCode = 1;
let stopping = false;
const onSignal = async () => {
  if (stopping) return;
  stopping = true;
  console.error('\nAbbruch — entferne Container, Netze, Volumes und Temp-Ordner …');
  await cleanUp();
  process.exit(130);
};
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

try {
  state.tmp = mkdtempSync(join(tmpdir(), 'fluvo-deploy-check-'));
  await buildImages();
  await setUp();
  // Jeder Schritt baut auf dem vorigen auf; nach einem Befund ist der Rest nicht mehr aussagekräftig.
  const steps = [
    ['Wegwerf-Zertifikat vor dem ersten Start', checkTemporaryCertificate],
    ['deploy A: erstes Deployment, Lebenszeichen zeigt A', checkFirstDeploy],
    ['mit Wegwerf-Zertifikat: keine Anfrage an die Zertifikatsstelle', checkNoRequestYet],
    ['Adresse zeigt noch woanders hin: kein Zertifikat, klare Meldung', checkAddressElsewhere],
    [
      'Türsteher antwortet mit Ersatz-Zertifikat: gilt nicht als echtes',
      checkSubstituteCertificate,
    ],
    ['Adresse zeigt hierher: echtes Zertifikat für beide Namen', checkRealCertificate],
    ['deploy B: Lebenszeichen zeigt B, A ist die vorige Fassung', checkSecondDeploy],
    ['deploy C: wird nie gesund, scheitert, B läuft weiter', checkBrokenDeploy],
    ['rollback: A läuft, Warnung nur bei Umbau seit A', checkRollback],
    ['alter Name in der Server-Umgebungsdatei bricht vor jedem Schritt ab', checkLegacyName],
    [
      'Erlaubnisliste in einer Zeilenform, die Compose anders lesen kann: Abbruch oder enger Türsteher',
      checkAllowReadByCompose,
    ],
    ['echtes Zertifikat bleibt über jedes Neuerstellen', checkCertificateKept],
    [
      'deploy D und E: alte Fassungen weg, gehaltene und fremde bleiben, status.sh nennt den Stand',
      checkCleanup,
    ],
  ];
  for (const [label, check] of steps) {
    if (!(await step(label, check))) break;
  }
  if (results.length === 0) {
    console.log('\ncheck:deploy bestanden.');
    exitCode = 0;
  } else {
    console.error(`\ncheck:deploy: ${results.length} Befund(e).`);
  }
} catch (error) {
  console.error(
    `\ncheck:deploy abgebrochen: ${redact(error instanceof Error ? error.message : 'unbekannt')}`,
  );
} finally {
  if (!stopping) await cleanUp();
}
process.exit(exitCode);
