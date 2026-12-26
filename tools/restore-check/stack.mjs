// `pnpm check:restore` — zeigt gegen echtes Docker, dass eine Sicherung auf einem neuen Server zurückgespielt
// werden kann (ADR 0062 D3, „Rückspielen im Ernstfall“). Nicht Teil von `pnpm check`: braucht Docker und baut
// zwei Images.
//
// Ablauf mit deploy/server/compose.yml unter zwei eigenen Projektnamen:
//   1. Alter Server: Datenbank mit Einrichtungs-Skripten, Umbau per `run --rm ops`, erfundene Testdaten in
//      zwei Restaurants samt Protokoll, dann `run --rm backup once` mit FLOVU_BACKUP_STORAGE=local-only.
//      Festgehalten werden Zeilen je Tabelle, Migrationsstand, Besitz und Rechte; danach verschwindet er.
//   2. Neuer Server: frische Wegwerf-Passwörter, leere Datenbank aus denselben Einrichtungs-Skripten. Die
//      Sicherung liegt im geteilten Volume, wie nach dem Holen vom zweiten Ort. Geöffnet wird mit genau der
//      Zeile der Anleitung (restoreShellLine), im Dienst backup-open ohne Protokoll und ohne Netz; der Schlüssel geht nur
//      über stdin. Der Dienst des Zeitplans lehnt das Öffnen ab.
//   3. Prüfungen auf der Kopie mit denselben SQL-Texten wie die Probe des Sicherungs-Containers, dazu
//      Zeilenzahl und Prüfsumme des Inhalts je Tabelle sowie Sequenzen (mit Stand), Funktionen und Trigger.
//   4. Löschregister: ein erfundener, verschlüsselter Eintrag im Sicherungsordner, geöffnet und nachgeholt mit den Zeilen
//      der Anleitung; genau der genannte Kundeneintrag ist danach weg.
//   5. Ein Rückspielen, das an einer Zeile scheitert, hinterlässt deren Inhalt nicht im Protokoll der Datenbank.
//
// Das Schlüsselpaar entsteht in einem Wegwerf-Container ohne Netz und lebt nur im Speicher dieses Prozesses;
// auf die Platte kommt nur der öffentliche Teil (backup.env im Temp-Ordner). Keine Schlüssel, Passwörter oder
// Testdaten in der Ausgabe; abgeräumt werden Container, Netze, Volumes und Temp-Ordner — immer, auch bei
// Abbruch. Die gebauten Images bleiben für den nächsten Lauf.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTER_LOCAL_FOLDER } from '../../apps/backup/src/register/fetch.ts';
import { entryLine, registerObjectName } from '../../apps/backup/src/register/entry.ts';
import { withoutDockerOverrides } from '../image-check/docker.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';
import {
  MIGRATION_STATE_SQL,
  OWNERSHIP_SQL,
  SECURITY_CATALOGUE_SQL,
  TENANT_CONTEXT_PROBE_SQL,
  parseSecurityCatalogue,
  summarizeToolError,
} from '../pilot-db/pilot-db.mjs';
import {
  ageRecipientFrom,
  backupLogFindings,
  composeEnvironment,
  leakFindings,
  secretFiles,
  throwawaySecrets,
  throwawayTotpKey,
} from '../server-check/stack-plan.mjs';
import {
  ageIdentityFrom,
  backupNameFromLog,
  catalogueFindings,
  cleanupSteps,
  digestFindings,
  openServiceFindings,
  ownershipFindings,
  parseDigests,
  parseRowCounts,
  parseSchemaObjects,
  schemaObjectFindings,
  projectNames,
  redactor,
  registerDecryptArgs,
  restoreOverrideYaml,
  restorePipeline,
  restoreShellLine,
  rowCountFindings,
  tenantContextFindings,
} from './restore-plan.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COMPOSE_FILE = join(ROOT, 'deploy', 'server', 'compose.yml');
const sql = (name) => readFileSync(new URL(`./sql/${name}`, import.meta.url), 'utf8');
const ROW_COUNTS_SQL = sql('row-counts.sql');
const TABLE_DIGESTS_SQL = sql('table-digests.sql');
const SCHEMA_OBJECTS_SQL = sql('schema-objects.sql');
const SEED_SQL = sql('seed.sql');
// Was aus den Testdaten nie in einer Ausgabe stehen darf.
const SEED_MARKERS = {
  tenantName: 'Rueckspiel-Testlokal',
  eventEast: 'rueckspiel-ost',
  eventWest: 'rueckspiel-west',
  billingCompany: 'Rueckspiel-Firma',
  billingStreet: 'Rueckspiel-Weg',
  billingCity: 'Musterstadt (erfunden)',
  billingTaxNumber: '00/000/00000',
  billingContact: 'Erika Beispiel',
  billingEmail: 'rueckspiel@example.invalid',
  billingPhone: '+49 30 23125 001',
  customer: 'Rueckspiel-Kund',
  customerPhone: '+49 30 23125 00',
  customerPhoneKey: '0302312500',
  contractSetupFee: '9876501',
  contractMinimum: '7654301',
  contractBasePrice: '8765401',
};

