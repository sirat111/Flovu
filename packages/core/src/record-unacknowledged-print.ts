import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  OrderStatusSchema,
  RecordUnacknowledgedPrintInputSchema,
  type RecordUnacknowledgedPrintInput,
  type RecordUnacknowledgedPrintResult,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Notdruck (FA-06 2a, ADR 0010): Quittiert niemand rechtzeitig, druckt der Bon trotzdem. Der Kern haelt das als eigenes
// Ereignis fest; Status und `acknowledged` bleiben, damit eine spaetere Quittierung sichtbar ist. Das Merkmal
// „unquittiert gedruckt“ ist dieses Ereignis, keine eigene Spalte. Den Druckauftrag legt das Druck-Modul an, wenn es das
// Ereignis erhaelt (Regel 2). Entschieden wird am Merkmal `acknowledged`, nie am Kanal (Regel 3).

// So lange hat die Annahme Zeit zum Quittieren, gerechnet ab dem Eingang.
export const UNACKNOWLEDGED_PRINT_AFTER_MS = 120_000;
// Aelter druckt nichts mehr von selbst: Nach einem Ausfall soll kein Bon ueberraschend aus dem Drucker kommen. Die
// Bestellung bleibt in der Uebersicht unter „Quittieren“.
export const UNACKNOWLEDGED_PRINT_MAX_AGE_MS = 3_600_000;

const EVENT_TYPE = 'order.printed_unacknowledged';

// Ob der Notdruck der Bestellung `o` festgehalten ist. Traegt der Index `order_events_tenant_order_seq_uq`.
export const PRINTED_UNACKNOWLEDGED = sql`exists (
    select 1 from order_events n
     where n.tenant_id = ${TENANT} and n.order_id = o.id and n.type = ${EVENT_TYPE}
  )`;

// Offen, nicht quittiert, noch kein Notdruck. Die Grenze des Restaurants steht in jeder Abfrage selbst.
const WAITING = sql`o.status in ${[...OPEN_STATES]} and not o.acknowledged
  and not ${PRINTED_UNACKNOWLEDGED}`;

// Als ISO-Text: Eingebunden wird in rohes SQL, dort kennt der Treiber den Spaltentyp nicht.
const dueBefore = (now: Date) =>
  new Date(now.getTime() - UNACKNOWLEDGED_PRINT_AFTER_MS).toISOString();
const expiredBefore = (now: Date) =>
  new Date(now.getTime() - UNACKNOWLEDGED_PRINT_MAX_AGE_MS).toISOString();

export async function recordUnacknowledgedPrint(
  tx: Tx,
  input: RecordUnacknowledgedPrintInput,
  deps: Clock,
): Promise<RecordUnacknowledgedPrintResult> {
  const parsed = RecordUnacknowledgedPrintInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };

  // Die Zeilensperre serialisiert gegen Quittieren, Storno und einen zweiten Takt. Das schon vorhandene Ereignis wird
  // erst danach gelesen: In derselben Abfrage saehe sie den Stand vor dem Warten auf die Sperre.
  const res = await tx.execute<{
    id: string;
    status: string;
    acknowledged: boolean;
    created_at: Date | string;
  }>(sql`
    select id, status, acknowledged, created_at from orders
     where tenant_id = ${TENANT} and id = ${parsed.data.order_id} for update
  `);
  const order = res.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  const recorded = await tx.execute<{ found: boolean }>(
    sql`select ${PRINTED_UNACKNOWLEDGED} as found from orders o where o.tenant_id = ${TENANT} and o.id = ${order.id}`,
  );
  if (recorded.rows[0]?.found === true) return { ok: true, changed: false };

  if (!OPEN_STATES.includes(OrderStatusSchema.parse(order.status))) {
    return { ok: false, error: 'not_open' };
  }
  if (order.acknowledged) return { ok: false, error: 'acknowledged' };
  const age = deps.now().getTime() - new Date(order.created_at).getTime();
  if (age < UNACKNOWLEDGED_PRINT_AFTER_MS) return { ok: false, error: 'not_due' };
  if (age > UNACKNOWLEDGED_PRINT_MAX_AGE_MS) return { ok: false, error: 'too_old' };

  // Ohne Schluessel: Gegen ein doppeltes Ereignis genuegen Zeilensperre und die Pruefung darueber. Ein fester Schluessel
  // liesse sich mit dem einer anderen Aktion belegen und hielte den Druck dann auf. `id` aus der Zeile, weil die Eingabe
  // die UUID gross schreiben darf.
  const event = await appendOrderEvent(tx, {
    type: EVENT_TYPE,
    order_id: order.id,
    actor: 'system',
    payload: {},
  });
  assertRecorded(event, 'recordUnacknowledgedPrint: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, changed: true };
}

// Bestellungen dieses Restaurants, deren Notdruck faellig ist, die aelteste zuerst. Nur eine Vorauswahl ohne Sperre:
// Ob gedruckt wird, entscheidet `recordUnacknowledgedPrint` je Bestellung noch einmal.
export async function listDueUnacknowledgedOrders(
  tx: Tx,
  now: Date,
  limit: number,
): Promise<readonly string[]> {
  const res = await tx.execute<{ id: string }>(sql`
    select o.id from orders o
     where o.tenant_id = ${TENANT} and ${WAITING}
       and o.created_at <= ${dueBefore(now)}::timestamptz
       and o.created_at >= ${expiredBefore(now)}::timestamptz
     order by o.created_at, o.id
     limit ${limit}
  `);
  return res.rows.map((row) => row.id);
}

// Bestellungen dieses Restaurants mit festgehaltenem Notdruck, die immer noch niemand quittiert hat und die nicht zu alt
// sind, die aelteste zuerst. Fuer das Druck-Modul: Es legt den Bon nach, wenn der Drucker inzwischen getauscht wurde.
export async function listRecordedUnacknowledgedPrints(
  tx: Tx,
  now: Date,
): Promise<readonly string[]> {
  const res = await tx.execute<{ id: string }>(sql`
    select o.id from orders o
     where o.tenant_id = ${TENANT} and o.status in ${[...OPEN_STATES]} and not o.acknowledged
       and ${PRINTED_UNACKNOWLEDGED}
       and o.created_at >= ${expiredBefore(now)}::timestamptz
     order by o.created_at, o.id
  `);
  return res.rows.map((row) => row.id);
}

// Wie viele nicht quittierte Bestellungen zu alt fuer den Notdruck sind, etwa nach einem langen Ausfall.
export async function countExpiredUnacknowledgedOrders(tx: Tx, now: Date): Promise<number> {
  const res = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from orders o
     where o.tenant_id = ${TENANT} and ${WAITING}
       and o.created_at < ${expiredBefore(now)}::timestamptz
  `);
  return res.rows[0]?.count ?? 0;
}
