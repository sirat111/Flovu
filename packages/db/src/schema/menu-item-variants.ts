import { foreignKey, index, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Groessen je Artikel; hier liegt der Preis. Jeder Artikel hat mindestens eine Variante — die
// Invariante setzt der Kern durch. Der Unique `(tenant_id, item_id, id)` ist Ziel des dreispaltigen
// Fremdschluessels aus `menu_option_variant_prices`.
export const menuItemVariants = pgTable(
  'menu_item_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    priceCents: integer('price_cents').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    unique('menu_item_variants_tenant_item_id_uq').on(t.tenantId, t.itemId, t.id),
    index('menu_item_variants_tenant_item_idx').on(t.tenantId, t.itemId),
  ],
);
