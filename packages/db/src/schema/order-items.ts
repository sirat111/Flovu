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
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Eingefrorene Positionen: Text, Preis und Steuer haengen nie an der aktuellen Karte. Eine Aenderung
// legt eine neue Fassung (`revision`) an statt zu ueberschreiben; Laufzeitrolle nur SELECT/INSERT.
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
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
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
  ],
);
