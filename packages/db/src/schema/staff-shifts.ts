import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Tresen-Schicht einer Person (ADR 0023), damit jedes Kassieren einer Person zugeordnet ist.
// `business_date` = Geschaeftstag des Beginns.
//
// Beschaeftigtendaten (Arbeitszeit), weder Kassendaten noch Klasse c: eigene arbeitsrechtliche
// Aufbewahrung, nicht der Kundenloeschung unterworfen (ADR 0016).
export const staffShifts = pgTable(
  'staff_shifts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    status: text('status').notNull().default('open'),
    businessDate: date('business_date').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('staff_shifts_tenant_id_id_uq').on(t.tenantId, t.id),
    // Hoechstens eine offene Schicht je Person: ein Doppeltipp darf keine zweite erzeugen, die den
    // Tagesabschluss blockieren wuerde. Partiell, damit geschlossene Schichten nebeneinander bestehen.
    uniqueIndex('staff_shifts_tenant_user_open_uq')
      .on(t.tenantId, t.userId)
      .where(sql`status = 'open'`),
    index('staff_shifts_tenant_business_date_idx').on(t.tenantId, t.businessDate),
    check('staff_shifts_status_ck', sql`status in ('open', 'closed')`),
  ],
);
