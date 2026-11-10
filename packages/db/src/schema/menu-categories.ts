import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { menus } from './menus.js';
import { tenants } from './tenants.js';

// Rubriken der Karte. Der zusammengesetzte Fremdschluessel verhindert, dass eine Rubrik auf die Karte
// eines fremden Tenants zeigt. `archived_at` = entfernt (Archiv statt Loeschen): Das Protokoll nennt die
// Kategorie weiter beim Namen.
export const menuCategories = pgTable(
  'menu_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    menuId: uuid('menu_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [t.tenantId, t.menuId], foreignColumns: [menus.tenantId, menus.id] }),
    unique('menu_categories_tenant_id_id_uq').on(t.tenantId, t.id),
    index('menu_categories_tenant_menu_idx').on(t.tenantId, t.menuId),
    // Eindeutig je Tenant ohne Gross/klein, nur unter den nicht entfernten. Der Name ist Vertrag mit den
    // Kategorie-Befehlen des Kerns (Unique-Verletzung → `name_taken`).
    uniqueIndex('menu_categories_tenant_name_uq')
      .on(t.tenantId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);
