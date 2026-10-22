import { sql, type Tx } from '@fluvo/db';
import {
  DayOrderListItemSchema,
  IncompleteOrderListItemSchema,
  OPEN_STATES,
  OrderStatusSchema,
  type DayOrderListItem,
  type DayOrdersResponse,
  type IncompleteOrderListItem,
  type OrderListProblem,
  type OrderStatus,
} from '@fluvo/schemas';
import {
  businessDayContext,
  END_TYPES,
  hasBrokenDeliveryAddress,
  incompleteOf,
  LIST_COLUMNS,
  listAddress,
  reasonMismatch,
  toCents,
  toIso,
  type DayContext,
  type ListRow,
} from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Seite „Heute" (K3/K5, ADR 0033): alle Bestellungen des heutigen Geschaeftstags in einer
// Liste. Tagesmenge = Bestellungen mit `business_date = heute` ∪ Bestellungen, deren JUENGSTES
// Endereignis im heutigen Geschaeftstag liegt. Offene Bestellungen vom Vortag gehoeren NICHT dazu — sie
// stehen markiert in der Uebersicht. Wie in der Uebersicht kippt ein inkonsistenter Beleg die Liste
// nicht, sondern steht personenfrei in `incomplete`. Die Rufnummer wird hier nie gelesen.

export type DayOrdersPage = Readonly<DayOrdersResponse>;

// Ursache einer ausgesonderten Zeile, nur fuers Log: Feldpfad und Zod-Code, nie Meldung oder Wert —
// die Werte sind Personendaten. Die Antwort an den Client bleibt davon unberuehrt.
export interface RowIssue {
  readonly path: string;
  readonly code: string;
}

export interface DayReadOptions {
  readonly limit: number;
  // Wird je Zeile aufgerufen, die als `invalid_list_row` ausgesondert wurde.
  readonly onInvalidRow?: (orderId: string, issues: readonly RowIssue[]) => void;
}

function issuesOf(error: {
  readonly issues: ReadonlyArray<{
    readonly path: ReadonlyArray<PropertyKey>;
    readonly code: string;
  }>;
}): RowIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    code: issue.code,
  }));
}

// Die Tagesmenge mit allen Listenspalten, Zustand sowie Endzeit und Grund-Code aus dem juengsten
// Endereignis. `candidates` grenzt billig vor: der Geschaeftstag ueber
// `orders_tenant_business_date_idx`, die heute beendeten ueber den Teilindex
// `order_events_tenant_end_occurred_idx`. Der Filter auf dem JUENGSTEN Endereignis haelt die Regel
// „juengstes Endereignis zaehlt" (gestern uebergeben und heute storniert zaehlt heute; heute geliefert
// und morgen storniert erst morgen). Joins sind zusaetzlich zur RLS an den Tenant gebunden.
function daySetSql(day: DayContext) {
  return sql`
    select ${LIST_COLUMNS}, o.status, ev.occurred_at as ended_at, ev.reason_code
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
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
      left join lateral (
        select e.occurred_at, e.payload ->> 'reason_code' as reason_code
          from order_events e
         where e.order_id = o.id and e.tenant_id = o.tenant_id and e.type in ${END_TYPES}
         order by e.seq desc
         limit 1
      ) ev on true
     where o.business_date = ${day.businessDate}::date
        or (ev.occurred_at >= ${day.start} and ev.occurred_at < ${day.end})
  `;
}

type DayRow = ListRow & {
  status: string;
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
    contact_name: row.contact_name,
    total_cents: toCents(row.total_cents),
    delivery_address: listAddress(row),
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

// Auch der personenfreie Ersatzeintrag muss seine Form halten (z. B. nicht-leere Bestellnummer). Haelt
// er sie nicht, ist das eine verletzte DB-Invariante: laut werfen, mit ID und Feldpfaden, ohne Werte.
function checkedIncomplete(row: DayRow, problem: OrderListProblem): IncompleteOrderListItem {
  const entry = IncompleteOrderListItemSchema.safeParse(incompleteOf(row, problem));
  if (entry.success) return entry.data;
  const paths = issuesOf(entry.error)
    .map((issue) => issue.path)
    .join(', ');
  throw new Error(
    `readDayPage: Bestellung ${row.id} ohne gueltigen Ersatzeintrag (Felder: ${paths})`,
  );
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
    incomplete.push(checkedIncomplete(row, result.problem));
  }
  return {
    page: { orders, incomplete, truncated, business_date: day.businessDate },
    ids: page.map((row) => row.id),
  };
}
