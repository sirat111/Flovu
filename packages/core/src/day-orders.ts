import { sql, type Tx } from '@fluvo/db';
import {
  DayOrderListItemSchema,
  OPEN_STATES,
  OrderStatusSchema,
  type DayCounts,
  type DayOrderListItem,
  type DayOrdersResponse,
  type IncompleteOrderListItem,
  type OrderListProblem,
  type OrderStatus,
} from '@fluvo/schemas';
import {
  businessDayContext,
  checkedIncompleteOf,
  END_TYPES,
  hasBrokenDeliveryAddress,
  isDeliveryAddressPending,
  LIST_COLUMNS,
  listAddress,
  reasonMismatch,
  toCents,
  toIso,
  type DayContext,
  type InvalidRowHook,
  issuesOf,
  type ListRow,
  type RowIssue,
} from './order-list-rows.js';
import { dueAtOf } from './order-time.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Seite „Heute" (K3/K5, ADR 0033): alle Bestellungen des heutigen Geschaeftstags in einer
// Liste. Tagesmenge = Bestellungen mit `business_date = heute` ∪ Bestellungen, deren JUENGSTES
// Endereignis im heutigen Geschaeftstag liegt. Offene Bestellungen vom Vortag gehoeren NICHT dazu — sie
// stehen markiert in der Uebersicht. Wie in der Uebersicht kippt ein inkonsistenter Beleg die Liste
// nicht, sondern steht personenfrei in `incomplete`. Die Rufnummer wird hier nie gelesen.

export type DayOrdersPage = Readonly<DayOrdersResponse>;

export interface DayReadOptions {
  readonly limit: number;
  // Wird je Zeile aufgerufen, die als `invalid_list_row` ausgesondert wurde.
  readonly onInvalidRow?: InvalidRowHook;
}

// Die Tagesmenge: Bestellungen mit `business_date = heute` und Bestellungen, deren JUENGSTES Endereignis im
// heutigen Geschaeftstag liegt. `candidates` grenzt billig vor: der Geschaeftstag ueber
// `orders_tenant_business_date_idx`, die heute beendeten ueber den Teilindex
// `order_events_tenant_end_occurred_idx`. Der Filter auf dem JUENGSTEN Endereignis haelt die Regel
// „juengstes Endereignis zaehlt" (gestern uebergeben und heute storniert zaehlt heute; heute geliefert
// und morgen storniert erst morgen). Joins sind zusaetzlich zur RLS an den Tenant gebunden. Liste und
// Tageszahlen lesen dieselbe Menge, damit beide dieselbe Zahl nennen.
function dayMembersFrom(day: DayContext) {
  return sql`
      from (
        select o2.id as order_id
          from orders o2
         where o2.tenant_id = ${TENANT} and o2.business_date = ${day.businessDate}::date
        union
        select e.order_id
          from order_events e
         where e.tenant_id = ${TENANT}
           and e.type in ${END_TYPES}
           and e.occurred_at >= ${day.start} and e.occurred_at < ${day.end}
      ) candidates
      join orders o on o.id = candidates.order_id and o.tenant_id = ${TENANT}
      left join lateral (
        select e.occurred_at, e.payload ->> 'reason_code' as reason_code, e.actor
          from order_events e
         where e.order_id = o.id and e.tenant_id = o.tenant_id and e.type in ${END_TYPES}
         order by e.seq desc
         limit 1
      ) ev on true
  `;
}

function dayMembersCondition(day: DayContext) {
  return sql`(
        o.business_date = ${day.businessDate}::date
        or (ev.occurred_at >= ${day.start} and ev.occurred_at < ${day.end})
      )`;
}

function dayMembersWhere(day: DayContext) {
  return sql`
     where ${dayMembersCondition(day)}
  `;
}

