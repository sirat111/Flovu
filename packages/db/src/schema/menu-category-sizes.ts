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
import { menuCategories } from './menu-categories.js';
import { tenants } from './tenants.js';

// Groessen einer Kategorie (ADR 0054): Der Name steht nur hier, der Preis je Gericht an `menu_item_variants`.
// `archived_at` = entfernt (Archiv statt Loeschen), damit eingefrorene Bestellungen und das Protokoll lesbar bleiben.
export const menuCategorySizes = pgTable(
  'menu_category_sizes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [menuCategories.tenantId, menuCategories.id],
    }),
    unique('menu_category_sizes_tenant_id_uq').on(t.tenantId, t.id),
    index('menu_category_sizes_tenant_category_idx').on(t.tenantId, t.categoryId),
    // Eindeutig je Kategorie ohne Gross/klein, nur unter den nicht entfernten. Der Name ist Vertrag mit den
    // Groessen-Befehlen des Kerns (Unique-Verletzung → `name_taken`).
    uniqueIndex('menu_category_sizes_tenant_category_name_uq')
      .on(t.tenantId, t.categoryId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);
