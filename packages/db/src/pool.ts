import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig as PgPoolConfig } from 'pg';
import { z } from 'zod';
import { resolveDatabaseSsl, type DatabaseSsl } from './database-tls.js';
import * as schema from './schema/index.js';

// Pool und drizzle-Handle bleiben modulintern: der einzige Weg zu Tabellen ist `withTenant`. Benannte
// Ausnahmen ohne Tenant-Kontext: die Auth-Resolver (Token → Tenant) und `pingDatabase` (ohne Tabelle).
// Die Laufzeitrolle `fluvo_app` umgeht RLS nicht.
//
// Kein stiller Rueckfall auf eine Default-Datenbank im Betrieb: Defaults gelten nur mit
// Testkennzeichen; sonst scheitert der Start laut, ohne Werte in der Meldung.
// `FLUVO_PG_POOL_MAX` erlaubt Tests eine Pool-Groesse von 1, ohne den Pool zu exportieren.

// Eine Aktion soll nach wenigen Sekunden laut scheitern statt an einer Sperre zu haengen.
// positive(): 0 hiesse in PostgreSQL "kein Limit" — das Gegenteil der Absicht.
export const TIMEOUT_FIELDS = {
  FLUVO_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  FLUVO_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  // Abstand des Client-Limits zum Server-Limit. Tests verkuerzen ihn, um das Client-Limit ohne lange
  // Wartezeit zu erreichen; als Aufschlag kann es nie vor dem Server-Limit greifen.
  FLUVO_QUERY_TIMEOUT_BUFFER_MS: z.coerce.number().int().positive().default(5000),
};

const ProdEnvSchema = z.object({
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLUVO_APP_USER: z.string().min(1),
  FLUVO_APP_PASSWORD: z.string().min(1),
  FLUVO_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
  ...TIMEOUT_FIELDS,
});

const TestEnvSchema = z.object({
  PGHOST: z.string().min(1).default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1).default('fluvo_test'),
  FLUVO_APP_USER: z.string().min(1).default('fluvo_app'),
  FLUVO_APP_PASSWORD: z.string().default(''),
  FLUVO_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
  ...TIMEOUT_FIELDS,
});

export interface PoolConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly max?: number;
  readonly lockTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly queryTimeoutBufferMs: number;
  // TLS zur Datenbank (Q32); die Zertifikatsdatei ist hier schon gelesen.
  readonly ssl: DatabaseSsl;
}

// Echter Wahrheitswert statt „gesetzt": ein leeres VITEST im Betrieb darf die Default-DB nicht
// freischalten.
function isTestEnvironment(env: NodeJS.ProcessEnv): boolean {
  return env['VITEST'] === 'true' || env['NODE_ENV'] === 'test';
}

export function resolvePoolConfig(env: NodeJS.ProcessEnv): PoolConfig {
  const schemaForEnv = isTestEnvironment(env) ? TestEnvSchema : ProdEnvSchema;
  const parsed = schemaForEnv.safeParse(env);
  const tls = resolveDatabaseSsl(env);
  if (!parsed.success || !tls.ok) {
    const fields = [
      ...new Set([
        ...(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.') || '(root)')),
        ...(tls.ok ? [] : tls.fields),
      ]),
    ].join(', ');
    throw new Error(
      `Datenbank-Umgebung fehlt oder ist ungueltig (pruefe: ${fields}; Vorlage .env.example). ` +
        'Im Betrieb gibt es keine Default-Datenbank.',
    );
  }
  const e = parsed.data;
  return {
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLUVO_APP_USER,
    password: e.FLUVO_APP_PASSWORD,
    lockTimeoutMs: e.FLUVO_LOCK_TIMEOUT_MS,
    statementTimeoutMs: e.FLUVO_STATEMENT_TIMEOUT_MS,
    queryTimeoutBufferMs: e.FLUVO_QUERY_TIMEOUT_BUFFER_MS,
    ssl: tls.ssl,
    ...(e.FLUVO_PG_POOL_MAX !== undefined ? { max: e.FLUVO_PG_POOL_MAX } : {}),
  };
}

// Fuer den Server-Start: die DB-Umgebung pruefen, ohne die Zugangsdaten herauszugeben.
export function assertDatabaseEnv(env: NodeJS.ProcessEnv): void {
  resolvePoolConfig(env);
}

// Wartet der Pool auf eine Verbindung (alle belegt, Datenbank nicht erreichbar), gibt er nach dieser Frist
// auf, statt die Anfrage endlos haengen zu lassen — fuer jeden Weg zur Datenbank.
const CONNECTION_TIMEOUT_MS = 5_000;
// Ohne Angabe wartet das Betriebssystem bis zur ersten Keepalive-Probe oft zwei Stunden.
const KEEP_ALIVE_INITIAL_DELAY_MS = 10_000;

// Optionen des pg-Pools aus der geprueften Konfiguration; rein, damit sie ohne Datenbank pruefbar sind. Die
// Limits gehen als Startoption mit, damit sie fuer jede Verbindung des Pools gelten.
export function poolOptions(config: PoolConfig): PgPoolConfig {
  return {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ...(config.max !== undefined ? { max: config.max } : {}),
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    // `statement_timeout` wirkt nur im Server. Antwortet eine halb offene Verbindung nie (Server eingefroren,
    // Failover, NAT-Eintrag verworfen), bricht erst dieses Limit im Client ab. Der Puffer laesst dem Abbruch
    // des Servers Vorrang.
    query_timeout: config.statementTimeoutMs + config.queryTimeoutBufferMs,
    // TCP-Keepalive laesst tote Verbindungen im Leerlauf auffallen, statt sie spaeter auszugeben.
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_INITIAL_DELAY_MS,
    options: `-c lock_timeout=${config.lockTimeoutMs} -c statement_timeout=${config.statementTimeoutMs}`,
    // Immer gesetzt, auch als `false`: Sonst entschiede node-pg selbst nach PGSSLMODE.
    ssl: config.ssl,
  };
}

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface PoolErrorLogEntry {
  readonly event: 'db_pool_idle_error' | 'db_pool_checked_out_error';
  readonly name: string;
  readonly code?: string;
}

// Name und Code nur in der erwarteten Form (Klassenname, SQLSTATE, Node-Fehlercode): der Fehlertext und
// alles Abweichende kann Verbindungsdaten tragen und bleibt draussen.
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Z0-9_]{1,32}$/;

