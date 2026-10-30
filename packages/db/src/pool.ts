import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig as PgPoolConfig } from 'pg';
import { z } from 'zod';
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
const TIMEOUT_FIELDS = {
  FLUVO_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  FLUVO_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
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
}

// Echter Wahrheitswert statt „gesetzt": ein leeres VITEST im Betrieb darf die Default-DB nicht
// freischalten.
function isTestEnvironment(env: NodeJS.ProcessEnv): boolean {
  return env['VITEST'] === 'true' || env['NODE_ENV'] === 'test';
}

export function resolvePoolConfig(env: NodeJS.ProcessEnv): PoolConfig {
  const schemaForEnv = isTestEnvironment(env) ? TestEnvSchema : ProdEnvSchema;
  const parsed = schemaForEnv.safeParse(env);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))].join(
      ', ',
    );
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
// `statement_timeout` wirkt nur im Server. Antwortet eine halb offene Verbindung nie (Server eingefroren,
// Failover, NAT-Eintrag verworfen), bricht erst dieses Limit im Client ab. Verworfen wird die Verbindung
// danach nur auf dem direkten Pool-Weg (`pool.query`, etwa der Ping); in Transaktionen (`withTenant` ueber
// drizzle) geht sie heute unverworfen an den Pool zurueck. Der Puffer laesst dem Abbruch des Servers Vorrang.
const QUERY_TIMEOUT_BUFFER_MS = 5_000;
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
    query_timeout: config.statementTimeoutMs + QUERY_TIMEOUT_BUFFER_MS,
    // TCP-Keepalive laesst tote Verbindungen im Leerlauf auffallen, statt sie spaeter auszugeben.
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_INITIAL_DELAY_MS,
    options: `-c lock_timeout=${config.lockTimeoutMs} -c statement_timeout=${config.statementTimeoutMs}`,
  };
}

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface PoolErrorLogEntry {
  readonly event: 'db_pool_idle_error';
  readonly name: string;
  readonly code?: string;
}

// Name und Code nur in der erwarteten Form (Klassenname, SQLSTATE, Node-Fehlercode): der Fehlertext und
// alles Abweichende kann Verbindungsdaten tragen und bleibt draussen.
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Z0-9_]{1,32}$/;

function idleErrorLogEntry(error: unknown): PoolErrorLogEntry {
  if (!(error instanceof Error)) return { event: 'db_pool_idle_error', name: 'unknown' };
  const name = SAFE_NAME.test(error.name) ? error.name : 'unknown';
  const code: unknown = 'code' in error ? error.code : undefined;
  if (code === undefined) return { event: 'db_pool_idle_error', name };
  const safeCode = typeof code === 'string' && SAFE_CODE.test(code) ? code : 'unknown';
  return { event: 'db_pool_idle_error', name, code: safeCode };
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
    log(idleErrorLogEntry(error));
  });
  return pool;
}

let dbInstance: Database | undefined;

export function getDb(): Database {
  if (dbInstance === undefined) {
    const pool = createPool(resolvePoolConfig(process.env));
    dbInstance = drizzle(pool, { schema });
  }
  return dbInstance;
}
