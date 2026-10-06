import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';
import * as schema from './schema/index.js';

// Der Verbindungs-Pool und das drizzle-Handle sind **modulintern** — sie werden aus `@fluvo/db`
// nicht herausgegeben (Skill fluvo-multi-tenant: der einzige Weg zur Datenbank ist `withTenant`).
// Die Laufzeitrolle ist `fluvo_app`; sie umgeht die Zeilen-Sicherheit nicht, RLS greift immer.
// Zugangsdaten aus der Umgebung, nie aus dem Repo. Der Pool wird **lazy** beim ersten `withTenant`
// erzeugt; die Umgebung wird dann einmal mit Zod geprueft.
//
// Kein stiller Rueckfall auf eine Default-Datenbank im Betrieb (security.md): Default-Werte gelten
// NUR mit Testkennzeichen (VITEST bzw. NODE_ENV=test). Fehlt im Betrieb ein Wert, scheitert der
// Start LAUT — mit den fehlenden Variablennamen, ohne Werte/Geheimnisse in der Meldung.
// `FLUVO_PG_POOL_MAX` ist eine interne, nicht exportierte Stellschraube (Standard: pg-Default),
// damit Tests die Pool-Groesse minimal-invasiv auf 1 setzen koennen (kein Export des Pools).

// Im Betrieb Pflicht (keine Defaults).
const ProdEnvSchema = z.object({
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLUVO_APP_USER: z.string().min(1),
  FLUVO_APP_PASSWORD: z.string().min(1),
  FLUVO_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
});

// Nur mit Testkennzeichen: sichere lokale Defaults, damit DB-Tests ohne vollstaendige Umgebung laufen.
const TestEnvSchema = z.object({
  PGHOST: z.string().min(1).default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1).default('fluvo_test'),
  FLUVO_APP_USER: z.string().min(1).default('fluvo_app'),
  FLUVO_APP_PASSWORD: z.string().default(''),
  FLUVO_PG_POOL_MAX: z.coerce.number().int().positive().optional(),
});

export interface PoolConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly max?: number;
}

// Echter Wahrheitswert, nicht nur „gesetzt": VITEST='' oder 'false' zaehlt NICHT als Testlauf
// (sonst wuerde ein leer gesetztes VITEST im Betrieb versehentlich die Default-DB erlauben).
function isTestEnvironment(env: NodeJS.ProcessEnv): boolean {
  return env['VITEST'] === 'true' || env['NODE_ENV'] === 'test';
}

export function resolvePoolConfig(env: NodeJS.ProcessEnv): PoolConfig {
  const schemaForEnv = isTestEnvironment(env) ? TestEnvSchema : ProdEnvSchema;
  const parsed = schemaForEnv.safeParse(env);
  if (!parsed.success) {
    // Nur die betroffenen Variablennamen nennen — keine Werte/Geheimnisse in der Meldung.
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
    ...(e.FLUVO_PG_POOL_MAX !== undefined ? { max: e.FLUVO_PG_POOL_MAX } : {}),
  };
}

export type Database = NodePgDatabase<typeof schema>;
// Transaktions-Handle, wie es `db.transaction(async (tx) => …)` hereinreicht.
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

let dbInstance: Database | undefined;

export function getDb(): Database {
  if (dbInstance === undefined) {
    const config = resolvePoolConfig(process.env);
    const pool = new Pool(config);
    dbInstance = drizzle(pool, { schema });
  }
  return dbInstance;
}
