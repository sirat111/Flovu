// `pnpm check:server-stack` — stellt die Server-Aufstellung aus deploy/server mit lokal gebauten Images und
// frisch erzeugten Wegwerf-Geheimnissen unter eigenem Projektnamen auf und prüft sie im Betrieb. Nicht Teil
// von `pnpm check`: braucht Docker und baut drei Images. `pnpm server:serve` (`--serve`) lässt die Aufstellung
// danach laufen, bis Strg+C, für eine Vorführung.
//
// Ablauf wie auf dem Server: Datenbank hoch → Programm startet ohne Umbau nicht → Umbau per `run --rm ops` →
// alles hoch. Geprüft: /api/health durch den Türsteher; nur der eigene Rechnername (Host und SNI, mit einem
// Wegwerf-Zertifikat statt der Zertifikatsstelle); in der Datenbank nur fluvo_app aus dem Netz database;
// Anmeldungen aus falschem Netz und postgres über TCP abgelehnt; Name fluvo im Netz edge; Neustart nach Ende
// des Programm-Prozesses; echte Absender-Adresse am Türsteher und keine Adresse in den Protokollen; Ports nur
// am Türsteher; ein gelungener Sicherungslauf; die Erlaubnisliste des Betreiber-Namens mit ungültigem, leerem und
// eingeengtem Wert; der Türsteher startet auch, wenn das Programm vor ihm startet.
//
// Nur für den Linux-Lauf in der CI: `--host-addresses` prüft zusätzlich einen Absender von außerhalb von
// Docker über die veröffentlichten Ports (IPv4 und IPv6, sudo) und berichtet 127.0.0.1/::1; `--restart-docker` startet den Docker-Dienst neu (sudo) und erwartet
// danach alles wieder gesund — dafür liegt das Datenverzeichnis in einem Ordner statt im Arbeitsspeicher.
//
// Geheimnisse liegen nur im Temp-Ordner und in den Containern, nie im Repo, nie in der Ausgabe. Benannte
// Volumes entstehen keine (Override-Datei); abgeräumt werden Container, Netze und der Temp-Ordner — immer,
// auch bei Abbruch.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { docker, withoutDockerOverrides } from '../image-check/docker.mjs';
import { postgisImageFromDockerfile, SERVER_NETWORKS } from './server-check.mjs';
import {
  ageRecipientFrom,
  backupLogFindings,
  composeEnvironment,
  connectionFindings,
  ephemeralOverride,
  inSubnet,
  leakFindings,
  migrateOutputFindings,
  overrideYaml,
  publishedPortFindings,
  remoteAddresses,
  secretFiles,
  throwawayCertificate,
  throwawayCertificateYaml,
  throwawaySecrets,
  throwawayTotpKey,
  withProxyDynamicDir,
} from './stack-plan.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COMPOSE_FILE = join(ROOT, 'deploy', 'server', 'compose.yml');
const SERVER_DYNAMIC_DIR = join(ROOT, 'deploy', 'server', 'proxy', 'dynamic');
const IMAGES = {
  app: 'fluvo-app:server-check',
  ops: 'fluvo-ops:server-check',
  backup: 'fluvo-backup:server-check',
};
const MIGRATE = ['node', '--import', './apps/api/demo/enable-ts.mjs', 'apps/api/ops/migrate.ts'];

// Erkennbar erfundene Adressen im Netz public für den Absender-Container; die Absender-Angabe ist gefälscht.
const CLIENT_V4 = '10.157.0.50';
const CLIENT_V6 = 'fd57:157::50';
const SPOOFED = '203.0.113.66';
// Rechnername der Wegwerf-Aufstellung (FLOVU_PUBLIC_HOST). Unter `.localhost` erfunden: Browser leiten ihn
// auf den eigenen Rechner, so ist die Vorführung (`--serve`) ohne Eintrag in der hosts-Datei erreichbar.
const HOST = 'app.fluvo-check.localhost';
// Eigener Name des Betreiber-Bereichs (FLOVU_OPERATOR_HOST, ADR 0071 Punkt 1). Nicht unter `.localhost`: Das
// Programm-Image läuft als Produktion und lehnt einen lokalen Betreiber-Namen dort ab.
const OPERATOR_HOST = 'betrieb.fluvo-check.test';
const HTTPS_TARGET_PORT = 8443;

const BUILD_TIMEOUT_MS = 1_800_000;
const UP_TIMEOUT_S = 300;
const POLL_MS = 1_000;

const args = new Set(process.argv.slice(2));
const SERVE = args.has('--serve');
const RESTART_DOCKER = args.has('--restart-docker');
const HOST_ADDRESSES = args.has('--host-addresses');

const suffix = randomBytes(4).toString('hex');
const project = `fluvo-server-check-${suffix}`;
const network = (name) => `${project}_${name}`;
const helpers = [];
const state = { tmp: undefined, persistDir: undefined, composeEnv: undefined, override: undefined };
let secretValues = {};

// Kein Geheimnis in der Ausgabe, auch nicht in einer weitergereichten Fehlermeldung von Docker.
function redact(text) {
  let out = String(text);
  for (const value of Object.values(secretValues))
    if (value !== '') out = out.replaceAll(value, '•••');
  return out;
}

function fail(message) {
  throw new Error(redact(message));
}

const tail = (text) => text.trim().split('\n').slice(-3).join('\n');

async function run(dockerArgs, { env, timeoutMs, allowFail = false } = {}) {
  const result = await docker(dockerArgs, {
    env: env ?? withoutDockerOverrides(process.env),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (result.code !== 0 && !allowFail) {
    fail(`docker ${dockerArgs.slice(0, 3).join(' ')} fehlgeschlagen:\n${tail(result.stderr)}`);
  }
  return result;
}

function compose(composeArgs, options = {}) {
  const files = [
    '-f',
    COMPOSE_FILE,
    ...(state.override === undefined ? [] : ['-f', state.override]),
  ];
  return run(['compose', '-p', project, ...files, ...composeArgs], {
    env: state.composeEnv,
    ...options,
  });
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

async function until(label, timeoutMs, check) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result !== undefined) return result;
    if (Date.now() > deadline) fail(`${label}: Frist abgelaufen`);
    await delay(POLL_MS);
  }
}

