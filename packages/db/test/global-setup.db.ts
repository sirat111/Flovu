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

// Zwei Projekte nutzen dieses Setup (`db` und `db-operator`, vitest.config.ts). Vitest ruft es je Projekt im selben
// Hauptprozess nacheinander auf, bevor ein Test laeuft; der zweite Aufbau waere nur doppelte Arbeit.
const RESET_DONE = Symbol.for('fluvo.test-db.reset-done');

export default async function setup(): Promise<void> {
  if (Reflect.get(globalThis, RESET_DONE) === true) return;
  // Schutz: nur auf lokaler Entwicklungs-/Test-DB droppen (bricht laut ab, bevor etwas passiert).
  assertLocalTestDatabase(process.env);
  const migrator = await connectMigrator();
  try {
    // Zweimal: Der zweite Neuaufbau trifft auf alles, was der erste angelegt hat. So faellt hier auf,
    // wenn eine Migration ein Objekt anlegt, das `resetDatabase` nicht verwirft — sonst erst im
    // E2E-Lauf und in `pnpm demo`, die mehrfach neu aufbauen.
    await resetDatabase(migrator);
    await resetDatabase(migrator);
    Reflect.set(globalThis, RESET_DONE, true);
  } finally {
    await migrator.end().catch(() => {});
  }
}
