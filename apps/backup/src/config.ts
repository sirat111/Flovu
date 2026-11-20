import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { findLegacyEnvNames, legacyEnvMessage } from './legacy-env.ts';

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
  heartbeat: HeartbeatSettings;
  // Schieber des Löschregisters (ADR 0066 Abschnitt 7): eigener Check beim Wächter, Alarm bei Stau.
  register: { heartbeat: HeartbeatSettings; alarmSeconds: number };
  lockWaitSeconds: number;
};

export type HeartbeatSettings = { kind: 'off' } | { kind: 'http'; okUrl: string; failUrl: string };

export type S3Settings = Extract<BackupConfig['storage'], { kind: 's3' }>;
/** Wo die Sicherungen am zweiten Ort liegen, ohne Zugang. */
export type S3Location = Pick<
  S3Settings,
  'endpoint' | 'region' | 'bucket' | 'prefix' | 'forcePathStyle'
>;
export type FetchConfig = { dir: string; storage: S3Location };
export type ConfigResult = { ok: true; config: BackupConfig } | { ok: false; problems: string[] };

const HOUR = 3600;
const DAY = 86_400;
const DEFAULT_DIR = '/backups';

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
  FLOVU_BACKUP_DB_HOST: 'Pflicht, nicht leer',
  FLOVU_BACKUP_DB_PORT: 'Ganzzahl 1–65535',
  FLOVU_BACKUP_DB_NAME: 'Pflicht, einfacher Datenbank-Name (a–z, 0–9, _, höchstens 63 Zeichen)',
  FLOVU_BACKUP_DB_USER: 'nicht leer',
  FLOVU_BACKUP_DB_PASSWORD: 'Pflicht, nicht leer',
  FLOVU_BACKUP_PROBE_HOST: 'Pflicht, nicht leer',
  FLOVU_BACKUP_PROBE_PORT: 'Ganzzahl 1–65535',
  FLOVU_BACKUP_PROBE_USER: 'nicht leer',
  FLOVU_BACKUP_PROBE_PASSWORD: 'Pflicht, nicht leer',
  FLOVU_BACKUP_AGE_RECIPIENT: 'Pflicht, öffentlicher age-Schlüssel (age1…)',
  FLOVU_BACKUP_DIR: 'absoluter Pfad ohne ..',
  FLOVU_BACKUP_INTERVAL_HOURS: 'Ganzzahl 1–168',
  FLOVU_BACKUP_AT: 'Uhrzeit HH:MM in UTC',
  FLOVU_BACKUP_LOCK_DAYS: 'Ganzzahl ab 1',
  FLOVU_BACKUP_KEEP_DAYS: 'Ganzzahl ab 1',
  FLOVU_BACKUP_MAX_DAYS: 'Ganzzahl ab 1',
  FLOVU_BACKUP_STORAGE: 'Pflicht, s3 oder local-only',
  FLOVU_BACKUP_S3_ENDPOINT: 'Pflicht bei s3, Adresse mit https',
  FLOVU_BACKUP_S3_REGION: 'Pflicht bei s3, nicht leer',
  FLOVU_BACKUP_S3_BUCKET: 'Pflicht bei s3, nicht leer',
  FLOVU_BACKUP_S3_PREFIX: 'leer oder Pfad, der mit Buchstabe oder Ziffer beginnt und auf / endet',
  FLOVU_BACKUP_S3_ACCESS_KEY_ID: 'Pflicht bei s3, nicht leer',
  FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: 'Pflicht bei s3, nicht leer',
  FLOVU_BACKUP_S3_PATH_STYLE: 'true oder false',
  FLOVU_BACKUP_S3_LOCK_MODE: 'GOVERNANCE oder COMPLIANCE',
  FLOVU_BACKUP_HEARTBEAT_URL: 'Adresse mit https',
  FLOVU_BACKUP_HEARTBEAT_FAIL_URL:
    'Adresse mit https, Pflicht genau dann, wenn FLOVU_BACKUP_HEARTBEAT_URL gesetzt ist',
  FLOVU_BACKUP_LOCK_WAIT_SECONDS: 'Ganzzahl 1–86400',
  FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: 'Adresse mit https',
  FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL:
    'Adresse mit https, Pflicht genau dann, wenn FLOVU_BACKUP_REGISTER_HEARTBEAT_URL gesetzt ist',
  FLOVU_BACKUP_REGISTER_ALARM_MINUTES: 'Ganzzahl 2–1440',
  FLOVU_PG_TLS: 'off oder verify-full',
  FLOVU_PG_TLS_CA_FILE:
    'Pflicht genau dann, wenn FLOVU_PG_TLS verify-full ist; lesbare Zertifikatsdatei der Stelle',
} as const;