// --- Aufbau ----------------------------------------------------------------------------------------

async function buildImages() {
  for (const [target, tag] of Object.entries(IMAGES)) {
    console.log(`…      Image ${target} bauen`);
    await run(['build', '--target', target, '-t', tag, ROOT], { timeoutMs: BUILD_TIMEOUT_MS });
  }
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
    IMAGES.backup,
  ]);
  const recipient = ageRecipientFrom(`${result.stdout}\n${result.stderr}`);
  if (recipient === undefined) fail('age-keygen lieferte keinen öffentlichen Schlüssel');
  return recipient;
}

// Ordner, die einem Nutzer im Container gehören müssen, legt ein kurzer Hilfs-Container an und räumt ihn ab
// (auf dem Rechner fehlt dafür sonst root).
async function asRootInTmp(postgis, command) {
  await run([
    'run',
    '--rm',
    '--network',
    'none',
    '--user',
    '0:0',
    '--mount',
    `type=bind,source=${state.tmp},target=/work`,
    '--entrypoint',
    command[0],
    postgis,
    ...command.slice(1),
  ]);
}

// Die Wege des Server-Türstehers als Kopie, daneben das Wegwerf-Zertifikat für HOST. Für andere lesbar: Der
// Türsteher läuft nicht als Besitzer (der Schlüssel gilt nur für diesen Lauf).
async function proxyDynamicDir(postgis) {
  const dir = join(state.tmp, 'proxy-dynamic');
  mkdirSync(dir);
  for (const file of readdirSync(SERVER_DYNAMIC_DIR).filter((name) => /\.ya?ml$/.test(name))) {
    copyFileSync(join(SERVER_DYNAMIC_DIR, file), join(dir, file));
  }
  const { cert, key } = await throwawayCertificate(run, postgis, [HOST, OPERATOR_HOST]);
  writeFileSync(join(dir, 'throwaway-cert.pem'), cert);
  writeFileSync(join(dir, 'throwaway-key.pem'), key);
  writeFileSync(join(dir, 'throwaway-certificate.yml'), throwawayCertificateYaml());
  for (const file of readdirSync(dir)) chmodSync(join(dir, file), 0o644);
  chmodSync(dir, 0o755);
  return dir;
}

async function setUp(postgis) {
  state.tmp = mkdtempSync(join(tmpdir(), 'fluvo-server-check-'));
  const secretsDir = join(state.tmp, 'secrets');
  const acmeDir = join(state.tmp, 'acme');
  mkdirSync(secretsDir, { mode: 0o700 });
  mkdirSync(acmeDir);
  // Der Türsteher läuft als 65532; der Wegwerf-Ordner gehört dem Aufrufer.
  chmodSync(acmeDir, 0o777);

  const secrets = throwawaySecrets(randomBytes);
  const totpKey = throwawayTotpKey(randomBytes);
  secretValues = { ...secrets, totpKey };
  for (const [file, text] of Object.entries(secretFiles(secrets, await ageRecipient(), totpKey))) {
    writeFileSync(join(secretsDir, file), text, { mode: 0o600 });
  }

  const [httpPort, httpsPort] = [await freePort(), await freePort()];
  state.composeEnv = composeEnvironment(withoutDockerOverrides(process.env), {
    FLOVU_APP_IMAGE: IMAGES.app,
    FLOVU_BACKUP_IMAGE: IMAGES.backup,
    FLOVU_OPS_IMAGE: IMAGES.ops,
    FLOVU_SECRETS_DIR: secretsDir,
    FLOVU_ACME_DIR: acmeDir,
    FLOVU_PUBLIC_HTTP_PORT: String(httpPort),
    FLOVU_PUBLIC_HTTPS_PORT: String(httpsPort),
    FLOVU_PUBLIC_HOST: HOST,
    FLOVU_OPERATOR_HOST: OPERATOR_HOST,
  });

  const base = JSON.parse(
    (await compose(['--profile', 'ops', 'config', '--format', 'json'])).stdout,
  );
  const persist = {};
  if (RESTART_DOCKER) {
    // Vorgemerkt vor dem Anlegen: auch ein halb angelegter Ordner wird wieder entfernt.
    state.persistDir = 'pgdata';
    await asRootInTmp(postgis, [
      'install',
      '-d',
      '-o',
      '999',
      '-g',
      '999',
      '-m',
      '700',
      '/work/pgdata',
    ]);
    persist.pgdata = join(state.tmp, 'pgdata');
  }
  state.override = join(state.tmp, 'override.yml');
  const override = withProxyDynamicDir(
    ephemeralOverride(base, { persist }),
    base,
    await proxyDynamicDir(postgis),
  );
  writeFileSync(state.override, overrideYaml(override));
  // Mit dem Schlüssel des zweiten Faktors: Auch er darf in keinem Protokoll stehen.
  return { httpsPort, secrets: secretValues };
}

// --- Abfragen --------------------------------------------------------------------------------------

async function containerId(service) {
  const id = (await compose(['ps', '-a', '-q', service])).stdout.trim().split('\n')[0];
  if (id === undefined || id === '') fail(`Container ${service} nicht gefunden`);
  return id;
}

async function inspectState(id) {
  const out = await run(['inspect', '-f', '{{json .State}}|{{.RestartCount}}', id]);
  const [json, restarts] = out.stdout.trim().split('|');
  return { ...JSON.parse(json), restarts: Number(restarts) };
}

