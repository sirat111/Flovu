import { integer, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Genau eine Karte je Tenant, in der DB erzwungen. RLS und Grants in Migration 0001.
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
