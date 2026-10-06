import { boolean, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';

// Restaurant (Mandant). Umfang AP-017: id, name, timezone, created_at. AP-019 ergaenzt zwei
// Einstellungen je Restaurant mit Standardwert (Leitlinie ADR 0019, Runde 57): `require_name_takeaway`
// (Name bei Mitnehmen Pflicht? Standard aus) und `business_day_cutoff` (Tagesgrenze des Geschaeftstags
// in `timezone`, Standard 04:00 — alles davor zaehlt zum Vortag). RLS/Policy/Grants setzen die
// Migrationen 0000/0002 von Hand (gleiche Datei wie die Tabelle bzw. Spalten).
export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  requireNameTakeaway: boolean('require_name_takeaway').notNull().default(false),
  businessDayCutoff: time('business_day_cutoff').notNull().default('04:00'),
});
