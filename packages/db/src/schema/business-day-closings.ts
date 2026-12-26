import { date, foreignKey, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Ein Satz je Geschaeftstag heisst: der Tag ist geschlossen, Storno aus einem Endzustand wird danach
// abgelehnt. Grants und RLS in Migration 0005, Schutz auch vor der Eigentuemerin in 0076. `closed_by` ist eine reine ID ohne FK.
export const businessDayClosings = pgTable(
  'business_day_closings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    businessDate: date('business_date').notNull(),
    closedBy: uuid('closed_by').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('business_day_closings_tenant_business_date_uq').on(t.tenantId, t.businessDate),
    unique('business_day_closings_tenant_id_id_uq').on(t.tenantId, t.id),
  ],
);
