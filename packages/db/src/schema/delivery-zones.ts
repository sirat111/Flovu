import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Lieferzonen (AP-020, K5, Klasse c — Stammdaten). Zone = Ortsteil/Stadtteil, bestimmt ueber die
// PLZ-/Ortsteil-Liste `delivery_zone_areas` (Runde 60), nie ueber Geometrie. Die drei Werte sind
// nullable (FA-17 1a): fehlt Gebuehr oder Mindestbestellwert, lehnt der Kern typisiert ab
// (`delivery_unavailable`). Im Piloten nur GELESEN: `fluvo_app` bekommt SELECT, nichts weiter —
// INSERT/UPDATE kommen mit dem Pflegebefehl (architect-Entscheidung 6). RLS/Grants setzt Migration
// 0003 von Hand. `unique (tenant_id, id)` ist das Ziel der zusammengesetzten Fremdschluessel.
export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    name: text('name').notNull(),
    deliveryTimeMinutes: integer('delivery_time_minutes'),
    deliveryFeeCents: integer('delivery_fee_cents'),
    // Mindestbestellwert auf den Warenwert ohne Gebuehr (FA-01 9a).
    minOrderCents: integer('min_order_cents'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('delivery_zones_tenant_id_id_uq').on(t.tenantId, t.id),
    // Geld und Dauer nie negativ — am DB-Boden, nicht nur im Schema (NULL besteht den CHECK).
    check('delivery_zones_delivery_time_minutes_ck', sql`delivery_time_minutes >= 0`),
    check('delivery_zones_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    check('delivery_zones_min_order_cents_ck', sql`min_order_cents >= 0`),
  ],
);
