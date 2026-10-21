import { sql, type Tx } from '@fluvo/db';
import {
  CancelReasonSchema,
  ChannelSchema,
  DoneOrderStatusSchema,
  EndedUnpaidReasonSchema,
  OPEN_STATES,
  OptionSnapshotSchema,
  OrderEndReasonCodeSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  TERMINAL_STATES,
  type DoneOrderListItem,
  type IncompleteOrderListItem,
  type OpenOrderListItem,
  type OptionSnapshot,
  type OrderDetail,
  type OrderDetailAddress,
  type OrderDetailCustomer,
  type OrderDetailDelivery,
  type OrderDetailPosition,
  type OrderEndReasonCode,
  type OrderListAddress,
  type OrderListProblem,
  type OrderStatus,
} from '@fluvo/schemas';
import { businessDateFor, businessDayBoundsUtc } from './business-date.js';
import { TENANT } from './sql-helpers.js';

// Lesewege der Bestelluebersicht (ADR 0016/0033, K3/K5). Reine Server-Entscheidung: Zustaende, Betraege
// und Gruende kommen vom Server, nie vom Client. Personendaten (Name/Adresse/Notiz) stehen nur im
// Detail; der Grund-Freitext (`end_reason_note`) gelangt NIE in ein Ergebnis — gelesen wird nur der
// Grund-Code aus dem Ereignis. „offen/terminal" ueber die abgeleiteten Mengen, nicht an Einzelwerte
// gebunden.
//
// Decision C: „erledigt heute" = Bestellungen, deren JUENGSTES Endereignis im heutigen Geschaeftstag
//   liegt (Zeitzone + Tagesgrenze, UTC-Grenzen aus `businessDayBoundsUtc` — keine doppelte
//   Geschaeftstag-Logik); der Geschaeftstag der Bestellung zaehlt dafuer nicht mehr.
// Decision D: ein inkonsistenter Beleg kippt die Liste NICHT — er erscheint als markierter Eintrag im
//   `incomplete`-Feld (ohne Personendaten) und wird von der Route protokolliert. Das DETAIL eines
//   solchen Belegs bleibt 500.

// Obergrenze je Liste; die Route reicht sie herein und nennt sie im Log, wenn gekuerzt wurde.
export const ORDER_LIST_LIMIT = 500;

// Grenzschutz vor der Abfrage: eine fehlerhafte ID wird gar nicht erst gereicht (kein Orakel, kein
// ::uuid-Cast-Fehler) — sie fuehrt zum selben `not_found` wie fremd/unbekannt.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CANCEL_REASONS: ReadonlySet<string> = new Set(CancelReasonSchema.options);
const UNPAID_REASONS: ReadonlySet<string> = new Set(EndedUnpaidReasonSchema.options);

type Numeric = string | number;

export interface OrdersListPage<T> {
  readonly orders: readonly T[];
  readonly incomplete: readonly IncompleteOrderListItem[];
  readonly truncated: boolean;
}