function httpsGet(
  host,
  port,
  { agent, family, hostHeader = HOST, servername, path = '/api/health' } = {},
) {
  return new Promise((resolve) => {
    const request = https.request(
      {
        host,
        port,
        path,
        // Der Türsteher zeigt ohne Domain sein eigenes Zertifikat; geprüft wird hier der Weg, nicht TLS.
        rejectUnauthorized: false,
        headers: { host: hostHeader, 'x-forwarded-for': SPOOFED },
        timeout: 10_000,
        // Ohne Angabe nimmt Node den Namen aus der Host-Kopfzeile (SNI); '' schickt keinen.
        ...(servername === undefined ? {} : { servername }),
        ...(agent === undefined ? {} : { agent }),
        ...(family === undefined ? {} : { family }),
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(0));
    request.end();
  });
}

async function proxyRemotes() {
  const id = await containerId('proxy');
  const out = await run(['exec', id, 'cat', '/proc/net/tcp', '/proc/net/tcp6']);
  return remoteAddresses(out.stdout, HTTPS_TARGET_PORT);
}

async function psql(postgis, net, role, password, database) {
  return run(
    [
      'run',
      '--rm',
      '--network',
      network(net),
      '-e',
      'PGPASSWORD',
      '-e',
      'PGCONNECT_TIMEOUT=5',
      '--entrypoint',
      'psql',
      postgis,
      '-h',
      'db',
      '-U',
      role,
      '-d',
      database,
      '-XtA',
      '-c',
      'select 1',
    ],
    { env: { ...withoutDockerOverrides(process.env), PGPASSWORD: password }, allowFail: true },
  );
}

// --- Prüfungen -------------------------------------------------------------------------------------

async function checkAppWaitsForMigrations(secrets) {
  await compose(['up', '-d', 'app']);
  const id = await containerId('app');
  const result = await until('Programm ohne Umbau', 120_000, async () => {
    const s = await inspectState(id);
    if (s.Health?.Status === 'healthy') return { started: true };
    if ((s.restarts >= 1 || s.Status === 'exited') && s.ExitCode !== 0) return { started: false };
    return undefined;
  });
  const logs = (await compose(['logs', '--no-color', 'app'])).stdout;
  await compose(['rm', '-s', '-f', 'app']);
  const findings = leakFindings('Protokoll app', logs, secrets);
  if (result.started) findings.push('Programm wurde ohne Umbau gesund');
  // Der Grund muss der fehlende Umbau sein — ein Absturz aus anderem Grund bewiese hier nichts.
  if (!/"event":"server_start_refused","reason":"migrations_missing"/.test(logs)) {
    findings.push('Programm endete nicht mit der Meldung „Migrationen fehlen“');
  }
  return findings;
}

async function checkHealth(httpsPort) {
  const status = await httpsGet('127.0.0.1', httpsPort);
  return status === 200 ? [] : [`/api/health durch den Türsteher: Status ${status}`];
}

// Bindung an die Domain: Ein anderer Name in der Host-Kopfzeile endet am Türsteher (404, fluvo antwortete
// 421), ein Verbindungsaufbau ohne oder mit fremdem Namen (SNI) wird abgelehnt.
async function checkDomainBinding(httpsPort) {
  const findings = [];
  const foreignHost = await httpsGet('127.0.0.1', httpsPort, {
    hostHeader: 'other.fluvo-check.localhost',
    servername: HOST,
  });
  if (foreignHost !== 404)
    findings.push(`fremder Rechnername: Status ${foreignHost}, erwartet 404`);
  const noSni = await httpsGet('127.0.0.1', httpsPort, { servername: '' });
  if (noSni !== 0)
    findings.push(`ohne SNI: Status ${noSni}, erwartet Abbruch beim Verbindungsaufbau`);
  const foreignSni = await httpsGet('127.0.0.1', httpsPort, {
    servername: 'other.fluvo-check.localhost',
  });
  if (foreignSni !== 0) {
    findings.push(`fremde SNI: Status ${foreignSni}, erwartet Abbruch beim Verbindungsaufbau`);
  }
  return findings;
}

// Betreiber-Bereich (ADR 0071 Punkt 1): Unter seinem eigenen Namen liefert fluvo die Betreiber-App (200), unter
// dem Namen der Restaurants endet /api/operator am Türsteher (403; fluvo selbst antwortete 404).
async function checkOperatorRoutes(httpsPort) {
  const findings = [];
  const page = await httpsGet('127.0.0.1', httpsPort, {
    hostHeader: OPERATOR_HOST,
    servername: OPERATOR_HOST,
    path: '/',
  });
  if (page !== 200) findings.push(`Betreiber-Name, Seite /: Status ${page}, erwartet 200`);
  for (const path of [
    '/api/operator',
    '/api/operator/session',
    '/API/Operator/session',
    '/api//operator/session',
    '/api/operator;x',
  ]) {
    const blocked = await httpsGet('127.0.0.1', httpsPort, { servername: HOST, path });
    if (blocked !== 403) {
      findings.push(`Restaurant-Name, ${path}: Status ${blocked}, erwartet 403 vom Türsteher`);
    }
  }
  return findings;
}

// Erlaubnisliste des Betreiber-Namens am echten Türsteher (ADR 0071 Nachtrag 2026-12-11). Je Fall entsteht nur der
// Türsteher neu, mit einem anderen Wert für FLOVU_OPERATOR_ALLOW direkt an Compose, an den Skripten vorbei; Adressen aus
// den Bereichen für Dokumentation. Erwartet: Ein ungültiger, leerer oder mit Zeichen, die die YAML-Datei brechen könnten,
// versehener Wert schließt nur den Betreiber-Namen („zu“: 403 oder 404, nie 200; fluvo antwortete auf `/` mit 200), eine
// Liste ohne den Absender lehnt ab (403), eine Liste aus mehreren Einträgen wird zerlegt (200), und die
// Restaurant-Adresse antwortet in jedem Fall. Ein Eintrag mit anderen Zeichen als denen einer CIDR ersetzt das Template
// durch 255.255.255.255/32 (403); eine zeichengültige, aber ungültige CIDR verwirft Traefik samt Weg (404). Ob es
// regexMatch im Template gibt, belegt erst dieser Schritt: Fehlt die Funktion, verwirft Traefik die ganze Datei, und die
// Restaurant-Adresse fällt mit — der Schritt meldet genau das, mit dem gesehenen Status.
const CLOSED = 'zu';
const OPERATOR_ALLOW_CASES = [
  { label: 'ungültige CIDR (Präfix 33)', value: '198.51.100.7/33', expected: CLOSED },
  { label: 'leerer Wert', value: '', expected: CLOSED },
  {
    label: 'Anführungszeichen, Raute und Leerzeichen',
    value: `198.51.100.7/32', "203.0.113.9/32" #x`,
    expected: CLOSED,
  },
  { label: 'nur fremde Adressen', value: '198.51.100.7/32,2001:db8::/32', expected: 403 },
  {
    label: 'mehrere Einträge, einer passt',
    value: '198.51.100.7/32,0.0.0.0/0,::/0',
    expected: 200,
  },
];
const matches = (status, expected) =>
  expected === CLOSED ? status === 403 || status === 404 : status === expected;
const RESTAURANT_WAIT_MS = 60_000;

async function recreateProxy(value) {
  const env = { ...state.composeEnv };
  if (value === undefined) delete env.FLOVU_OPERATOR_ALLOW;
  else env.FLOVU_OPERATOR_ALLOW = value;
  await compose(
    [
      'up',
      '-d',
      '--no-deps',
      '--force-recreate',
      '--wait',
      '--wait-timeout',
      String(UP_TIMEOUT_S),
      'proxy',
    ],
    { env, timeoutMs: (UP_TIMEOUT_S + 30) * 1000 },
  );
}

// Der Türsteher liest alle Wege aus demselben Ordner auf einmal: Antwortet die Restaurant-Adresse, gilt auch der
// Betreiber-Weg (oder sein Fehlen) schon.
async function restaurantStatus(httpsPort) {
  const deadline = Date.now() + RESTAURANT_WAIT_MS;
  let status = 0;
  while (Date.now() < deadline) {
    status = await httpsGet('127.0.0.1', httpsPort);
    if (status === 200) return status;
    await delay(POLL_MS);
  }
  return status;
}

const operatorPageStatus = (httpsPort) =>
  httpsGet('127.0.0.1', httpsPort, {
    hostHeader: OPERATOR_HOST,
    servername: OPERATOR_HOST,
    path: '/',
  });

async function checkOperatorAllowList(httpsPort) {
  const findings = [];
  try {
    for (const { label, value, expected } of OPERATOR_ALLOW_CASES) {
      await recreateProxy(value);
      const restaurant = await restaurantStatus(httpsPort);
      if (restaurant !== 200) {
        findings.push(
          `${label}: Restaurant-Adresse /api/health Status ${restaurant}, erwartet 200 — der Wert traf mehr als den Betreiber-Namen`,
        );
        continue;
      }
      const operator = await operatorPageStatus(httpsPort);
      const wanted = expected === CLOSED ? '403 oder 404 (zu)' : String(expected);
      if (!matches(operator, expected)) {
        const open =
          operator === 200 && expected !== 200 ? ' — der Betreiber-Name bleibt offen' : '';
        findings.push(`${label}: Betreiber-Name / Status ${operator}, erwartet ${wanted}${open}`);
      } else {
        console.log(`…      ${label}: Betreiber-Name / Status ${operator}, Restaurant-Adresse 200`);
      }
    }
  } finally {
    // Zurück auf die Vorgabe ohne Zeile in server.env, auch nach einem Abbruch mittendrin.
    await recreateProxy(undefined);
  }
  const restaurant = await restaurantStatus(httpsPort);
  const operator = await operatorPageStatus(httpsPort);
  if (restaurant !== 200 || operator !== 200) {
    findings.push(
      `ohne Zeile (Vorgabe): Restaurant-Adresse Status ${restaurant}, Betreiber-Name Status ${operator}, erwartet je 200`,
    );
  }
  return findings;
}

// Die Startzeile des Programms über den Betreiber-Zugang (apps/api/src/operator/db-probe.ts): angenommen, nicht
// abgelehnt.
async function checkOperatorDatabaseProbe() {
  const logs = (await compose(['logs', '--no-color', 'app'])).stdout;
  const findings = [];
  if (!logs.includes('server.operator_db_reachable')) {
    findings.push('Startzeile server.operator_db_reachable fehlt im Protokoll des Programms');
  }
  if (logs.includes('server.operator_db_unreachable')) {
    findings.push('Programm meldet server.operator_db_unreachable');
  }
  return findings;
}

async function checkConnections(httpsPort) {
  const subnets = Object.fromEntries(
    Object.entries(SERVER_NETWORKS).map(([n, p]) => [n, p.subnet]),
  );
  const db = await containerId('db');
  let findings = [];
  // Der Pool schließt ruhende Verbindungen; deshalb gleich nach einer Anfrage nachsehen, notfalls erneut.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await httpsGet('127.0.0.1', httpsPort);
    const out = await run([
      'exec',
      db,
      'psql',
      '-XtA',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-F',
      '|',
      '-c',
      "select usename, host(client_addr) from pg_stat_activity where client_addr is not null and backend_type = 'client backend'",
    ]);
    const rows = out.stdout
      .trim()
      .split('\n')
      .filter((line) => line.includes('|'))
      .map((line) => {
        const [user, address] = line.split('|');
        return { user, address };
      });
    findings = connectionFindings(rows, subnets);
    if (findings.length === 0) return [];
  }
  return findings;
}

