import { Client, type ClientConfig } from 'pg';
import { z } from 'zod';
import { resolveDatabaseSsl, type DatabaseSsl } from '../database-tls.js';
import { safeErrorParts, TIMEOUT_FIELDS } from '../pool.js';
import { MaintenanceSetupError } from './errors.js';
import type { MaintenanceClient } from './transaction.js';

// Eine einzelne Verbindung als Migrator-Rolle fuer die Betreiber-Skripte (z. B. `pnpm tenant:create`)
// und den Umbau-Laeufer. `pg` bleibt so in `packages/db` (Regel no-direct-pg). Welche Datenbank gemeint
// ist, sagt allein die Umgebung; ob das Skript dort laufen darf, prueft der Aufrufer vorher.

const MIGRATOR_ACCESS_FIELDS = {
  PGHOST: z.string().min(1),
  // Kein Standard-Port (wie im Betrieb): Ein vergessenes PGPORT traefe sonst still eine andere Datenbank.
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLOVU_MIGRATOR_USER: z.string().min(1),
  // Leer liesse pg still auf PGPASSWORD oder ~/.pgpass ausweichen.
  FLOVU_MIGRATOR_PASSWORD: z.string().min(1),
};

const MaintenanceEnvSchema = z.object({
  ...MIGRATOR_ACCESS_FIELDS,
  // Dieselben Grenzen wie der Laufzeit-Pool: eine Sperre oder Abfrage scheitert nach Sekunden laut.
  ...TIMEOUT_FIELDS,
});

// Der Umbau hat eigene Fristen (Q66): Eine Sperre gibt er nach Sekunden auf, statt den laufenden Betrieb
// hinter sich warten zu lassen; ein einzelner Schritt darf dagegen lange dauern. Die Fristen des
// Laufzeit-Pools gelten hier bewusst nicht. positive(): 0 hiesse in PostgreSQL "kein Limit".
const MigrationEnvSchema = z.object({
  ...MIGRATOR_ACCESS_FIELDS,
  FLOVU_MIGRATE_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  FLOVU_MIGRATE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
});

export type MaintenanceConnectionConfig = ClientConfig & {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly options: string;
  readonly query_timeout: number;
  readonly ssl: DatabaseSsl;
};
// Dieselbe Form; der Name sagt, fuer welchen Weg die Fristen gelten.
export type MigrationConnectionConfig = MaintenanceConnectionConfig;

const CONNECT_TIMEOUT_MS = 5000;
// Ohne Angabe wartet das Betriebssystem bis zur ersten Keepalive-Probe oft zwei Stunden.
const KEEP_ALIVE_INITIAL_DELAY_MS = 10_000;
// Abstand des Client-Limits zum Server-Limit beim Umbau, wie der Standard des Laufzeit-Pools.
const MIGRATION_QUERY_TIMEOUT_BUFFER_MS = 5000;

type Env = Readonly<Record<string, string | undefined>>;

interface MigratorAccess {
  readonly PGHOST: string;
  readonly PGPORT: number;
  readonly PGDATABASE: string;
  readonly FLOVU_MIGRATOR_USER: string;
  readonly FLOVU_MIGRATOR_PASSWORD: string;
}

