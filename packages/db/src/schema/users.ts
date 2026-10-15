import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Beschaeftigte eines Restaurants (ADR 0025). Beschaeftigtendaten: werden deaktiviert, nie von der
// Kundenloeschung erfasst. `pin_hash` ist nullable, weil der Inhaber sich per E-Mail-Link anmeldet.
// Kein Unique auf `pin_hash`: die Anmeldung waehlt erst die Person, dann den PIN.
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    role: text('role').notNull(),
    displayName: text('display_name').notNull(),
    pinHash: text('pin_hash'),
    email: text('email'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('users_tenant_id_id_uq').on(t.tenantId, t.id),
    // Genau ein aktiver Inhaber je Tenant — die DB sichert ab, was der Kern prueft. Partiell, damit
    // deaktivierte Inhaber als Historie bleiben.
    uniqueIndex('users_tenant_single_owner_uq')
      .on(t.tenantId)
      .where(sql`role = 'owner' and active`),
    check('users_role_ck', sql`role in ('owner', 'annahme')`),
  ],
);