type Name = keyof typeof RULES;

const EnvSchema = z.object({
  FLOVU_BACKUP_DB_HOST: req(text),
  FLOVU_BACKUP_DB_PORT: opt(integer(1, 65_535)),
  FLOVU_BACKUP_DB_NAME: req(z.string().regex(DATABASE_NAME)),
  FLOVU_BACKUP_DB_USER: opt(text),
  FLOVU_BACKUP_DB_PASSWORD: req(text),
  FLOVU_BACKUP_PROBE_HOST: req(text),
  FLOVU_BACKUP_PROBE_PORT: opt(integer(1, 65_535)),
  FLOVU_BACKUP_PROBE_USER: opt(text),
  FLOVU_BACKUP_PROBE_PASSWORD: req(text),
  FLOVU_BACKUP_AGE_RECIPIENT: req(z.string().regex(AGE_RECIPIENT)),
  FLOVU_BACKUP_DIR: opt(
    z
      .string()
      .startsWith('/')
      .refine((path) => !hasDotDotSegment(path)),
  ),
  FLOVU_BACKUP_INTERVAL_HOURS: opt(integer(1, 168)),
  FLOVU_BACKUP_AT: opt(z.string().regex(TIME_OF_DAY)),
  FLOVU_BACKUP_LOCK_DAYS: opt(integer(1, 100_000)),
  FLOVU_BACKUP_KEEP_DAYS: opt(integer(1, 100_000)),
  FLOVU_BACKUP_MAX_DAYS: opt(integer(1, 100_000)),
  FLOVU_BACKUP_STORAGE: req(z.enum(['s3', 'local-only'])),
  FLOVU_BACKUP_S3_ENDPOINT: opt(httpsUrl),
  FLOVU_BACKUP_S3_REGION: opt(text),
  FLOVU_BACKUP_S3_BUCKET: opt(text),
  FLOVU_BACKUP_S3_PREFIX: opt(
    z
      .string()
      .regex(S3_PREFIX)
      .refine((p) => !hasDotDotSegment(p)),
  ),
  FLOVU_BACKUP_S3_ACCESS_KEY_ID: opt(text),
  FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: opt(text),
  FLOVU_BACKUP_S3_PATH_STYLE: opt(z.enum(['true', 'false'])),
  FLOVU_BACKUP_S3_LOCK_MODE: opt(z.enum(['GOVERNANCE', 'COMPLIANCE'])),
  FLOVU_BACKUP_HEARTBEAT_URL: opt(httpsUrl),
  FLOVU_BACKUP_HEARTBEAT_FAIL_URL: opt(httpsUrl),
  FLOVU_BACKUP_LOCK_WAIT_SECONDS: opt(integer(1, 86_400)),
  FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: opt(httpsUrl),
  FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: opt(httpsUrl),
  FLOVU_BACKUP_REGISTER_ALARM_MINUTES: opt(integer(2, 1440)),
  // Gleiche Regeln wie `parseDatabaseTlsEnv` in @fluvo/schemas (ADR 0064); eigene Prüfung, weil der
  // Sicherungs-Container kein Repo-Paket lädt (ADR 0062). Kein Modus, der verschlüsselt, ohne zu prüfen.
  FLOVU_PG_TLS: opt(z.enum(['off', 'verify-full'])),
  FLOVU_PG_TLS_CA_FILE: opt(text),
});

type Env = z.infer<typeof EnvSchema>;