// Prueft Zugang und TLS-Einstellung in einem Durchgang, damit der Start alle Probleme auf einmal nennt.
// Nur die Namen der Variablen, nie ihre Werte oder einen Pfad.
function parseMigratorEnv<T extends MigratorAccess>(
  schema: z.ZodType<T>,
  env: Env,
  purpose: string,
): { readonly env: T; readonly ssl: DatabaseSsl } {
  const parsed = schema.safeParse(env);
  const tls = resolveDatabaseSsl(env);
  if (!parsed.success || !tls.ok) {
    const fields = [
      ...new Set([
        ...(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.') || '(root)')),
        ...(tls.ok ? [] : tls.fields),
      ]),
    ].join(', ');
    throw new MaintenanceSetupError(
      `Datenbank-Umgebung fuer ${purpose} fehlt oder ist ungueltig (pruefe: ${fields}; Vorlage .env.example).`,
    );
  }
  return { env: parsed.data, ssl: tls.ssl };
}

function migratorConnectionConfig(
  access: MigratorAccess,
  ssl: DatabaseSsl,
  limits: { readonly lockTimeoutMs: number; readonly statementTimeoutMs: number },
  queryTimeoutBufferMs: number,
): MaintenanceConnectionConfig {
  return {
    host: access.PGHOST,
    port: access.PGPORT,
    database: access.PGDATABASE,
    user: access.FLOVU_MIGRATOR_USER,
    password: access.FLOVU_MIGRATOR_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    // Eine tote Verbindung (Tunnel weg, NAT-Eintrag verworfen) faellt so auf, statt still zu haengen.
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_INITIAL_DELAY_MS,
    options: `-c lock_timeout=${limits.lockTimeoutMs} -c statement_timeout=${limits.statementTimeoutMs}`,
    // Antwortet eine halb offene Verbindung nie, bricht erst dieses Limit im Client ab.
    query_timeout: limits.statementTimeoutMs + queryTimeoutBufferMs,
    // Immer gesetzt, auch als `false`: Sonst entschiede node-pg selbst nach PGSSLMODE (Q32).
    ssl,
  };
}

export function maintenanceConnectionConfig(env: Env): MaintenanceConnectionConfig {
  const { env: e, ssl } = parseMigratorEnv(MaintenanceEnvSchema, env, 'die Wartung');
  return migratorConnectionConfig(
    e,
    ssl,
    { lockTimeoutMs: e.FLOVU_LOCK_TIMEOUT_MS, statementTimeoutMs: e.FLOVU_STATEMENT_TIMEOUT_MS },
    e.FLOVU_QUERY_TIMEOUT_BUFFER_MS,
  );
}

// Verbindung des Umbau-Laeufers (`apps/api/ops/migrate.ts`, Migrationen auf dem Server).
export function migrationConnectionConfig(env: Env): MigrationConnectionConfig {
  const { env: e, ssl } = parseMigratorEnv(MigrationEnvSchema, env, 'den Umbau');
  return migratorConnectionConfig(
    e,
    ssl,
    {
      lockTimeoutMs: e.FLOVU_MIGRATE_LOCK_TIMEOUT_MS,
      statementTimeoutMs: e.FLOVU_MIGRATE_STATEMENT_TIMEOUT_MS,
    },
    MIGRATION_QUERY_TIMEOUT_BUFFER_MS,
  );
}

export interface MaintenanceConnection {
  readonly client: MaintenanceClient;
  close(): Promise<void>;
}

function reportConnectionError(error: unknown): void {
  process.stderr.write(
    `${JSON.stringify({ event: 'db_maintenance_connection_error', ...safeErrorParts(error) })}\n`,
  );
}

export async function openMaintenanceConnection(
  env: Readonly<Record<string, string | undefined>>,
): Promise<MaintenanceConnection> {
  const client = new Client(maintenanceConnectionConfig(env));
  // Ohne Zuhoerer beendet ein Verbindungsabriss den Prozess als unbehandelter Fehler; die laufende
  // Abfrage scheitert ohnehin selbst. Gemeldet werden nur Klasse und Code.
  client.on('error', reportConnectionError);
  try {
    await client.connect();
  } catch (error) {
    // Aufraeumen nach gescheitertem connect(); ein Fehler dabei aendert nichts am Grund unten, wird aber
    // ueber denselben Weg wie Verbindungsfehler gemeldet (nur Klasse und Code).
    await client.end().catch(reportConnectionError);
    // Ohne den Text des Treibers (er kann Host und Rolle tragen), nur der gefilterte Code — etwa 28P01
    // fuer ein falsches Passwort oder ECONNREFUSED fuer eine nicht laufende Datenbank.
    const { code } = safeErrorParts(error);
    throw new MaintenanceSetupError(
      code === undefined ? 'Datenbank nicht erreichbar' : `Datenbank nicht erreichbar (${code})`,
    );
  }
  return { client, close: () => client.end() };
}
