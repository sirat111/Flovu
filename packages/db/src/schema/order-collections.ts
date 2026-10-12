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

// Kassierung am Tresen (AP-024, K5, FA-15, ADR 0023 Punkt 1). Append-only Kassendaten ([FEST 7]):
// EINE Zeile je Bestellung (`unique (tenant_id, order_id)` — eine Kassierung je Bestellung im Piloten),
// bar und/oder Gutschein getrennt. `collected_at` = erfasste Zeit (Uhr), `occurred_at` = tatsaechliche
// Zeit (weicht nur beim Nachtrag nach Ausfall ab, `collected_late`). `collected_by` ist eine reine ID.
// Zusammengesetzte Fremdschluessel `(tenant_id, order_id)` → orders und `(tenant_id, shift_id)` →
// staff_shifts: nie auf einen fremden Tenant. Laufzeitrolle NUR SELECT/INSERT (Grants/RLS/Policy setzt
// die AP-024-Migration von Hand).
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
    // Eine Kassierung je Bestellung (Piloten-Regel).
    unique('order_collections_tenant_order_uq').on(t.tenantId, t.orderId),
    // Soll-Summe je Schicht (settleShift) — Lese-Pfad `where shift_id = …` (Review 6).
    index('order_collections_tenant_shift_idx').on(t.tenantId, t.shiftId),
    check('order_collections_cash_cents_ck', sql`cash_cents >= 0`),
    check('order_collections_voucher_cents_ck', sql`voucher_cents >= 0`),
  ],
);
