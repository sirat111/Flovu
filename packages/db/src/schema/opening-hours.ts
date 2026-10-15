import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, pgTable, time, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Oeffnungsfenster, mehrere je Tag (Mittagspause). `weekday` (0 = Sonntag) ist der Beginntag;
// `close_time < open_time` heisst ueber Mitternacht. Zeiten in der Zeitzone des Tenants.
export const openingHours = pgTable(
  'opening_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    weekday: integer('weekday').notNull(),
    openTime: time('open_time').notNull(),
    closeTime: time('close_time').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    index('opening_hours_tenant_weekday_idx').on(t.tenantId, t.weekday),
    check('opening_hours_weekday_ck', sql`weekday between 0 and 6`),
  ],
);
