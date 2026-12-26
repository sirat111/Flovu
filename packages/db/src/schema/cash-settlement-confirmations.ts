import { boolean, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { cashSettlements } from './cash-settlements.js';
import { tenants } from './tenants.js';

// Inhaber-Bestaetigung eines Mitarbeiter-Abschlusses (ADR 0023) als getrennter append-only Fakt, damit
// der Abschluss selbst unveraendert bleibt. `discrepancy_reason` ist Belegfreitext und steht deshalb nie
// im Ereignis. Laufzeitrolle nur SELECT/INSERT, auch die Eigentuemerin aendert oder loescht nichts (Migration 0076).
export const cashSettlementConfirmations = pgTable(
  'cash_settlement_confirmations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    settlementId: uuid('settlement_id').notNull(),
    confirmedBy: uuid('confirmed_by').notNull(),
    selfConfirmed: boolean('self_confirmed').notNull(),
    closedWithDiscrepancy: boolean('closed_with_discrepancy').notNull(),
    discrepancyReason: text('discrepancy_reason'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.settlementId],
      foreignColumns: [cashSettlements.tenantId, cashSettlements.id],
    }),
    unique('cash_settlement_confirmations_tenant_settlement_uq').on(t.tenantId, t.settlementId),
  ],
);