const S3_REQUIRED = [
  'FLOVU_BACKUP_S3_ENDPOINT',
  'FLOVU_BACKUP_S3_REGION',
  'FLOVU_BACKUP_S3_BUCKET',
  'FLOVU_BACKUP_S3_ACCESS_KEY_ID',
  'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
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
    FLOVU_BACKUP_LOCK_DAYS: fieldValue(raw, 'FLOVU_BACKUP_LOCK_DAYS'),
    FLOVU_BACKUP_KEEP_DAYS: fieldValue(raw, 'FLOVU_BACKUP_KEEP_DAYS'),
    FLOVU_BACKUP_MAX_DAYS: fieldValue(raw, 'FLOVU_BACKUP_MAX_DAYS'),
    FLOVU_BACKUP_STORAGE: fieldValue(raw, 'FLOVU_BACKUP_STORAGE'),
    FLOVU_BACKUP_HEARTBEAT_URL: blankAsMissing(raw.FLOVU_BACKUP_HEARTBEAT_URL),
    FLOVU_BACKUP_HEARTBEAT_FAIL_URL: blankAsMissing(raw.FLOVU_BACKUP_HEARTBEAT_FAIL_URL),
    FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: blankAsMissing(raw.FLOVU_BACKUP_REGISTER_HEARTBEAT_URL),
    FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: blankAsMissing(
      raw.FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL,
    ),
  };
  const problems: string[] = [];
  const lock = env.FLOVU_BACKUP_LOCK_DAYS ?? 14;
  const keep = env.FLOVU_BACKUP_KEEP_DAYS ?? 30;
  const max = env.FLOVU_BACKUP_MAX_DAYS ?? 30;
  // Die Sperre darf nie länger halten, als die Daten liegen dürfen (Q10, ADR 0062 A).
  if (lock >= keep) {
    problems.push('FLOVU_BACKUP_LOCK_DAYS muss kleiner als FLOVU_BACKUP_KEEP_DAYS sein');
  }
  if (keep > max) {
    problems.push('FLOVU_BACKUP_KEEP_DAYS darf FLOVU_BACKUP_MAX_DAYS nicht übersteigen');
  }
  if (env.FLOVU_BACKUP_STORAGE === 's3') {
    for (const name of S3_REQUIRED) {
      if (blankAsMissing(raw[name]) === undefined) problems.push(problem(name));
    }
  }
  // Beide Adressen oder keine: Wie der Wächter-Dienst „gescheitert“ annimmt, wird nicht geraten.
  if (
    (env.FLOVU_BACKUP_HEARTBEAT_FAIL_URL === undefined) !==
    (env.FLOVU_BACKUP_HEARTBEAT_URL === undefined)
  ) {
    problems.push(problem('FLOVU_BACKUP_HEARTBEAT_FAIL_URL'));
  }
  if (
    (env.FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL === undefined) !==
    (env.FLOVU_BACKUP_REGISTER_HEARTBEAT_URL === undefined)
  ) {
    problems.push(problem('FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL'));
  }
  if (tlsProblem(raw)) problems.push(problem('FLOVU_PG_TLS_CA_FILE'));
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
  const rawMode = blankAsMissing(raw.FLOVU_PG_TLS);
  const mode = fieldValue(raw, 'FLOVU_PG_TLS');
  if (rawMode !== undefined && mode === undefined) return false;
  const caFile = fieldValue(raw, 'FLOVU_PG_TLS_CA_FILE');
  // Eine Zertifikatsdatei ohne `verify-full` deutet auf einen Tippfehler im Modus: lieber laut.
  if (mode !== 'verify-full') return caFile !== undefined;
  return caFile === undefined || !isReadableFile(caFile);
}

function sourceTlsOf(env: Env): SourceTls {
  // Ohne Zertifikatsdatei bei `verify-full` meldet crossProblems; hier ist sie gesetzt.
  return env.FLOVU_PG_TLS === 'verify-full' && env.FLOVU_PG_TLS_CA_FILE !== undefined
    ? { mode: 'verify-full', caFile: env.FLOVU_PG_TLS_CA_FILE }
    : { mode: 'off' };
}

function secondsOfDay(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * HOUR + minutes * 60;
}

