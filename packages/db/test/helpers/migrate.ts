import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Client } from 'pg';

// Wendet die SQL-Migrationen als Eigentuemer-Rolle (`fluvo_migrator`) an — der Schritt, den
// `resetDatabase` (global-setup.db.ts, pnpm demo) faehrt (AP-018, architect-Entscheidung 7). EINZIGER
// Mechanismus ist drizzle-kits Migrator mit dem Ledger `drizzle.__drizzle_migrations`: derselbe
// Runner wie `pnpm db:migrate` (CLI), hier programmatisch ueber `drizzle-orm/node-postgres/migrator`
// (Unterpaket von `drizzle-orm`, keine neue Abhaengigkeit). So fuehrt auch das Test-Setup das Ledger
// und baut deterministisch neu auf.

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

export async function applyMigrations(client: Client): Promise<void> {
  const db = drizzle(client);
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}
