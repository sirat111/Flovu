import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { offers } from './offers.js';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Kombi-Gruppe je Fassung (ADR 0065, Nachtrag 2026-11-19): eingefroren wie die Positionen, Laufzeitrolle nur SELECT und
// INSERT. Die Zeilen der Gruppe sind gewoehnliche Positionen in `order_items` mit `combo_group_no`; ihr Einzelpreis ist
// der Anteil am Kombipreis. Angebots-ID und Name stehen nur hier. Dass die Anteile zusammen genau den Kombipreis ergeben,
// sichert der Kern (eine Verteilfunktion), nicht die Datenbank. Werte der CHECKs wie `OrderComboGroupSchema` in
// `@fluvo/schemas`. RLS und Rechte in Migration 0046, Schutz auch vor der Eigentuemerin in 0076.
export const orderComboGroups = pgTable(
  'order_combo_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    // Je Fassung ab 1; die Zeilen verweisen ueber diese Nummer auf ihre Gruppe.
    groupNo: integer('group_no').notNull(),
    offerId: uuid('offer_id').notNull(),
    // Immer `combo`: Teil des Fremdschluessels auf `offers (tenant_id, id, kind)`, damit eine Gruppe nie an einem
    // Tagespreis haengt (wie `offer_combo_components`, Migration 0045).
    offerKind: text('offer_kind').notNull().default('combo'),
    // Kopie des Namens zum Bestellzeitpunkt; eine spaetere Aenderung der Kombi erreicht den Beleg nicht.
    offerNameSnapshot: text('offer_name_snapshot').notNull(),
    comboPriceCents: integer('combo_price_cents').notNull(),
    // Summe der Kartenpreise der gebundenen Zeilen (Variantenpreise, ohne Wahl und Extras).
    listPriceSumCents: integer('list_price_sum_cents').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'order_combo_groups_tenant_order_fk',
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    foreignKey({
      name: 'order_combo_groups_tenant_offer_fk',
      columns: [t.tenantId, t.offerId, t.offerKind],
      foreignColumns: [offers.tenantId, offers.id, offers.kind],
    }),
    // Ziel des Fremdschluessels der Zeilen; deckt per Praefix auch das Lesen je Bestellung und Fassung ab.
    unique('order_combo_groups_tenant_order_revision_group_uq').on(
      t.tenantId,
      t.orderId,
      t.revision,
      t.groupNo,
    ),
    check('order_combo_groups_offer_kind_ck', sql`offer_kind = 'combo'`),
    check('order_combo_groups_revision_ck', sql`revision > 0`),
    check('order_combo_groups_group_no_ck', sql`group_no > 0`),
    check('order_combo_groups_offer_name_ck', sql`btrim(offer_name_snapshot) <> ''`),
    check('order_combo_groups_combo_price_cents_ck', sql`combo_price_cents > 0`),
    // Eine Kombi wirkt nur unter der Summe der Kartenpreise; sonst rechnen die Zeilen ohne Kombi.
    check('order_combo_groups_combo_below_list_ck', sql`combo_price_cents < list_price_sum_cents`),
  ],
);
