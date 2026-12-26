// Reine Bausteine von stack.mjs (`pnpm check:restore`): Namen der Wegwerf-Server, Override-Datei, die
// Zeile zum Rückspielen, Auswertung der Prüfungen und die Reihenfolge des Aufräumens. Kein Docker, kein
// Dateisystem. Befunde nennen Tabellen, Rollen und Objekte — nie Werte aus den Daten, nie Geheimnisse.
import { isBackupFileName } from '../../apps/backup/src/names.ts';
import {
  ORDER_EVENTS_PRIVILEGES,
  TENANTS_COLUMN_PRIVILEGES,
  TENANTS_PRIVILEGES,
} from '../pilot-db/pilot-db.mjs';
import { ephemeralOverride, overrideYaml } from '../server-check/stack-plan.mjs';

const PREFIX = 'fluvo-restore-check-';
const SUFFIX = /^[a-z0-9]{4,16}$/;
const OWN_PROJECT = /^fluvo-restore-check-[a-z0-9]{4,16}-(?:old|new)$/;
const OWN_VOLUME = /^fluvo-restore-check-[a-z0-9]{4,16}-spool$/;
// Datenbank und Superuser des Servers (deploy/server/compose.yml, docker/postgres/init).
const DATABASE = 'fluvo';
const SUPERUSER = 'postgres';
// Ohne diese Zeilen im Original bewiese der Vergleich nichts: zwei Restaurants samt Protokoll, dazu je ein Eintrag im
// Verzeichnis, in den Rechnungsdaten und im Vertrag des Betreibers (ADR 0069, Nachträge 2026-12-16 und 2026-12-22) und
// zwei Kundeneinträge. Tabelle → Mindestzahl.
const SEEDED = [
  ['public.tenants', 2],
  ['public.order_events', 2],
  ['public.tenant_directory', 1],
  ['public.operator_billing_details', 1],
  ['public.operator_contract_versions', 1],
  ['public.customers', 2],
];
// Privater age-Schlüssel wie in apps/backup/src/decrypt.ts; zum Schwärzen jede ähnliche Zeichenfolge.
const SECRET_KEY_LINE = /^AGE-SECRET-KEY-1[02-9AC-HJ-NP-Z]{58}$/;
const ANY_SECRET_KEY = /AGE-SECRET-KEY-1[0-9A-Z]{58}/g;

/** Projektnamen für den alten und den neuen Wegwerf-Server und das geteilte Sicherungs-Volume. */
export function projectNames(suffix) {
  if (typeof suffix !== 'string' || !SUFFIX.test(suffix)) throw new Error('ungültiger Zufallsteil');
  return {
    old: `${PREFIX}${suffix}-old`,
    new: `${PREFIX}${suffix}-new`,
    volume: `${PREFIX}${suffix}-spool`,
  };
}

/** Nur Projekte dieses Werkzeugs: `fluvo` ist der Name des Servers und der Entwicklungs-Datenbank. */
export function assertOwnProject(name) {
  if (typeof name !== 'string' || !OWN_PROJECT.test(name)) {
    throw new Error('kein Projekt dieses Werkzeugs');
  }
  return name;
}

function assertOwnVolume(name) {
  if (typeof name !== 'string' || !OWN_VOLUME.test(name)) {
    throw new Error('kein Volume dieses Werkzeugs');
  }
  return name;
}

/**
 * Override für beide Wegwerf-Server: Das Datenverzeichnis der Datenbank liegt im Arbeitsspeicher, der
 * Sicherungsordner ist ein vorab angelegtes Volume, das beide Server teilen — wie die Datei, die im
 * Ernstfall auf den neuen Server geholt wird.
 */
export function restoreOverrideYaml(config, spoolVolume) {
  assertOwnVolume(spoolVolume);
  const db = config.services?.db;
  if (db === undefined) throw new Error('Dienst db fehlt');
  const yaml = overrideYaml(ephemeralOverride({ services: { db } }, {}));
  const spool = `  backup-spool:\n    name: ${JSON.stringify(spoolVolume)}\n    external: true\n`;
  return yaml.includes('\nvolumes:\n') ? `${yaml}${spool}` : `${yaml}volumes:\n${spool}`;
}

