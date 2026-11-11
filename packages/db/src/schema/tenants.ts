import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';

// Restaurant (Mandant). `business_day_cutoff` ist die Tagesgrenze in `timezone`: alles davor zaehlt
// zum Vortag. Zeitraster und Hervorhebung sind Einstellungen je Restaurant, die nur der Inhaber umstellt
// (ADR 0019); die Laufzeitrolle liest sie nur.
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    timezone: text('timezone').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    requireNameTakeaway: boolean('require_name_takeaway').notNull().default(false),
    businessDayCutoff: time('business_day_cutoff').notNull().default('04:00'),
    deliveryTimeStepMinutes: integer('delivery_time_step_minutes').notNull().default(15),
    deliveryTimeMaxMinutes: integer('delivery_time_max_minutes').notNull().default(120),
    pickupTimeStepMinutes: integer('pickup_time_step_minutes').notNull().default(10),
    pickupTimeMaxMinutes: integer('pickup_time_max_minutes').notNull().default(60),
    // Abhol-Zeitwert: bei Abholung und Mitnehmen vorausgewählt, wie der Wert der Zone bei einer Lieferung.
    pickupTimeMinutes: integer('pickup_time_minutes').notNull().default(20),
    preorderHighlightMinutes: integer('preorder_highlight_minutes').notNull().default(30),
  },
  () => [
    check(
      'tenants_delivery_time_raster_ck',
      sql`delivery_time_step_minutes > 0 and delivery_time_max_minutes >= delivery_time_step_minutes`,
    ),
    check(
      'tenants_pickup_time_raster_ck',
      sql`pickup_time_step_minutes > 0 and pickup_time_max_minutes >= pickup_time_step_minutes`,
    ),
    check('tenants_pickup_time_minutes_ck', sql`pickup_time_minutes > 0`),
    check('tenants_preorder_highlight_ck', sql`preorder_highlight_minutes >= 0`),
  ],
);
