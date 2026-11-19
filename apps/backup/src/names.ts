// Namen der verschlüsselten Sicherungen. Der Stand des letzten Laufs steht nur hier, in den
// Zeitstempeln der Dateinamen (ADR 0062 D5): keine Tabelle, denn die Sicherungsrolle schreibt nicht.

export const ENCRYPTED_SUFFIX = '.dump.age';
const PARTIAL_SUFFIX = '.partial';
const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

function stamp(at: Date): string {
  return (
    `${pad(at.getUTCFullYear(), 4)}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}` +
    `T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`
  );
}

function assertDatabaseName(database: string): void {
  if (!DATABASE_NAME.test(database)) throw new Error('database name is not a plain identifier');
}

export function backupName(database: string, at: Date): string {
  assertDatabaseName(database);
  return `fluvo-${database}-${stamp(at)}${ENCRYPTED_SUFFIX}`;
}

export function partialName(name: string): string {
  return `${name}${PARTIAL_SUFFIX}`;
}

function parseStamp(text: string): Date | undefined {
  const match = STAMP.exec(text);
  if (match === null) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return undefined;
  }
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // Ein Datum wie der 30. Februar rollt in Date.UTC weiter; der Rückweg muss denselben Text ergeben.
  return stamp(at) === text ? at : undefined;
}

export function parseBackupName(name: string, database: string): Date | undefined {
  if (!DATABASE_NAME.test(database)) return undefined;
  const prefix = `fluvo-${database}-`;
  if (!name.startsWith(prefix) || !name.endsWith(ENCRYPTED_SUFFIX)) return undefined;
  return parseStamp(name.slice(prefix.length, name.length - ENCRYPTED_SUFFIX.length));
}

// Datenbank-Namen enthalten keinen Bindestrich: Was zwischen `fluvo-` und dem letzten `-` steht, ist
// eindeutig der Name der Datenbank.
const ANY_DATABASE = /^fluvo-([a-z_][a-z0-9_]{0,62})-[^-]*$/;

function backupTimeOf(name: string): Date | undefined {
  const database = ANY_DATABASE.exec(name)?.[1];
  return database === undefined ? undefined : parseBackupName(name, database);
}

/** Fertige Sicherung irgendeiner Datenbank, nur ein Dateiname: kein Pfad, kein Rest, nichts Fremdes. */
export function isBackupFileName(name: string): boolean {
  return backupTimeOf(name) !== undefined;
}

/** Jüngste fertige Sicherung nach dem Zeitpunkt im Namen; alles andere zählt nicht. */
export function newestBackupName(names: readonly string[]): string | undefined {
  let newest: { name: string; at: Date } | undefined;
  for (const name of names) {
    const at = backupTimeOf(name);
    if (at !== undefined && (newest === undefined || at > newest.at)) newest = { name, at };
  }
  return newest?.name;
}

/** Zeitpunkt eines Rests `….dump.age.partial` dieser Datenbank, sonst undefined. */
export function parsePartialName(name: string, database: string): Date | undefined {
  if (!name.endsWith(PARTIAL_SUFFIX)) return undefined;
  return parseBackupName(name.slice(0, -PARTIAL_SUFFIX.length), database);
}

export function lastBackupAt(names: readonly string[], database: string): Date | undefined {
  let newest: Date | undefined;
  for (const name of names) {
    const at = parseBackupName(name, database);
    if (at !== undefined && (newest === undefined || at > newest)) newest = at;
  }
  return newest;
}
