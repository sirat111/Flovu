import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';
import * as schema from './schema/index.js';

// Pool und drizzle-Handle bleiben modulintern: der einzige Weg zur Datenbank ist `withTenant`. Die
// Laufzeitrolle `fluvo_app` umgeht RLS nicht.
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

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

let dbInstance: Database | undefined;

export function getDb(): Database {
  if (dbInstance === undefined) {
    const config = resolvePoolConfig(process.env);
    // Als Startoption, damit die Limits fuer jede Verbindung des Pools gelten.
    const pool = new Pool({
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.user,
      password: config.password,
      ...(config.max !== undefined ? { max: config.max } : {}),
      options: `-c lock_timeout=${config.lockTimeoutMs} -c statement_timeout=${config.statementTimeoutMs}`,
    });
    dbInstance = drizzle(pool, { schema });
  }
  return dbInstance;
}
