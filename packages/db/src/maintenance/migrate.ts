import { fileURLToPath } from 'node:url';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { z } from 'zod';
import { pgError } from '../append-order-event.js';
import { safeErrorParts } from '../pool.js';
import type { MigrationConnectionConfig } from './connection.js';

// Umbau-Laeufer fuer den Server: wendet die Migrationen mit dem Migrator von drizzle-orm an — demselben
// Mechanismus und demselben Ledger (`drizzle.__drizzle_migrations`) wie `pnpm db:migrate` (drizzle-kit)
// und das Test-Setup. Im Umbau-Image braucht es dafuer kein drizzle-kit. Der Migrator wendet alle offenen
// Migrationen in einer Transaktion an: Scheitert ein Schritt, ist keiner angewandt.
//
// Die Zahl der angewandten Migrationen meldet der Migrator nicht; sie ergibt sich aus dem Ledger vorher
// und nachher.

export type MigrateDatabaseResult =
  | { readonly ok: true; readonly applied: number }
  | { readonly ok: false; readonly error: 'lock_timeout' };

export interface MigrateDatabaseOptions {
  // Nur fuer Tests: eigene Migrationen mit eigenem Ledger, damit das echte unberuehrt bleibt.
  readonly migrationsFolder?: string;
  readonly migrationsSchema?: string;
}

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../migrations', import.meta.url));
const LEDGER_SCHEMA = 'drizzle';
const LEDGER_TABLE = '__drizzle_migrations';
// SQLSTATE lock_not_available: Die Sperrfrist (`lock_timeout`) ist abgelaufen.
const LOCK_NOT_AVAILABLE = '55P03';

const CountRowSchema = z.object({ n: z.number().int().nonnegative() });

async function ledgerRows(db: NodePgDatabase, schema: string): Promise<number> {
  // Vor dem ersten Lauf gibt es das Ledger noch nicht; der Migrator legt es selbst an.
  const exists = await db.execute(
    sql`select count(*)::int as n from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid = c.relnamespace
         where n.nspname = ${schema} and c.relname = ${LEDGER_TABLE} and c.relkind = 'r'`,
  );
  if (CountRowSchema.parse(exists.rows[0]).n === 0) return 0;
  const counted = await db.execute(
    sql`select count(*)::int as n from ${sql.identifier(schema)}.${sql.identifier(LEDGER_TABLE)}`,
  );
  return CountRowSchema.parse(counted.rows[0]).n;
}

function reportConnectionError(error: unknown): void {
  process.stderr.write(
    `${JSON.stringify({ event: 'db_migrate_connection_error', ...safeErrorParts(error) })}\n`,
  );
}

// drizzle wickelt den Fehler einer Abfrage ein; sein Text traegt die ganze SQL-Anweisung. Weiter geht der
// Fehler des Treibers mit SQLSTATE, damit der Aufrufer Klasse und Code melden kann.
function driverError(error: unknown): unknown {
  return error instanceof DrizzleQueryError && error.cause !== undefined ? error.cause : error;
}

export async function migrateDatabase(
  config: MigrationConnectionConfig,
  options: MigrateDatabaseOptions = {},
): Promise<MigrateDatabaseResult> {
  const schema = options.migrationsSchema ?? LEDGER_SCHEMA;
  const client = new Client(config);
  // Ohne Zuhoerer beendet ein Verbindungsabriss den Prozess als unbehandelter Fehler; die laufende
  // Abfrage scheitert ohnehin selbst.
  client.on('error', reportConnectionError);
  try {
    await client.connect();
    const db = drizzle(client);
    const before = await ledgerRows(db, schema);
    try {
      await migrate(db, {
        migrationsFolder: options.migrationsFolder ?? MIGRATIONS_FOLDER,
        migrationsSchema: schema,
      });
    } catch (error) {
      // Die Transaktion ist zurueckgerollt: Kein Schritt ist angewandt, ein neuer Versuch ist gefahrlos.
      if (pgError(error).code === LOCK_NOT_AVAILABLE) return { ok: false, error: 'lock_timeout' };
      throw error;
    }
    const after = await ledgerRows(db, schema);
    return { ok: true, applied: after - before };
  } catch (error) {
    throw driverError(error);
  } finally {
    // Ein Fehler beim Abbau aendert nichts am Ergebnis; er wird wie ein Verbindungsfehler gemeldet.
    await client.end().catch(reportConnectionError);
  }
}
