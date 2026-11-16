import { readFileSync } from 'node:fs';
import { z } from 'zod';

// Umgebung des Sicherungs-Containers, einmal beim Start geprüft (ADR 0062). Rhythmus, Fristen,
// Speicherort und Melde-Adresse sind Einstellungen (Q87, Q10). Ein Problem nennt nur den
// Variablennamen und die Regel, nie den Wert: darunter sind Passwörter, Schlüssel und die
// Melde-Adresse, und die Meldung landet im Protokoll.

// TLS zur Datenbank der Anwendung (Q32), nur für die Quelle; die Wegwerf-Probe liegt im eigenen
// Proben-Netz und spricht nie TLS.
export type SourceTls = { mode: 'off' } | { mode: 'verify-full'; caFile: string };

export type BackupConfig = {
  source: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    tls: SourceTls;
  };
  probe: { host: string; port: number; user: string; password: string };
  recipient: string;
  dir: string;
  schedule: { intervalSeconds: number; anchorSecondsOfDay: number };
  retention: { lockSeconds: number; keepSeconds: number; maxSeconds: number };
  storage:
    | { kind: 'local-only' }
    | {
        kind: 's3';
        endpoint: string;
        region: string;
        bucket: string;
        prefix: string;
        accessKeyId: string;
        secretAccessKey: string;
        forcePathStyle: boolean;
        lockMode: 'GOVERNANCE' | 'COMPLIANCE';
      };
  heartbeat: { kind: 'off' } | { kind: 'http'; okUrl: string; failUrl: string };
  lockWaitSeconds: number;
};

export type S3Settings = Extract<BackupConfig['storage'], { kind: 's3' }>;
export type ConfigResult = { ok: true; config: BackupConfig } | { ok: false; problems: string[] };

const HOUR = 3600;
const DAY = 86_400;

// Leer gesetzt zählt wie nicht gesetzt: dann gilt der Standard bzw. die Pflicht greift.
const blankAsMissing = (value: unknown): unknown => (value === '' ? undefined : value);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsMissing, schema.optional());
const req = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsMissing, schema);

const text = z.string().min(1);
const integer = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(min).max(max));
const httpsUrl = z.string().refine((value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    // Kein gültiger URL-Text: die Regel ist nicht erfüllt.
    return false;
  }
});

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
// age-Empfänger: `age1` + 58 Zeichen Bech32 (Kleinschreibung), kein privater Schlüssel.
const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;
const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;
const S3_PREFIX = /^[A-Za-z0-9][A-Za-z0-9._/-]*\/$/;

const hasDotDotSegment = (path: string): boolean => path.split('/').some((part) => part === '..');

// Regel je Variable, wie sie im Problem erscheint.
const RULES = {
  FLUVO_BACKUP_DB_HOST: 'Pflicht, nicht leer',
  FLUVO_BACKUP_DB_PORT: 'Ganzzahl 1–65535',
  FLUVO_BACKUP_DB_NAME: 'Pflicht, einfacher Datenbank-Name (a–z, 0–9, _, höchstens 63 Zeichen)',
  FLUVO_BACKUP_DB_USER: 'nicht leer',
  FLUVO_BACKUP_DB_PASSWORD: 'Pflicht, nicht leer',
  FLUVO_BACKUP_PROBE_HOST: 'Pflicht, nicht leer',
  FLUVO_BACKUP_PROBE_PORT: 'Ganzzahl 1–65535',
  FLUVO_BACKUP_PROBE_USER: 'nicht leer',
  FLUVO_BACKUP_PROBE_PASSWORD: 'Pflicht, nicht leer',
  FLUVO_BACKUP_AGE_RECIPIENT: 'Pflicht, öffentlicher age-Schlüssel (age1…)',
  FLUVO_BACKUP_DIR: 'absoluter Pfad ohne ..',
  FLUVO_BACKUP_INTERVAL_HOURS: 'Ganzzahl 1–168',
  FLUVO_BACKUP_AT: 'Uhrzeit HH:MM in UTC',
  FLUVO_BACKUP_LOCK_DAYS: 'Ganzzahl ab 1',
  FLUVO_BACKUP_KEEP_DAYS: 'Ganzzahl ab 1',
  FLUVO_BACKUP_MAX_DAYS: 'Ganzzahl ab 1',
  FLUVO_BACKUP_STORAGE: 'Pflicht, s3 oder local-only',
  FLUVO_BACKUP_S3_ENDPOINT: 'Pflicht bei s3, Adresse mit https',
  FLUVO_BACKUP_S3_REGION: 'Pflicht bei s3, nicht leer',
  FLUVO_BACKUP_S3_BUCKET: 'Pflicht bei s3, nicht leer',
  FLUVO_BACKUP_S3_PREFIX: 'leer oder Pfad, der mit Buchstabe oder Ziffer beginnt und auf / endet',
  FLUVO_BACKUP_S3_ACCESS_KEY_ID: 'Pflicht bei s3, nicht leer',
  FLUVO_BACKUP_S3_SECRET_ACCESS_KEY: 'Pflicht bei s3, nicht leer',
  FLUVO_BACKUP_S3_PATH_STYLE: 'true oder false',
  FLUVO_BACKUP_S3_LOCK_MODE: 'GOVERNANCE oder COMPLIANCE',
  FLUVO_BACKUP_HEARTBEAT_URL: 'Adresse mit https',
  FLUVO_BACKUP_HEARTBEAT_FAIL_URL:
    'Adresse mit https, Pflicht genau dann, wenn FLUVO_BACKUP_HEARTBEAT_URL gesetzt ist',
  FLUVO_BACKUP_LOCK_WAIT_SECONDS: 'Ganzzahl 1–86400',
  FLUVO_PG_TLS: 'off oder verify-full',
  FLUVO_PG_TLS_CA_FILE:
    'Pflicht genau dann, wenn FLUVO_PG_TLS verify-full ist; lesbare Zertifikatsdatei der Stelle',
} as const;

