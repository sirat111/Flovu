// `pnpm demo:backup` — Vorführung der automatischen Sicherung (ADR 0062) nur mit Wegwerf-Containern.
// Baut das Image `backup`, startet eine Quell-Datenbank mit Test-Restaurant, eine Wegwerf-Probe und
// eine Attrappe für Speicher und Wächter, und zeigt in fünf Schritten:
//   1  `once` sichert, prüft in der Probe und legt am zweiten Ort ab
//   2  die Datei ist verschlüsselt
//   3  mit dem Test-Schlüssel geöffnet ist sie ein gültiger Abzug
//   4  lehnt der Speicher ab, zählt der Lauf nicht und meldet „gescheitert“
//   5  die Rolle fluvo_backup kann lesen, aber nicht schreiben
// Danach wird alles abgeräumt, auch nach einem Fehler. Sirats Entwicklungs-Datenbank und die
// Pilot-Kopie fasst das Skript nie an: Alle Namen sind fest und tragen `fluvo-demo-backup`.
// Zugangsdaten entstehen je Lauf zufällig und gehen nur über die Umgebung an Docker.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedPostgisImage } from '../throwaway-db/throwaway-db.mjs';
import { readFileSync } from 'node:fs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const root = fileURLToPath(new URL('../..', import.meta.url));
const image = 'fluvo-backup:demo';
const net = 'fluvo-demo-backup-net';
const files = 'fluvo-demo-backup-files';
const certs = 'fluvo-demo-backup-certs';
const source = 'fluvo-demo-backup-source';
const probe = 'fluvo-demo-backup-probe';
const fake = 'fluvo-demo-backup-fake';
const runner = 'fluvo-demo-backup-run';
const database = 'fluvo_demo';
const tenantName = 'Test-Pizzeria (erfunden)';
const sourcePort = '55872';

const secret = () => randomBytes(16).toString('hex');
// Quelle und Probe teilen sich das Wegwerf-Superuser-Passwort; der Sicherungs-Container kennt es nur
// für die Probe, an der Quelle meldet er sich als fluvo_backup an.
const pw = { su: secret(), app: secret(), mig: secret(), bak: secret(), op: secret() };
const env = {
  ...process.env,
  POSTGRES_PASSWORD: pw.su,
  FLOVU_DB_NAME: database,
  FLOVU_APP_USER: 'fluvo_app',
  FLOVU_APP_PASSWORD: pw.app,
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_MIGRATOR_PASSWORD: pw.mig,
  FLOVU_BACKUP_PASSWORD: pw.bak,
  FLOVU_BACKUP_DB_PASSWORD: pw.bak,
  FLOVU_BACKUP_PROBE_PASSWORD: pw.su,
  // Betreiber-Rolle (ADR 0069 A) der Quelle; die Probe legt sie ohne Anmeldung und ohne Passwort an.
  FLOVU_OPERATOR_PASSWORD: pw.op,
  // Für psql als fluvo_backup in Schritt 5; geht per `-e PGPASSWORD` in den Container.
  PGPASSWORD: pw.bak,
};
const secrets = Object.values(pw);
const redact = (text) => secrets.reduce((out, s) => out.split(s).join('•••'), text);

const say = (text = '') => process.stdout.write(`${text}\n`);
const step = (title) => say(`\n=== ${title} ===`);

function docker(args, { quiet = false, input } = {}) {
  const result = spawnSync('docker', args, {
    env,
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const out = redact(`${result.stdout ?? ''}${result.stderr ?? ''}`);
  if (!quiet && out.trim() !== '') say(out.trimEnd());
  return { code: result.status ?? 1, out };
}

function must(args, what) {
  const result = docker(args, { quiet: true });
  if (result.code !== 0) {
    say(result.out.trimEnd());
    throw new Error(`${what} ist fehlgeschlagen.`);
  }
  return result.out;
}

function cleanUp() {
  for (const name of [runner, fake, source, probe])
    docker(['rm', '--force', name], { quiet: true });
  for (const name of [files, certs]) docker(['volume', 'rm', name], { quiet: true });
  docker(['network', 'rm', net], { quiet: true });
}

function waitForDatabase(name) {
  for (let i = 0; i < 120; i += 1) {
    const logs = docker(['logs', name], { quiet: true }).out;
    const ready = docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], {
      quiet: true,
    });
    if (logs.includes('PostgreSQL init process complete') && ready.code === 0) return;
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']);
  }
  throw new Error(`Datenbank ${name} wurde nicht bereit.`);
}

