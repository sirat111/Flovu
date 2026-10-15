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

// Kopf-Stand je Fassung (ADR 0022), append-only: eine Zeile je Bon-Stand, damit die gueltige Fassung
// ohne Ereignis-Replay lesbar ist. Personenfrei — Adresse und Notiz liegen in
// `order_customer_details`.
export const orderRevisions = pgTable(
  'order_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    orderType: text('order_type').notNull(),
    subtotalCents: integer('subtotal_cents').notNull(),
    deliveryFeeCents: integer('delivery_fee_cents'),
    totalCents: integer('total_cents').notNull(),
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
    // Deckt per Praefix auch die Abfragen je Bestellung ab; ein eigener Index darauf waere redundant.
    unique('order_revisions_tenant_order_revision_uq').on(t.tenantId, t.orderId, t.revision),
    check('order_revisions_order_type_ck', sql`order_type in ('delivery', 'pickup', 'takeaway')`),
    check('order_revisions_subtotal_cents_ck', sql`subtotal_cents >= 0`),
    check('order_revisions_total_cents_ck', sql`total_cents >= 0`),
    check('order_revisions_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('order_revisions_revision_ck', sql`revision > 0`),
  ],
);
