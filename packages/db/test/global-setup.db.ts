import './load-env.js';
import { assertLocalTestDatabase } from './helpers/assert-local-db.js';
import { connectMigrator } from './helpers/db-clients.js';
import { resetDatabase } from './helpers/reset-database.js';

// Vitest globalSetup fuer das db-Projekt: Vor dem ersten DB-Test wird die
// lokale Test-DB als Eigentuemer-Rolle `fluvo_migrator` deterministisch neu aufgebaut — Tabellen, Funktionen und
// Migrations-Ledger verworfen, Migrationen frisch angewendet (`resetDatabase`, gemeinsam mit
// `pnpm demo`). Laeuft einmal im Hauptprozess; `load-env.js` laedt die Umgebungsdatei (die
// Test-Worker laden sie separat ueber setupFiles). Ohne erreichbare DB scheitert der Lauf hier
// **laut** mit klarer Meldung. Betrifft nur die lokale Test-DB (PGDATABASE, Standard fluvo_test).

export default async function setup(): Promise<void> {
  // Schutz: nur auf lokaler Entwicklungs-/Test-DB droppen (bricht laut ab, bevor etwas passiert).
  assertLocalTestDatabase(process.env);
  const migrator = await connectMigrator();
  try {
    // Zweimal: Der zweite Neuaufbau trifft auf alles, was der erste angelegt hat. So faellt hier auf,
    // wenn eine Migration ein Objekt anlegt, das `resetDatabase` nicht verwirft — sonst erst im
    // E2E-Lauf und in `pnpm demo`, die mehrfach neu aufbauen.
    await resetDatabase(migrator);
    await resetDatabase(migrator);
  } finally {
    await migrator.end().catch(() => {});
  }
}