async function checkRejectedLogins(postgis, secrets) {
  const findings = [];
  // Gegenproben: dieselbe Art Anmeldung aus dem richtigen Netz gelingt, sonst bewiese die Ablehnung nichts.
  const controls = [
    ['database', 'fluvo_app', secrets.appPassword],
    ['migrate', 'fluvo_migrator', secrets.migratorPassword],
    ['migrate', 'fluvo_app', secrets.appPassword],
    // Die Betreiber-Rolle nur aus dem Netz des Programms (ADR 0071 Punkt 1).
    ['database', 'fluvo_operator', secrets.operatorPassword],
  ];
  for (const [net, role, password] of controls) {
    const control = await psql(postgis, net, role, password, 'fluvo');
    if (control.code !== 0 || control.stdout.trim() !== '1') {
      findings.push(`${role} aus dem Netz ${net} kann sich nicht anmelden`);
    }
  }
  const cases = [
    // Der Migrator nie aus dem Netz des Programms (Q32).
    ['database', 'fluvo_migrator', secrets.migratorPassword, 'fluvo'],
    ['backup', 'fluvo_migrator', secrets.migratorPassword, 'fluvo'],
    ['database', 'fluvo_backup', secrets.backupPassword, 'fluvo'],
    ['backup', 'fluvo_app', secrets.appPassword, 'fluvo'],
    ['migrate', 'fluvo_operator', secrets.operatorPassword, 'fluvo'],
    ['backup', 'fluvo_operator', secrets.operatorPassword, 'fluvo'],
    // Die Betreiber-Rolle nur für die Datenbank der Anwendung, auch aus ihrem eigenen Netz.
    ['database', 'fluvo_operator', secrets.operatorPassword, 'postgres'],
    ['database', 'postgres', secrets.postgresPassword, 'postgres'],
    ['backup', 'postgres', secrets.postgresPassword, 'postgres'],
  ];
  for (const [net, role, password, database] of cases) {
    const result = await psql(postgis, net, role, password, database);
    if (result.code === 0 || !result.stderr.includes('pg_hba.conf rejects connection')) {
      findings.push(`${role} aus dem Netz ${net}: nicht von pg_hba abgelehnt`);
    }
  }
  return findings;
}

