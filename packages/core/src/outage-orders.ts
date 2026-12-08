import { sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  OrderStatusSchema,
  OutageOrderSchema,
  OutagePositionRowsSchema,
  fieldIssuesOf,
  type FieldIssue,
  type IncompleteOrderListItem,
  type OutageOrder,
  type OutageOrdersResponse,
} from '@fluvo/schemas';
import {
  businessDayContext,
  hasBrokenDeliveryAddress,
  incompleteOf,
  type InvalidRowHook,
  isDeliveryAddressPending,
  listAddress,
  toCents,
  toIso,
  type Numeric,
} from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Leseweg des Stands für den Internetausfall (ADR 0013, Q10): alle offenen Bestellungen mit ihren Gerichten und
// Notizen in einer Abfrage, für die Ablage auf dem geteilten Tablet. Name, Rufnummer und PLZ-Wert werden gar nicht
// erst gelesen. Die Notizen sind Freitext: sie gehen in die Antwort, nie in ein Log oder eine Meldung. Wie in der
// Übersicht kippt ein kaputter Beleg die Liste nicht, sondern steht personenfrei in `incomplete`; über der
// Obergrenze bleiben die neuesten Bestellungen.

export interface OutageReadOptions {
  readonly limit: number;
  // Wird je Zeile aufgerufen, die als `invalid_list_row` ausgesondert wurde.
  readonly onInvalidRow?: InvalidRowHook;
}

type OutageRow = {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  acknowledged: boolean;
  business_date: string;
  created_at: Date | string;
  total_cents: Numeric;
  manual_total: boolean;
  has_postal_code: boolean;
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_city_district: string | null;
  order_note: string | null;
  positions: unknown;
  combo_groups: unknown;
};

// Baut die Zeile aus den Rohwerten; geprüft wird sie als Ganzes gegen die Form des Stands. Ein unlesbarer
// eingefrorener Schnappschuss macht die Zeile ungültig, nicht die Liste.
function checkedOrder(
  row: OutageRow,
):
  | { readonly ok: true; readonly order: OutageOrder }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] } {
  const positions = OutagePositionRowsSchema.safeParse(row.positions);
  if (!positions.success) return { ok: false, issues: fieldIssuesOf(positions.error) };
  const parsed = OutageOrderSchema.safeParse({
    id: row.id,
    order_number: row.order_number,
    order_type: row.order_type,
    acknowledged: row.acknowledged,
    business_date: row.business_date,
    received_at: toIso(row.created_at),
    total_cents: toCents(row.total_cents),
    manual_total: row.manual_total,
    delivery_address: listAddress(row),
    delivery_address_pending: isDeliveryAddressPending({
      ...row,
      status: OrderStatusSchema.parse(row.status),
    }),
    note: row.order_note,
    positions: positions.data,
    // Wie gelesen: Eine Gruppe ohne Zeilen oder mit Zeilen, die nicht passen, macht die Zeile ungueltig, nicht die Liste.
    combo_groups: row.combo_groups,
  });
  return parsed.success
    ? { ok: true, order: parsed.data }
    : { ok: false, issues: fieldIssuesOf(parsed.error) };
}

// Den Tenant setzt die Route aus der Sitzung; der Kern kennt ihn nur als Kontext der Transaktion.
export type OutageOrdersPage = Omit<OutageOrdersResponse, 'tenant_id'>;

export async function readOutageOrders(
  tx: Tx,
  now: Date,
  options: OutageReadOptions,
): Promise<OutageOrdersPage> {
  const { limit, onInvalidRow } = options;
  const day = await businessDayContext(tx, now);
  // Eine Abfrage statt einer je Bestellung: die Obergrenze sitzt in der Unterabfrage, die Gerichte der aktuellen
  // Fassung hängen je Bestellung daran. Joins sind zusätzlich zur RLS an den Tenant der Sitzung gebunden. Gleichwertig
  // wäre `o.tenant_id`; der direkte Vergleich bleibt aber auch ohne Blick in die Unterabfrage als gebunden lesbar.
  const res = await tx.execute<OutageRow>(sql`
    select o.id, o.order_number, o.order_type, o.status, o.acknowledged,
           o.business_date::text as business_date, o.created_at, o.total_cents,
           (o.manual_total_cents is not null) as manual_total,
           (d.delivery_postal_code is not null) as has_postal_code,
           d.delivery_street, d.delivery_house_number, d.delivery_city_district,
           d.note as order_note,
           coalesce(lines.positions, '[]'::json) as positions,
           coalesce(combos.combo_groups, '[]'::json) as combo_groups
      from (
        select o2.*
          from orders o2
         where o2.tenant_id = ${TENANT}
           and o2.status in ${[...OPEN_STATES]}
         order by o2.business_date desc, o2.created_at desc, o2.id desc
         limit ${limit + 1}
      ) o
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = ${TENANT}
      left join lateral (
        select json_agg(
                 json_build_object(
                   'position_no', i.position_no,
                   'quantity', i.quantity,
                   'item_number', i.item_number_snapshot,
                   'item_name', i.item_name_snapshot,
                   'variant_name', i.variant_name_snapshot,
                   'choices', i.choices_snapshot,
                   'options', i.options_snapshot,
                   'removals', i.removals_snapshot,
                   'note', n.note,
                   'offer_name', i.offer_name_snapshot
                 )
                 order by i.position_no
               ) as positions
          from order_items i
          left join order_item_notes n
            on n.order_id = i.order_id and n.revision = i.revision
           and n.position_no = i.position_no and n.tenant_id = i.tenant_id
         where i.order_id = o.id
           and i.tenant_id = ${TENANT}
           and i.revision = o.current_revision
      ) lines on true
      left join lateral (
        -- Kombi-Gruppen der aktuellen Fassung: nur Nummer, eingefrorener Name und Positionen, keine Betraege.
        select json_agg(
                 json_build_object(
                   'group_no', g.group_no,
                   'name', g.offer_name_snapshot,
                   'position_nos', coalesce(
                     (select json_agg(gi.position_no order by gi.position_no)
                        from order_items gi
                       where gi.order_id = g.order_id
                         and gi.tenant_id = g.tenant_id
                         and gi.revision = g.revision
                         and gi.combo_group_no = g.group_no),
                     '[]'::json)
                 )
                 order by g.group_no
               ) as combo_groups
          from order_combo_groups g
         where g.order_id = o.id
           and g.tenant_id = ${TENANT}
           and g.revision = o.current_revision
      ) combos on true
     order by o.business_date desc, o.created_at desc, o.id desc
  `);

  const truncated = res.rows.length > limit;
  const oldestFirst = res.rows.slice(0, limit).reverse();
  const orders: OutageOrder[] = [];
  const incomplete: IncompleteOrderListItem[] = [];
  for (const row of oldestFirst) {
    if (hasBrokenDeliveryAddress(row)) {
      incomplete.push(incompleteOf(row, 'delivery_without_address'));
      continue;
    }
    const checked = checkedOrder(row);
    if (checked.ok) {
      orders.push(checked.order);
    } else {
      incomplete.push(incompleteOf(row, 'invalid_list_row'));
      onInvalidRow?.(row.id, checked.issues);
    }
  }
  return {
    business_date: day.businessDate,
    business_day_ends_at: day.end.toISOString(),
    orders,
    incomplete,
    truncated,
  };
}
