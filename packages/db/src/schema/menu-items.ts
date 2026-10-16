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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { menuCategories } from './menu-categories.js';
import { tenants } from './tenants.js';

// Gerichte. Bewusst kein Preisfeld: der Preis liegt immer an der Variante, damit es nur eine Wahrheit
// gibt. `available` = momentan aus; `archived_at` = entfernt (Archiv statt Loeschen).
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
    // Artikelnummer der Karte (AP-032), Text mit Buchstaben („23a"). NULL = keine Nummer.
    itemNumber: text('item_number'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [menuCategories.tenantId, menuCategories.id],
    }),
    unique('menu_items_tenant_id_id_uq').on(t.tenantId, t.id),
    index('menu_items_tenant_category_idx').on(t.tenantId, t.categoryId),
    // Eindeutig je Tenant ohne Gross/klein („23A" = „23a", E1); ohne Nummer kein Eintrag. Der Name
    // ist Vertrag mit `createMenuItem` (Unique-Verletzung → `item_number_taken`).
    uniqueIndex('menu_items_tenant_item_number_uq')
      .on(t.tenantId, sql`lower(${t.itemNumber})`)
      .where(sql`${t.itemNumber} is not null`),
    // Tiefenverteidigung hinter der Zod-Union.
    check('menu_items_tax_rate_ck', sql`tax_rate in ('standard', 'reduced')`),
  ],
);