async function checkServiceName(postgis) {
  const out = await run(
    [
      'run',
      '--rm',
      '--network',
      network('edge'),
      '--entrypoint',
      'getent',
      postgis,
      'hosts',
      'fluvo',
    ],
    { allowFail: true },
  );
  const address = out.stdout.trim().split(/\s+/)[0] ?? '';
  return inSubnet(address, SERVER_NETWORKS.edge.subnet)
    ? []
    : ['Name fluvo im Netz edge nicht auflösbar'];
}

async function checkRestartAfterExit(httpsPort) {
  const id = await containerId('app');
  const before = (await inspectState(id)).restarts;
  // Von innen, wie ein Ende des Prozesses: Docker sieht kein Anhalten von außen und startet neu.
  await run(['exec', id, 'node', '-e', "process.kill(1, 'SIGTERM')"], { allowFail: true });
  await until('Neustart des Programms', 180_000, async () => {
    const s = await inspectState(id);
    return s.restarts > before && s.Health?.Status === 'healthy' ? true : undefined;
  });
  return checkHealth(httpsPort);
}

// Nach einem Neustart des Docker-Dienstes oder des Rechners startet Docker alle Container gleichzeitig, ohne die
// Reihenfolge aus Compose. Hier ist die ungünstige Reihenfolge erzwungen: das Programm vor dem Türsteher. Ein
// Start, der dabei scheitert, wird von Docker nicht wiederholt — der Türsteher bliebe bis zum Eingreifen weg.
async function checkProxyStartsAfterApp(httpsPort) {
  const proxy = await containerId('proxy');
  const app = await containerId('app');
  await run(['stop', '-t', '10', proxy, app]);
  await run(['start', app]);
  await until('Programm vor dem Türsteher', 180_000, async () =>
    (await inspectState(app)).Health?.Status === 'healthy' ? true : undefined,
  );
  const started = await run(['start', proxy], { allowFail: true });
  if (started.code !== 0) {
    const reason = (await inspectState(proxy)).Error || tail(started.stderr);
    return [`Türsteher startet nach dem Programm nicht: ${reason}`];
  }
  const deadline = Date.now() + 120_000;
  let health = await checkHealth(httpsPort);
  while (health.length > 0 && Date.now() < deadline) {
    await delay(POLL_MS);
    health = await checkHealth(httpsPort);
  }
  return health;
}

// Ein Absender-Container im Netz public mit fester Adresse fragt über IPv4 und IPv6 an und hält die
// Verbindungen offen; der Türsteher muss genau diese Adressen als Gegenstelle sehen.
async function checkClientAddresses() {
  const proxy = await containerId('proxy');
  const out = await run([
    'inspect',
    '-f',
    `{{json (index .NetworkSettings.Networks "${network('public')}")}}`,
    proxy,
  ]);
  const settings = JSON.parse(out.stdout);
  const targets = [settings.IPAddress, settings.GlobalIPv6Address].filter(Boolean);
  const name = `${project}-client`;
  helpers.push(name);
  const script = [
    "const https = require('node:https');",
    'const agent = new https.Agent({ keepAlive: true });',
    `const get = (host) => new Promise((done) => { const r = https.request({ host, port: ${HTTPS_TARGET_PORT}, path: '/api/health', agent, rejectUnauthorized: false, headers: { host: '${HOST}', 'x-forwarded-for': '${SPOOFED}' } }, (s) => { s.resume(); s.on('end', () => done(s.statusCode)); }); r.on('error', () => done(0)); r.end(); });`,
    `Promise.all(${JSON.stringify(targets)}.map(get)).then((s) => { console.log('statuses ' + JSON.stringify(s)); setTimeout(() => process.exit(0), 60000); });`,
  ].join('\n');
  await run([
    'run',
    '-d',
    '--name',
    name,
    '--network',
    network('public'),
    '--ip',
    CLIENT_V4,
    '--ip6',
    CLIENT_V6,
    '--user',
    '1000:1000',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--entrypoint',
    'node',
    IMAGES.app,
    '-e',
    script,
  ]);
  const statuses = await until('Absender-Container', 60_000, async () => {
    const logs = (await run(['logs', name], { allowFail: true })).stdout;
    const line = /statuses (\[.*\])/.exec(logs)?.[1];
    return line === undefined ? undefined : JSON.parse(line);
  });
  const findings = [];
  if (targets.length !== 2) findings.push('Türsteher ohne IPv4- und IPv6-Adresse im Netz public');
  if (!statuses.every((status) => status === 200))
    findings.push('Absender-Container: Antwort nicht 200');
  const remotes = await proxyRemotes();
  if (!remotes.includes(CLIENT_V4))
    findings.push('Türsteher sieht die IPv4-Absender-Adresse nicht');
  if (!remotes.includes(CLIENT_V6))
    findings.push('Türsteher sieht die IPv6-Absender-Adresse nicht');
  await run(['rm', '-f', name], { allowFail: true });
  return findings;
}

