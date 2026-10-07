import { foreignKey, index, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Groessen/Varianten je Artikel (AP-018, K5). Der Preis des Artikels in dieser Groesse als Ganzzahl
// in Cent (`price_cents`). Jeder Artikel hat mind. eine Variante (ohne Groesse genau eine
// Standardvariante) — der Kern setzt die Invariante beim Speichern durch. Zusammengesetzter
// Fremdschluessel `(tenant_id, item_id)` auf `menu_items(tenant_id, id)`. RLS/Grants: Migration 0001.
// Der Unique `(tenant_id, item_id, id)` (AP-021, Migration 0004 — AP-018-Luecke) ist das Ziel des
// dreispaltigen Fremdschluessels aus `menu_option_variant_prices` (Aufpreis an Groesse UND Artikel).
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
