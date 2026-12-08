import { sql, type Tx } from '@fluvo/db';
import {
  OrderStatusSchema,
  RecordCollectionInputSchema,
  type RecordCollectionInput,
  type RecordCollectionResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { writeTransition } from './order-state-write.js';
import { canTransition } from './order-transitions.js';
import { TENANT } from './sql-helpers.js';

// Kassieren am Tresen (ADR 0023): eine append-only Zeile in `order_collections` und der Uebergang
// `received → handed_over` in derselben Transaktion, sodass es keine Kassierung ohne Uebergabe gibt und
// umgekehrt.

export async function recordCollection(
  tx: Tx,
  input: RecordCollectionInput,
  deps: Clock & IdSource,
): Promise<RecordCollectionResult> {
  const parsed = RecordCollectionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const orderRes = await tx.execute<{ status: string; order_type: string }>(
    sql`select status, order_type from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update`,
  );
  const orderRow = orderRes.rows[0];
  if (orderRow === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(orderRow.status);

  // FOR UPDATE schliesst das Rennen mit `settleShift`: schliesst es die Schicht zuerst, trifft dieser
  // gefilterte Lock keine Zeile mehr (`no_active_shift`); committet die Kassierung zuerst, rechnet
  // `settleShift` sie ins Soll ein. Es gibt nie eine Kassierung, die im Soll fehlt.
  //
  // Sperr-Reihenfolge, deadlockfrei: hier erst die Bestellzeile, dann die Schichtzeile; `settleShift`
  // sperrt nur die Schichtzeile. Kein Pfad sperrt Schicht vor Bestellung.
  const shiftRes = await tx.execute<{ user_id: string }>(
    sql`select user_id from staff_shifts where tenant_id = ${TENANT} and id = ${data.shift_id} and status = 'open' for update`,
  );
  const shift = shiftRes.rows[0];
  if (shift === undefined) return { ok: false, error: 'no_active_shift' };

  // Jede Kassierung gehoert zur Schicht der angemeldeten Person, sonst stimmt deren Abschluss nicht
  // (FA-15).
  if (data.collected_by !== shift.user_id) return { ok: false, error: 'collector_mismatch' };

  // Eine Lieferung wird nicht am Tresen kassiert (ADR 0008).
  if (orderRow.order_type !== 'pickup' && orderRow.order_type !== 'takeaway') {
    return { ok: false, error: 'not_counter_order' };
  }

  const check = canTransition(from, 'handed_over');
  // Schon `handed_over` heisst bereits kassiert: eine Kassierung je Bestellung.
  if (check === 'already_in_target') return { ok: false, error: 'already_collected' };
  if (check === 'invalid') return { ok: false, error: 'invalid_transition' };

  const now = deps.now();
  const collectedLate = data.collected_late ?? false;
  // Tatsaechliche Zeit: nur beim bewussten Nachtrag nach Ausfall weicht sie von der erfassten (Uhr) ab.
  const occurredAt =
    collectedLate && data.occurred_at !== undefined ? new Date(data.occurred_at) : now;

  await tx.execute(sql`
    insert into order_collections
      (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
       collected_at, occurred_at, collected_late)
    values
      (${deps.newId()}, ${TENANT}, ${data.order_id}, ${data.shift_id}, ${data.collected_by},
       ${data.cash_cents}, ${data.voucher_cents}, ${now}, ${occurredAt}, ${collectedLate})
  `);

  await writeTransition(tx, {
    orderId: data.order_id,
    from,
    to: 'handed_over',
    eventType: 'order.handed_over',
    actor: data.actor,
    // Personenfrei: nur Betraege, Nachtrag-Marker und Zeiten.
    extraPayload: {
      cash_cents: data.cash_cents,
      voucher_cents: data.voucher_cents,
      collected_late: collectedLate,
      collected_at: now.toISOString(),
      occurred_at: occurredAt.toISOString(),
    },
  });

  return {
    ok: true,
    order_id: data.order_id,
    status: 'handed_over',
    collected_late: collectedLate,
    changed: true,
  };
}
