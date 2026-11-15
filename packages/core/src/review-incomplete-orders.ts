import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  OrderStatusSchema,
  ReviewIncompleteOrdersInputSchema,
  type ReviewIncompleteOrdersInput,
  type ReviewIncompleteOrdersResult,
} from '@fluvo/schemas';
import { businessDayBoundsForDate } from './business-date.js';
import type { Clock, IdSource } from './deps.js';
import type { DayContext } from './order-list-rows.js';
import { incompleteSourcesOfDays, readOwnerIncompleteOrders } from './owner-incomplete-orders.js';
import { readReviewedIncompleteIds } from './reviewed-incomplete.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen (ADR 0041, Ergänzung
// 2026-11-10). Je Bestellung ein Ereignis `order.incomplete_reviewed` mit leerer Payload, die Person nur als Akteur
// (Regel 7 und 8); danach nennen sie die Lesewege nicht mehr. Ganz oder gar nicht: Passt eine Bestellung der Anfrage
// nicht, wird nichts geschrieben. Ob eine Bestellung unvollständig ist, entscheidet nicht eine eigene Prüfregel,
// sondern derselbe Leser, der dem Inhaber den Hinweis nennt — für ihren eigenen Geschäftstag. Ohne Idempotenz-Schlüssel:
// Wiederholt ist es wirkungslos, weil schon Gesehenes übersprungen wird. Nur der Inhaber; die Rolle prüft der Kern.

type LockedRow = { id: string; status: string; business_date: string };

// Die Zeilensperre serialisiert gleichzeitige Tipps auf derselben Bestellung (zweites Gerät): Wer wartet, liest danach
// das schon geschriebene Ereignis und schreibt keins mehr. Sortiert gesperrt, damit sich zwei Anfragen mit
// überlappenden Bestellungen nicht gegenseitig festhalten.
async function lockOrders(tx: Tx, orderIds: readonly string[]): Promise<readonly LockedRow[]> {
  const res = await tx.execute<LockedRow>(sql`
    select o.id, o.status, o.business_date::text as business_date
      from orders o
     where o.tenant_id = ${TENANT}
       and o.id in ${[...orderIds]}
     order by o.id
       for update
  `);
  return res.rows;
}

async function dayContextsOf(tx: Tx, dates: readonly string[]): Promise<readonly DayContext[]> {
  const res = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = res.rows[0];
  if (tenant === undefined) throw new Error('reviewIncompleteOrders: Tenant nicht lesbar');
  return dates.map((date) => {
    const bounds = businessDayBoundsForDate(date, tenant.timezone, tenant.business_day_cutoff);
    return { start: bounds.start, end: bounds.end, businessDate: date };
  });
}

// Genau die Bestellungen, die der Inhaber gerade als unvollständig genannt bekommt, je an ihrem Geschäftstag. Ohne
// Haken für nicht lesbare Quellen: Lässt sich das nicht sicher sagen, bricht der Befehl ab, statt zu raten.
async function incompleteIdsOf(
  tx: Tx,
  rows: readonly LockedRow[],
  now: Date,
): Promise<ReadonlySet<string>> {
  const dateOf = new Map(rows.map((row) => [row.id, row.business_date]));
  const days = await dayContextsOf(tx, [...new Set(dateOf.values())]);
  const named = await readOwnerIncompleteOrders(
    tx,
    incompleteSourcesOfDays(now, days),
    (item) => dateOf.get(item.id) === item.business_date,
  );
  return new Set(named.orders.map((order) => order.id));
}

export async function reviewIncompleteOrders(
  tx: Tx,
  input: ReviewIncompleteOrdersInput,
  deps: Clock & IdSource,
): Promise<ReviewIncompleteOrdersResult> {
  const parsed = ReviewIncompleteOrdersInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // Unbekannt und fremd (RLS) sind dasselbe `not_found`, kein Orakel. Die IDs der Zeilen sind klein geschrieben.
  const rows = await lockOrders(tx, data.order_ids);
  if (rows.length !== data.order_ids.length) return { ok: false, error: 'not_found' };

  // Erst nach der Sperre: Ein zweiter Tipp sieht so das Ereignis des ersten.
  const reviewed = await readReviewedIncompleteIds(
    tx,
    rows.map((row) => row.id),
  );
  const pending = rows.filter((row) => !reviewed.has(row.id));
  if (pending.length === 0) return { ok: true, changed: false };

  // Eine offene wird im Tagesabschluss beendet; gesehen wird nur, was schon beendet ist.
  if (pending.some((row) => OPEN_STATES.includes(OrderStatusSchema.parse(row.status)))) {
    return { ok: false, error: 'still_open' };
  }
  const incomplete = await incompleteIdsOf(tx, pending, deps.now());
  if (pending.some((row) => !incomplete.has(row.id))) {
    return { ok: false, error: 'not_incomplete' };
  }

  for (const row of pending) {
    // Leere Payload: Bestellung, Person und Zeit stehen in der Ereigniszeile, die Problemart nie.
    const event = await appendOrderEvent(tx, {
      type: 'order.incomplete_reviewed',
      order_id: row.id,
      actor: data.actor,
      payload: {},
    });
    assertRecorded(event, 'reviewIncompleteOrders: Ereignis wurde nicht neu aufgezeichnet');
  }
  return { ok: true, changed: true };
}