// Ein Absender von außerhalb von Docker, wie Verkehr aus dem Internet: eigener Netz-Namensraum, über ein
// veth-Paar mit dem Rechner verbunden, Adressen aus dem Testbereich (198.18.0.0/15, ULA). Er trifft die
// veröffentlichten Ports über eine Schnittstelle, die nicht zu Docker gehört — derselbe Weg wie eth0. Anfragen
// vom Rechner selbst taugen dafür nicht: Docker schreibt deren Absender immer auf den Gateway des Netzes um.
const OUTSIDE = {
  namespace: 'fluvo-outside',
  hostLink: 'fluvo-out-h',
  nsLink: 'fluvo-out-n',
  hostV4: '198.18.0.1',
  clientV4: '198.18.0.2',
  hostV6: 'fd18:157::1',
  clientV6: 'fd18:157::2',
};

function sudo(args) {
  return spawnSync('sudo', ['-n', ...args], { encoding: 'utf8', timeout: 30_000 });
}

function removeOutside() {
  sudo(['ip', 'netns', 'del', OUTSIDE.namespace]);
  sudo(['ip', 'link', 'del', OUTSIDE.hostLink]);
}

function setUpOutside() {
  removeOutside();
  const ns = (...args) => ['ip', 'netns', 'exec', OUTSIDE.namespace, ...args];
  const steps = [
    ['ip', 'netns', 'add', OUTSIDE.namespace],
    ['ip', 'link', 'add', OUTSIDE.hostLink, 'type', 'veth', 'peer', 'name', OUTSIDE.nsLink],
    ['ip', 'link', 'set', OUTSIDE.nsLink, 'netns', OUTSIDE.namespace],
    ['ip', 'addr', 'add', `${OUTSIDE.hostV4}/24`, 'dev', OUTSIDE.hostLink],
    ['ip', '-6', 'addr', 'add', `${OUTSIDE.hostV6}/64`, 'dev', OUTSIDE.hostLink, 'nodad'],
    ['ip', 'link', 'set', OUTSIDE.hostLink, 'up'],
    ns('ip', 'link', 'set', 'lo', 'up'),
    ns('ip', 'addr', 'add', `${OUTSIDE.clientV4}/24`, 'dev', OUTSIDE.nsLink),
    ns('ip', '-6', 'addr', 'add', `${OUTSIDE.clientV6}/64`, 'dev', OUTSIDE.nsLink, 'nodad'),
    ns('ip', 'link', 'set', OUTSIDE.nsLink, 'up'),
    ns('ip', 'route', 'add', 'default', 'via', OUTSIDE.hostV4),
    ns('ip', '-6', 'route', 'add', 'default', 'via', OUTSIDE.hostV6),
    ['sysctl', '-q', '-w', 'net.ipv6.conf.all.forwarding=1'],
  ];
  for (const step of steps) {
    const result = sudo(step);
    if (result.status !== 0)
      return `Absender von außen nicht einrichtbar (${step.slice(0, 3).join(' ')})`;
  }
  return undefined;
}

// Der Absender hält seine Verbindung offen, bis der Türsteher befragt ist: eine geschlossene Verbindung steht
// nicht mehr in dessen Verbindungstabelle. Node vom Rechner, im Namensraum gestartet; endet von selbst.
function outsideConnect(target, httpsPort) {
  const script = [
    "const https = require('node:https');",
    'const agent = new https.Agent({ keepAlive: true });',
    `const r = https.request({ host: '${target}', port: ${httpsPort}, path: '/api/health', agent, rejectUnauthorized: false, headers: { host: '${HOST}', 'x-forwarded-for': '${SPOOFED}' } }, (s) => { s.resume(); s.on('end', () => console.log('status ' + s.statusCode)); });`,
    "r.on('error', () => console.log('status 0'));",
    'r.end();',
    'setTimeout(() => process.exit(0), 30000);',
  ].join('\n');
  const child = spawn(
    'sudo',
    ['-n', 'ip', 'netns', 'exec', OUTSIDE.namespace, process.execPath, '-e', script],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const status = new Promise((done) => {
    let out = '';
    const timer = setTimeout(() => done(0), 15_000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = /status (\d+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        done(Number(match[1]));
      }
    });
    child.on('exit', () => {
      clearTimeout(timer);
      done(0);
    });
  });
  return { status, close: () => child.kill('SIGTERM') };
}

