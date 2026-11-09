import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Lieferzonen, bestimmt ueber die PLZ-/Ortsteil-Liste `delivery_zone_areas`, nie ueber Geometrie.
// Die Werte sind nullable: fehlt Gebuehr oder Mindestbestellwert, lehnt der Kern typisiert ab statt
// zu raten. RLS und Grants in Migration 0003; Pflege-Grants in Migration 0024.
export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    name: text('name').notNull(),
    deliveryTimeMinutes: integer('delivery_time_minutes'),
    deliveryFeeCents: integer('delivery_fee_cents'),
    // Bezogen auf den Warenwert ohne Gebuehr.
    minOrderCents: integer('min_order_cents'),
    // Entfernen heisst archivieren: Bestellungen verweisen per FK auf die Zone und behalten sie. Die Orte einer
    // archivierten Zone archiviert der Kern mit, damit sie frei werden und keine Adresse mehr dorthin faellt.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('delivery_zones_tenant_id_id_uq').on(t.tenantId, t.id),
    // NULL besteht den CHECK.
    check('delivery_zones_delivery_time_minutes_ck', sql`delivery_time_minutes >= 0`),
    check('delivery_zones_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('delivery_zones_min_order_cents_ck', sql`min_order_cents >= 0`),
  ],
);
