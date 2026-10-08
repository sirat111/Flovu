import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Kopf-Stand je Fassung (AP-023, K5 Runde 57, ADR 0022 Punkt 7). Append-only: EINE Zeile je Fassung =
// ein Bon-Stand, sodass die Rekonstruktion der gueltigen Fassung ohne Ereignis-Replay auskommt. Jede
// Aenderung FUEGT eine Zeile an (nie UPDATE/DELETE) → `fluvo_app` nur SELECT/INSERT (Grant/RLS/Policy
// setzt Migration 0006 von Hand, wie 0002–0005). Personenfrei: `created_by` ist eine reine Actor-/
// Rollen-ID (kein Name), Adresse/Notiz liegen in `order_customer_details` (Klasse a), nie hier.
// Zusammengesetzter Fremdschluessel `(tenant_id, order_id)` → `orders(tenant_id, id)`: eine Fassung
// kann nie auf die Bestellung eines fremden Tenants zeigen.
export const orderRevisions = pgTable(
  'order_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    orderType: text('order_type').notNull(),
    subtotalCents: integer('subtotal_cents').notNull(),
    // Nullable: Abholung/Mitnehmen hat keine Liefergebuehr.
    deliveryFeeCents: integer('delivery_fee_cents'),
    totalCents: integer('total_cents').notNull(),
    // Nullable: nur bei Lieferung gesetzt.
    deliveryZoneId: uuid('delivery_zone_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    // Genau eine Zeile je Fassung einer Bestellung. Dieser Unique-Index `(tenant_id, order_id,
    // revision)` deckt mit seinem Praefix auch die Fassungs-Lese-Abfragen `where tenant_id = … and
    // order_id = …` ab — ein zusaetzlicher Index auf `(tenant_id, order_id)` waere redundant (Pruefrunde
    // 1 KANN 10) und entfaellt deshalb.
    unique('order_revisions_tenant_order_revision_uq').on(t.tenantId, t.orderId, t.revision),
    check('order_revisions_order_type_ck', sql`order_type in ('delivery', 'pickup', 'takeaway')`),
    check('order_revisions_subtotal_cents_ck', sql`subtotal_cents >= 0`),
    check('order_revisions_total_cents_ck', sql`total_cents >= 0`),
    check('order_revisions_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('order_revisions_revision_ck', sql`revision > 0`),
  ],
);
