import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Restaurant (Mandant). Umfang dieser Scheibe: id, name, timezone, created_at (AP-017).
// RLS/Policy/Grants werden in der Migration 0000 von Hand gesetzt (gleiche Datei wie die Tabelle).
export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
