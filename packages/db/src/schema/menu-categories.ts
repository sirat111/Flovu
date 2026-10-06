import { foreignKey, index, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { menus } from './menus.js';
import { tenants } from './tenants.js';

// Rubriken der Karte (AP-018, K5). `tenant_id` verweist auf `tenants`; der zusammengesetzte
// Fremdschluessel `(tenant_id, menu_id)` auf `menus(tenant_id, id)` sorgt dafuer, dass eine Rubrik
// nie auf eine fremde Tenant-Karte zeigen kann (Skill fluvo-multi-tenant). `unique (tenant_id, id)`
// als Ziel fuer die Artikel.
export const menuCategories = pgTable(
  'menu_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    menuId: uuid('menu_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [t.tenantId, t.menuId], foreignColumns: [menus.tenantId, menus.id] }),
    unique('menu_categories_tenant_id_id_uq').on(t.tenantId, t.id),
    index('menu_categories_tenant_menu_idx').on(t.tenantId, t.menuId),
  ],
);