// Die Tagesmenge mit allen Listenspalten, Zustand sowie Endzeit und Grund-Code aus dem juengsten
// Endereignis.
function daySetSql(day: DayContext) {
  return sql`
    select ${LIST_COLUMNS}, ev.occurred_at as ended_at, ev.reason_code
      ${dayMembersFrom(day)}
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
      ${dayMembersWhere(day)}
  `;
}

// Anzahlen der Tagesmenge fuer die Inhaber-Uebersicht, nach dem Zustand der Bestellung. Ohne Betrag (ADR 0033)
// und ohne Kundendaten: Die Kundenzeile wird hier nicht gelesen.
export async function countDayOrders(tx: Tx, day: DayContext): Promise<DayCounts> {
  const res = await tx.execute<{
    orders: string | number;
    open: string | number;
    cancelled: string | number;
    ended_unpaid: string | number;
  }>(sql`
    select count(*) as orders,
           count(*) filter (where o.status in ${[...OPEN_STATES]}) as open,
           count(*) filter (where o.status = 'cancelled') as cancelled,
           count(*) filter (where o.status = 'ended_unpaid') as ended_unpaid
      ${dayMembersFrom(day)}
      ${dayMembersWhere(day)}
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('countDayOrders: keine Zaehlzeile');
  return {
    orders: Number(row.orders),
    open: Number(row.open),
    cancelled: Number(row.cancelled),
    ended_unpaid: Number(row.ended_unpaid),
  };
}

// Storno und Ohne-Übergabe-Ende der Tagesmenge je Akteur (FA-16-T28), gezählt am jüngsten Endereignis — dieselbe
// Menge wie `countDayOrders`, damit die Summe der Personen die Tageszahl ergibt. Beim Personal kommt der Name dazu, den
// der Inhaber vergeben hat; der Join ist wie alle hier zusätzlich zur RLS an den Tenant gebunden.
export interface DayEndActorRow {
  readonly actor: string;
  readonly displayName: string | null;
  readonly cancelled: number;
  readonly endedUnpaid: number;
}

export async function countDayEndsByActor(
  tx: Tx,
  day: DayContext,
): Promise<readonly DayEndActorRow[]> {
  const res = await tx.execute<{
    actor: string;
    display_name: string | null;
    cancelled: string | number;
    ended_unpaid: string | number;
  }>(sql`
    select ev.actor,
           u.display_name,
           count(*) filter (where o.status = 'cancelled') as cancelled,
           count(*) filter (where o.status = 'ended_unpaid') as ended_unpaid
      ${dayMembersFrom(day)}
      left join users u on u.tenant_id = o.tenant_id and ev.actor = 'user:' || u.id::text
     where ${dayMembersCondition(day)}
       and o.status in ('cancelled', 'ended_unpaid')
     group by ev.actor, u.display_name
     order by u.display_name nulls last, ev.actor
  `);
  return res.rows.map((row) => ({
    actor: row.actor,
    displayName: row.display_name,
    cancelled: Number(row.cancelled),
    endedUnpaid: Number(row.ended_unpaid),
  }));
}

type DayRow = ListRow & {
  ended_at: Date | string | null;
  reason_code: string | null;
};

function isOpen(status: OrderStatus): boolean {
  return OPEN_STATES.includes(status);
}

// Reihenfolge: zuerst der Widerspruch zwischen Zustand und Protokoll, dann die Adresse, dann der Grund.
function dayProblem(row: DayRow, status: OrderStatus): OrderListProblem | null {
  const open = isOpen(status);
  if (open && row.ended_at !== null) return 'open_with_end_event';
  if (!open && row.ended_at === null) return 'end_state_without_event';
  if (hasBrokenDeliveryAddress(row)) return 'delivery_without_address';
  if (!open && reasonMismatch(status, row.reason_code)) return 'unknown_reason_code';
  return null;
}

// Baut die Zeile aus den Rohwerten; geprueft wird sie danach als Ganzes gegen das Listen-Schema.
function toDayCandidate(row: DayRow, status: OrderStatus): Record<string, unknown> {
  if (isOpen(status) && row.ended_at !== null) {
    throw new Error('toDayCandidate: offene Bestellung mit Endereignis (vorher aussondern)');
  }
  return {
    id: row.id,
    order_number: row.order_number,
    order_type: row.order_type,
    channel: row.channel,
    acknowledged: row.acknowledged,
    is_preorder: row.is_preorder,
    business_date: row.business_date,
    received_at: toIso(row.created_at),
    due_at: dueAtOf(row),
    contact_name: row.contact_name,
    total_cents: toCents(row.total_cents),
    manual_total: row.manual_total,
    delivery_address: listAddress(row),
    delivery_address_pending: isDeliveryAddressPending({ ...row, status }),
    status,
    ended_at: row.ended_at === null ? null : toIso(row.ended_at),
    reason_code: row.reason_code,
  };
}

type Classified =
  | { readonly kind: 'item'; readonly item: DayOrderListItem }
  | {
      readonly kind: 'incomplete';
      readonly problem: OrderListProblem;
      readonly issues: readonly RowIssue[];
    };

// Eine Zeile, die die Listenform verletzt, kippt die Liste nicht (das waere ein 500 fuer alle), sondern
// steht personenfrei in `incomplete`.
function classify(row: DayRow): Classified {
  const status = OrderStatusSchema.safeParse(row.status);
  if (!status.success) {
    return { kind: 'incomplete', problem: 'invalid_list_row', issues: issuesOf(status.error) };
  }
  const problem = dayProblem(row, status.data);
  if (problem !== null) return { kind: 'incomplete', problem, issues: [] };
  const item = DayOrderListItemSchema.safeParse(toDayCandidate(row, status.data));
  if (!item.success) {
    return { kind: 'incomplete', problem: 'invalid_list_row', issues: issuesOf(item.error) };
  }
  return { kind: 'item', item: item.data };
}

export async function readDayOrders(
  tx: Tx,
  now: Date,
  options: DayReadOptions,
): Promise<DayOrdersPage> {
  return readDayPage(tx, await businessDayContext(tx, now), options);
}

// Die Tagesliste zu einem schon bestimmten Geschaeftstag — auch fuer die Suche, damit sie genau die
// Seite durchsucht, die die Liste zeigt. Neueste zuerst; `id` macht die Ordnung bei gleicher
// Eingangszeit eindeutig. Eine Zeile mehr als die Obergrenze zeigt an, dass gekuerzt wurde —
// abgeschnitten werden die aeltesten.
export async function readDayPage(
  tx: Tx,
  day: DayContext,
  options: DayReadOptions,
): Promise<DayOrdersPage> {
  return (await readDayPageInOrder(tx, day, options)).page;
}

// Wie `readDayPage`, dazu alle IDs der Seite (Liste und `incomplete`) in Seitenreihenfolge.
export async function readDayPageInOrder(
  tx: Tx,
  day: DayContext,
  options: DayReadOptions,
): Promise<{ readonly page: DayOrdersPage; readonly ids: readonly string[] }> {
  const { limit } = options;
  const res = await tx.execute<DayRow>(sql`
    select day.*
      from (${daySetSql(day)}) day
     order by day.created_at desc, day.id desc
     limit ${limit + 1}
  `);
  const truncated = res.rows.length > limit;
  const page = truncated ? res.rows.slice(0, limit) : res.rows;

  const orders: DayOrderListItem[] = [];
  const incomplete: IncompleteOrderListItem[] = [];
  for (const row of page) {
    const result = classify(row);
    if (result.kind === 'item') {
      orders.push(result.item);
      continue;
    }
    if (result.problem === 'invalid_list_row') options.onInvalidRow?.(row.id, result.issues);
    incomplete.push(checkedIncompleteOf(row, result.problem, 'readDayPage'));
  }
  return {
    page: { orders, incomplete, truncated, business_date: day.businessDate },
    ids: page.map((row) => row.id),
  };
}
