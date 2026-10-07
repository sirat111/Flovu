import {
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

// Extras zu einem Gericht (AP-021, K5, Runde 54/55). TRAEGT KEINEN PREIS — der Aufpreis haengt an der
// Groesse und steht je Paar (Extra × Variante) in `menu_option_variant_prices`. `archived_at`
// „entfernt = archiviert" (null = aktiv), wie bei `menu_items`. Zusammengesetzter Fremdschluessel
// `(tenant_id, item_id)` auf `menu_items(tenant_id, id)`. Der Unique `(tenant_id, item_id, id)` ist das
// Ziel des dreispaltigen Fremdschluessels aus `menu_option_variant_prices` (Extra UND Groesse an
// DENSELBEN Artikel gebunden). RLS/Grants (nur SELECT fuer `fluvo_app`): Migration 0004 von Hand.
export const menuOptions = pgTable(
  'menu_options',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [menuItems.tenantId, menuItems.id],
    }),
    unique('menu_options_tenant_item_id_uq').on(t.tenantId, t.itemId, t.id),
    index('menu_options_tenant_item_idx').on(t.tenantId, t.itemId),
  ],
);
