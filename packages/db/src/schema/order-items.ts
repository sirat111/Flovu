import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { offers } from './offers.js';
import { orderComboGroups } from './order-combo-groups.js';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Eingefrorene Positionen: Text, Preis und Steuer haengen nie an der aktuellen Karte. Eine Aenderung
// legt eine neue Fassung (`revision`) an statt zu ueberschreiben; Laufzeitrolle nur SELECT/INSERT,
// auch die Eigentuemerin aendert oder loescht nichts (Migration 0076).
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    positionNo: integer('position_no').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    // Eingefrorene Artikelnummer der Karte (NULL = Artikel ohne Nummer; alte Bestellungen bleiben ohne).
    itemNumberSnapshot: text('item_number_snapshot'),
    variantNameSnapshot: text('variant_name_snapshot'),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    taxRate: text('tax_rate').notNull(),
    // Enthaltene USt (Bauannahme brutto, siehe price.ts).
    taxCents: integer('tax_cents'),
    // Gewaehlte Extras mit eingefrorenem Aufpreis.
    optionsSnapshot: jsonb('options_snapshot')
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Pflicht-Auswahl mit Gruppe, Option und pauschalem Aufpreis, eingefroren (ADR 0055).
    choicesSnapshot: jsonb('choices_snapshot')
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Weggelassene Zutaten mit ihrem eingefrorenen Ausgleich (ADR 0049).
    removalsSnapshot: jsonb('removals_snapshot')
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Der gekappte, tatsaechlich abgezogene Ausgleich je Stueck. So bleibt `line_total` aus der Zeile
    // nachrechenbar, ohne die Kappungsregel erneut auszufuehren.
    creditCents: integer('credit_cents').notNull().default(0),
    lineTotalCents: integer('line_total_cents').notNull(),
    // Angebotsstand zum Bestellzeitpunkt (ADR 0065 Punkt 4), NULL ohne Angebot. `unit_price_cents` ist dann der
    // Angebotspreis, `list_price_cents` der Kartenpreis der Variante; der Name ist eine Kopie, damit eine spaetere
    // Aenderung oder Archivierung des Angebots die Zeile nicht erreicht.
    offerId: uuid('offer_id'),
    // Immer `daily_price`: Teil des Fremdschluessels auf `offers (tenant_id, id, kind)`, damit eine Zeile ohne Gruppe nie
    // eine Kombi als Angebot traegt (Angebots-ID und Name einer Kombi stehen an der Gruppe). Ohne Angebot greift der
    // Fremdschluessel nicht.
    offerKind: text('offer_kind').notNull().default('daily_price'),
    offerNameSnapshot: text('offer_name_snapshot'),
    listPriceCents: integer('list_price_cents'),
    // Kombi-Gruppe derselben Fassung (ADR 0065, Nachtrag 2026-11-19), NULL ohne Kombi. Eine Kombi-Zeile hat Menge 1,
    // `list_price_cents` ist ihr Kartenpreis und `unit_price_cents` ihr Anteil am Kombipreis; Angebots-ID und Name
    // stehen nur an der Gruppe.
    comboGroupNo: integer('combo_group_no'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    foreignKey({
      name: 'order_items_tenant_offer_fk',
      columns: [t.tenantId, t.offerId, t.offerKind],
      foreignColumns: [offers.tenantId, offers.id, offers.kind],
    }),
    // Nur auf die Gruppe derselben Fassung derselben Bestellung desselben Restaurants.
    foreignKey({
      name: 'order_items_tenant_combo_group_fk',
      columns: [t.tenantId, t.orderId, t.revision, t.comboGroupNo],
      foreignColumns: [
        orderComboGroups.tenantId,
        orderComboGroups.orderId,
        orderComboGroups.revision,
        orderComboGroups.groupNo,
      ],
    }),
    unique('order_items_tenant_order_revision_position_uq').on(
      t.tenantId,
      t.orderId,
      t.revision,
      t.positionNo,
    ),
    index('order_items_tenant_order_idx').on(t.tenantId, t.orderId),
    check('order_items_tax_rate_ck', sql`tax_rate in ('standard', 'reduced')`),
    check('order_items_quantity_ck', sql`quantity > 0`),
    check('order_items_unit_price_cents_ck', sql`unit_price_cents >= 0`),
    check('order_items_line_total_cents_ck', sql`line_total_cents >= 0`),
    check('order_items_credit_cents_ck', sql`credit_cents >= 0`),
    check('order_items_revision_ck', sql`revision > 0`),
    check('order_items_position_no_ck', sql`position_no > 0`),
    // Ohne Kombi ist ein Angebotsstand nur ganz eine Aussage: Angebot, Name und Kartenpreis gemeinsam oder keines.
    check(
      'order_items_offer_snapshot_ck',
      sql`combo_group_no is not null
        or ((offer_id is null) = (offer_name_snapshot is null)
          and (offer_id is null) = (list_price_cents is null))`,
    ),
    // Ein Tagespreis wirkt nur unter dem Kartenpreis (ADR 0065 Punkt 3); sonst gaelte der Kartenpreis ohne Angebot.
    check(
      'order_items_offer_price_ck',
      sql`combo_group_no is not null or list_price_cents is null or unit_price_cents < list_price_cents`,
    ),
    // Jeder Bestandteil einer Kombi ist eine eigene Position mit Menge 1 (ADR 0065, Nachtrag 2026-11-19).
    check('order_items_offer_kind_ck', sql`offer_kind = 'daily_price'`),
    check('order_items_combo_quantity_ck', sql`combo_group_no is null or quantity = 1`),
    // Eine Kombi-Zeile traegt ihren Kartenpreis, aber kein Angebot: Angebots-ID und Name stehen an der Gruppe, und
    // ein Tagespreis wirkt auf ihr nicht.
    check(
      'order_items_combo_snapshot_ck',
      sql`combo_group_no is null
        or (offer_id is null and offer_name_snapshot is null and list_price_cents is not null)`,
    ),
    // Der Anteil am Kombipreis kann nach Rundung den Kartenpreis erreichen, nie uebersteigen.
    check(
      'order_items_combo_price_ck',
      sql`combo_group_no is null or unit_price_cents <= list_price_cents`,
    ),
    check(
      'order_items_offer_name_ck',
      sql`offer_name_snapshot is null or btrim(offer_name_snapshot) <> ''`,
    ),
  ],
);