type Name = keyof typeof RULES;

const EnvSchema = z.object({
  FLUVO_BACKUP_DB_HOST: req(text),
  FLUVO_BACKUP_DB_PORT: opt(integer(1, 65_535)),
  FLUVO_BACKUP_DB_NAME: req(z.string().regex(DATABASE_NAME)),
  FLUVO_BACKUP_DB_USER: opt(text),
  FLUVO_BACKUP_DB_PASSWORD: req(text),
  FLUVO_BACKUP_PROBE_HOST: req(text),
  FLUVO_BACKUP_PROBE_PORT: opt(integer(1, 65_535)),
  FLUVO_BACKUP_PROBE_USER: opt(text),
  FLUVO_BACKUP_PROBE_PASSWORD: req(text),
  FLUVO_BACKUP_AGE_RECIPIENT: req(z.string().regex(AGE_RECIPIENT)),
  FLUVO_BACKUP_DIR: opt(
    z
      .string()
      .startsWith('/')
      .refine((path) => !hasDotDotSegment(path)),
  ),
  FLUVO_BACKUP_INTERVAL_HOURS: opt(integer(1, 168)),
  FLUVO_BACKUP_AT: opt(z.string().regex(TIME_OF_DAY)),
  FLUVO_BACKUP_LOCK_DAYS: opt(integer(1, 100_000)),
  FLUVO_BACKUP_KEEP_DAYS: opt(integer(1, 100_000)),
  FLUVO_BACKUP_MAX_DAYS: opt(integer(1, 100_000)),
  FLUVO_BACKUP_STORAGE: req(z.enum(['s3', 'local-only'])),
  FLUVO_BACKUP_S3_ENDPOINT: opt(httpsUrl),
  FLUVO_BACKUP_S3_REGION: opt(text),
  FLUVO_BACKUP_S3_BUCKET: opt(text),
  FLUVO_BACKUP_S3_PREFIX: opt(
    z
      .string()
      .regex(S3_PREFIX)
      .refine((p) => !hasDotDotSegment(p)),
  ),
  FLUVO_BACKUP_S3_ACCESS_KEY_ID: opt(text),
  FLUVO_BACKUP_S3_SECRET_ACCESS_KEY: opt(text),
  FLUVO_BACKUP_S3_PATH_STYLE: opt(z.enum(['true', 'false'])),
  FLUVO_BACKUP_S3_LOCK_MODE: opt(z.enum(['GOVERNANCE', 'COMPLIANCE'])),
  FLUVO_BACKUP_HEARTBEAT_URL: opt(httpsUrl),
  FLUVO_BACKUP_HEARTBEAT_FAIL_URL: opt(httpsUrl),
  FLUVO_BACKUP_LOCK_WAIT_SECONDS: opt(integer(1, 86_400)),
  // Gleiche Regeln wie `parseDatabaseTlsEnv` in @fluvo/schemas (ADR 0064); eigene Prüfung, weil der
  // Sicherungs-Container kein Repo-Paket lädt (ADR 0062). Kein Modus, der verschlüsselt, ohne zu prüfen.
  FLUVO_PG_TLS: opt(z.enum(['off', 'verify-full'])),
  FLUVO_PG_TLS_CA_FILE: opt(text),
});

type Env = z.infer<typeof EnvSchema>;