// Der Dienst zum Öffnen: ohne Protokoll und ohne Netz (deploy/server/compose.yml), denn seine Ausgabe ist Klartext.
const OPEN = ['run', '--rm', '--no-deps', '-T', 'backup-open'];
// Scheitert eine Zeile beim Einspielen, schriebe Postgres sie mit Inhalt in sein eigenes Protokoll. Der Fehler kommt
// weiter beim Aufrufer an; nur das Protokoll des Servers bekommt ihn nicht.
const QUIET_SERVER_LOG = 'PGOPTIONS=-c log_min_messages=panic';

function pipelineArgs(name) {
  return {
    decrypt: [...OPEN, 'decrypt', name],
    // Als Superuser über den Socket im Datenbank-Container (pg_hba: postgres nur peer), in eine
    // Transaktion: Ein Fehler lässt die leere Datenbank leer.
    restore: [
      'exec',
      '-T',
      '-e',
      QUIET_SERVER_LOG,
      'db',
      'pg_restore',
      '-U',
      SUPERUSER,
      '-d',
      DATABASE,
      '--single-transaction',
      '--exit-on-error',
    ],
  };
}

/** Argumente nach `docker compose` für Öffnen und Zurückspielen; der Schlüssel kommt über stdin. */
export function restorePipeline(name) {
  if (typeof name !== 'string' || !isBackupFileName(name)) {
    throw new Error('kein Name einer Sicherung');
  }
  return pipelineArgs(name);
}

/** Die Zeile für die Anleitung, mit `<name>` an der Stelle des Sicherungsnamens. */
export function restoreShellLine() {
  const { decrypt, restore } = pipelineArgs('<name>');
  const shell = (args) =>
    args.map((arg) => (arg === QUIET_SERVER_LOG ? `'${arg}'` : arg)).join(' ');
  return `docker compose ${shell(decrypt)} | docker compose ${shell(restore)}`;
}

/** Argumente nach `docker compose` für das Öffnen des Löschregisters; der Schlüssel kommt über stdin. */
export function registerDecryptArgs() {
  return [...OPEN, 'register-decrypt'];
}

/** Ein Container des Dienstes zum Öffnen, wie `docker inspect` ihn zeigt: ohne Protokoll, ohne Netz, Ordner nur lesbar. */
export function openServiceFindings(container) {
  const findings = [];
  if (container?.HostConfig?.LogConfig?.Type !== 'none') {
    findings.push('backup-open: Docker schreibt ein Protokoll der Ausgabe');
  }
  if (container?.HostConfig?.NetworkMode !== 'none') findings.push('backup-open: hat ein Netz');
  const folder = (container?.Mounts ?? []).find((mount) => mount?.Destination === '/backups');
  if (folder?.RW !== false)
    findings.push('backup-open: Sicherungsordner nicht nur lesbar eingebunden');
  return findings;
}

/** Nur die Zeile mit dem privaten Schlüssel aus der Ausgabe von age-keygen. */
export function ageIdentityFrom(output) {
  return String(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => SECRET_KEY_LINE.test(line));
}

/** Schwärzt die genannten Werte und jeden privaten age-Schlüssel. */
export function redactor(values) {
  const secrets = Object.values(values).filter(
    (value) => typeof value === 'string' && value !== '',
  );
  return (text) => {
    let out = String(text).replace(ANY_SECRET_KEY, '•••');
    for (const value of secrets) out = out.replaceAll(value, '•••');
    return out;
  };
}

/** Name der Sicherung aus dem Protokoll von `backup once`, nur wenn der Lauf gelang. */
export function backupNameFromLog(text) {
  for (const line of String(text).split(/\r?\n/)) {
    const start = line.indexOf('{');
    if (start === -1) continue;
    let event;
    try {
      event = JSON.parse(line.slice(start));
    } catch {
      // Keine JSON-Zeile (Fortschritt von Compose): zählt nicht.
      continue;
    }
    if (event?.event === 'run_succeeded' && typeof event.name === 'string') {
      return isBackupFileName(event.name) ? event.name : undefined;
    }
  }
  return undefined;
}

