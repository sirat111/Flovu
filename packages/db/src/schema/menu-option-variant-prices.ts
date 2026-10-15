import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { menuItemVariants } from './menu-item-variants.js';
import { menuOptions } from './menu-options.js';
import { tenants } from './tenants.js';

// Aufpreis eines Extras je Variante, ein direkter Wert je Paar. `item_id` wird mitgefuehrt, damit die
// dreispaltigen Fremdschluessel Extra und Groesse an denselben Artikel binden — Mischungen aus anderen
// Artikeln oder Tenants sind so in der DB ausgeschlossen. 0 = bewusst kostenloses Extra.
export const menuOptionVariantPrices = pgTable(
  'menu_option_variant_prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    optionId: uuid('option_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    surchargeCents: integer('surcharge_cents').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId, t.optionId],
      foreignColumns: [menuOptions.tenantId, menuOptions.itemId, menuOptions.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.itemId, t.variantId],
      foreignColumns: [menuItemVariants.tenantId, menuItemVariants.itemId, menuItemVariants.id],
    }),
    unique('menu_option_variant_prices_tenant_option_variant_uq').on(
      t.tenantId,
      t.optionId,
      t.variantId,
    ),
    index('menu_option_variant_prices_tenant_item_idx').on(t.tenantId, t.itemId),
    check('menu_option_variant_prices_surcharge_cents_ck', sql`surcharge_cents >= 0`),
  ],
);