const S3_REQUIRED = [
  'FLUVO_BACKUP_S3_ENDPOINT',
  'FLUVO_BACKUP_S3_REGION',
  'FLUVO_BACKUP_S3_BUCKET',
  'FLUVO_BACKUP_S3_ACCESS_KEY_ID',
  'FLUVO_BACKUP_S3_SECRET_ACCESS_KEY',
] as const satisfies readonly Name[];

const problem = (name: Name): string => `${name}: ${RULES[name]}`;

// Einzelner Wert, nur wenn er für sich gültig ist; sonst undefined (sein Problem meldet die Feldprüfung).
function fieldValue<N extends Name>(
  raw: Readonly<Record<string, string | undefined>>,
  name: N,
): Env[N] | undefined {
  const parsed = EnvSchema.shape[name].safeParse(raw[name]);
  // Typ des Felds aus dem Schema; safeParse liefert für jedes Feld dessen eigene Form.
  return parsed.success ? (parsed.data as Env[N]) : undefined;
}

// Regeln zwischen mehreren Variablen. Sie laufen auch, wenn andere Felder ungültig sind, damit der
// Start alle Probleme auf einmal nennt; ein für sich ungültiger Wert nimmt nicht teil.
function crossProblems(raw: Readonly<Record<string, string | undefined>>): string[] {
  const env = {
    FLUVO_BACKUP_LOCK_DAYS: fieldValue(raw, 'FLUVO_BACKUP_LOCK_DAYS'),
    FLUVO_BACKUP_KEEP_DAYS: fieldValue(raw, 'FLUVO_BACKUP_KEEP_DAYS'),
    FLUVO_BACKUP_MAX_DAYS: fieldValue(raw, 'FLUVO_BACKUP_MAX_DAYS'),
    FLUVO_BACKUP_STORAGE: fieldValue(raw, 'FLUVO_BACKUP_STORAGE'),
    FLUVO_BACKUP_HEARTBEAT_URL: blankAsMissing(raw.FLUVO_BACKUP_HEARTBEAT_URL),
    FLUVO_BACKUP_HEARTBEAT_FAIL_URL: blankAsMissing(raw.FLUVO_BACKUP_HEARTBEAT_FAIL_URL),
  };
  const problems: string[] = [];
  const lock = env.FLUVO_BACKUP_LOCK_DAYS ?? 14;
  const keep = env.FLUVO_BACKUP_KEEP_DAYS ?? 30;
  const max = env.FLUVO_BACKUP_MAX_DAYS ?? 30;
  // Die Sperre darf nie länger halten, als die Daten liegen dürfen (Q10, ADR 0062 A).
  if (lock >= keep) {
    problems.push('FLUVO_BACKUP_LOCK_DAYS muss kleiner als FLUVO_BACKUP_KEEP_DAYS sein');
  }
  if (keep > max) {
    problems.push('FLUVO_BACKUP_KEEP_DAYS darf FLUVO_BACKUP_MAX_DAYS nicht übersteigen');
  }
  if (env.FLUVO_BACKUP_STORAGE === 's3') {
    for (const name of S3_REQUIRED) {
      if (blankAsMissing(raw[name]) === undefined) problems.push(problem(name));
    }
  }
  // Beide Adressen oder keine: Wie der Wächter-Dienst „gescheitert“ annimmt, wird nicht geraten.
  if (
    (env.FLUVO_BACKUP_HEARTBEAT_FAIL_URL === undefined) !==
    (env.FLUVO_BACKUP_HEARTBEAT_URL === undefined)
  ) {
    problems.push(problem('FLUVO_BACKUP_HEARTBEAT_FAIL_URL'));
  }
  if (tlsProblem(raw)) problems.push(problem('FLUVO_PG_TLS_CA_FILE'));
  return problems;
}

function isReadableFile(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch {
    // Fehlt, ist ein Ordner oder nicht lesbar; der Text des Systemfehlers nennt den Pfad und bleibt außen vor.
    return false;
  }
}

// Zertifikatsdatei genau bei `verify-full`, und dann lesbar — geprüft beim Start, nicht erst beim ersten
// Abzug. Ein unbekannter Modus meldet die Feldprüfung; die Datei ist dann nicht beurteilbar.
function tlsProblem(raw: Readonly<Record<string, string | undefined>>): boolean {
  const rawMode = blankAsMissing(raw.FLUVO_PG_TLS);
  const mode = fieldValue(raw, 'FLUVO_PG_TLS');
  if (rawMode !== undefined && mode === undefined) return false;
  const caFile = fieldValue(raw, 'FLUVO_PG_TLS_CA_FILE');
  // Eine Zertifikatsdatei ohne `verify-full` deutet auf einen Tippfehler im Modus: lieber laut.
  if (mode !== 'verify-full') return caFile !== undefined;
  return caFile === undefined || !isReadableFile(caFile);
}

