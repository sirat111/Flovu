// Sichern und Zurückspielen der Pilot-Datenbank — die reinen Teile (Namen, Pfade, Befehle, SQL,
// Auswertung). Die Abläufe stehen in workflow.mjs, der Prozessstart in run.mjs.
//
// Alle Docker-Aufrufe sind Argument-Listen für `spawn` ohne Shell: kein zusammengesetzter Befehl, kein
// Quoting-Problem, und die Binärdaten von pg_dump laufen unverändert durch (eine PowerShell-Umleitung
// würde sie beschädigen). Werte für SQL gehen als psql-Variablen hinein, nie in den SQL-Text.
// Passwörter kommen in keinem Befehl vor: Im Container verbinden sich die Werkzeuge über den lokalen
// Socket.
import { readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';

export class Abort extends Error {}

// Einfache, kleingeschriebene Postgres-Namen: passen ohne Quoting in Dateinamen und SQL und können
// keinen Pfad- oder Befehlsteil einschmuggeln. 63 Zeichen ist die Postgres-Grenze.
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;
const VARIABLE_NAME = /^[a-z_]+$/;
const PILOT = 'pilot';
export const RESTORE_PREFIX = 'fluvo_pilot_restore_';

function assertIdentifier(value, label) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw new Abort(`Abbruch: ${label} ist kein einfacher Datenbank-Name (nur a–z, 0–9, _).`);
  }
}

const sqlFile = (name) => readFileSync(new URL(`./sql/${name}`, import.meta.url), 'utf8');
// Die Prüfungen nach dem Zurückspielen teilt sich das Werkzeug mit dem Sicherungs-Container (ADR 0062).
const checkFile = (name) =>
  readFileSync(new URL(`../../apps/backup/src/database/sql/${name}`, import.meta.url), 'utf8');

export const CREATE_RESTORE_DATABASE_SQL = sqlFile('create-restore-database.sql');
export const GRANT_RESTORE_DATABASE_SQL = sqlFile('grant-restore-database.sql');
export const DROP_RESTORE_DATABASE_SQL = sqlFile('drop-restore-database.sql');
export const LIST_DATABASES_SQL = sqlFile('list-databases.sql');
export const SECURITY_CATALOGUE_SQL = checkFile('security-catalogue.sql');
export const TENANT_CONTEXT_PROBE_SQL = checkFile('tenant-context-probe.sql');
export const OWNERSHIP_SQL = checkFile('ownership.sql');
export const MIGRATION_STATE_SQL = checkFile('migration-state.sql');

// Sichern und Zurückspielen nur in einer Pilot-Kopie: echte Pilot-Daten gehören nie in die
// Entwicklungs-DB, und eine Pilot-DB ohne eigenes Docker-Projekt teilte sich das Volume mit der
// Entwicklung (dort löscht `db:reset` alles).
export function checkPilotEnvironment(env) {
  const database = env.PGDATABASE ?? '';
  const project = env.COMPOSE_PROJECT_NAME ?? '';
  if (!database.toLowerCase().includes(PILOT) || !project.toLowerCase().includes(PILOT)) {
    return {
      ok: false,
      reason: `Abbruch: Sichern und Zurückspielen nur in der Pilot-Kopie — PGDATABASE und COMPOSE_PROJECT_NAME müssen beide "${PILOT}" enthalten.`,
    };
  }
  return { ok: true };
}

const pad = (n) => String(n).padStart(2, '0');

function utcParts(now) {
  return {
    date: `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`,
    time: `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`,
  };
}

export function backupFileName(database, now) {
  assertIdentifier(database, 'PGDATABASE');
  const { date, time } = utcParts(now);
  return `${database}-${date}T${time}Z.dump`;
}

const backupNamePattern = (database) => new RegExp(`^${database}-\\d{8}T\\d{6}Z\\.dump$`);

// Bei gleichem Präfix sortiert der UTC-Zeitstempel im Namen als Text richtig; ein Name „nach jetzt“
// trägt einen Zeitstempel in der Zukunft — so eine Datei hat dieses Werkzeug nicht geschrieben.
const isFromThePast = (name, database, now) => name <= backupFileName(database, now);

// Nur fertige Sicherungen genau dieser Datenbank (nie `….dump.partial`), keine aus der Zukunft.
export function newestBackupName(names, database, now) {
  assertIdentifier(database, 'PGDATABASE');
  const pattern = backupNamePattern(database);
  return names
    .filter((name) => pattern.test(name) && isFromThePast(name, database, now))
    .sort()
    .at(-1);
}

