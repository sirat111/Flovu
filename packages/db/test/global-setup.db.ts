import './load-env.js';
import { assertLocalTestDatabase } from './helpers/assert-local-db.js';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { applyMigrations } from './helpers/migrate.js';

// Vitest globalSetup fuer das db-Projekt (AP-017, Bauschritt B5): Vor dem ersten DB-Test werden die
// Migrationen als Eigentuemer-Rolle `fluvo_migrator` angewendet. Laeuft einmal im Hauptprozess;
// `load-env.js` laedt die Umgebungsdatei (die Test-Worker laden sie separat ueber setupFiles).
// Ohne erreichbare DB scheitert der Lauf hier **laut** mit klarer Meldung.
//
// Fuer deterministische, wiederholbare Laeufe gegen die lokale Test-DB werden die fluvo-Tabellen
// zuvor verworfen (Policies/Indizes/angesammelte Seed-Zeilen fallen mit weg), danach frisch aus den
// Migrationen aufgebaut. Das betrifft nur die lokale Test-DB (PGDATABASE, Standard fluvo_test).
// Tabellennamen aus einer Liste gebildet — Absicht: das ist Test-Geruest, kein Produktions-/Migrationscode.
// Reihenfolge egal (drop ... cascade). Karten-Tabellen (AP-018) sind mit aufgefuehrt, damit der
// deterministische Neuaufbau sie ab Migration 0001 wieder mit verwirft; solange es sie nicht gibt,
// ist `drop table if exists` ein No-op. Ebenso die Bestell-Tabellen (AP-019, Migration 0002): sie
// existieren in Phase 2 noch nicht, `drop table if exists` ist dann wirkungslos — so bleiben die
// bestehenden DB-Tests gruen, waehrend die neuen Bestell-Tests aus dem richtigen Grund rot sind.
const FLUVO_TABLES = [
  'order_customer_details',
  'order_items',
  'order_counters',
  'orders',
  'menu_item_variants',
  'menu_items',
  'menu_categories',
  'menus',
  'event_dispatch',
  'order_events',
  'tenants',
];

export default async function setup(): Promise<void> {
  // Schutz: nur auf lokaler Entwicklungs-/Test-DB droppen (bricht laut ab, bevor etwas passiert).
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = await connectOrFail(newMigratorClient());
  try {
    const tableList = FLUVO_TABLES.map((t) => `"${t}"`).join(', ');
    await migrator.query(`drop table if exists ${tableList} cascade`);
    // Auch das Migrations-Ledger verwerfen, damit der drizzle-Migrator alle Migrationen frisch
    // (deterministisch) erneut anwendet und das Ledger neu fuehrt (architect-Entscheidung 7).
    await migrator.query(`drop schema if exists drizzle cascade`);
    await applyMigrations(migrator);
  } finally {
    await migrator.end().catch(() => {});
  }
}
