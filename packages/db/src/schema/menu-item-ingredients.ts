import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Zutaten eines Gerichts, die sich weglassen lassen (ADR 0049). `credit_cents` ist der Ausgleich, den der
// Inhaber je Gericht und Zutat festlegt, ein flacher Wert ohne Bindung an eine Groesse oder ein Extra; ohne
// Zeile gibt es keinen Ausgleich. Entfernen heisst archivieren, damit sich bestehende Bestellungen nie aendern.
export const menuItemIngredients = pgTable(
  'menu_item_ingredients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    creditCents: integer('credit_cents').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    unique('menu_item_ingredients_tenant_item_id_uq').on(t.tenantId, t.itemId, t.id),
    index('menu_item_ingredients_tenant_item_idx').on(t.tenantId, t.itemId),
    check('menu_item_ingredients_credit_cents_ck', sql`credit_cents >= 0`),
  ],
);