// Zurückgespielt wird nur eine Sicherung aus FLOVU_BACKUP_DIR mit dem Namen, den `backup` vergibt —
// keine beliebige Datei von anderswo und keine Verknüpfung, denn pg_restore läuft als Superuser.
// `entries`: Inhalt des Ordners als { name, kind } mit kind 'file', 'symlink' oder 'other' (ohne
// Verknüpfungen aufzulösen).
export function resolveRestoreFile(argument, { database, entries, now }) {
  assertIdentifier(database, 'PGDATABASE');
  const files = entries.filter((entry) => entry.kind === 'file').map((entry) => entry.name);
  if (argument === undefined) {
    const newest = newestBackupName(files, database, now);
    return newest === undefined
      ? { ok: false, reason: `Abbruch: In FLOVU_BACKUP_DIR liegt keine Sicherung von ${database}.` }
      : { ok: true, name: newest };
  }
  if (
    !backupNamePattern(database).test(argument) ||
    !files.includes(argument) ||
    !isFromThePast(argument, database, now)
  ) {
    return {
      ok: false,
      reason: `Abbruch: Nur der Dateiname einer Sicherung von ${database} aus FLOVU_BACKUP_DIR ist erlaubt (z. B. ${database}-20261111T143005Z.dump, keine Verknüpfung, kein Zeitstempel in der Zukunft).`,
    };
  }
  return { ok: true, name: argument };
}

export function restoreTargetName(now) {
  const { date, time } = utcParts(now);
  return `${RESTORE_PREFIX}${date}_${time}`;
}

function assertRestoreTarget(target) {
  assertIdentifier(target, 'Ziel-Datenbank');
  if (!target.startsWith(RESTORE_PREFIX)) {
    throw new Abort(
      `Abbruch: Verworfen werden nur Datenbanken, deren Name mit ${RESTORE_PREFIX} beginnt.`,
    );
  }
}

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

// Windows unterscheidet bei Pfaden nicht zwischen Groß- und Kleinschreibung: `C:\Users\…\fluvo` und
// `c:\users\…\FLUVO` sind derselbe Ordner.
export function isInside(child, parent, platform) {
  const api = pathApi(platform);
  const normalize = (p) => (platform === 'win32' ? api.resolve(p).toLowerCase() : api.resolve(p));
  const relative = api.relative(normalize(parent), normalize(child));
  if (relative === '') return true;
  if (api.isAbsolute(relative)) return false;
  return relative !== '..' && !relative.startsWith(`..${api.sep}`);
}

// Gerätepfade (`\\?\`, `\\.\`) umgehen die normale Pfadprüfung, Netzfreigaben liegen auf einem
// fremden Rechner: beides ist kein Ort für eine Sicherung.
function isDeviceOrNetworkPath(dir) {
  return /^[\\/]{2}/.test(dir);
}

function isFullyQualified(dir, platform) {
  const api = pathApi(platform);
  if (!api.isAbsolute(dir)) return false;
  // `\Sicherung` gilt unter Windows als absolut, hängt aber am aktuellen Laufwerk.
  return platform !== 'win32' || /^[a-zA-Z]:[\\/]/.test(dir);
}

function parentsOf(dir, platform) {
  const api = pathApi(platform);
  const chain = [];
  let current = dir;
  for (;;) {
    chain.push(current);
    const parent = api.dirname(current);
    if (parent === current) return chain;
    current = parent;
  }
}