const ROW_COUNT = /^([^|\s]+\.[^|\s]+)\|(\d+)$/;

/** Ausgabe von row-counts.sql (psql -tA): `schema.tabelle|zahl` je Zeile. */
export function parseRowCounts(stdout) {
  const counts = new Map();
  for (const line of String(stdout).split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const match = ROW_COUNT.exec(line.trim());
    if (match === null) throw new Error('unerwartete Ausgabe der Zeilenzählung');
    const [, table, count] = match;
    if (counts.has(table)) throw new Error('Tabelle doppelt in der Zeilenzählung');
    counts.set(table, Number(count));
  }
  return counts;
}

export function rowCountFindings(before, after) {
  const findings = SEEDED.filter(([table, min]) => (before.get(table) ?? 0) < min).map(
    ([table, min]) => `${table}: weniger als ${min} Zeilen im Original`,
  );
  for (const [table, count] of before) {
    if (!after.has(table)) findings.push(`${table}: fehlt in der zurückgespielten Datenbank`);
    else if (after.get(table) !== count) {
      findings.push(`${table}: ${after.get(table)} Zeilen statt ${count}`);
    }
  }
  for (const table of after.keys()) {
    if (!before.has(table)) findings.push(`${table}: nur in der zurückgespielten Datenbank`);
  }
  return findings;
}

const DIGEST = /^([^|\s]+\.[^|\s]+)\|([0-9a-f]{32})$/;

/** Ausgabe von table-digests.sql (psql -tA): `schema.tabelle|md5` je Zeile. */
export function parseDigests(stdout) {
  const digests = new Map();
  for (const line of String(stdout).split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const match = DIGEST.exec(line.trim());
    if (match === null) throw new Error('unerwartete Ausgabe der Prüfsummen');
    const [, table, digest] = match;
    if (digests.has(table)) throw new Error('Tabelle doppelt in den Prüfsummen');
    digests.set(table, digest);
  }
  return digests;
}

/** Inhalt je Tabelle vorher und nachher; Befunde nennen nur den Tabellennamen. */
export function digestFindings(before, after) {
  if (before.size === 0 || after.size === 0) return ['Prüfsummen-Abfrage lieferte nichts'];
  const findings = [];
  for (const [table, digest] of before) {
    if (!after.has(table)) findings.push(`${table}: fehlt in der zurückgespielten Datenbank`);
    else if (after.get(table) !== digest) findings.push(`${table}: Inhalt ungleich`);
  }
  for (const table of after.keys()) {
    if (!before.has(table)) findings.push(`${table}: nur in der zurückgespielten Datenbank`);
  }
  return findings;
}

// Art → Zahl der Felder, die das Objekt benennen (nach der Art), und Zahl der Merkmale dahinter.
const SCHEMA_OBJECT_FIELDS = {
  sequence: { key: 1, traits: 2 },
  function: { key: 1, traits: 3 },
  trigger: { key: 2, traits: 2 },
};

/** Ausgabe von schema-objects.sql: `art|name…|merkmal…` → Map `art|name…` → `merkmal…`. */
export function parseSchemaObjects(stdout) {
  const objects = new Map();
  for (const line of String(stdout).split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const [kind, ...rest] = line.trim().split('|');
    const shape = SCHEMA_OBJECT_FIELDS[kind];
    if (shape === undefined || rest.length !== shape.key + shape.traits) {
      throw new Error('unerwartete Ausgabe der Schema-Objekte');
    }
    const key = [kind, ...rest.slice(0, shape.key)].join('|');
    if (objects.has(key)) throw new Error('Objekt doppelt in den Schema-Objekten');
    objects.set(key, rest.slice(shape.key).join('|'));
  }
  return objects;
}

