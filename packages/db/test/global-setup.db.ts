import './load-env.js';
import { assertLocalTestDatabase } from './helpers/assert-local-db.js';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { resetDatabase } from './helpers/reset-database.js';

// Vitest globalSetup fuer das db-Projekt (AP-017, Bauschritt B5): Vor dem ersten DB-Test wird die
// lokale Test-DB als Eigentuemer-Rolle `fluvo_migrator` deterministisch neu aufgebaut — Tabellen und
// Migrations-Ledger verworfen, Migrationen frisch angewendet (`resetDatabase`, gemeinsam mit
// `pnpm demo`). Laeuft einmal im Hauptprozess; `load-env.js` laedt die Umgebungsdatei (die
// Test-Worker laden sie separat ueber setupFiles). Ohne erreichbare DB scheitert der Lauf hier
// **laut** mit klarer Meldung. Betrifft nur die lokale Test-DB (PGDATABASE, Standard fluvo_test).

export default async function setup(): Promise<void> {
  // Schutz: nur auf lokaler Entwicklungs-/Test-DB droppen (bricht laut ab, bevor etwas passiert).
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = await connectOrFail(newMigratorClient());
  try {
    await resetDatabase(migrator);
  } finally {
    await migrator.end().catch(() => {});
  }
}
