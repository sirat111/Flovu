import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { z } from 'zod';
import { resolveDatabaseSsl } from './database-tls.js';
import {
  createPool,
  type Database,
  logDatabaseError,
  type PoolConfig,
  runInTransactionOn,
  TIMEOUT_FIELDS,
  type Tx,
} from './pool-core.js';
import * as schema from './schema/index.js';

// Pool und drizzle-Handle bleiben modulintern: der einzige Weg zu Tabellen ist `withTenant`. Benannte
// Ausnahmen ohne Tenant-Kontext: die Auth-Resolver (Token → Tenant) und `pingDatabase` (ohne Tabelle).
// Die Laufzeitrolle `fluvo_app` umgeht RLS nicht. Eine weitere benannte Ausnahme ist `withOperator` unter
// `@fluvo/db/operator` (ADR 0069 A): eigener Pool, angemeldet als `fluvo_operator`, ohne Tenant-Kontext; er baut
// nur auf `pool-core.ts` auf und erreicht dieses Modul nie.
//
// Kein stiller Rueckfall auf eine Default-Datenbank im Betrieb: Defaults gelten nur mit
// Testkennzeichen; sonst scheitert der Start laut, ohne Werte in der Meldung.
// `FLOVU_PG_POOL_MAX` erlaubt Tests eine Pool-Groesse von 1, ohne den Pool zu exportieren.

// Die allgemeinen Teile stehen in `pool-core.ts`; die bisherigen Importe aus diesem Modul bleiben gueltig.
export {
  createPool,
  type Database,
  logDatabaseError,
  type PoolConfig,
  type PoolErrorLogEntry,
  poolOptions,
  runInTransactionOn,
  safeErrorParts,
  setDatabaseErrorLog,
  TIMEOUT_FIELDS,
  type Tx,
} from './pool-core.js';

const ProdEnvSchema = z.object({
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLOVU_APP_USER: z.string().min(1),
  FLOVU_APP_PASSWORD: z.string().min(1),
  FLOVU_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
  ...TIMEOUT_FIELDS,
});

const TestEnvSchema = z.object({
  PGHOST: z.string().min(1).default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1).default('fluvo_test'),
  FLOVU_APP_USER: z.string().min(1).default('fluvo_app'),
  FLOVU_APP_PASSWORD: z.string().default(''),
  FLOVU_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
  ...TIMEOUT_FIELDS,
});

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
    user: e.FLOVU_APP_USER,
    password: e.FLOVU_APP_PASSWORD,
    lockTimeoutMs: e.FLOVU_LOCK_TIMEOUT_MS,
    statementTimeoutMs: e.FLOVU_STATEMENT_TIMEOUT_MS,
    queryTimeoutBufferMs: e.FLOVU_QUERY_TIMEOUT_BUFFER_MS,
    ssl: tls.ssl,
    ...(e.FLOVU_PG_POOL_MAX !== undefined ? { max: e.FLOVU_PG_POOL_MAX } : {}),
  };
}

// Fuer den Server-Start: die DB-Umgebung pruefen, ohne die Zugangsdaten herauszugeben.
export function assertDatabaseEnv(env: NodeJS.ProcessEnv): void {
  resolvePoolConfig(env);
}

let poolInstance: Pool | undefined;

export function getPool(): Pool {
  poolInstance ??= createPool(resolvePoolConfig(process.env), logDatabaseError);
  return poolInstance;
}

let dbInstance: Database | undefined;

export function getDb(): Database {
  dbInstance ??= drizzle(getPool(), { schema });
  return dbInstance;
}

// Transaktion auf dem Laufzeit-Pool; verwirft die Verbindung bei jedem Fehler (siehe `runInTransactionOn` in
// `pool-core.ts`).
export async function runInTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runInTransactionOn(getPool(), fn);
}
