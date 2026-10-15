import { boolean, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';

// Restaurant (Mandant). `business_day_cutoff` ist die Tagesgrenze in `timezone`: alles davor zaehlt
// zum Vortag.
export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  requireNameTakeaway: boolean('require_name_takeaway').notNull().default(false),
  businessDayCutoff: time('business_day_cutoff').notNull().default('04:00'),
});