function startDatabase(name, scripts, extraNames, extra) {
  const mounts = scripts.flatMap((script) => [
    '--mount',
    `type=bind,source=${join(root, 'docker', 'postgres', 'init', script)},target=/docker-entrypoint-initdb.d/${script},readonly`,
  ]);
  const names = [
    'POSTGRES_PASSWORD',
    'FLOVU_DB_NAME',
    'FLOVU_APP_USER',
    'FLOVU_APP_PASSWORD',
    'FLOVU_MIGRATOR_USER',
    'FLOVU_MIGRATOR_PASSWORD',
    'FLOVU_BACKUP_PASSWORD',
    ...extraNames,
  ].flatMap((n) => ['-e', n]);
  must(
    [
      'run',
      '-d',
      '--name',
      name,
      '--network',
      net,
      '--tmpfs',
      '/var/lib/postgresql/data:rw',
      ...names,
      ...mounts,
      ...extra,
      postgisImage(),
    ],
    `Start von ${name}`,
  );
}

function postgisImage() {
  const pinned = pinnedPostgisImage(readFileSync(join(root, 'docker-compose.yml'), 'utf8'));
  if (!pinned.ok) throw new Error(pinned.reason);
  return pinned.image;
}

function startFake(rejectUploads) {
  docker(['rm', '--force', fake], { quiet: true });
  must(
    [
      'run',
      '-d',
      '--name',
      fake,
      '--network',
      net,
      '--user',
      'root',
      '-v',
      `${certs}:/certs`,
      '--mount',
      `type=bind,source=${join(root, 'tools', 'backup-demo')},target=/demo,readonly`,
      '-e',
      `FAKE_REJECT_UPLOADS=${rejectUploads ? '1' : '0'}`,
      '--entrypoint',
      'sh',
      image,
      '-c',
      `openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=${fake} -addext subjectAltName=DNS:${fake} -keyout /certs/key.pem -out /certs/cert.pem 2>/dev/null && chmod 644 /certs/cert.pem && chmod 600 /certs/key.pem && exec node /demo/fake-server.mjs`,
    ],
    'Start der Attrappe',
  );
  for (let i = 0; i < 60; i += 1) {
    if (docker(['logs', fake], { quiet: true }).out.includes('Attrappe bereit')) return;
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 500)']);
  }
  throw new Error('Die Attrappe wurde nicht bereit.');
}

function runOnce(recipient) {
  const settings = {
    FLOVU_BACKUP_DB_HOST: source,
    FLOVU_BACKUP_DB_NAME: database,
    FLOVU_BACKUP_PROBE_HOST: probe,
    FLOVU_BACKUP_AGE_RECIPIENT: recipient,
    FLOVU_BACKUP_STORAGE: 's3',
    FLOVU_BACKUP_S3_ENDPOINT: `https://${fake}:8443`,
    FLOVU_BACKUP_S3_REGION: 'eu-demo-1',
    FLOVU_BACKUP_S3_BUCKET: 'fluvo-demo',
    FLOVU_BACKUP_S3_PATH_STYLE: 'true',
    FLOVU_BACKUP_S3_ACCESS_KEY_ID: 'demo-only',
    FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: 'demo-only',
    FLOVU_BACKUP_HEARTBEAT_URL: `https://${fake}:8443/hb/ok`,
    FLOVU_BACKUP_HEARTBEAT_FAIL_URL: `https://${fake}:8443/hb/fail`,
    // Die Attrappe hat ein eigenes Zertifikat; nur dieser Lauf vertraut ihm.
    NODE_EXTRA_CA_CERTS: '/certs/cert.pem',
  };
  const args = Object.entries(settings).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  return docker([
    'run',
    '--rm',
    '--name',
    runner,
    '--network',
    net,
    '-v',
    `${files}:/backups`,
    '-v',
    `${certs}:/certs:ro`,
    '-e',
    'FLOVU_BACKUP_DB_PASSWORD',
    '-e',
    'FLOVU_BACKUP_PROBE_PASSWORD',
    ...args,
    image,
    'once',
  ]);
}