/** Sequenzen, Funktionen und Trigger vorher und nachher; nur Art und Name, nie Stand oder Quelltext. */
export function schemaObjectFindings(before, after) {
  const label = (key) => {
    const [kind, ...name] = key.split('|');
    return `${kind} ${name.join('|')}`;
  };
  const findings = [];
  for (const [key, traits] of before) {
    if (!after.has(key)) findings.push(`${label(key)}: fehlt in der zurückgespielten Datenbank`);
    else if (after.get(key) !== traits) findings.push(`${label(key)}: weicht ab`);
  }
  for (const key of after.keys()) {
    if (!before.has(key)) findings.push(`${label(key)}: nur in der zurückgespielten Datenbank`);
  }
  return findings;
}

/** Auswertung von security-catalogue.sql (gelesen mit parseSecurityCatalogue aus tools/pilot-db). */
export function catalogueFindings(found) {
  if (found.total === 0) return ['keine fluvo-Tabellen'];
  const findings = [];
  if (found.unsealed > 0) {
    findings.push(`ohne FORCE ROW LEVEL SECURITY: ${found.unsealedNames.join(', ')}`);
  }
  if (found.privileged) findings.push('fluvo_app hat Sonderrechte (Superuser oder BYPASSRLS)');
  if (found.superuserOwned > 0) {
    findings.push(`${found.superuserOwned} Objekte gehören einem Superuser`);
  }
  if (found.appOwned > 0) findings.push(`fluvo_app besitzt ${found.appOwned} Objekte`);
  if (
    found.orderEventsPrivileges !== ORDER_EVENTS_PRIVILEGES ||
    found.orderEventsColumnPrivileges !== ''
  ) {
    const columns =
      found.orderEventsColumnPrivileges === ''
        ? ''
        : ` und auf Spalten ${found.orderEventsColumnPrivileges}`;
    findings.push(
      `order_events: fluvo_app darf ${found.orderEventsPrivileges}${columns} statt ${ORDER_EVENTS_PRIVILEGES}`,
    );
  }
  if (
    found.tenantsPrivileges !== TENANTS_PRIVILEGES ||
    found.tenantsColumnPrivileges !== TENANTS_COLUMN_PRIVILEGES
  ) {
    findings.push(
      `tenants: fluvo_app darf ${found.tenantsPrivileges} und auf Spalten ${found.tenantsColumnPrivileges}`,
    );
  }
  return findings;
}

/** Ergebnis von tenant-context-probe.sql als fluvo_app: Das Lesen muss mit 42704 scheitern. */
export function tenantContextFindings(result) {
  return result.code === 0 && result.stderr.includes('tenant_context_required')
    ? []
    : ['Lesen ohne Restaurant-Kontext scheitert nicht wie erwartet (42704)'];
}

/** Zeilen von ownership.sql im Original und in der Kopie: nur die Namen abweichender Objekte. */
export function ownershipFindings(before, after) {
  if (before.length === 0 || after.length === 0) return ['Besitz-Abfrage lieferte nichts'];
  const differing = [
    ...new Set(
      [
        ...before.filter((l) => !after.includes(l)),
        ...after.filter((l) => !before.includes(l)),
      ].map((line) => line.split('|')[0]),
    ),
  ];
  return differing.length === 0
    ? []
    : [`Besitzer, Rechte oder Policies weichen ab: ${differing.join(', ')}`];
}

/**
 * Reihenfolge des Aufräumens: erst beide Server (Container, Netze, ihre Volumes), dann das geteilte
 * Sicherungs-Volume — vorher hängt es noch an einem Container —, zuletzt der Temp-Ordner.
 */
export function cleanupSteps({ projects, volume, tmp }) {
  return [
    ...projects.map((project) => ({ kind: 'down', project: assertOwnProject(project) })),
    ...(volume === undefined ? [] : [{ kind: 'volume', name: assertOwnVolume(volume) }]),
    ...(tmp === undefined ? [] : [{ kind: 'tmp', path: tmp }]),
  ];
}
