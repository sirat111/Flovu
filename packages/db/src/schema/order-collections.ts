import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { staffShifts } from './staff-shifts.js';
import { tenants } from './tenants.js';

// Kassierung am Tresen (ADR 0023): append-only Kassendaten, Laufzeitrolle nur SELECT/INSERT.
// `collected_at` = erfasste Zeit, `occurred_at` = tatsaechliche Zeit; beide weichen nur beim Nachtrag
// nach einem Ausfall ab (`collected_late`). Auch die Eigentuemerin aendert oder loescht nichts (Migration 0076).
export const orderCollections = pgTable(
  'order_collections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    shiftId: uuid('shift_id').notNull(),
    collectedBy: uuid('collected_by').notNull(),
    cashCents: integer('cash_cents').notNull(),
    voucherCents: integer('voucher_cents').notNull(),
    collectedAt: timestamp('collected_at', { withTimezone: true }).notNull().defaultNow(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    collectedLate: boolean('collected_late').notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({ columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }),
    foreignKey({
      columns: [t.tenantId, t.shiftId],
      foreignColumns: [staffShifts.tenantId, staffShifts.id],
    }),
    unique('order_collections_tenant_order_uq').on(t.tenantId, t.orderId),
    // Soll-Summe je Schicht beim Abschluss.
    index('order_collections_tenant_shift_idx').on(t.tenantId, t.shiftId),
    check('order_collections_cash_cents_ck', sql`cash_cents >= 0`),
    check('order_collections_voucher_cents_ck', sql`voucher_cents >= 0`),
  ],
);
