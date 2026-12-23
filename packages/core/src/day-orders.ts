import { sql, type Tx } from '@fluvo/db';
import {
  COMPLETED_STATES,
  DayOrderListItemSchema,
  OPEN_STATES,
  OrderStatusSchema,
  type Cents,
  type DayCounts,
  type DayOrderListItem,
  type DayOrdersResponse,
  type OrderListProblem,
  type OrderStatus,
} from '@fluvo/schemas';
import {
  businessDayContext,
  type Classified,
  classifyPage,
  END_TYPES,
  ERASED_COLUMN,
  hasBrokenDeliveryAddress,
  invalidRow,
  LIST_COLUMNS,
  overviewCandidate,
  problemRow,
  reasonMismatch,
  toCents,
  toIso,
  type DayContext,
  type InvalidRowHook,
  type ListRow,
} from './order-list-rows.js';
import { readReviewedIncompleteIds } from './reviewed-incomplete.js';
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
    select ${LIST_COLUMNS}, ${ERASED_COLUMN}, ev.occurred_at as ended_at, ev.reason_code
      ${dayMembersFrom(day)}
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = ${TENANT}
      ${dayMembersWhere(day)}
  `;
}

export interface DayFigures {
  readonly counts: DayCounts;
  readonly completedTotalCents: Cents;
}

// Tageszahlen fuer Uebersicht und Tagesabschluss: Anzahlen der Tagesmenge nach Zustand und die Summe laut Bons der
// gelieferten und uebergebenen, in einer Abfrage. `o.total_cents` ist der zahlbare Betrag der gueltigen Fassung, mit
// Preis von Hand der gesetzte — dieselbe Spalte, die das Detail zeigt. Nur Anzeige, kein Kassieren (ADR 0033). Ohne
// Kundendaten: Die Kundenzeile wird hier nicht gelesen.
//
// Die Summe ordnet anders zu als die Anzahlen: Sie zaehlt jede Bestellung nur an ihrem Geschaeftstag (`business_date`;
// bei einer Vorbestellung der Tag der Wunschzeit). Die Tagesmenge nimmt auch Bestellungen auf, deren juengstes
// Endereignis heute liegt; ueber sie stuende eine gestern angenommene und heute uebergebene Bestellung in der Summe von
// gestern und von heute.
export async function readDayFigures(tx: Tx, day: DayContext): Promise<DayFigures> {
  const res = await tx.execute<{
    orders: string | number;
    open: string | number;
    cancelled: string | number;
    ended_unpaid: string | number;
    completed_total_cents: string | number;
  }>(sql`
    select count(*) as orders,
           count(*) filter (where o.status in ${[...OPEN_STATES]}) as open,
           count(*) filter (where o.status = 'cancelled') as cancelled,
           count(*) filter (where o.status = 'ended_unpaid') as ended_unpaid,
           coalesce(sum(o.total_cents) filter (
             where o.status in ${[...COMPLETED_STATES]}
               and o.business_date = ${day.businessDate}::date
           ), 0) as completed_total_cents
      ${dayMembersFrom(day)}
      ${dayMembersWhere(day)}
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('readDayFigures: keine Zaehlzeile');
  return {
    counts: {
      orders: Number(row.orders),
      open: Number(row.open),
      cancelled: Number(row.cancelled),
      ended_unpaid: Number(row.ended_unpaid),
    },
    completedTotalCents: toCents(row.completed_total_cents),
  };
}

// Storno und Ohne-Übergabe-Ende der Tagesmenge je Akteur (FA-16-T28), gezählt am jüngsten Endereignis — dieselbe
// Menge wie `readDayFigures`, damit die Summe der Personen die Tageszahl ergibt. Beim Personal kommt der Name dazu, den
// der Inhaber vergeben hat; der Join ist wie alle hier zusätzlich zur RLS an den Tenant gebunden. Er vergleicht den
// ganzen Akteur mit `user:<id>`: Der Betreiber `operator:<id>` bekommt nie den Namen einer Person (ADR 0075 Punkt 3).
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
      left join users u on u.tenant_id = ${TENANT} and ev.actor = 'user:' || u.id::text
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
    ...overviewCandidate(row, status),
    status,
    ended_at: row.ended_at === null ? null : toIso(row.ended_at),
    reason_code: row.reason_code,
  };
}

function classify(row: DayRow): Classified<DayOrderListItem> {
  const status = OrderStatusSchema.safeParse(row.status);
  if (!status.success) return invalidRow(status.error);
  const problem = dayProblem(row, status.data);
  if (problem !== null) return problemRow(problem);
  const item = DayOrderListItemSchema.safeParse(toDayCandidate(row, status.data));
  if (!item.success) return invalidRow(item.error);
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
  const { orders, incomplete } = classifyPage(page, classify, options, 'readDayPage');
  // Was der Inhaber als gesehen markiert hat, steht weder unter `incomplete` noch unter den IDs der Seite: Sonst
  // meldete die Suche einen Treffer ohne Zeile (ADR 0041).
  const reviewed = await readReviewedIncompleteIds(
    tx,
    incomplete.map((item) => item.id),
  );
  return {
    page: {
      orders,
      incomplete: incomplete.filter((item) => !reviewed.has(item.id)),
      truncated,
      business_date: day.businessDate,
    },
    ids: page.map((row) => row.id).filter((id) => !reviewed.has(id)),
  };
}