// `kind(path)` liefert 'directory', 'file' oder 'missing'; `realpath` löst Verknüpfungen auf;
// `hasGitAt(dir)` sagt, ob dort `.git` liegt; `cloudRoots` sind Ordner, die ein Cloud-Dienst abgleicht.
// `systemDrive` (z. B. `C:`): Unter Windows 11 Home lässt sich nur das Systemlaufwerk verschlüsseln;
// Sicherungen echter Daten gehören deshalb dorthin.
export function checkBackupDir(
  dir,
  { repoRoot, platform, kind, realpath, hasGitAt, cloudRoots, systemDrive },
) {
  if (typeof dir !== 'string' || dir.trim() === '') {
    return { ok: false, reason: 'Abbruch: FLOVU_BACKUP_DIR ist nicht gesetzt.' };
  }
  if (isDeviceOrNetworkPath(dir)) {
    return {
      ok: false,
      reason: 'Abbruch: FLOVU_BACKUP_DIR darf kein Geräte- oder Netzwerkpfad sein.',
    };
  }
  if (!isFullyQualified(dir, platform)) {
    return {
      ok: false,
      reason:
        'Abbruch: FLOVU_BACKUP_DIR muss ein vollständiger Pfad mit Laufwerk sein (z. B. C:\\Users\\<name>\\fluvo-sicherung).',
    };
  }
  const found = kind(dir);
  if (found !== 'directory') {
    return {
      ok: false,
      reason: `Abbruch: FLOVU_BACKUP_DIR ${found === 'missing' ? 'existiert nicht' : 'ist kein Ordner'} — Ordner zuerst anlegen.`,
    };
  }
  // Geschrieben und gelesen wird im echten Pfad, der hier geprüft wird. Lässt er sich nicht
  // bestimmen, gibt es keinen Rückfall auf den angegebenen Pfad.
  let real;
  try {
    real = realpath(dir);
  } catch {
    return {
      ok: false,
      reason: 'Abbruch: Der echte Pfad von FLOVU_BACKUP_DIR lässt sich nicht bestimmen.',
    };
  }
  if (isDeviceOrNetworkPath(real)) {
    return {
      ok: false,
      reason: 'Abbruch: FLOVU_BACKUP_DIR zeigt auf einen Geräte- oder Netzwerkpfad.',
    };
  }
  if (platform === 'win32') {
    const onSystemDrive =
      typeof systemDrive === 'string' &&
      /^[a-zA-Z]:$/.test(systemDrive) &&
      real.slice(0, 2).toLowerCase() === systemDrive.toLowerCase();
    if (!onSystemDrive) {
      return {
        ok: false,
        reason:
          'Abbruch: FLOVU_BACKUP_DIR liegt nicht auf dem Systemlaufwerk — nur das lässt sich unter Windows 11 Home verschlüsseln.',
      };
    }
  }
  // Vom echten Pfad aus alle Elternordner hoch: Sicherungen gehören in kein Git-Repo — weder in diese
  // Kopie noch in die Entwicklungs-Kopie daneben.
  if (isInside(real, repoRoot, platform) || parentsOf(real, platform).some((p) => hasGitAt(p))) {
    return {
      ok: false,
      reason:
        'Abbruch: FLOVU_BACKUP_DIR liegt in einem Git-Repo — Sicherungen gehören nie ins Repo.',
    };
  }
  if (cloudRoots.some((rootDir) => isInside(real, rootDir, platform))) {
    return {
      ok: false,
      reason:
        'Abbruch: FLOVU_BACKUP_DIR liegt in einem von OneDrive abgeglichenen Ordner — die Sicherung ginge an einen weiteren Dienst.',
    };
  }
  return { ok: true, dir: real };
}

// Neue Datei, exklusiv (EEXIST, wenn es sie gibt) und nur für das eigene Konto lesbar. Unter Windows
// wirkt der Modus nicht — dort schützen die Ordnerrechte (docs/entwicklung.md §9).
export function createBackupFile(filePath, openFile = open) {
  return openFile(filePath, 'wx', 0o600);
}

const exec = (...args) => ({ command: 'docker', args: ['compose', 'exec', '-T', 'db', ...args] });

// Als Superuser im Container: fluvo_migrator scheitert an FORCE ROW LEVEL SECURITY (pg_dump bricht ab,
// statt still nur die eigenen Zeilen zu sichern).
export function pgDumpCommand(database) {
  assertIdentifier(database, 'PGDATABASE');
  return exec('pg_dump', '-U', 'postgres', '-Fc', '-d', database);
}

// Liest das Inhaltsverzeichnis einer Sicherung von stdin.
export function pgRestoreListCommand() {
  return exec('pg_restore', '--list');
}

// Liest die ganze Sicherung von stdin und verwirft das Ergebnis: scheitert, wenn ein Datenblock fehlt
// oder beschädigt ist — das Inhaltsverzeichnis allein beweist das nicht.
export function pgRestoreReadAllCommand() {
  return exec('pg_restore', '-f', '/dev/null');
}

// Spielt eine Sicherung von stdin ein; ein einziger Fehler bricht alles ab (eine Transaktion).
export function pgRestoreCommand(target) {
  assertIdentifier(target, 'Ziel-Datenbank');
  return exec(
    'pg_restore',
    '-U',
    'postgres',
    '--exit-on-error',
    '--single-transaction',
    '-d',
    target,
  );
}