function toCents(value: Numeric): number {
  return Number(value);
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isTerminal(status: OrderStatus): boolean {
  return !OPEN_STATES.includes(status);
}

function parseOptions(value: unknown): OptionSnapshot[] {
  // Die Spalte traegt NOT NULL DEFAULT '[]'; ein Nicht-Array waere eine verletzte DB-Invariante.
  if (!Array.isArray(value)) throw new Error('readOrderDetail: options_snapshot ist kein Array');
  return value.map((option) => OptionSnapshotSchema.parse(option));
}

function reasonCodeOf(value: string | null): OrderEndReasonCode | null {
  return value === null ? null : OrderEndReasonCodeSchema.parse(value);
}

// Gemeinsame Spalten der Listen (offen + erledigt). PLZ steht NICHT in der Liste (nur im Detail).
type ListRow = {
  id: string;
  order_number: string;
  order_type: string;
  channel: string;
  acknowledged: boolean;
  is_preorder: boolean;
  business_date: string;
  created_at: Date | string;
  total_cents: Numeric;
  contact_name: string | null;
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_city_district: string | null;
};

type DoneRow = ListRow & {
  status: string;
  ended_at: Date | string | null;
  reason_code: string | null;
};

const LIST_COLUMNS = sql`
  o.id, o.order_number, o.order_type, o.channel, o.acknowledged, o.is_preorder,
  o.business_date::text as business_date, o.created_at, o.total_cents,
  d.contact_name, d.delivery_street, d.delivery_house_number, d.delivery_city_district
`;

function incompleteOf(row: ListRow, problem: OrderListProblem): IncompleteOrderListItem {
  return {
    id: row.id,
    order_number: row.order_number,
    business_date: row.business_date,
    problem,
  };
}

// Eine Lieferung mit fehlender oder halber Adresse ist inkonsistent (Strasse/Hausnummer sind
// all-or-nothing); Abholung/Mitnehmen tragen keine Adresse.
function hasBrokenDeliveryAddress(row: ListRow): boolean {
  return (
    row.order_type === 'delivery' &&
    (row.delivery_street === null || row.delivery_house_number === null)
  );
}

// Adresszeile der Liste (nur Lieferung, ohne PLZ). Gibt null, wenn keine (vollstaendige) Adresse —
// der Aufrufer hat inkonsistente Lieferungen zuvor als `incomplete` ausgesondert.
function listAddress(row: ListRow): OrderListAddress | null {
  if (
    row.order_type !== 'delivery' ||
    row.delivery_street === null ||
    row.delivery_house_number === null
  ) {
    return null;
  }
  return {
    street: row.delivery_street,
    house_number: row.delivery_house_number,
    city_district: row.delivery_city_district,
  };
}

function toOpenItem(row: ListRow): OpenOrderListItem {
  return {
    id: row.id,
    order_number: row.order_number,
    order_type: OrderTypeSchema.parse(row.order_type),
    channel: ChannelSchema.parse(row.channel),
    acknowledged: row.acknowledged,
    is_preorder: row.is_preorder,
    business_date: row.business_date,
    received_at: toIso(row.created_at),
    contact_name: row.contact_name,
    total_cents: toCents(row.total_cents),
    delivery_address: listAddress(row),
  };
}

function openProblem(row: ListRow): OrderListProblem | null {
  return hasBrokenDeliveryAddress(row) ? 'delivery_without_address' : null;
}

// Grund muss zum Endzustand passen (K3); sonst inkonsistent.
function reasonMismatch(status: string, reason: string | null): boolean {
  if (status === 'cancelled') return reason === null || !CANCEL_REASONS.has(reason);
  if (status === 'ended_unpaid') return reason === null || !UNPAID_REASONS.has(reason);
  return reason !== null;
}

function doneProblem(row: DoneRow): OrderListProblem | null {
  if (row.ended_at === null) return 'end_state_without_event';
  if (hasBrokenDeliveryAddress(row)) return 'delivery_without_address';
  if (reasonMismatch(row.status, row.reason_code)) return 'unknown_reason_code';
  return null;
}

function toDoneItem(row: DoneRow): DoneOrderListItem {
  if (row.ended_at === null) throw new Error('toDoneItem: Endereignis fehlt (vorher aussondern)');
  return {
    ...toOpenItem(row),
    status: DoneOrderStatusSchema.parse(row.status),
    ended_at: toIso(row.ended_at),
    reason_code: reasonCodeOf(row.reason_code),
  };
}

// Klassifiziert eine (bereits begrenzte) Trefferseite: intakte Zeilen werden zu vollen Eintraegen,
// inkonsistente zu markierten `incomplete`-Eintraegen.
function classify<Row extends ListRow, Item>(
  page: readonly Row[],
  truncated: boolean,
  problemOf: (row: Row) => OrderListProblem | null,
  toItem: (row: Row) => Item,
): OrdersListPage<Item> {
  const orders: Item[] = [];
  const incomplete: IncompleteOrderListItem[] = [];
  for (const row of page) {
    const problem = problemOf(row);
    if (problem !== null) incomplete.push(incompleteOf(row, problem));
    else orders.push(toItem(row));
  }
  return { orders, incomplete, truncated };
}

export function readTodayOrders(
  tx: Tx,
  view: 'open',
  now: Date,
  limit?: number,
): Promise<OrdersListPage<OpenOrderListItem>>;
export function readTodayOrders(
  tx: Tx,
  view: 'done',
  now: Date,
  limit?: number,
): Promise<OrdersListPage<DoneOrderListItem>>;
export async function readTodayOrders(
  tx: Tx,
  view: 'open' | 'done',
  now: Date,
  limit: number = ORDER_LIST_LIMIT,
): Promise<OrdersListPage<OpenOrderListItem> | OrdersListPage<DoneOrderListItem>> {
  if (view === 'open') {
    // Decision A: ALLE offenen Tage. Ueber der Obergrenze bleiben die NEUESTEN erhalten — eine eben
    // angenommene Bestellung darf nie fehlen, abgeschnitten werden die aeltesten. Darum wird neueste
    // zuerst gelesen und die behaltene Seite fuer die Ausgabe (aeltester Geschaeftstag zuerst) umgedreht.
    // `o.id` macht die Ordnung bei gleicher Eingangszeit eindeutig. Je nach Verteilung kann der Planer
    // `orders_tenant_status_idx` oder `orders_tenant_business_date_idx` nutzen.
    const res = await tx.execute<ListRow>(sql`
      select ${LIST_COLUMNS}
        from orders o
        left join order_customer_details d on d.order_id = o.id
       where o.status in ${[...OPEN_STATES]}
       order by o.business_date desc, o.created_at desc, o.id desc
       limit ${limit + 1}
    `);
    const truncated = res.rows.length > limit;
    const oldestFirst = res.rows.slice(0, limit).reverse();
    return classify(oldestFirst, truncated, openProblem, toOpenItem);
  }

  // Decision C + Option A (ereignisgetrieben): aus den Endereignissen des heutigen Geschaeftstags, NICHT
  // aus allen terminalen Bestellungen. `candidates` nutzt den partiellen Index
  // `order_events_tenant_end_occurred_idx`; `latest` nimmt je Bestellung das JUENGSTE Endereignis (seq);
  // der Fensterfilter auf dem juengsten Ereignis haelt die Regel „juengstes Endereignis zaehlt" (eine
  // heute geliefert + morgen stornierte Bestellung zaehlt erst morgen).
  const { start, end, businessDate } = await businessDayContext(tx, now);
  const endedRes = await tx.execute<DoneRow>(sql`
    with candidates as (
      select distinct e.order_id
        from order_events e
       where e.type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
         and e.occurred_at >= ${start} and e.occurred_at < ${end}
    ),
    latest as (
      select distinct on (e.order_id)
             e.order_id, e.occurred_at, e.payload ->> 'reason_code' as reason_code
        from order_events e
       where e.order_id in (select order_id from candidates)
         and e.type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
       order by e.order_id, e.seq desc
    )
    select ${LIST_COLUMNS}, o.status, latest.occurred_at as ended_at, latest.reason_code
      from latest
      join orders o on o.id = latest.order_id
      left join order_customer_details d on d.order_id = o.id
     where latest.occurred_at >= ${start} and latest.occurred_at < ${end}
     order by latest.occurred_at desc, o.created_at desc
     limit ${limit + 1}
  `);

  // Decision D (zweite, kleine Abfrage): terminale Bestellungen OHNE Endereignis, nur am heutigen
  // Geschaeftstag (Serveruhr + Tagesgrenze). Sie erscheinen als markierter `incomplete`-Eintrag.
  const noEventRes = await tx.execute<{
    id: string;
    order_number: string;
    business_date: string;
  }>(sql`
    select o.id, o.order_number, o.business_date::text as business_date
      from orders o
     where o.status in ${[...TERMINAL_STATES]}
       and o.business_date = ${businessDate}::date
       and not exists (
         select 1 from order_events e
          where e.order_id = o.id
            and e.type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
       )
     order by o.created_at desc
     limit ${limit + 1}
  `);

  const endedTruncated = endedRes.rows.length > limit;
  const noEventTruncated = noEventRes.rows.length > limit;
  const endedPage = endedTruncated ? endedRes.rows.slice(0, limit) : endedRes.rows;
  const noEventPage = noEventTruncated ? noEventRes.rows.slice(0, limit) : noEventRes.rows;

  const orders: DoneOrderListItem[] = [];
  const incomplete: IncompleteOrderListItem[] = [];
  for (const row of endedPage) {
    const problem = doneProblem(row);
    if (problem !== null) incomplete.push(incompleteOf(row, problem));
    else orders.push(toDoneItem(row));
  }
  for (const row of noEventPage) {
    incomplete.push({
      id: row.id,
      order_number: row.order_number,
      business_date: row.business_date,
      problem: 'end_state_without_event',
    });
  }
  return { orders, incomplete, truncated: endedTruncated || noEventTruncated };
}

export type OrderDetailResult =
  | { readonly ok: true; readonly detail: OrderDetail }
  | { readonly ok: false; readonly reason: 'not_found' };

type DetailHeadRow = {
  id: string;
  order_number: string;
  order_type: string;
  status: string;
  channel: string;
  acknowledged: boolean;
  is_preorder: boolean;
  is_test: boolean;
  current_revision: Numeric;
  business_date: string;
  created_at: Date | string;
  subtotal_cents: Numeric;
  total_cents: Numeric;
  delivery_fee_cents: Numeric | null;
  details_order_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  note: string | null;
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_postal_code: string | null;
  delivery_city_district: string | null;
  delivery_floor: string | null;
  zone_name: string | null;
  ended_at: Date | string | null;
  reason_code: string | null;
};

type DetailItemRow = {
  position_no: Numeric;
  quantity: Numeric;
  item_number_snapshot: string | null;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  unit_price_cents: Numeric;
  line_total_cents: Numeric;
  options_snapshot: unknown;
  note: string | null;
};

// Adresse im Detail. Eine Lieferung MUSS eine vollstaendige Adresse haben (Strasse/Hausnummer/PLZ sind
// all-or-nothing); fehlt sie, ist der Beleg inkonsistent → laut (das Detail bleibt 500, Decision D).
function detailAddress(head: DetailHeadRow): OrderDetailAddress | null {
  if (head.order_type !== 'delivery') return null;
  const { delivery_street, delivery_house_number, delivery_postal_code } = head;
  if (delivery_street === null || delivery_house_number === null || delivery_postal_code === null) {
    throw new Error('readOrderDetail: Lieferung ohne (vollstaendige) Adresse (Invariante)');
  }
  return {
    street: delivery_street,
    house_number: delivery_house_number,
    postal_code: delivery_postal_code,
    city_district: head.delivery_city_district,
    floor: head.delivery_floor,
  };
}

function detailDelivery(head: DetailHeadRow): OrderDetailDelivery | null {
  if (head.order_type !== 'delivery') return null;
  const { zone_name, delivery_fee_cents } = head;
  if (zone_name === null || delivery_fee_cents === null) {
    throw new Error('readOrderDetail: Lieferung ohne Zone/Gebuehr (Invariante)');
  }
  return { zone_name, fee_cents: toCents(delivery_fee_cents) };
}

function detailCustomer(
  head: DetailHeadRow,
  address: OrderDetailAddress | null,
): OrderDetailCustomer | null {
  if (head.details_order_id === null) return null;
  return {
    contact_name: head.contact_name,
    contact_phone: head.contact_phone,
    note: head.note,
    address,
  };
}

export async function readOrderDetail(tx: Tx, orderId: string): Promise<OrderDetailResult> {
  // Eine ungueltige, fremde oder unbekannte ID gibt dasselbe `not_found` (kein Orakel): eine
  // fehlerhafte ID wird gar nicht erst an die Abfrage gereicht.
  if (!UUID_PATTERN.test(orderId)) return { ok: false, reason: 'not_found' };

  const headRes = await tx.execute<DetailHeadRow>(sql`
    select o.id, o.order_number, o.order_type, o.status, o.channel, o.acknowledged, o.is_preorder,
           o.is_test, o.current_revision, o.business_date::text as business_date, o.created_at,
           o.subtotal_cents, o.total_cents, o.delivery_fee_cents,
           d.order_id as details_order_id, d.contact_name, d.contact_phone, d.note,
           d.delivery_street, d.delivery_house_number, d.delivery_postal_code,
           d.delivery_city_district, d.delivery_floor,
           z.name as zone_name,
           ev.occurred_at as ended_at, ev.reason_code
      from orders o
      left join order_customer_details d on d.order_id = o.id
      left join delivery_zones z on z.id = o.delivery_zone_id
      left join lateral (
        select e.occurred_at, e.payload ->> 'reason_code' as reason_code
          from order_events e
         where e.order_id = o.id
           and e.type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
         order by e.seq desc
         limit 1
      ) ev on true
     where o.id = ${orderId}
  `);
  const head = headRes.rows[0];
  if (head === undefined) return { ok: false, reason: 'not_found' };

  const status = OrderStatusSchema.parse(head.status);
  // Inkonsistente Belege brechen im Detail laut ab (→ 500) — nur die Listen fangen sie ab (Decision D).
  if (isTerminal(status) && head.ended_at === null) {
    throw new Error('readOrderDetail: Endzustand ohne Endereignis (Invariante verletzt)');
  }
  const address = detailAddress(head);
  const delivery = detailDelivery(head);
  const customer = detailCustomer(head, address);

  const currentRevision = Number(head.current_revision);
  const itemsRes = await tx.execute<DetailItemRow>(sql`
    select i.position_no, i.quantity, i.item_number_snapshot, i.item_name_snapshot,
           i.variant_name_snapshot, i.unit_price_cents, i.line_total_cents, i.options_snapshot,
           n.note
      from order_items i
      left join order_item_notes n
        on n.order_id = i.order_id and n.revision = i.revision and n.position_no = i.position_no
     where i.order_id = ${orderId} and i.revision = ${currentRevision}
     order by i.position_no
  `);

  const positions: OrderDetailPosition[] = itemsRes.rows.map((row) => ({
    position_no: Number(row.position_no),
    quantity: Number(row.quantity),
    item_number: row.item_number_snapshot,
    item_name: row.item_name_snapshot,
    variant_name: row.variant_name_snapshot,
    unit_price_cents: toCents(row.unit_price_cents),
    line_total_cents: toCents(row.line_total_cents),
    options: parseOptions(row.options_snapshot),
    note: row.note,
  }));

  const detail: OrderDetail = {
    id: head.id,
    order_number: head.order_number,
    order_type: OrderTypeSchema.parse(head.order_type),
    status,
    channel: ChannelSchema.parse(head.channel),
    acknowledged: head.acknowledged,
    is_preorder: head.is_preorder,
    is_test: head.is_test,
    current_revision: currentRevision,
    business_date: head.business_date,
    received_at: toIso(head.created_at),
    subtotal_cents: toCents(head.subtotal_cents),
    total_cents: toCents(head.total_cents),
    positions,
    customer,
    delivery,
    ended_at: head.ended_at === null ? null : toIso(head.ended_at),
    reason_code: reasonCodeOf(head.reason_code),
  };
  return { ok: true, detail };
}

async function businessDayContext(
  tx: Tx,
  now: Date,
): Promise<{ readonly start: Date; readonly end: Date; readonly businessDate: string }> {
  const res = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = res.rows[0];
  if (tenant === undefined) throw new Error('readTodayOrders: Tenant nicht lesbar');
  const { start, end } = businessDayBoundsUtc(now, tenant.timezone, tenant.business_day_cutoff);
  return {
    start,
    end,
    businessDate: businessDateFor(now, tenant.timezone, tenant.business_day_cutoff),
  };
}
