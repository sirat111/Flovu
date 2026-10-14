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
// Die Liefergebiets-/Oeffnungszeiten-Tabellen (AP-020, Migration 0003) stehen ebenfalls hier: solange
// es sie nicht gibt, ist `drop table if exists` wirkungslos; ab Migration 0003 werden sie beim
// deterministischen Neuaufbau mit verworfen. `drop ... cascade` loest die FK-Abhaengigkeiten
// (orders.delivery_zone_id → delivery_zones), die Reihenfolge in der Liste ist deshalb egal.
const FLUVO_TABLES = [
  // AP-027 (Migration 0009): Einladungen haengen per FK an users (cascade), hier explizit vor ihren
  // Eltern. In fruehen Phasen wirkungslos (`drop table if exists`).
  'invitations',
  // AP-026 (Migration 0008): HTTP-Grenze — Sitzungen haengen per FK an users/devices (cascade), hier
  // explizit vor ihren Eltern. In fruehen Phasen wirkungslos (`drop table if exists`).
  'auth_sessions',
  'auth_attempts',
  'users',
  'devices',
  // AP-024 (Migration 0007): Tresen-Abschluss. Haengen per FK an orders/staff_shifts/cash_settlements
  // (cascade), hier explizit vor ihren Eltern. In fruehen Phasen wirkungslos (`drop table if exists`).
  'cash_settlement_confirmations',
  'cash_settlements',
  'order_collections',
  'staff_shifts',
  // AP-022 (Migration 0005): Tagesabschluss. In fruehen Phasen wirkungslos (`drop table if exists`),
  // ab Migration 0005 beim deterministischen Neuaufbau mit verworfen.
  'business_day_closings',
  'closures',
  'opening_hours',
  'delivery_zone_areas',
  'delivery_zones',
  'order_customer_details',
  'order_items',
  // AP-023 (Migration 0006): Kopf-Stand je Fassung. Haengt per FK an `orders` (cascade), hier explizit.
  'order_revisions',
  'order_counters',
  'orders',
  // AP-021 (Migration 0004): Extras und ihre Aufpreise je Variante. In Phase 2 existieren sie noch
  // nicht, `drop table if exists` ist dann wirkungslos — so bleiben bestehende DB-Tests gruen, waehrend
  // die neuen Options-Tests aus dem richtigen Grund rot sind. `drop ... cascade` loest die
  // dreispaltigen Fremdschluessel auf `menu_options`/`menu_item_variants`, die Reihenfolge ist egal.
  'menu_option_variant_prices',
  'menu_options',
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