export function safeErrorParts(error: unknown): { readonly name: string; readonly code?: string } {
  if (!(error instanceof Error)) return { name: 'unknown' };
  const name = SAFE_NAME.test(error.name) ? error.name : 'unknown';
  const code: unknown = 'code' in error ? error.code : undefined;
  if (code === undefined) return { name };
  const safeCode = typeof code === 'string' && SAFE_CODE.test(code) ? code : 'unknown';
  return { name, code: safeCode };
}

function errorLogEntry(event: PoolErrorLogEntry['event'], error: unknown): PoolErrorLogEntry {
  return { event, ...safeErrorParts(error) };
}

function writeToStderr(entry: PoolErrorLogEntry): void {
  process.stderr.write(`${JSON.stringify(entry)}
`);
}

// Faellt eine Verbindung im Leerlauf weg, meldet pg-pool das als 'error' am Pool und entfernt sie selbst.
// Ohne Zuhoerer beendet Node den Prozess; mit Zuhoerer bleibt es bei einem Protokolleintrag.
export function createPool(
  config: PoolConfig,
  log: (entry: PoolErrorLogEntry) => void = writeToStderr,
): Pool {
  const pool = new Pool(poolOptions(config));
  pool.on('error', (error: unknown) => {
    log(errorLogEntry('db_pool_idle_error', error));
  });
  return pool;
}

let errorLog: (entry: PoolErrorLogEntry) => void = writeToStderr;

// Der Pool entsteht beim ersten Zugriff irgendwo im Prozess, der Logger erst mit der App. Das Ziel wird
// deshalb je Meldung nachgeschlagen und gilt auch fuer einen schon bestehenden Pool.
export function setDatabaseErrorLog(log: (entry: PoolErrorLogEntry) => void = writeToStderr): void {
  errorLog = log;
}

let poolInstance: Pool | undefined;

export function getPool(): Pool {
  poolInstance ??= createPool(resolvePoolConfig(process.env), (entry) => {
    errorLog(entry);
  });
  return poolInstance;
}

let dbInstance: Database | undefined;

export function getDb(): Database {
  dbInstance ??= drizzle(getPool(), { schema });
  return dbInstance;
}

function logCheckedOutError(error: unknown): void {
  errorLog(errorLogEntry('db_pool_checked_out_error', error));
}

// Holt die Verbindung selbst, statt `transaction` auf dem Pool aufzurufen: drizzle ruft dort `begin` vor
// seinem `try` (scheitert es, ist die Verbindung verloren) und gibt sie auch nach einem Fehler als gesund
// zurueck. Das Client-Limit von pg beantwortet aber nur den Aufrufer, eine haengende Verbindung bliebe im
// Pool. Deshalb wird sie bei jedem Fehler verworfen, auch wenn sie noch gesund sein koennte: ob sie es ist,
// laesst sich von hier nicht unterscheiden. Auf einer einzelnen Verbindung fuehrt drizzle `begin`, `commit`
// und `rollback` weiter selbst.
export async function runInTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  // pg-pool lauscht nur an ruhenden Verbindungen. Ohne Zuhoerer wirft Node einen Abriss als unbehandelten
  // Fehler und beendet den Server; die laufende Abfrage scheitert ohnehin selbst.
  client.on('error', logCheckedOutError);
  let failed = true;
  try {
    const result = await drizzle(client, { schema }).transaction(fn);
    failed = false;
    return result;
  } finally {
    client.off('error', logCheckedOutError);
    client.release(failed);
  }
}