function sourceTlsOf(env: Env): SourceTls {
  // Ohne Zertifikatsdatei bei `verify-full` meldet crossProblems; hier ist sie gesetzt.
  return env.FLUVO_PG_TLS === 'verify-full' && env.FLUVO_PG_TLS_CA_FILE !== undefined
    ? { mode: 'verify-full', caFile: env.FLUVO_PG_TLS_CA_FILE }
    : { mode: 'off' };
}

function secondsOfDay(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * HOUR + minutes * 60;
}

function storageOf(env: Env): BackupConfig['storage'] {
  if (env.FLUVO_BACKUP_STORAGE === 'local-only') return { kind: 'local-only' };
  return {
    kind: 's3',
    endpoint: env.FLUVO_BACKUP_S3_ENDPOINT ?? '',
    region: env.FLUVO_BACKUP_S3_REGION ?? '',
    bucket: env.FLUVO_BACKUP_S3_BUCKET ?? '',
    prefix: env.FLUVO_BACKUP_S3_PREFIX ?? '',
    accessKeyId: env.FLUVO_BACKUP_S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.FLUVO_BACKUP_S3_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: env.FLUVO_BACKUP_S3_PATH_STYLE === 'true',
    // Die Sperre kann so niemand vorzeitig aufheben, auch nicht der Schlüssel des Servers.
    lockMode: env.FLUVO_BACKUP_S3_LOCK_MODE ?? 'COMPLIANCE',
  };
}

function heartbeatOf(env: Env): BackupConfig['heartbeat'] {
  const okUrl = env.FLUVO_BACKUP_HEARTBEAT_URL;
  const failUrl = env.FLUVO_BACKUP_HEARTBEAT_FAIL_URL;
  // Nur eine von beiden gesetzt meldet crossProblems; ohne beide ist das Lebenszeichen aus.
  if (okUrl === undefined || failUrl === undefined) return { kind: 'off' };
  return { kind: 'http', okUrl, failUrl };
}

function configOf(env: Env): BackupConfig {
  return {
    source: {
      host: env.FLUVO_BACKUP_DB_HOST,
      port: env.FLUVO_BACKUP_DB_PORT ?? 5432,
      database: env.FLUVO_BACKUP_DB_NAME,
      user: env.FLUVO_BACKUP_DB_USER ?? 'fluvo_backup',
      password: env.FLUVO_BACKUP_DB_PASSWORD,
      tls: sourceTlsOf(env),
    },
    probe: {
      host: env.FLUVO_BACKUP_PROBE_HOST,
      port: env.FLUVO_BACKUP_PROBE_PORT ?? 5432,
      user: env.FLUVO_BACKUP_PROBE_USER ?? 'postgres',
      password: env.FLUVO_BACKUP_PROBE_PASSWORD,
    },
    recipient: env.FLUVO_BACKUP_AGE_RECIPIENT,
    dir: env.FLUVO_BACKUP_DIR ?? '/backups',
    schedule: {
      intervalSeconds: (env.FLUVO_BACKUP_INTERVAL_HOURS ?? 24) * HOUR,
      anchorSecondsOfDay: secondsOfDay(env.FLUVO_BACKUP_AT ?? '01:00'),
    },
    retention: {
      lockSeconds: (env.FLUVO_BACKUP_LOCK_DAYS ?? 14) * DAY,
      keepSeconds: (env.FLUVO_BACKUP_KEEP_DAYS ?? 30) * DAY,
      maxSeconds: (env.FLUVO_BACKUP_MAX_DAYS ?? 30) * DAY,
    },
    storage: storageOf(env),
    heartbeat: heartbeatOf(env),
    lockWaitSeconds: env.FLUVO_BACKUP_LOCK_WAIT_SECONDS ?? 1800,
  };
}

const isName = (value: unknown): value is Name => typeof value === 'string' && value in RULES;

export function loadConfig(env: Readonly<Record<string, string | undefined>>): ConfigResult {
  const parsed = EnvSchema.safeParse(env);
  // Nur der Name aus dem Pfad und die feste Regel; die Meldung von Zod bleibt außen vor.
  const fieldProblems = parsed.success
    ? []
    : [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter(isName))].map(problem);
  const problems = [...new Set([...fieldProblems, ...crossProblems(env)])];
  if (!parsed.success || problems.length > 0) return { ok: false, problems };
  return { ok: true, config: configOf(parsed.data) };
}
