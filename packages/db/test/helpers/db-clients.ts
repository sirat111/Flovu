import { Client } from 'pg';
import { z } from 'zod';

// Gemeinsame Verbindungs-Helfer fuer die DB-Tests. Zwei Rollen, getrennt mit Absicht
// (docs/entwicklung.md §4): `fluvo_app` (Laufzeitrolle, RLS greift) und `fluvo_migrator`
// (Eigentuemer, legt Seeds/Migrationen an). Zugangsdaten kommen aus der lokalen Umgebungsdatei
// (load-env.ts / global-setup), nie aus dem Repo. Ohne erreichbare DB scheitert der Lauf **laut**
// mit klarer Meldung (kein stilles Ueberspringen, kein Mock — RLS laesst sich nicht mocken).

const EnvSchema = z.object({
  PGHOST: z.string().min(1).default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().min(1).default('fluvo_test'),
  FLOVU_APP_USER: z.string().min(1).default('fluvo_app'),
  FLOVU_APP_PASSWORD: z.string().default(''),
  FLOVU_MIGRATOR_USER: z.string().min(1).default('fluvo_migrator'),
  FLOVU_MIGRATOR_PASSWORD: z.string().default(''),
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
    user: e.FLOVU_APP_USER,
    password: e.FLOVU_APP_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

export function newMigratorClient(): Client {
  const e = env();
  return new Client({
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLOVU_MIGRATOR_USER,
    password: e.FLOVU_MIGRATOR_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

// Die nur lesende Sicherungsrolle (ADR 0062 D3), fuer Tests, die lesen wollen wie der Sicherungs-Container. Name und
// Passwort stehen nur in der Test-Umgebung; fehlen sie, scheitert der Test laut.
export function newBackupClient(): Client {
  const e = env();
  const user = process.env['FLOVU_BACKUP_USER'];
  const password = process.env['FLOVU_BACKUP_PASSWORD'];
  if (user === undefined || user === '' || password === undefined || password === '') {
    throw new Error('FLOVU_BACKUP_USER und FLOVU_BACKUP_PASSWORD fehlen in der Test-Umgebung.');
  }
  return new Client({
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user,
    password,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

// Testdateien ausserhalb packages/db importieren `pg` nicht selbst (Regel no-direct-pg); sie
// typisieren ihre Verbindungen ueber diesen Alias.
export type DbClient = Client;

export async function connectOrFail(client: Client): Promise<Client> {
  try {
    await client.connect();
    return client;
  } catch (error: unknown) {
    // Aufraeumen nach fehlgeschlagenem connect(); der folgende throw ist der aussagekraeftige Fehler.
    await client.end().catch(() => {});
    // Ohne Meldungstext (er kann Rollen- oder Rechnernamen tragen), aber mit dem SQLSTATE bzw. dem Fehlercode des
    // Treibers: Eine abgewiesene Anmeldung (etwa 53300, Verbindungsgrenze einer Rolle erreicht) sah sonst aus wie
    // eine fehlende Datenbank.
    throw new Error(`DB nicht erreichbar (${connectErrorCode(error)}) — pnpm db:up`);
  }
}

function connectErrorCode(error: unknown): string {
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'ohne Code';
}

export function connectMigrator(): Promise<Client> {
  return connectOrFail(newMigratorClient());
}

export function connectApp(): Promise<Client> {
  return connectOrFail(newAppClient());
}

export function connectBackup(): Promise<Client> {
  return connectOrFail(newBackupClient());
}

// Fuer afterAll: schliesst eine Verbindung, falls beforeAll sie aufgebaut hat. Ein Fehler beim
// Schliessen ist hier ohne Belang — der Testlauf endet ohnehin.
export async function closeQuietly(client: Client | undefined): Promise<void> {
  if (client) await client.end().catch(() => {});
}

// Fuehrt `fn` als Tenant `tenantId` aus: SET LOCAL app.tenant_id in einer Transaktion (Muster
// withTenant), damit die Lese-Pfade der Tests unter gesetztem Tenant laufen. Nur fuer Tests —
// der Produktions-Zugang ist `withTenant` aus `@fluvo/db`.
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
