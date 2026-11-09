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
import { menuItems } from './menu-items.js';
import { tenants } from './tenants.js';

// Extras zu einem Gericht. Kein Preisfeld: der Aufpreis haengt an der Groesse und steht in
// `menu_option_variant_prices`. Der Unique `(tenant_id, item_id, id)` ist Ziel des dreispaltigen
// Fremdschluessels von dort. Entfernen heisst archivieren, damit aufgenommene Bestellungen sich nie aendern.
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
    // Je Gericht jeder Name einmal, ohne Gross/klein; ein entferntes Extra gibt seinen Namen frei. Der Name ist
    // Vertrag mit `createMenuOption` und `restoreMenuOption` (Unique-Verletzung → `name_taken`).
    uniqueIndex('menu_options_tenant_item_name_uq')
      .on(t.tenantId, t.itemId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);