// SQL kommt über stdin; `-tA` liefert nackte Werte zum Auswerten.
export function psqlCommand({ user, database, variables = {} }) {
  assertIdentifier(user, 'Rolle');
  assertIdentifier(database, 'Datenbank');
  const vars = Object.entries(variables).flatMap(([name, value]) => {
    if (!VARIABLE_NAME.test(name)) throw new Abort('Abbruch: ungültiger Variablenname.');
    assertIdentifier(value, name);
    return ['-v', `${name}=${value}`];
  });
  return exec(
    'psql',
    '-X',
    '-q',
    '-t',
    '-A',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    user,
    '-d',
    database,
    ...vars,
  );
}

export function dropRestoreDatabaseCommand(target) {
  assertRestoreTarget(target);
  return psqlCommand({ user: 'postgres', database: 'postgres', variables: { target } });
}

export function manualDropInstruction(target) {
  assertRestoreTarget(target);
  return `docker compose exec db psql -U postgres -d postgres -c "DROP DATABASE ${target} WITH (FORCE);"`;
}

const COUNT = /^\d+$/;
const FLAG = /^[tf]$/;

function count(value) {
  const n = Number(value);
  if (!COUNT.test(value) || !Number.isInteger(n))
    throw new Abort('Abbruch: unerwartete Ausgabe der Prüfung.');
  return n;
}

// Eine Zeile aus security-catalogue.sql (psql -tA, Trenner |). Alles andere ist ein Fehler, kein
// stiller Erfolg.
export function parseSecurityCatalogue(stdout) {
  const lines = stdout.split(/\r?\n/).filter((line) => line !== '');
  const fields = lines.length === 1 ? lines[0].split('|') : [];
  if (fields.length !== 10) throw new Abort('Abbruch: unerwartete Ausgabe der Prüfung.');
  const [
    unsealed,
    total,
    privileged,
    superuserOwned,
    appOwned,
    orderEventsPrivileges,
    orderEventsColumnPrivileges,
    tenantsPrivileges,
    tenantsColumnPrivileges,
    names,
  ] = fields;
  if (!FLAG.test(privileged)) throw new Abort('Abbruch: unerwartete Ausgabe der Prüfung.');
  return {
    unsealed: count(unsealed),
    total: count(total),
    privileged: privileged === 't',
    superuserOwned: count(superuserOwned),
    appOwned: count(appOwned),
    orderEventsPrivileges,
    orderEventsColumnPrivileges,
    tenantsPrivileges,
    tenantsColumnPrivileges,
    unsealedNames: names === '' ? [] : names.split(','),
  };
}

export const ORDER_EVENTS_PRIVILEGES = 'INSERT,SELECT';
// Soll-Stand aus den Migrationen: lesen (0000), nur die Abholzeit (0024), Adresse und Telefon (0036) sowie
// die beiden Löschfristen (0049), die Ortsvorwahl (0061), die zweite Nummer (0069) und die
// Grenzen für große Bestellungen (0078) und für Website-Bestellungen (0081) setzen. Ein Restaurant anlegen darf nur der Eigentümer.
export const TENANTS_PRIVILEGES = 'SELECT';
export const TENANTS_COLUMN_PRIVILEGES =
  'area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE';

// Fehlertexte der Werkzeuge können Datenwerte enthalten (DETAIL: Key (…)=(…), CONTEXT: COPY …, Zeile).
// Ausgegeben wird nur die erste Fehlerzeile, Werte in Anführungszeichen ersetzt.
export function summarizeToolError(stderr) {
  const line = stderr
    .split(/\r?\n/)
    .find(
      (l) =>
        /\b(error|fatal|panic)\b/i.test(l) && !/^\s*(DETAIL|CONTEXT|HINT|LINE \d+|QUERY):/.test(l),
    );
  if (line === undefined) return '';
  // Ab dem ersten Anführungszeichen ist alles abgeschnitten: ein Wert mit eigenem Anführungszeichen
  // ließe sich sonst durch eine Ersetzung „zwischen den Zeichen“ schmuggeln.
  const quote = line.search(/["']/);
  const kept = quote === -1 ? line : `${line.slice(0, quote)}…`;
  return kept.replace(/\([^)]*\)=\([^)]*\)/g, '(…)=(…)').slice(0, 300);
}