// Was bei 127.0.0.1 und ::1 ankommt, wird nur berichtet (Docker leitet Loopback ohne userland-proxy über den
// Gateway des Netzes bzw. für IPv6 gar nicht weiter).
async function checkHostAddresses(httpsPort) {
  const findings = [];
  const problem = setUpOutside();
  if (problem !== undefined) {
    removeOutside();
    return [problem];
  }
  try {
    for (const [label, target, client] of [
      ['IPv4', OUTSIDE.hostV4, OUTSIDE.clientV4],
      ['IPv6', OUTSIDE.hostV6, OUTSIDE.clientV6],
    ]) {
      const connection = outsideConnect(target, httpsPort);
      const status = await connection.status;
      const remotes = status === 200 ? await proxyRemotes() : [];
      connection.close();
      if (status !== 200) {
        findings.push(`Absender von außen (${label}): Status ${status}`);
        continue;
      }
      if (!remotes.includes(client))
        findings.push(`Türsteher sieht den Absender von außen (${label}) nicht`);
      else console.log(`ok     ${label} von außen: Türsteher sieht die echte Absender-Adresse`);
    }
  } finally {
    removeOutside();
  }
  for (const [host, family] of [
    ['127.0.0.1', 4],
    ['::1', 6],
  ]) {
    const agent = new https.Agent({ keepAlive: true });
    const status = await httpsGet(host, httpsPort, { agent, family });
    const remotes = status === 200 ? await proxyRemotes() : [];
    agent.destroy();
    const seen = remotes.filter((r) => r !== CLIENT_V4 && r !== CLIENT_V6);
    console.log(
      status === 200
        ? `info   ${host}: Türsteher sieht ${seen.join(', ') || 'keine Gegenstelle'}`
        : `info   ${host}: nicht erreichbar (Status ${status}) — nicht geprüft`,
    );
  }
  return findings;
}

async function checkLogs(secrets) {
  const logs = (await compose(['logs', '--no-color', 'app', 'proxy'])).stdout;
  const addresses = { CLIENT_V4, CLIENT_V6, SPOOFED, HOST };
  if (HOST_ADDRESSES) {
    addresses.OUTSIDE_V4 = OUTSIDE.clientV4;
    addresses.OUTSIDE_V6 = OUTSIDE.clientV6;
  }
  return [
    ...leakFindings('Protokoll app/proxy', logs, secrets),
    ...leakFindings('Protokoll app/proxy', logs, addresses),
  ];
}

async function checkPorts() {
  const out = (await compose(['ps', '--format', 'json'])).stdout.trim();
  const entries = out.startsWith('[')
    ? JSON.parse(out)
    : out
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
  return publishedPortFindings(entries);
}

async function checkBackup() {
  let findings = [];
  await until('Sicherungslauf', 300_000, async () => {
    findings = backupLogFindings((await compose(['logs', '--no-color', 'backup'])).stdout);
    const waiting = findings.length === 1 && findings[0].includes('noch kein');
    return waiting ? undefined : true;
  });
  return findings;
}

async function outsideStatus(httpsPort) {
  const connection = outsideConnect(OUTSIDE.hostV4, httpsPort);
  const status = await connection.status;
  connection.close();
  return status;
}

// Nur Name, Zustand und Neustart-Zähler: genug zur Fehlersuche, ohne Umgebung oder Protokoll-Inhalte.
async function stackStates() {
  const out = await run(
    [
      'ps',
      '-a',
      '--filter',
      `label=com.docker.compose.project=${project}`,
      '--format',
      '{{.Names}} {{.Status}}',
    ],
    { allowFail: true },
  );
  return out.stdout.trim().split('\n').filter(Boolean);
}

// Nach dem Neustart zählt, ob der Weg von außen wieder trägt. In der CI wird er über den Absender außerhalb von
// Docker geprüft; Loopback geht ohne userland-proxy über eine Sonderregel und wird dann nur berichtet. Ohne
// diesen Absender (lokal) bleibt Loopback der Prüfweg.
async function checkDockerRestart(httpsPort) {
  const result = spawnSync('sudo', ['-n', 'systemctl', 'restart', 'docker'], { encoding: 'utf8' });
  if (result.status !== 0) return ['Docker-Dienst ließ sich nicht neu starten'];
  const app = await containerId('app');
  await until('Programm nach Neustart des Docker-Dienstes', 300_000, async () =>
    (await inspectState(app)).Health?.Status === 'healthy' ? true : undefined,
  );
  const findings = [];
  if (HOST_ADDRESSES) {
    const problem = setUpOutside();
    if (problem !== undefined) findings.push(problem);
    else {
      try {
        const deadline = Date.now() + 120_000;
        let status = await outsideStatus(httpsPort);
        while (status !== 200 && Date.now() < deadline) {
          await delay(POLL_MS);
          status = await outsideStatus(httpsPort);
        }
        if (status !== 200)
          findings.push(`/api/health von außen durch den Türsteher: Status ${status}`);
      } finally {
        removeOutside();
      }
    }
    const loopback = await httpsGet('127.0.0.1', httpsPort);
    console.log(`info   127.0.0.1 nach Neustart: Status ${loopback}`);
  } else {
    const deadline = Date.now() + 120_000;
    let health = await checkHealth(httpsPort);
    while (health.length > 0 && Date.now() < deadline) {
      await delay(POLL_MS);
      health = await checkHealth(httpsPort);
    }
    findings.push(...health);
  }
  const backup = await inspectState(await containerId('backup'));
  if (!backup.Running) findings.push('Sicherung läuft nach Neustart des Docker-Dienstes nicht');
  if (findings.length > 0)
    for (const line of await stackStates()) console.error(`  Zustand: ${line}`);
  return findings;
}

// --- Ablauf ----------------------------------------------------------------------------------------