const inBackups = (script, extraMounts = []) =>
  docker(
    [
      'run',
      '--rm',
      '-v',
      `${files}:/backups:ro`,
      ...extraMounts,
      '--entrypoint',
      'sh',
      image,
      '-c',
      script,
    ],
    {
      quiet: true,
    },
  ).out.trim();

function prepare(keyDir) {
  step('Vorbereitung (Wegwerf-Container, dauert beim ersten Mal einige Minuten)');
  cleanUp();
  must(['build', '-q', '--target', 'backup', '-t', image, root], 'Bau des Sicherungs-Images');
  must(['network', 'create', net], 'Anlegen des Netzes');
  must(['volume', 'create', files], 'Anlegen des Sicherungsordners');
  must(['volume', 'create', certs], 'Anlegen des Zertifikat-Ordners');
  // Migration 0055 vergibt der Betreiber-Rolle Rechte und Policies (ADR 0069 A): Ohne sie scheitern das
  // Migrieren der Quelle und das Einspielen des Abzugs in der Probe. In der Probe meldet sich niemand als
  // fluvo_operator an; dort entsteht sie wie auf dem Server ohne Anmeldung (FLOVU_OPERATOR_LOGIN=off).
  startDatabase(
    source,
    ['20-fluvo-roles.sh', '30-fluvo-backup-role.sh', '40-fluvo-operator-role.sh'],
    ['FLOVU_OPERATOR_PASSWORD'],
    ['--publish', `127.0.0.1:${sourcePort}:5432`],
  );
  startDatabase(
    probe,
    ['20-fluvo-roles.sh', '40-fluvo-operator-role.sh'],
    [],
    ['-e', 'FLOVU_OPERATOR_LOGIN=off'],
  );
  waitForDatabase(source);
  waitForDatabase(probe);
  const migrate = spawnSync(
    process.execPath,
    [join(root, 'node_modules', 'drizzle-kit', 'bin.cjs'), 'migrate'],
    {
      cwd: join(root, 'packages', 'db'),
      env: { ...env, PGHOST: '127.0.0.1', PGPORT: sourcePort, PGDATABASE: database },
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  if (migrate.status !== 0) {
    say(redact(`${migrate.stdout ?? ''}${migrate.stderr ?? ''}`).trimEnd());
    throw new Error('Migrationen der Quell-Datenbank sind fehlgeschlagen.');
  }
  must(
    [
      'exec',
      source,
      'psql',
      '-U',
      'postgres',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-q',
      '-c',
      `insert into tenants (id, name, timezone) values ('00000000-0000-4000-8000-0000000000d1', '${tenantName}', 'Europe/Berlin')`,
    ],
    'Anlegen des Test-Restaurants',
  );
  const keys = must(
    ['run', '--rm', '--entrypoint', 'age-keygen', image],
    'Erzeugen des Test-Schlüssels',
  );
  const recipient = /age1[0-9a-z]+/.exec(keys)?.[0];
  const identity = keys.split(/\r?\n/).find((line) => line.startsWith('AGE-SECRET-KEY-'));
  if (recipient === undefined || identity === undefined)
    throw new Error('Kein Test-Schlüssel erhalten.');
  writeFileSync(join(keyDir, 'key.txt'), `${identity}\n`, { mode: 0o600 });
  startFake(false);
  say(
    `Bereit: Quell-Datenbank mit „${tenantName}“, Wegwerf-Probe, Attrappe für Speicher und Wächter.`,
  );
  return recipient;
}

function showFake() {
  const lines = docker(['logs', fake], { quiet: true }).out.split(/\r?\n/);
  for (const line of lines) if (/^(Speicher|Wächter):/.test(line)) say(`  ${line}`);
}

function demo(keyDir) {
  const recipient = prepare(keyDir);

  step('1 · Sicherung läuft durch (once)');
  const first = runOnce(recipient);
  say(
    `Ergebnis: ${first.code === 0 ? 'Erfolg (Exit-Code 0)' : `FEHLER (Exit-Code ${first.code})`}`,
  );
  showFake();
  const name = inBackups('ls /backups');
  say(`Im Sicherungsordner: ${name}`);

  step('2 · Die Datei ist verschlüsselt');
  say(`Erste Zeile der Datei: ${inBackups(`head -n 1 /backups/${name}`)}`);
  say(
    `Kommt „${tenantName}“ im Klartext vor? ${inBackups(`grep -c "Test-Pizzeria" /backups/${name} || true`) === '0' ? 'nein' : 'JA — FEHLER'}`,
  );

  step('3 · Mit dem Test-Schlüssel geöffnet ist es ein gültiger Abzug');
  const key = ['-v', `${keyDir}:/key:ro`];
  say(
    `Tabellen mit Daten im Abzug: ${inBackups(`age -d -i /key/key.txt /backups/${name} | pg_restore --list | grep -c "TABLE DATA"`, key)}`,
  );
  say(
    `Test-Restaurant im geöffneten Abzug gefunden: ${inBackups(`age -d -i /key/key.txt /backups/${name} | pg_restore --data-only -t tenants -f - | grep -c "Test-Pizzeria"`, key) === '1' ? 'ja' : 'NEIN — FEHLER'}`,
  );

  step('4 · Speicher lehnt ab: Lauf zählt nicht und meldet „gescheitert“');
  startFake(true);
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1100)']);
  const second = runOnce(recipient);
  say(
    `Ergebnis: ${second.code === 0 ? 'Erfolg — FEHLER, hätte scheitern müssen' : `gescheitert wie erwartet (Exit-Code ${second.code})`}`,
  );
  showFake();
  say(`Im Sicherungsordner weiterhin nur: ${inBackups('ls /backups').split(/\s+/).join(', ')}`);

  step('5 · Die Rolle fluvo_backup liest alles, schreibt nichts');
  // Jeder Befehl mit eigenem -c läuft in eigener Transaktion.
  const asBackup = (...sql) =>
    docker(
      [
        'exec',
        '-e',
        'PGPASSWORD',
        source,
        'psql',
        '-h',
        '127.0.0.1',
        '-U',
        'fluvo_backup',
        '-d',
        database,
        '-At',
        ...sql.flatMap((s) => ['-c', s]),
      ],
      { quiet: true },
    );
  say(
    `Lesen über alle Restaurants (ohne Restaurant-Kontext): ${asBackup('select count(*) from tenants').out.trim()} Restaurant(s)`,
  );
  const insert = `insert into tenants (id, name, timezone) values ('00000000-0000-4000-8000-0000000000d2', 'Fremd', 'Europe/Berlin')`;
  say(`Schreiben: ${asBackup(insert).out.trim()}`);
  // Auch wenn die Rolle das Nur-Lesen für ihre Sitzung abschaltet, fehlt ihr jedes Schreibrecht.
  const unlocked = asBackup('set default_transaction_read_only = off', insert)
    .out.split(/\r?\n/)
    .filter((line) => line.startsWith('ERROR'))
    .join(' ');
  say(`Schreiben mit abgeschaltetem Nur-Lesen: ${unlocked}`);
}

const keyDir = mkdtempSync(join(tmpdir(), 'fluvo-demo-backup-'));
try {
  demo(keyDir);
  say('\nVorführung beendet.');
} catch (error) {
  say(`\nAbbruch: ${error?.message ?? 'unerwarteter Fehler'}`);
  process.exitCode = 1;
} finally {
  step('Aufräumen');
  cleanUp();
  docker(['rmi', image], { quiet: true });
  rmSync(keyDir, { recursive: true, force: true });
  say('Container, Netz, Ordner, Image und Test-Schlüssel entfernt.');
}