function storageOf(env: Env): BackupConfig['storage'] {
  if (env.FLOVU_BACKUP_STORAGE === 'local-only') return { kind: 'local-only' };
  return {
    kind: 's3',
    endpoint: env.FLOVU_BACKUP_S3_ENDPOINT ?? '',
    region: env.FLOVU_BACKUP_S3_REGION ?? '',
    bucket: env.FLOVU_BACKUP_S3_BUCKET ?? '',
    prefix: env.FLOVU_BACKUP_S3_PREFIX ?? '',
    accessKeyId: env.FLOVU_BACKUP_S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.FLOVU_BACKUP_S3_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: env.FLOVU_BACKUP_S3_PATH_STYLE === 'true',
    // Die Sperre kann so niemand vorzeitig aufheben, auch nicht der Schlüssel des Servers.
    lockMode: env.FLOVU_BACKUP_S3_LOCK_MODE ?? 'COMPLIANCE',
  };
}

function heartbeatOf(okUrl: string | undefined, failUrl: string | undefined): HeartbeatSettings {
  // Nur eine von beiden gesetzt meldet crossProblems; ohne beide ist das Lebenszeichen aus.
  if (okUrl === undefined || failUrl === undefined) return { kind: 'off' };
  return { kind: 'http', okUrl, failUrl };
}

function configOf(env: Env): BackupConfig {
  return {
    source: {
      host: env.FLOVU_BACKUP_DB_HOST,
      port: env.FLOVU_BACKUP_DB_PORT ?? 5432,
      database: env.FLOVU_BACKUP_DB_NAME,
      user: env.FLOVU_BACKUP_DB_USER ?? 'fluvo_backup',
      password: env.FLOVU_BACKUP_DB_PASSWORD,
      tls: sourceTlsOf(env),
    },
    probe: {
      host: env.FLOVU_BACKUP_PROBE_HOST,
      port: env.FLOVU_BACKUP_PROBE_PORT ?? 5432,
      user: env.FLOVU_BACKUP_PROBE_USER ?? 'postgres',
      password: env.FLOVU_BACKUP_PROBE_PASSWORD,
    },
    recipient: env.FLOVU_BACKUP_AGE_RECIPIENT,
    dir: env.FLOVU_BACKUP_DIR ?? DEFAULT_DIR,
    schedule: {
      intervalSeconds: (env.FLOVU_BACKUP_INTERVAL_HOURS ?? 24) * HOUR,
      anchorSecondsOfDay: secondsOfDay(env.FLOVU_BACKUP_AT ?? '01:00'),
    },
    retention: {
      lockSeconds: (env.FLOVU_BACKUP_LOCK_DAYS ?? 14) * DAY,
      keepSeconds: (env.FLOVU_BACKUP_KEEP_DAYS ?? 30) * DAY,
      maxSeconds: (env.FLOVU_BACKUP_MAX_DAYS ?? 30) * DAY,
    },
    storage: storageOf(env),
    heartbeat: heartbeatOf(env.FLOVU_BACKUP_HEARTBEAT_URL, env.FLOVU_BACKUP_HEARTBEAT_FAIL_URL),
    register: {
      heartbeat: heartbeatOf(
        env.FLOVU_BACKUP_REGISTER_HEARTBEAT_URL,
        env.FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL,
      ),
      // Vorgabe 15 Minuten (ADR 0066: Alarm bei Stau).
      alarmSeconds: (env.FLOVU_BACKUP_REGISTER_ALARM_MINUTES ?? 15) * 60,
    },
    lockWaitSeconds: env.FLOVU_BACKUP_LOCK_WAIT_SECONDS ?? 1800,
  };
}

const isName = (value: unknown): value is Name => typeof value === 'string' && value in RULES;

export type DecryptConfigResult = { ok: true; dir: string } | { ok: false; problems: string[] };

/**
 * Nur, was das Öffnen einer Sicherung braucht: den Ordner. Zugänge zu Datenbank, Probe und Speicher
 * nutzt es nicht, also hängt es auch nicht an ihnen — im Ernstfall fehlen sie womöglich.
 */
export function loadDecryptConfig(
  env: Readonly<Record<string, string | undefined>>,
): DecryptConfigResult {
  const legacy = findLegacyEnvNames(env);
  if (legacy.length > 0) return { ok: false, problems: [legacyEnvMessage(legacy)] };
  const dir = EnvSchema.shape.FLOVU_BACKUP_DIR.safeParse(env.FLOVU_BACKUP_DIR);
  if (!dir.success) return { ok: false, problems: [problem('FLOVU_BACKUP_DIR')] };
  return { ok: true, dir: dir.data ?? DEFAULT_DIR };
}