async function cleanUp() {
  // Bleibt etwas stehen, belegt es die festen Subnetze für den nächsten Lauf: melden, aber den eigentlichen Fehler des
  // Laufs nicht verdecken.
  for (const name of helpers) {
    const removed = await run(['rm', '-f', name], { allowFail: true }).catch(() => undefined);
    if (removed?.code !== 0) console.error(`Hinweis: Container ${name} von Hand entfernen.`);
  }
  if (state.composeEnv !== undefined) {
    const down = await compose(
      ['--profile', 'ops', 'down', '--remove-orphans', '--timeout', '10'],
      {
        allowFail: true,
      },
    ).catch(() => undefined);
    if (down?.code !== 0) {
      console.error(
        `Hinweis: Abräumen des Projekts ${project} scheiterte; docker ps -a, docker network ls prüfen.`,
      );
    }
  }
  if (state.persistDir !== undefined) {
    const postgis = postgisImageFromDockerfile(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'));
    // Reste meldet das Entfernen des Temp-Ordners darunter.
    await asRootInTmp(postgis, ['rm', '-rf', `/work/${state.persistDir}`]).catch(() => undefined);
  }
  if (state.tmp !== undefined) {
    // Schlug das Entfernen der Datenbank-Dateien fehl, gehören Reste noch dem Datenbank-Nutzer: melden,
    // statt den eigentlichen Fehler des Laufs zu verdecken.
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
  const findings = await check();
  results.push(...findings);
  if (findings.length === 0) console.log(`ok     ${label}`);
  else console.error(`FEHLER ${label}:\n  ${findings.map(redact).join('\n  ')}`);
}

let exitCode = 1;
let stopping = false;
const onSignal = async () => {
  if (stopping) return;
  stopping = true;
  console.error('\nAbbruch — entferne Container, Netze und Temp-Ordner …');
  await cleanUp();
  process.exit(SERVE ? 0 : 130);
};
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

try {
  const postgis = postgisImageFromDockerfile(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'));
  if (postgis === undefined) fail('Dockerfile: Stufe backup nicht auf PostGIS mit Tag und Digest');
  await buildImages();
  const { httpsPort, secrets } = await setUp(postgis);

  console.log('…      Datenbank hoch');
  await compose(['up', '-d', '--wait', '--wait-timeout', String(UP_TIMEOUT_S), 'db'], {
    timeoutMs: (UP_TIMEOUT_S + 30) * 1000,
  });
  await step('Programm startet nicht ohne Umbau, Protokoll ohne Werte', () =>
    checkAppWaitsForMigrations(secrets),
  );

  console.log('…      Umbau per run --rm ops');
  const migrate = await compose(['run', '--rm', '-T', 'ops', ...MIGRATE], {
    allowFail: true,
    timeoutMs: 600_000,
  });
  const migrateFindings = leakFindings(
    'Ausgabe des Umbaus',
    `${migrate.stdout}${migrate.stderr}`,
    secrets,
  );
  migrateFindings.push(...migrateOutputFindings(migrate));
  await step('Umbau als fluvo_migrator im Betreiber-Container', () => migrateFindings);

  console.log('…      Aufstellung hoch');
  await compose(['up', '-d', '--wait', '--wait-timeout', String(UP_TIMEOUT_S)], {
    timeoutMs: (UP_TIMEOUT_S + 30) * 1000,
  });
  await step('/api/health 200 durch den Türsteher (HTTPS)', () => checkHealth(httpsPort));
  await step('Nur der eigene Rechnername: fremder Host 404, ohne passende SNI kein TLS', () =>
    checkDomainBinding(httpsPort),
  );
  await step('Betreiber-Bereich nur unter seinem Namen, /api/operator sonst 403 am Türsteher', () =>
    checkOperatorRoutes(httpsPort),
  );
  await step('Programm meldet beim Start: Betreiber-Zugang zur Datenbank geht', () =>
    checkOperatorDatabaseProbe(),
  );
  await step('Datenbank: aus dem Netz database nur fluvo_app und fluvo_operator', () =>
    checkConnections(httpsPort),
  );
  await step('Anmeldung aus falschem Netz und postgres über TCP abgelehnt', () =>
    checkRejectedLogins(postgis, secrets),
  );
  await step('Name fluvo im Netz edge auflösbar', () => checkServiceName(postgis));
  await step('Türsteher sieht die echte Absender-Adresse (IPv4 und IPv6)', () =>
    checkClientAddresses(),
  );
  if (HOST_ADDRESSES)
    await step('Absender von außerhalb von Docker (IPv4 und IPv6)', () =>
      checkHostAddresses(httpsPort),
    );
  await step('Neustart nach Ende des Programm-Prozesses', () => checkRestartAfterExit(httpsPort));
  await step('Protokolle von app und proxy ohne Adressen und Geheimnisse', () =>
    checkLogs(secrets),
  );
  await step('Ports nur am Türsteher', () => checkPorts());
  await step('Sicherungslauf gelungen (Abzug, Probe)', () => checkBackup());
  await step(
    'Erlaubnisliste des Betreiber-Namens: ungültig, leer oder mit YAML-Zeichen zu (403/404), fremd 403, zerlegt 200, Restaurants antworten immer',
    () => checkOperatorAllowList(httpsPort),
  );
  await step('Türsteher startet auch, wenn das Programm vor ihm startet', () =>
    checkProxyStartsAfterApp(httpsPort),
  );
  if (RESTART_DOCKER) {
    await step('Nach Neustart des Docker-Dienstes alles wieder da', () =>
      checkDockerRestart(httpsPort),
    );
  }

  if (results.length === 0) {
    console.log('\ncheck:server-stack bestanden.');
    exitCode = 0;
  } else {
    console.error(`\ncheck:server-stack: ${results.length} Befund(e).`);
  }
  if (SERVE) {
    console.log(
      `\nfluvo läuft unter https://${HOST}:${httpsPort} (Wegwerf-Zertifikat, Warnung im Browser).`,
    );
    console.log('Strg+C beendet die Vorführung und räumt alles ab.');
    // Ein offener Zeitgeber hält den Prozess am Leben; ein leeres Versprechen allein beendete Node (Code 13)
    // ohne Abräumen. Beendet wird nur über Strg+C (onSignal).
    setInterval(() => {}, 3_600_000);
    await new Promise(() => {});
  }
} catch (error) {
  console.error(
    `\ncheck:server-stack abgebrochen: ${redact(error instanceof Error ? error.message : 'unbekannt')}`,
  );
} finally {
  if (!stopping) await cleanUp();
}
process.exit(exitCode);
