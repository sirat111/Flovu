import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { deliveryZones } from './delivery-zones.js';
import { tenants } from './tenants.js';

// Bestellung ohne Personenbezug (AP-019, K5, Klasse b — ADR 0016). Name/Telefon/Notiz liegen getrennt
// in `order_customer_details`, damit die Loeschung dort greift und der Beleg bleibt. Umfang: nur die in
// dieser Scheibe gesetzten Pflichtspalten (architect-Entscheidung 4); Lieferung/Zahlung/Quittierung
// kommen nullable mit ihrer Scheibe. `orders` ist der VERAENDERLICHE Ist-Zustand-Kopf (K5): ab AP-022
// darf die Laufzeitrolle GENAU die Spalte `status` aendern (spaltenbeschraenktes GRANT UPDATE (status),
// Migration 0005, ADR 0021) — kein Uebergangs-Trigger (Regel 9), die Zustandsmaschine entscheidet im
// Kern. Alle BELEG-Spalten (order_number, total_cents, business_date, order_type, …) bleiben
// unveraenderlich; DELETE bleibt verboten ([FEST 7]-Lesart fuer Belege). Status/Art/Kanal sind `text`
// mit CHECK auf die Literal-Werte (kein DB-ENUM — per Migration erweiterbar; Grenzschutz Zod-Union).
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    // Je-Tenant-Zaehler (order_counters), nie globaler Serial (verraet Fremdvolumen). Als Text, weil
    // sie auf dem Bon steht und ihr Format nicht festgelegt ist.
    orderNumber: text('order_number').notNull(),
    orderType: text('order_type').notNull(),
    status: text('status').notNull(),
    currentRevision: integer('current_revision').notNull().default(1),
    // Geschaeftstag, bei der Anlage fest aus Zeitzone + Tagesgrenze des Tenants gesetzt (FA-16).
    businessDate: date('business_date').notNull(),
    isPreorder: boolean('is_preorder').notNull().default(false),
    isTest: boolean('is_test').notNull().default(false),
    channel: text('channel').notNull(),
    acknowledged: boolean('acknowledged').notNull().default(false),
    subtotalCents: integer('subtotal_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    // Idempotenz je Tenant (FA-01 13a): gleicher Schluessel → dieselbe Bestellung („erster gewinnt").
    // Nullable, weil Bestellungen auch ohne Schluessel entstehen koennen (Seed/Betreiber-Pfad).
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // AP-020 — Lieferung: Zone und Gebuehr der Zone zum Bestellzeitpunkt (eingefroren). Beide nullable,
    // auch bei `delivery` (architect-Entscheidung 8: Handannahme ausserhalb jeder Zone mit manueller
    // Gebuehr, Q22, bleibt ohne Migration moeglich). `total_cents = subtotal_cents + delivery_fee_cents`.
    deliveryZoneId: uuid('delivery_zone_id'),
    deliveryFeeCents: integer('delivery_fee_cents'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.deliveryZoneId],
      foreignColumns: [deliveryZones.tenantId, deliveryZones.id],
    }),
    check('orders_delivery_fee_cents_ck', sql`delivery_fee_cents >= 0`),
    unique('orders_tenant_order_number_uq').on(t.tenantId, t.orderNumber),
    unique('orders_tenant_idempotency_uq').on(t.tenantId, t.idempotencyKey),
    // Ziel der zusammengesetzten Fremdschluessel der Kind-Tabellen (tenant_id, order_id).
    unique('orders_tenant_id_id_uq').on(t.tenantId, t.id),
    // Offene Bestellungen je Tenant (Annahme-Liste, Tagesabschluss-Sperre ueber OPEN_STATES).
    index('orders_tenant_status_idx').on(t.tenantId, t.status),
    // Faelligkeit je Geschaeftstag (Tagesabschluss „heute faellig in received", AP-024 Review 6).
    index('orders_tenant_business_date_idx').on(t.tenantId, t.businessDate),
    check(
      'orders_status_ck',
      sql`status in ('received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled')`,
    ),
    check('orders_order_type_ck', sql`order_type in ('delivery', 'pickup', 'takeaway')`),
    check('orders_channel_ck', sql`channel in ('voice', 'manual')`),
    // Geld ist Ganzzahl in Cent und nie negativ; die Fassung zaehlt ab 1 — am DB-Boden, nicht nur im Kern.
    check('orders_subtotal_cents_ck', sql`subtotal_cents >= 0`),
    check('orders_total_cents_ck', sql`total_cents >= 0`),
    check('orders_current_revision_ck', sql`current_revision > 0`),
  ],
);
