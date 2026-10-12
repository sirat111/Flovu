import { boolean, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { cashSettlements } from './cash-settlements.js';
import { tenants } from './tenants.js';

// Inhaber-Bestaetigung eines Mitarbeiter-Abschlusses (AP-024, K5, FA-16 Schritt a/5, ADR 0023 Punkt 3/7).
// Getrennter append-only Fakt: eine Zeile je Abschluss (`unique (tenant_id, settlement_id)`). Trägt, ob
// der Inhaber selbst kassiert hat (`self_confirmed`) und ob mit Abweichung geschlossen wurde
// (`closed_with_discrepancy`) samt Begruendung (`discrepancy_reason`, Belegfreitext OHNE Personenbezug —
// NIE im Ereignis `counter.settlement_confirmed`). `confirmed_by` ist eine reine ID. Zusammengesetzter
// Fremdschluessel `(tenant_id, settlement_id)` → cash_settlements. Laufzeitrolle NUR SELECT/INSERT.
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
    // Genau eine Bestaetigung je Abschluss.
    unique('cash_settlement_confirmations_tenant_settlement_uq').on(t.tenantId, t.settlementId),
  ],
);
