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
// `order_customer_details`. Auch die Eigentuemerin kann keine Zeile aendern oder loeschen (Migration 0076).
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
    // Was der Kunde fuer diese Fassung zahlt; der gesetzte Gesamtpreis gilt nur fuer die Fassung, in
    // der er gesetzt wurde (ADR 0048).
    totalCents: integer('total_cents').notNull(),
    manualTotalCents: integer('manual_total_cents'),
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
    check('order_revisions_manual_total_cents_ck', sql`manual_total_cents >= 0`),
    check(
      'order_revisions_manual_total_payable_ck',
      sql`manual_total_cents is null or manual_total_cents = total_cents`,
    ),
    // Ohne gesetzten Preis ist der zahlbare Betrag genau die berechnete Summe (ADR 0048).
    check(
      'order_revisions_total_cents_computed_ck',
      sql`manual_total_cents is not null or total_cents = subtotal_cents + coalesce(delivery_fee_cents, 0)`,
    ),
    // Ein gesetzter Preis gleich der berechneten Summe ist keine Ausnahme (ADR 0048).
    check(
      'order_revisions_manual_total_differs_ck',
      sql`manual_total_cents is null or manual_total_cents <> subtotal_cents + coalesce(delivery_fee_cents, 0)`,
    ),
    check('order_revisions_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('order_revisions_revision_ck', sql`revision > 0`),
  ],
);