const IMAGES = { backup: 'fluvo-backup:restore-check', ops: 'fluvo-ops:restore-check' };
// Das Programm startet in diesem Lauf nie; Compose verlangt trotzdem einen Wert.
const APP_IMAGE_NEVER_STARTED = 'fluvo-app:restore-check-not-started';
const MIGRATE = ['node', '--import', './apps/api/demo/enable-ts.mjs', 'apps/api/ops/migrate.ts'];
const REGISTER_APPLY = [
  ...['run', '--rm', '-T', 'ops', 'node', '--import', './apps/api/demo/enable-ts.mjs'],
  ...['apps/api/ops/register-apply.ts', '--file', '-'],
];
// Löschung der ersten Kundin aus sql/seed.sql, wie der Sicherungs-Container sie ablegt.
const ERASED = {
  seq: '1',
  tenant_id: '7e570000-0000-4000-8000-00000000a001',
  target_kind: 'customer',
  target_id: '7e570000-0000-4000-8000-00000000c001',
  occurred_at: '2026-01-06T09:00:00.000Z',
};
const PUBLIC_HOST = 'app.restore-check.test';
// Compose verlangt ihn; das Programm startet in diesem Lauf nie.
const OPERATOR_HOST = 'betrieb.restore-check.test';

const BUILD_TIMEOUT_MS = 1_800_000;
const UP_TIMEOUT_S = 300;
const RUN_TIMEOUT_MS = 600_000;
// Alle Werkzeuge sprechen im Container mit der Datenbank über den Socket als Superuser (pg_hba: peer).
const PSQL = ['exec', '-T', 'db', 'psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const PSQL_AS_SUPERUSER = [...PSQL, '-U', 'postgres', '-d', 'fluvo'];

const names = projectNames(randomBytes(4).toString('hex'));
// output: was dieses Werkzeug ausgab; toolOutput: was die Werkzeuge in den Containern meldeten.
const state = {
  tmp: undefined,
  volume: undefined,
  started: [],
  servers: {},
  output: [],
  toolOutput: [],
};
let redact = redactor({});
const secretValues = {};

function remember(values) {
  Object.assign(secretValues, values);
  redact = redactor(secretValues);
}

// Alles, was ausgegeben wird, geht durch die Schwärzung und wird für die Prüfung auf Lecks mitgeschrieben.
function say(line) {
  const text = redact(line);
  state.output.push(text);
  console.log(text);
}
function sayError(line) {
  const text = redact(line);
  state.output.push(text);
  console.error(text);
}

function fail(message) {
  throw new Error(redact(message));
}

/** Docker ohne Shell; `input` geht auf stdin. Liefert { code, stdout, stderr }. */
function docker(args, { env, input, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      env: env ?? withoutDockerOverrides(process.env),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

const tail = (text) => text.trim().split('\n').slice(-3).join('\n');

async function must(args, what, options) {
  const result = await docker(args, options);
  if (result.code !== 0)
    fail(`${what} fehlgeschlagen (Exit-Code ${result.code}):\n${tail(result.stderr)}`);
  return result;
}

function composeArgs(server, args) {
  const files = [
    '-f',
    COMPOSE_FILE,
    ...(server.override === undefined ? [] : ['-f', server.override]),
  ];
  return ['compose', '-p', server.project, ...files, ...args];
}

function compose(server, args, options = {}) {
  return docker(composeArgs(server, args), { env: server.env, ...options });
}

async function composeMust(server, args, what, options) {
  const result = await compose(server, args, options);
  if (result.code !== 0)
    fail(`${what} fehlgeschlagen (Exit-Code ${result.code}):\n${tail(result.stderr)}`);
  return result;
}

// --- Aufbau ----------------------------------------------------------------------------------------

async function buildImages() {
  for (const [target, tag] of Object.entries(IMAGES)) {
    say(`…      Image ${target} bauen`);
    await must(['build', '--target', target, '-t', tag, ROOT], `Bau von ${tag}`, {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
  }
}

// Das Schlüsselpaar nur für diesen Lauf, erzeugt ohne Netz im Sicherungs-Image. Der private Teil bleibt in
// diesem Prozess und geht nur über stdin an `decrypt`.
async function keyPair() {
  const result = await must(
    ['run', '--rm', '--network', 'none', '--entrypoint', 'age-keygen', IMAGES.backup],
    'age-keygen',
  );
  const identity = ageIdentityFrom(result.stdout);
  const recipient = ageRecipientFrom(`${result.stdout}\n${result.stderr}`);
  if (identity === undefined || recipient === undefined)
    fail('age-keygen lieferte kein Schlüsselpaar');
  remember({ identity });
  return { identity, recipient };
}

const envText = (pairs) =>
  Object.entries(pairs)
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');

async function setUpServer(key, recipient) {
  const dir = join(state.tmp, key);
  const secretsDir = join(dir, 'secrets');
  const acmeDir = join(dir, 'acme');
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  mkdirSync(acmeDir);
  // Je Server eigene Wegwerf-Passwörter, wie auf einem neuen Server; die Sicherung trägt keine.
  const secrets = throwawaySecrets(randomBytes);
  const totpKey = throwawayTotpKey(randomBytes);
  remember(
    Object.fromEntries(Object.entries({ ...secrets, totpKey }).map(([n, v]) => [`${key}.${n}`, v])),
  );
  for (const [file, text] of Object.entries(secretFiles(secrets, recipient, totpKey))) {
    writeFileSync(join(secretsDir, file), text, { mode: 0o600 });
  }
  const server = {
    key,
    project: names[key],
    secrets,
    env: composeEnvironment(withoutDockerOverrides(process.env), {
      FLOVU_APP_IMAGE: APP_IMAGE_NEVER_STARTED,
      FLOVU_BACKUP_IMAGE: IMAGES.backup,
      FLOVU_OPS_IMAGE: IMAGES.ops,
      FLOVU_SECRETS_DIR: secretsDir,
      FLOVU_ACME_DIR: acmeDir,
      FLOVU_PUBLIC_HOST: PUBLIC_HOST,
      FLOVU_OPERATOR_HOST: OPERATOR_HOST,
    }),
  };
  const config = JSON.parse(
    (await composeMust(server, ['config', '--format', 'json'], 'compose config')).stdout,
  );
  server.override = join(dir, 'override.yml');
  writeFileSync(server.override, restoreOverrideYaml(config, names.volume));
  state.servers[key] = server;
  return server;
}

async function createSpoolVolume() {
  await must(
    ['volume', 'create', '--label', 'fluvo.restore-check=1', names.volume],
    'Anlegen des Volumes',
  );
  state.volume = names.volume;
}

async function databaseUp(server) {
  // Vorgemerkt vor dem Start: auch ein halb gestarteter Server wird abgeräumt.
  if (!state.started.includes(server.project)) state.started.push(server.project);
  await composeMust(
    server,
    ['up', '-d', '--wait', '--wait-timeout', String(UP_TIMEOUT_S), 'db'],
    'Start der Datenbank',
    { timeoutMs: (UP_TIMEOUT_S + 30) * 1000 },
  );
}

const psql = (server, sqlText, extra = []) =>
  compose(server, [...PSQL_AS_SUPERUSER, ...extra, '-f', '-'], { input: sqlText });

async function query(server, sqlText, what) {
  const result = await psql(server, sqlText);
  if (result.code !== 0) {
    fail(
      `${what} fehlgeschlagen: ${summarizeToolError(result.stderr) || `Exit-Code ${result.code}`}`,
    );
  }
  return result.stdout;
}

const lines = (text) => text.split(/\r?\n/).filter((line) => line.trim() !== '');

async function snapshot(server) {
  return {
    counts: parseRowCounts(await query(server, ROW_COUNTS_SQL, 'Zeilenzählung')),
    migrations: (await query(server, MIGRATION_STATE_SQL, 'Migrationsstand')).trim(),
    ownership: lines(await query(server, OWNERSHIP_SQL, 'Besitz-Abfrage')),
    digests: parseDigests(await query(server, TABLE_DIGESTS_SQL, 'Prüfsummen')),
    objects: parseSchemaObjects(await query(server, SCHEMA_OBJECTS_SQL, 'Schema-Objekte')),
  };
}

const EXTENSIONS_SQL = 'select extname from pg_extension order by extname;';

async function extensions(server) {
  return lines(await query(server, EXTENSIONS_SQL, 'Liste der Erweiterungen')).join(', ');
}

// --- Alter Server ----------------------------------------------------------------------------------

async function checkOldServer() {
  const server = state.servers.old;
  await databaseUp(server);
  const findings = [];
  const migrate = await compose(server, ['run', '--rm', '-T', 'ops', ...MIGRATE], {
    timeoutMs: RUN_TIMEOUT_MS,
  });
  state.toolOutput.push(migrate.stdout, migrate.stderr);
  if (migrate.code !== 0) return [`Umbau endete mit ${migrate.code}`];
  const seeded = await psql(server, SEED_SQL);
  if (seeded.code !== 0)
    return [`Testdaten: ${summarizeToolError(seeded.stderr) || `Exit-Code ${seeded.code}`}`];

  const once = await compose(server, ['run', '--rm', '-T', 'backup', 'once'], {
    timeoutMs: RUN_TIMEOUT_MS,
  });
  state.toolOutput.push(once.stdout, once.stderr);
  if (once.code !== 0) findings.push(`backup once endete mit ${once.code}`);
  findings.push(...backupLogFindings(once.stdout));
  state.backupName = backupNameFromLog(once.stdout);
  if (state.backupName === undefined)
    findings.push('kein Name einer gelungenen Sicherung im Protokoll');
  if (findings.length > 0) return findings;

  state.original = await snapshot(server);
  state.originalExtensions = await extensions(server);
  say(
    `info   ${state.original.counts.size} Tabellen, Migrationsstand ${state.original.migrations.split('|')[0]} Migrationen`,
  );
  // Der alte Server ist weg; nur die Sicherung im geteilten Volume bleibt.
  await composeMust(
    server,
    ['--profile', 'ops', 'down', '--volumes', '--remove-orphans', '--timeout', '10'],
    'Abbau des alten Servers',
  );
  return [];
}

// --- Neuer Server ----------------------------------------------------------------------------------

async function checkEmptyServer() {
  const server = state.servers.new;
  await databaseUp(server);
  const counts = parseRowCounts(await query(server, ROW_COUNTS_SQL, 'Zeilenzählung'));
  state.emptyExtensions = await extensions(server);
  say(`info   Erweiterungen der leeren Datenbank vor dem Rückspielen: ${state.emptyExtensions}`);
  return counts.size === 0 ? [] : [`die neue Datenbank ist nicht leer (${counts.size} Tabellen)`];
}

// Im Dienst des Zeitplans schriebe Docker den Klartext ins Protokoll des Servers: Er lehnt ab, bevor er etwas öffnet,
// auch mit richtigem Namen und Schlüssel.
async function checkSchedulerRefusesOpening() {
  const server = state.servers.new;
  const findings = [];
  for (const command of [['decrypt', state.backupName], ['register-decrypt']]) {
    const result = await compose(server, ['run', '--rm', '--no-deps', '-T', 'backup', ...command], {
      input: `${state.identity}\n`,
      timeoutMs: RUN_TIMEOUT_MS,
    });
    state.toolOutput.push(result.stderr);
    if (result.code !== 2 || !result.stderr.includes('"event":"wrong_service"')) {
      findings.push(`backup ${command[0]} endete mit ${result.code} ohne wrong_service`);
    }
    if (result.stdout !== '') findings.push(`backup ${command[0]} schrieb nach stdout`);
  }
  return findings;
}

// Zwei Docker-Prozesse, deren Leitung Node verbindet — wie `|` in der Shell. Der Schlüssel geht nur in
// stdin von decrypt; zwischen beiden fließt nur der Klartext des Abzugs.
function pipe(server, stdinText, first, second) {
  return new Promise((resolve) => {
    const start = (args, stdio) =>
      spawn('docker', composeArgs(server, args), { env: server.env, stdio, windowsHide: true });
    const opener = start(first, ['pipe', 'pipe', 'pipe']);
    const receiver = start(second, ['pipe', 'pipe', 'pipe']);
    const result = { first: { stderr: '' }, second: { stdout: '', stderr: '' } };
    opener.stderr.setEncoding('utf8').on('data', (chunk) => (result.first.stderr += chunk));
    receiver.stdout.setEncoding('utf8').on('data', (chunk) => (result.second.stdout += chunk));
    receiver.stderr.setEncoding('utf8').on('data', (chunk) => (result.second.stderr += chunk));
    opener.stdin.on('error', () => {});
    receiver.stdin.on('error', () => {});
    opener.stdout.pipe(receiver.stdin);
    opener.stdin.end(stdinText);
    const timer = setTimeout(() => {
      opener.kill();
      receiver.kill();
    }, RUN_TIMEOUT_MS);
    const closed = (child, into) =>
      new Promise((done) => {
        child.on('error', () => {
          into.code = null;
          done();
        });
        child.on('close', (code) => {
          into.code = code;
          done();
        });
      });
    Promise.all([closed(opener, result.first), closed(receiver, result.second)]).then(() => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

async function checkRestore() {
  const server = state.servers.new;
  const { decrypt, restore } = restorePipeline(state.backupName);
  say(`info   Zeile: ${restoreShellLine()}`);
  const result = await pipe(server, `${state.identity}\n`, decrypt, restore);
  state.toolOutput.push(result.first.stderr, result.second.stdout, result.second.stderr);
  const findings = [];
  if (result.first.code !== 0) findings.push(`decrypt endete mit ${result.first.code}`);
  if (!result.first.stderr.includes('"event":"decrypt_succeeded"')) {
    findings.push('decrypt meldete kein decrypt_succeeded');
  }
  if (result.second.code !== 0) {
    const summary = summarizeToolError(result.second.stderr);
    findings.push(
      `pg_restore endete mit ${result.second.code}${summary === '' ? '' : `: ${summary}`}`,
    );
  }
  return findings;
}

// Öffnet einmal wirklich und behält dafür den Container (`--name` statt `--rm`): Was Docker von seiner Ausgabe behielt,
// zeigt nur er selbst. Aus dem Abzug kommen nur die Namen der Erweiterungen im Inhaltsverzeichnis heraus, keine Daten.
async function checkOpeningLeavesNoLog() {
  const server = state.servers.new;
  const { decrypt } = restorePipeline(state.backupName);
  const container = `${server.project}-open`;
  const named = decrypt.flatMap((arg) => (arg === '--rm' ? ['--name', container] : [arg]));
  const before = await runningServices(server);
  const result = await pipe(server, `${state.identity}\n`, named, [
    'exec',
    '-T',
    'db',
    'pg_restore',
    '--list',
  ]);
  state.toolOutput.push(result.first.stderr);
  const findings = [];
  if (result.first.code !== 0) findings.push(`decrypt endete mit ${result.first.code}`);
  if (result.second.code !== 0) findings.push(`pg_restore --list endete mit ${result.second.code}`);
  const inspected = await docker(['inspect', container]);
  findings.push(
    ...openServiceFindings(inspected.code === 0 ? JSON.parse(inspected.stdout)[0] : undefined),
  );
  const kept = await docker(['logs', container]);
  if (kept.code === 0 || kept.stdout !== '')
    findings.push('Docker hält eine Ausgabe von decrypt vor');
  await docker(['rm', '-f', container]);
  if ((await runningServices(server)) !== before)
    findings.push('Öffnen startete einen anderen Dienst mit');
  const entries = lines(result.second.stdout)
    .map((line) => / EXTENSION - (\S+)/.exec(line)?.[1])
    .filter((name) => name !== undefined);
  say(
    `info   Erweiterungen im Abzug (CREATE EXTENSION IF NOT EXISTS): ${entries.join(', ') || 'keine'}`,
  );
  return findings;
}

async function runningServices(server) {
  return lines((await compose(server, ['ps', '--services'])).stdout)
    .sort()
    .join(',');
}

async function checkRestoredDatabase() {
  const server = state.servers.new;
  const restored = await snapshot(server);
  const findings = rowCountFindings(state.original.counts, restored.counts);
  findings.push(...digestFindings(state.original.digests, restored.digests));
  findings.push(...schemaObjectFindings(state.original.objects, restored.objects));
  findings.push(
    ...catalogueFindings(
      parseSecurityCatalogue(
        await query(server, SECURITY_CATALOGUE_SQL, 'Prüfung der Zeilen-Sicherheit'),
      ),
    ),
  );
  // Als Laufzeitrolle, wie die Probe des Sicherungs-Containers: SET ROLE im selben Aufruf.
  findings.push(
    ...tenantContextFindings(
      await psql(server, TENANT_CONTEXT_PROBE_SQL, ['-c', 'set role fluvo_app']),
    ),
  );
  if (restored.migrations !== state.original.migrations) findings.push('Migrationsstand weicht ab');
  findings.push(...ownershipFindings(state.original.ownership, restored.ownership));
  const after = await extensions(server);
  say(
    `info   Erweiterungen nach dem Rückspielen: ${after} (Original: ${state.originalExtensions})`,
  );
  if (after !== state.originalExtensions) findings.push('Erweiterungen weichen vom Original ab');
  if (findings.length === 0) {
    const kinds = (kind) =>
      [...restored.objects.keys()].filter((key) => key.startsWith(`${kind}|`)).length;
    say(
      `info   ${restored.counts.size} Tabellen mit gleichen Zeilenzahlen und gleichem Inhalt, ${restored.ownership.length} Einträge zu Besitz und Rechten gleich`,
    );
    say(
      `info   gleich: ${kinds('sequence')} Sequenzen mit Stand, ${kinds('function')} Funktionen, ${kinds('trigger')} Trigger`,
    );
  }
  return findings;
}

// Legt den Eintrag verschlüsselt in den Sicherungsordner, wie `register-fetch` ihn vom zweiten Ort holte, und geht dann
// die Zeilen der Anleitung: Umbau, öffnen, nachholen.
async function checkRegister() {
  const server = state.servers.new;
  const folder = `/backups/${REGISTER_LOCAL_FOLDER}`;
  await must(
    [
      ...[
        'run',
        '--rm',
        '-i',
        '--network',
        'none',
        '-v',
        `${names.volume}:/backups`,
        '--entrypoint',
        'sh',
      ],
      ...[IMAGES.backup, '-c', 'umask 077 && mkdir -p "$1" && age -r "$3" -o "$1/$2"', 'sh'],
      ...[folder, registerObjectName(ERASED), state.recipient],
    ],
    'Ablegen des Register-Eintrags',
    { input: `${entryLine(ERASED)}\n` },
  );
  const migrate = await compose(server, ['run', '--rm', '-T', 'ops', ...MIGRATE], {
    timeoutMs: RUN_TIMEOUT_MS,
  });
  state.toolOutput.push(migrate.stdout, migrate.stderr);
  if (migrate.code !== 0) return [`Umbau nach dem Rückspielen endete mit ${migrate.code}`];

  const result = await pipe(server, `${state.identity}\n`, registerDecryptArgs(), REGISTER_APPLY);
  state.toolOutput.push(result.first.stderr, result.second.stdout, result.second.stderr);
  const findings = [];
  if (result.first.code !== 0) findings.push(`register-decrypt endete mit ${result.first.code}`);
  if (!result.first.stderr.includes('"event":"register_decrypt_succeeded"')) {
    findings.push('register-decrypt meldete kein register_decrypt_succeeded');
  }
  if (result.second.code !== 0) findings.push(`Nachholen endete mit ${result.second.code}`);
  if (
    !result.second.stdout.includes('Nachgeholt: Kundeneinträge 1, Bestellungen 0, Rückruf-Zettel 0')
  ) {
    findings.push('Nachholen meldete nicht genau einen Kundeneintrag');
  }
  const left = lines(
    await query(server, 'select id from customers order by id;', 'Kundeneinträge'),
  );
  if (left.length !== 1 || left[0] === ERASED.target_id) {
    findings.push(
      `${left.length} Kundeneinträge nach dem Nachholen, erwartet nur der nicht genannte`,
    );
  }
  return findings;
}

const databaseLog = async (server) => {
  const result = await composeMust(server, ['logs', '--no-color', 'db'], 'Protokoll der Datenbank');
  return `${result.stdout}${result.stderr}`;
};

// Nur Daten in die schon gefüllte Datenbank: Die erste doppelte Zeile bricht ab. Postgres schriebe sie samt Inhalt in sein
// Protokoll und Docker ins Protokoll des Servers. Gegenprobe zuletzt, ohne die Einstellung der Anleitung: Dann muss der
// Inhalt dort stehen, sonst sähe diese Prüfung nichts.
async function checkFailedRestoreLeavesNoRows() {
  const server = state.servers.new;
  const { decrypt, restore } = restorePipeline(state.backupName);
  const failing = async (args) => {
    const result = await pipe(server, `${state.identity}\n`, decrypt, [...args, '--data-only']);
    return result.second.code;
  };
  const rows = (text) => /\bCOPY \S+, line \d+|Key \(/.test(text);
  const findings = [];
  if ((await failing(restore)) === 0)
    findings.push('Rückspielen in die gefüllte Datenbank scheiterte nicht');
  const log = await databaseLog(server);
  state.toolOutput.push(log);
  if (rows(log)) findings.push('Protokoll der Datenbank enthält den Inhalt einer Zeile');
  const setting = restore.findIndex((arg) => arg.startsWith('PGOPTIONS='));
  await failing(restore.toSpliced(setting - 1, 2));
  if (!rows(await databaseLog(server)))
    findings.push('Gegenprobe ohne Einstellung zeigt nichts: Prüfung ist blind');
  return findings;
}

function checkLeaks() {
  const text = [...state.toolOutput, ...state.output].join('\n');
  return [
    ...leakFindings('Ausgabe', text, secretValues),
    ...leakFindings('Ausgabe', text, SEED_MARKERS),
    ...(/AGE-SECRET-KEY-1/.test(text) ? ['Ausgabe enthält einen privaten age-Schlüssel'] : []),
  ];
}

// --- Ablauf ----------------------------------------------------------------------------------------

async function cleanUp() {
  const steps = cleanupSteps({ projects: state.started, volume: state.volume, tmp: state.tmp });
  for (const step of steps) {
    if (step.kind === 'down') {
      const server = Object.values(state.servers).find((s) => s.project === step.project);
      const down = await compose(server, [
        '--profile',
        'ops',
        'down',
        '--volumes',
        '--remove-orphans',
        '--timeout',
        '10',
      ]).catch(() => undefined);
      // Einmal-Container (`run`), die ein Abbruch stehen ließ, hängen am Projekt-Label.
      const left = await docker([
        'ps',
        '-a',
        '-q',
        '--filter',
        `label=com.docker.compose.project=${step.project}`,
      ]).catch(() => undefined);
      const ids = lines(left?.stdout ?? '');
      if (ids.length > 0) {
        const removed = await docker(['rm', '-f', '-v', ...ids]).catch(() => undefined);
        if (removed?.code !== 0)
          console.error(`Hinweis: Container ${ids.join(', ')} von Hand entfernen.`);
      }
      if (down === undefined || down.code !== 0) {
        console.error(
          `Hinweis: Abräumen des Projekts ${step.project} scheiterte; docker ps -a, docker network ls prüfen.`,
        );
      }
    } else if (step.kind === 'volume') {
      const removed = await docker(['volume', 'rm', '-f', step.name]).catch(() => undefined);
      if (removed === undefined || removed.code !== 0) {
        console.error(
          `Hinweis: Volume ${step.name} ließ sich nicht entfernen; docker volume ls prüfen.`,
        );
      }
    } else {
      try {
        rmSync(step.path, { recursive: true, force: true });
      } catch (error) {
        console.error(
          `Hinweis: Temp-Ordner ließ sich nicht ganz entfernen (${error.code ?? 'unbekannt'}).`,
        );
      }
    }
  }
}

const results = [];
async function step(label, check) {
  say(`…      ${label}`);
  const findings = await check();
  results.push(...findings);
  if (findings.length === 0) say(`ok     ${label}`);
  else sayError(`FEHLER ${label}:\n  ${findings.join('\n  ')}`);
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
  state.tmp = mkdtempSync(join(tmpdir(), 'fluvo-restore-check-'));
  await buildImages();
  const { identity, recipient } = await keyPair();
  state.identity = identity;
  state.recipient = recipient;
  await createSpoolVolume();
  await setUpServer('old', recipient);
  await setUpServer('new', recipient);
  // Jeder Schritt baut auf dem vorigen auf; nach einem Befund ist der Rest nicht mehr aussagekräftig.
  const steps = [
    [
      'alter Server: Umbau, Testdaten in zwei Restaurants, backup once (local-only)',
      checkOldServer,
    ],
    ['neuer Server: leere Datenbank aus den Einrichtungs-Skripten', checkEmptyServer],
    ['Dienst des Zeitplans lehnt das Öffnen ab', checkSchedulerRefusesOpening],
    ['Öffnen ohne Protokoll, ohne Netz, ohne anderen Dienst', checkOpeningLeavesNoLog],
    ['decrypt | pg_restore in die leere Datenbank', checkRestore],
    [
      'Kopie: Zeilen, Inhalt, Sequenzen, Funktionen, Trigger, Zeilen-Sicherheit, Rechte, Restaurant-Kontext, Migrationen, Besitz',
      checkRestoredDatabase,
    ],
    ['Löschregister: öffnen und nachholen', checkRegister],
    [
      'gescheitertes Rückspielen hinterlässt keine Zeile im Protokoll der Datenbank',
      checkFailedRestoreLeavesNoRows,
    ],
  ];
  for (const [label, check] of steps) {
    if (!(await step(label, check))) break;
  }
  await step('Ausgabe ohne Schlüssel, Passwörter und Testdaten', async () => checkLeaks());
  if (results.length === 0) {
    say('\ncheck:restore bestanden.');
    exitCode = 0;
  } else {
    sayError(`\ncheck:restore: ${results.length} Befund(e).`);
  }
} catch (error) {
  sayError(`\ncheck:restore abgebrochen: ${error instanceof Error ? error.message : 'unbekannt'}`);
} finally {
  if (!stopping) await cleanUp();
}
process.exit(exitCode);
