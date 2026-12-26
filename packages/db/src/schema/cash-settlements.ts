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
import { staffShifts } from './staff-shifts.js';
import { tenants } from './tenants.js';

// Abschluss je Mitarbeiter (ADR 0023): append-only Kassendaten, Klasse b (nicht der Kundenloeschung
// unterworfen). Der Soll kommt vom Server, nie vom Client. `comment` ist Belegfreitext und steht nie im
// Ereignis. Laufzeitrolle nur SELECT/INSERT, auch die Eigentuemerin aendert oder loescht nichts (Migration 0076).
export const cashSettlements = pgTable(
  'cash_settlements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    shiftId: uuid('shift_id').notNull(),
    userId: uuid('user_id').notNull(),
    expectedCashCents: integer('expected_cash_cents').notNull(),
    expectedVoucherCents: integer('expected_voucher_cents').notNull(),
    voucherCount: integer('voucher_count').notNull(),
    reportedCashCents: integer('reported_cash_cents').notNull(),
    comment: text('comment'),
    settledAt: timestamp('settled_at', { withTimezone: true }).notNull().defaultNow(),
    reportedBy: uuid('reported_by').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.shiftId],
      foreignColumns: [staffShifts.tenantId, staffShifts.id],
    }),
    unique('cash_settlements_tenant_shift_uq').on(t.tenantId, t.shiftId),
    unique('cash_settlements_tenant_id_id_uq').on(t.tenantId, t.id),
    check('cash_settlements_expected_cash_cents_ck', sql`expected_cash_cents >= 0`),
    check('cash_settlements_expected_voucher_cents_ck', sql`expected_voucher_cents >= 0`),
    check('cash_settlements_voucher_count_ck', sql`voucher_count >= 0`),
    check('cash_settlements_reported_cash_cents_ck', sql`reported_cash_cents >= 0`),
  ],
);
