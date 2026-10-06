import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { menuCategories } from './menu-categories.js';
import { tenants } from './tenants.js';

// Gerichte (AP-018, K5). KEIN Preisfeld — der Preis liegt immer an der Variante (Runde 55, [FEST 9]).
// `tax_rate`/`allergens` sind betriebliche Werte (Aenderung nur Inhaber, mit Protokoll; der
// Grenzschutz der Werte ist die Zod-Union, die Spalte bleibt `text`/`jsonb`). `available` = „momentan
// aus"; `archived_at` = „entfernt = archiviert" (null = aktiv). Zusammengesetzter Fremdschluessel
// `(tenant_id, category_id)` auf `menu_categories(tenant_id, id)`. RLS/Grants setzt Migration 0001.
export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    taxRate: text('tax_rate').notNull(),
    allergens: jsonb('allergens')
      .notNull()
      .default(sql`'[]'::jsonb`),
    available: boolean('available').notNull().default(true),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [menuCategories.tenantId, menuCategories.id],
    }),
    unique('menu_items_tenant_id_id_uq').on(t.tenantId, t.id),
    // Tenant-fuehrender Index fuer die Abfrage je Rubrik (Karte lesen, Rubrik anzeigen).
    index('menu_items_tenant_category_idx').on(t.tenantId, t.categoryId),
    // Tiefenverteidigung: nur die Piloten-Steuersaetze sind erlaubt (Grenzschutz bleibt die Zod-Union).
    check('menu_items_tax_rate_ck', sql`tax_rate in ('standard', 'reduced')`),
  ],
);
