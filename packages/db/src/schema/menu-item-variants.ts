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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { menuCategorySizes } from './menu-category-sizes.js';
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Preis eines Gerichts in einer Groesse der Kategorie (ADR 0054), oder der Einheitspreis eines Gerichts ohne
// Groessen (`size_id` NULL, `name` „Standard"). Genau eines von `size_id` und `name`: Der Groessenname steht nur an
// der Kategorie. Die ID aendert sich nie; entfernt heisst archiviert, ein erneut gesetzter Preis holt dieselbe Zeile
// zurueck. Der Unique `(tenant_id, item_id, id)` ist Ziel des dreispaltigen Fremdschluessels aus
// `menu_option_variant_prices`.
export const menuItemVariants = pgTable(
  'menu_item_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    sizeId: uuid('size_id'),
    name: text('name'),
    priceCents: integer('price_cents').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.sizeId],
      foreignColumns: [menuCategorySizes.tenantId, menuCategorySizes.id],
    }),
    unique('menu_item_variants_tenant_item_id_uq').on(t.tenantId, t.itemId, t.id),
    // Je Gericht und Groesse eine Zeile, auch archiviert: Ein neuer Preis holt sie zurueck.
    unique('menu_item_variants_tenant_item_size_uq').on(t.tenantId, t.itemId, t.sizeId),
    // Hoechstens ein Einheitspreis je Gericht.
    uniqueIndex('menu_item_variants_tenant_item_single_uq')
      .on(t.tenantId, t.itemId)
      .where(sql`${t.sizeId} is null`),
    index('menu_item_variants_tenant_item_idx').on(t.tenantId, t.itemId),
    check('menu_item_variants_size_or_name_ck', sql`(${t.sizeId} is null) <> (${t.name} is null)`),
  ],
);
