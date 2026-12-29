import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { businessDayClosings } from './business-day-closings.js';
import { tenants } from './tenants.js';

// Ein wieder geoeffneter Tagesabschluss (ADR 0082). Die Zeile hebt genau einen Abschluss auf, ohne ihn zu aendern:
// Ein Tag ist zu, solange es einen Abschluss ohne Zeile hier gibt. `reopened_by` ist eine reine ID ohne FK, der Name
// wird live gelesen (ADR 0052). `reason_code` ist ein Code aus fester Liste (`ReopenReasonSchema`), nie Freitext.
export const businessDayReopenings = pgTable(
  'business_day_reopenings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    closingId: uuid('closing_id').notNull(),
    reasonCode: text('reason_code').notNull(),
    reopenedBy: uuid('reopened_by').notNull(),
    reopenedAt: timestamp('reopened_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt, damit eine Zeile nie auf den Abschluss eines anderen Restaurants zeigt.
    foreignKey({
      name: 'business_day_reopenings_closing_fk',
      columns: [t.tenantId, t.closingId],
      foreignColumns: [businessDayClosings.tenantId, businessDayClosings.id],
    }),
    // Zweite Sicherung neben der Sperre im Kern: Ein Abschluss laesst sich hoechstens einmal oeffnen.
    unique('business_day_reopenings_tenant_closing_uq').on(t.tenantId, t.closingId),
    // Nur die Form eines Codes: haelt Freitext draussen, ohne dass ein neuer Grund eine Migration braucht.
    check('business_day_reopenings_reason_code_ck', sql`reason_code ~ '^[a-z][a-z_]{0,39}$'`),
  ],
);
