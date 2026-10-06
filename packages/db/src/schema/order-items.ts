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

// Eingefrorene Positionen (AP-019, K5, Klasse b). Text, Variante, Einzelpreis, Steuersatz und USt
// haengen nie an der aktuellen Karte (Briefing §5.2). Fassungen statt Ueberschreiben (FA-11, Sirat
// 2026-10-06): `revision` ab 1, `position_no` innerhalb der Fassung, `unique (tenant_id, order_id,
// revision, position_no)`; bestehende Zeilen werden nie geaendert → `fluvo_app` nur SELECT/INSERT.
// Zusammengesetzter Fremdschluessel `(tenant_id, order_id)` → `orders(tenant_id, id)`: eine Position
// kann nie auf die Bestellung eines fremden Tenants zeigen.
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    positionNo: integer('position_no').notNull(),
    itemNameSnapshot: text('item_name_snapshot').notNull(),
    // Leer bei variantenlosem Artikel (Standardvariante).
    variantNameSnapshot: text('variant_name_snapshot'),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    taxRate: text('tax_rate').notNull(),
    // Enthaltene USt je Position (Bauannahme brutto, S1-Vorbehalt in price.ts).
    taxCents: integer('tax_cents'),
    // Gewaehlte Extras mit eingefrorenem Aufpreis (feste Zod-Form); in AP-019 immer leer.
    optionsSnapshot: jsonb('options_snapshot')
      .notNull()
      .default(sql`'[]'::jsonb`),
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
    // Positionen einer Bestellung lesen (Bon, Summe, Abschluss: where revision = current_revision).
    index('order_items_tenant_order_idx').on(t.tenantId, t.orderId),
    check('order_items_tax_rate_ck', sql`tax_rate in ('standard', 'reduced')`),
    check('order_items_quantity_ck', sql`quantity > 0`),
    // Geld nie negativ, Fassung und Position zaehlen ab 1 — am DB-Boden, nicht nur im Kern.
    check('order_items_unit_price_cents_ck', sql`unit_price_cents >= 0`),
    check('order_items_line_total_cents_ck', sql`line_total_cents >= 0`),
    check('order_items_revision_ck', sql`revision > 0`),
    check('order_items_position_no_ck', sql`position_no > 0`),
  ],
);
