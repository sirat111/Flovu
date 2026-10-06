import { integer, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Die eine Karte je Tenant (AP-018, K5, [FEST 3]). `unique (tenant_id)` erzwingt „genau eine Karte"
// nicht nur als Prosa. Zusaetzlich `unique (tenant_id, id)` als Ziel der zusammengesetzten
// Fremdschluessel der Kind-Tabellen. RLS/Policy/Grants setzt die Migration 0001 von Hand.
export const menus = pgTable(
  'menus',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('menus_tenant_id_uq').on(t.tenantId),
    unique('menus_tenant_id_id_uq').on(t.tenantId, t.id),
  ],
);
