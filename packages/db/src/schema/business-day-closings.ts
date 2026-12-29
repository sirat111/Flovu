import { date, foreignKey, integer, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Ein Satz je Abschluss, nacheinander je Geschaeftstag durchnummeriert. Der Tag ist zu, solange es einen Satz ohne
// Oeffnung in `business_day_reopenings` gibt (ADR 0082); dann nimmt er keine Bestellung und kein Storno aus einem
// Endzustand mehr an. Die Vorgabe 1 traegt auch, was eine Fassung ohne die Nummer schreibt. Grants und RLS in Migration 0005, Schutz auch vor der Eigentuemerin in 0076. `closed_by` ist eine reine ID ohne FK.
export const businessDayClosings = pgTable(
  'business_day_closings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    businessDate: date('business_date').notNull(),
    closingNo: integer('closing_no').notNull().default(1),
    closedBy: uuid('closed_by').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('business_day_closings_tenant_date_no_uq').on(t.tenantId, t.businessDate, t.closingNo),
    unique('business_day_closings_tenant_id_id_uq').on(t.tenantId, t.id),
  ],
);
