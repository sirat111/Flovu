import { Client, type ClientConfig } from 'pg';
import { z } from 'zod';
import { safeErrorParts, TIMEOUT_FIELDS } from '../pool.js';
import { MaintenanceSetupError } from './errors.js';
import type { MaintenanceClient } from './transaction.js';

// Eine einzelne Verbindung als Migrator-Rolle fuer die Betreiber-Skripte (z. B. `pnpm tenant:create`).
// `pg` bleibt so in `packages/db` (Regel no-direct-pg). Welche Datenbank gemeint ist, sagt allein die
// Umgebung; ob das Skript dort laufen darf, prueft der Aufrufer vorher.

const MaintenanceEnvSchema = z.object({
  PGHOST: z.string().min(1),
  // Kein Standard-Port (wie im Betrieb): Ein vergessenes PGPORT traefe sonst still eine andere Datenbank.
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLUVO_MIGRATOR_USER: z.string().min(1),
  // Leer liesse pg still auf PGPASSWORD oder ~/.pgpass ausweichen.
  FLUVO_MIGRATOR_PASSWORD: z.string().min(1),
  // Dieselben Grenzen wie der Laufzeit-Pool: eine Sperre oder Abfrage scheitert nach Sekunden laut.
  ...TIMEOUT_FIELDS,
});

export type MaintenanceConnectionConfig = ClientConfig & {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly options: string;
  readonly query_timeout: number;
};

const CONNECT_TIMEOUT_MS = 5000;
// Ohne Angabe wartet das Betriebssystem bis zur ersten Keepalive-Probe oft zwei Stunden.
const KEEP_ALIVE_INITIAL_DELAY_MS = 10_000;

export function maintenanceConnectionConfig(
  env: Readonly<Record<string, string | undefined>>,
): MaintenanceConnectionConfig {
  const parsed = MaintenanceEnvSchema.safeParse(env);
  if (!parsed.success) {
    // Nur die Namen der Variablen, nie ihre Werte.
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))].join(
      ', ',
    );
    throw new MaintenanceSetupError(
      `Datenbank-Umgebung fuer die Wartung fehlt oder ist ungueltig (pruefe: ${fields}; Vorlage .env.example).`,
    );
  }
  const e = parsed.data;
  return {
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLUVO_MIGRATOR_USER,
    password: e.FLUVO_MIGRATOR_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    // Eine tote Verbindung (Tunnel weg, NAT-Eintrag verworfen) faellt so auf, statt still zu haengen.
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_INITIAL_DELAY_MS,
    options: `-c lock_timeout=${e.FLUVO_LOCK_TIMEOUT_MS} -c statement_timeout=${e.FLUVO_STATEMENT_TIMEOUT_MS}`,
    // Antwortet eine halb offene Verbindung nie, bricht erst dieses Limit im Client ab.
    query_timeout: e.FLUVO_STATEMENT_TIMEOUT_MS + e.FLUVO_QUERY_TIMEOUT_BUFFER_MS,
  };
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
