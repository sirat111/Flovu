import { sql, type Tx } from '@fluvo/db';
import {
  ActorSchema,
  actorKindOf,
  CLOSING_OPEN_ORDERS_LIMIT,
  OPEN_STATES,
  type BusinessDayClosingResponse,
  type ClosingActor,
  type ClosingClosed,
  type ClosingOpenOrder,
} from '@fluvo/schemas';
import { businessDateFor, businessDayBoundsForDate } from './business-date.js';
import { readUnclosedEarlier } from './business-day-reads.js';
import { countDayEndsByActor, readDayFigures } from './day-orders.js';
import { resolveOpeningNow } from './opening-state.js';
import { toIso, type DayContext } from './order-list-rows.js';
import {
  incompleteSourcesOf,
  readOwnerIncompleteOrders,
  type IncompleteUnreadableHook,
} from './owner-incomplete-orders.js';
import { TENANT } from './sql-helpers.js';
import { STANDING_CLOSINGS } from './standing-closing.js';

// Leseweg der Seite Tagesabschluss (FA-16 Schritt b, ADR 0033 — ein Tor ohne Geld; die Summe laut Bons ist nur
// Anzeige). Offen sind genau die Bestellungen, an denen `closeBusinessDay` den Tag scheitern liesse (`business_date` =
// Tag, offener Zustand); die Zahlen und die Zaehlung je Person laufen wie auf Uebersicht und „Heute"
// (`readDayFigures`). Gelesen wird je Geschaeftstag bis heute; einen kuenftigen Tag gibt es noch nicht. Kein Betrag je
// Bestellung, keine Rufnummer, keine Adresse. Die unvollständig gespeicherten Bestellungen des Tages stehen nur mit
// Nummer darin, genau wie die Übersicht sie nennt (ADR 0041, Ergänzung 2026-11-10).

export type ReadBusinessDayClosingResult =
  | { readonly ok: true; readonly closing: BusinessDayClosingResponse }
  | { readonly ok: false; readonly error: 'future_day' };

// Nur die Art fuer System, Telefon, Geraet und Betreiber; beim Personal der Name, falls die Person noch zu finden ist.
function closingActorOf(actor: string, displayName: string | null): ClosingActor {
  const parsed = ActorSchema.safeParse(actor);
  if (!parsed.success) return { kind: 'unknown' };
  const kind = actorKindOf(parsed.data);
  if (kind !== 'staff') return { kind };
  return { kind, name: displayName === null || displayName === '' ? null : displayName };
}

async function readOpenOrders(
  tx: Tx,
  businessDate: string,
): Promise<{ readonly orders: ClosingOpenOrder[]; readonly truncated: boolean }> {
  const res = await tx.execute<{
    id: string;
    order_number: string;
    order_type: ClosingOpenOrder['order_type'];
    created_at: Date | string;
    contact_name: string | null;
  }>(sql`
    select o.id, o.order_number, o.order_type, o.created_at, d.contact_name
      from orders o
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT}
       and o.business_date = ${businessDate}::date
       and o.status in ${[...OPEN_STATES]}
     order by o.created_at, o.id
     limit ${CLOSING_OPEN_ORDERS_LIMIT + 1}
  `);
  const truncated = res.rows.length > CLOSING_OPEN_ORDERS_LIMIT;
  const rows = truncated ? res.rows.slice(0, CLOSING_OPEN_ORDERS_LIMIT) : res.rows;
  return {
    orders: rows.map((row) => ({
      id: row.id,
      order_number: row.order_number,
      order_type: row.order_type,
      received_at: toIso(row.created_at),
      contact_name: row.contact_name === '' ? null : row.contact_name,
    })),
    truncated,
  };
}

async function readClosed(tx: Tx, businessDate: string): Promise<ClosingClosed | null> {
  const res = await tx.execute<{
    id: string;
    closed_at: Date | string;
    display_name: string | null;
  }>(sql`
    select c.id, c.closed_at, u.display_name
      from ${STANDING_CLOSINGS} c
      left join users u on u.id = c.closed_by and u.tenant_id = ${TENANT}
     where c.tenant_id = ${TENANT} and c.business_date = ${businessDate}::date
  `);
  const row = res.rows[0];
  if (row === undefined) return null;
  return {
    closing_id: row.id,
    closed_at: toIso(row.closed_at),
    closed_by_name: row.display_name === '' ? null : row.display_name,
  };
}

async function readOpenUntil(tx: Tx, timezone: string, now: Date): Promise<string | null> {
  const opening = await resolveOpeningNow(tx, timezone, now);
  return opening.open ? opening.open_until : null;
}

// `businessDate` null: der laufende Geschaeftstag. Das Datum ist an der Grenze schon als Kalendertag geprueft.
export async function readBusinessDayClosing(
  tx: Tx,
  now: Date,
  businessDate: string | null,
  onIncompleteUnreadable?: IncompleteUnreadableHook,
): Promise<ReadBusinessDayClosingResult> {
  const tenantRes = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) throw new Error('readBusinessDayClosing: Tenant nicht lesbar');
  const today = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);
  const date = businessDate ?? today;
  // ISO-Daten vergleichen sich als Text richtig.
  if (date > today) return { ok: false, error: 'future_day' };

  const bounds = businessDayBoundsForDate(date, tenant.timezone, tenant.business_day_cutoff);
  const day: DayContext = { start: bounds.start, end: bounds.end, businessDate: date };
  const open = await readOpenOrders(tx, date);
  const ends = await countDayEndsByActor(tx, day);
  const figures = await readDayFigures(tx, day);

  return {
    ok: true,
    closing: {
      business_date: date,
      is_today: date === today,
      closed: await readClosed(tx, date),
      open_until: date === today ? await readOpenUntil(tx, tenant.timezone, now) : null,
      open_orders: open.orders,
      open_orders_truncated: open.truncated,
      counts: figures.counts,
      completed_total_cents: figures.completedTotalCents,
      by_person: ends.map((row) => ({
        who: closingActorOf(row.actor, row.displayName),
        cancelled: row.cancelled,
        ended_unpaid: row.endedUnpaid,
      })),
      unclosed_earlier: await readUnclosedEarlier(tx, today),
      // Gezielt für diesen Tag: seine Tagesliste, dazu die offenen aller Tage; es zählt der Geschäftstag der Bestellung.
      incomplete: await readOwnerIncompleteOrders(
        tx,
        incompleteSourcesOf(now, day),
        (item) => item.business_date === date,
        onIncompleteUnreadable,
      ),
    },
  };
}
