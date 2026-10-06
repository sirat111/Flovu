import { Client } from 'pg';
import { z } from 'zod';

// Gemeinsame Verbindungs-Helfer fuer die DB-Tests (AP-017). Zwei Rollen, getrennt mit Absicht
// (docs/entwicklung.md §4): `fluvo_app` (Laufzeitrolle, RLS greift) und `fluvo_migrator`
// (Eigentuemer, legt Seeds/Migrationen an). Zugangsdaten kommen aus der lokalen Umgebungsdatei
// (load-env.ts / global-setup), nie aus dem Repo. Ohne erreichbare DB scheitert der Lauf **laut**
// mit klarer Meldung (kein stilles Ueberspringen, kein Mock — RLS laesst sich nicht mocken).

const EnvSchema = z.object({
  PGHOST: z.string().min(1).default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1).default('fluvo_test'),
  FLUVO_APP_USER: z.string().min(1).default('fluvo_app'),
  FLUVO_APP_PASSWORD: z.string().default(''),
  FLUVO_MIGRATOR_USER: z.string().min(1).default('fluvo_migrator'),
  FLUVO_MIGRATOR_PASSWORD: z.string().default(''),
});

const CONNECT_TIMEOUT_MS = 2000;

function env(): z.infer<typeof EnvSchema> {
  return EnvSchema.parse(process.env);
}

export function newAppClient(): Client {
  const e = env();
  return new Client({
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLUVO_APP_USER,
    password: e.FLUVO_APP_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

export function newMigratorClient(): Client {
  const e = env();
  return new Client({
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLUVO_MIGRATOR_USER,
    password: e.FLUVO_MIGRATOR_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

export async function connectOrFail(client: Client): Promise<Client> {
  try {
    await client.connect();
    return client;
  } catch {
    // Aufraeumen nach fehlgeschlagenem connect(); der folgende throw ist der aussagekraeftige Fehler.
    await client.end().catch(() => {});
    // Bewusst ohne technische Details / Personendaten (vorhandenes Muster roles.db.test.ts).
    throw new Error('DB nicht erreichbar — pnpm db:up');
  }
}

// Fuehrt `fn` als Tenant `tenantId` aus: SET LOCAL app.tenant_id in einer Transaktion (Muster
// withTenant), damit die Lese-Pfade der Tests unter gesetztem Tenant laufen. Nur fuer Tests —
// der Produktions-Zugang ist `withTenant` aus `@fluvo/db` (Phase 3).
export async function runAsTenant<T>(
  client: Client,
  tenantId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('begin');
  try {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const result = await fn();
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}
