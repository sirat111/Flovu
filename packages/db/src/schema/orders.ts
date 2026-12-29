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

// Bestellung ohne Personenbezug (Klasse b, ADR 0016); Personendaten liegen in
// `order_customer_details`, damit die Loeschung dort greift und der Beleg bleibt. Die Laufzeitrolle
// darf nur die in der Grant-Matrix freigegebenen Projektionsspalten aendern (ADR 0021, siehe
// packages/db/test/grants-matrix.db.test.ts); die Uebergaenge entscheidet die Zustandsmaschine im
// Kern, kein Trigger. Alle Beleg-Spalten bleiben unveraenderlich, DELETE ist verboten.
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    // Text, weil sie auf dem Bon steht und ihr Format nicht festgelegt ist.
    orderNumber: text('order_number').notNull(),
    orderType: text('order_type').notNull(),
    status: text('status').notNull(),
    currentRevision: integer('current_revision').notNull().default(1),
    // Bei der Anlage fest aus Zeitzone und Tagesgrenze des Tenants gesetzt.
    businessDate: date('business_date').notNull(),
    isPreorder: boolean('is_preorder').notNull().default(false),
    isTest: boolean('is_test').notNull().default(false),
    channel: text('channel').notNull(),
    acknowledged: boolean('acknowledged').notNull().default(false),
    subtotalCents: integer('subtotal_cents').notNull(),
    // Was der Kunde zahlt: der gesetzte Gesamtpreis, sonst Warenwert + Liefergebuehr (ADR 0048).
    totalCents: integer('total_cents').notNull(),
    // Gesamtpreis von Hand (ADR 0046); NULL ohne Ausnahme. Gesetzt ist er immer gleich `total_cents`.
    // `amendOrder` leert ihn, darum steht er in der Grant-Matrix.
    manualTotalCents: integer('manual_total_cents'),
    // Gleicher Schluessel → dieselbe Bestellung („erster gewinnt").
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Eingefroren zum Bestellzeitpunkt. Auch bei `delivery` nullable, damit eine Handannahme ausserhalb
    // jeder Zone ohne Migration moeglich bleibt.
    deliveryZoneId: uuid('delivery_zone_id'),
    deliveryFeeCents: integer('delivery_fee_cents'),
    // Zugesagte Dauer aus dem Raster (FA-05 Schritt 5); NULL ohne Zeit oder bei einer Vorbestellung. Sie laesst
    // sich umstellen (`rescheduleOrder`), darum steht sie in der Grant-Matrix.
    confirmedMinutes: integer('confirmed_minutes'),
    // Wunschzeit einer Vorbestellung (FA-05 1c); genau dann gesetzt, wenn `is_preorder` gilt.
    requestedTime: timestamp('requested_time', { withTimezone: true }),
    // Die Zeit, die die Telefon-KI aus dem Angebot vorgelesen hat (ADR 0070); NULL ohne Angebot oder ohne Zusage.
    // Keine bestaetigte Zeit: Sie bleibt, wie sie vorgelesen wurde, umgestellt wird `confirmed_minutes`.
    quotedMinutes: integer('quoted_minutes'),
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
    unique('orders_tenant_id_id_uq').on(t.tenantId, t.id),
    index('orders_tenant_status_idx').on(t.tenantId, t.status),
    index('orders_tenant_business_date_idx').on(t.tenantId, t.businessDate),
    check(
      'orders_status_ck',
      sql`status in ('received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled')`,
    ),
    check('orders_order_type_ck', sql`order_type in ('delivery', 'pickup', 'takeaway')`),
    check('orders_channel_ck', sql`channel in ('voice', 'manual', 'website')`),
    check('orders_subtotal_cents_ck', sql`subtotal_cents >= 0`),
    check('orders_total_cents_ck', sql`total_cents >= 0`),
    check('orders_manual_total_cents_ck', sql`manual_total_cents >= 0`),
    check(
      'orders_manual_total_payable_ck',
      sql`manual_total_cents is null or manual_total_cents = total_cents`,
    ),
    // Ohne gesetzten Preis ist der zahlbare Betrag genau die berechnete Summe (ADR 0048).
    check(
      'orders_total_cents_computed_ck',
      sql`manual_total_cents is not null or total_cents = subtotal_cents + coalesce(delivery_fee_cents, 0)`,
    ),
    // Ein gesetzter Preis gleich der berechneten Summe ist keine Ausnahme (ADR 0048).
    check(
      'orders_manual_total_differs_ck',
      sql`manual_total_cents is null or manual_total_cents <> subtotal_cents + coalesce(delivery_fee_cents, 0)`,
    ),
    check('orders_current_revision_ck', sql`current_revision > 0`),
    check('orders_confirmed_minutes_ck', sql`confirmed_minutes > 0`),
    check('orders_quoted_minutes_ck', sql`quoted_minutes > 0`),
    // Das Merkmal haengt an der Wunschzeit, und Dauer und Wunschzeit schliessen sich aus (FA-05 1c).
    check('orders_preorder_requested_ck', sql`is_preorder = (requested_time is not null)`),
    check('orders_time_exclusive_ck', sql`confirmed_minutes is null or requested_time is null`),
  ],
);
