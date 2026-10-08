import { date, foreignKey, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Tagesabschluss je Geschaeftstag (AP-022, K5, FA-16 Schritt b). Ein Satz je `(tenant_id,
// business_date)` bedeutet: dieser Geschaeftstag ist geschlossen → Storno aus einem Endzustand ist
// danach abgelehnt (K3/Runde 56). AP-022 LIEST die Tabelle nur; das SCHREIBEN (der eigentliche
// Tagesabschluss) kommt mit der Tagesabschluss-Scheibe. Darum bekommt `fluvo_app` nur SELECT
// (Grants/RLS/Policy setzt Migration 0005 von Hand, wie 0002-0004). `closed_by` ist eine reine ID
// (kein Name, kein FK auf users — die Tabelle existiert im Piloten noch nicht).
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
    // Genau ein Abschluss je Tenant und Geschaeftstag.
    unique('business_day_closings_tenant_business_date_uq').on(t.tenantId, t.businessDate),
    // Ziel kuenftiger zusammengesetzter Fremdschluessel (tenant_id, id).
    unique('business_day_closings_tenant_id_id_uq').on(t.tenantId, t.id),
  ],
);