export type FetchConfigResult =
  { ok: true; config: FetchConfig } | { ok: false; problems: string[] };

const FETCH_FIELDS = [
  'FLOVU_BACKUP_DIR',
  'FLOVU_BACKUP_S3_ENDPOINT',
  'FLOVU_BACKUP_S3_REGION',
  'FLOVU_BACKUP_S3_BUCKET',
  'FLOVU_BACKUP_S3_PREFIX',
  'FLOVU_BACKUP_S3_PATH_STYLE',
] as const satisfies readonly Name[];
const FETCH_REQUIRED: ReadonlySet<Name> = new Set([
  'FLOVU_BACKUP_S3_ENDPOINT',
  'FLOVU_BACKUP_S3_REGION',
  'FLOVU_BACKUP_S3_BUCKET',
]);

/**
 * Nur, was das Holen vom zweiten Ort braucht: Ordner und Ort des Speichers. Den Zugang des Servers
 * nimmt es nie — der darf nur anlegen; der Lese-Zugang kommt allein über stdin (main.ts). Datenbank
 * und Probe spielen keine Rolle, ebenso wenig, ob der Server selbst am zweiten Ort ablegt.
 */
export function loadFetchConfig(
  env: Readonly<Record<string, string | undefined>>,
): FetchConfigResult {
  const legacy = findLegacyEnvNames(env);
  if (legacy.length > 0) return { ok: false, problems: [legacyEnvMessage(legacy)] };
  const problems = FETCH_FIELDS.filter((name) => {
    const missing = blankAsMissing(env[name]) === undefined;
    if (missing) return FETCH_REQUIRED.has(name);
    return !EnvSchema.shape[name].safeParse(env[name]).success;
  }).map(problem);
  const endpoint = fieldValue(env, 'FLOVU_BACKUP_S3_ENDPOINT');
  const region = fieldValue(env, 'FLOVU_BACKUP_S3_REGION');
  const bucket = fieldValue(env, 'FLOVU_BACKUP_S3_BUCKET');
  if (
    problems.length > 0 ||
    endpoint === undefined ||
    region === undefined ||
    bucket === undefined
  ) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    config: {
      dir: fieldValue(env, 'FLOVU_BACKUP_DIR') ?? DEFAULT_DIR,
      storage: {
        endpoint,
        region,
        bucket,
        prefix: fieldValue(env, 'FLOVU_BACKUP_S3_PREFIX') ?? '',
        forcePathStyle: fieldValue(env, 'FLOVU_BACKUP_S3_PATH_STYLE') === 'true',
      },
    },
  };
}

/**
 * Was zusätzlich für den Zeitplan (`serve`) gilt: Bei s3 schiebt er das Löschregister, und ohne eigenen Wächter
 * merkte niemand, wenn eine Löschung den zweiten Ort nie erreicht (ADR 0066 Abschnitt 7).
 */
export function serveProblems(config: BackupConfig): string[] {
  if (config.storage.kind !== 's3' || config.register.heartbeat.kind === 'http') return [];
  return ['FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: Pflicht bei s3 für den Zeitplan (serve)'];
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): ConfigResult {
  // Alte Einstellungsnamen zuerst (ADR 0063): sonst liefen Fristen, Sperre und Zeitplan still mit Vorgaben.
  const legacy = findLegacyEnvNames(env);
  if (legacy.length > 0) return { ok: false, problems: [legacyEnvMessage(legacy)] };
  const parsed = EnvSchema.safeParse(env);
  // Nur der Name aus dem Pfad und die feste Regel; die Meldung von Zod bleibt außen vor.
  const fieldProblems = parsed.success
    ? []
    : [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter(isName))].map(problem);
  const problems = [...new Set([...fieldProblems, ...crossProblems(env)])];
  if (!parsed.success || problems.length > 0) return { ok: false, problems };
  return { ok: true, config: configOf(parsed.data) };
}
