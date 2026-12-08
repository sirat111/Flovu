import { sql, type Tx } from '@fluvo/db';
import {
  AdvanceOrderInputSchema,
  EndedUnpaidReasonSchema,
  OrderStatusSchema,
  type AdvanceOrderInput,
  type AdvanceOrderResult,
  type EndedUnpaidReason,
  type OrderEventType,
} from '@fluvo/schemas';
import { checkEndReason } from './end-reason-rule.js';
import type { Clock, IdSource } from './deps.js';
import { canTransition } from './order-transitions.js';
import { writeTransition } from './order-state-write.js';
import { keyUseOf, TENANT } from './sql-helpers.js';

// Fuehrt eine Bestellung aus `received` in einen Endzustand. Der Client sendet nur die Absicht (`to`),
// der Server entscheidet, ob der Uebergang erlaubt ist. `deps` bleibt der Einheitlichkeit halber in der
// Signatur (ADR 0020): seq/id vergibt der Event-Writer, `occurred_at` die DB.

// Storno laeuft ueber `cancelOrder`, nicht hier.
const EVENT_BY_TARGET: Record<'delivered' | 'handed_over' | 'ended_unpaid', OrderEventType> = {
  delivered: 'order.delivered',
  handed_over: 'order.handed_over',
  ended_unpaid: 'order.ended_unpaid',
};

export async function advanceOrder(
  tx: Tx,
  input: AdvanceOrderInput,
  _deps: Clock & IdSource,
): Promise<AdvanceOrderResult> {
  // Grund-Pflicht und Code-Gueltigkeit bei `ended_unpaid` liegen bewusst nicht im Schema, sondern nur
  // in `checkEndReason`, damit ein fehlender Grund `reason_required` statt `invalid_input` ergibt.
  const parsed = AdvanceOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const res = await tx.execute<{ status: string }>(
    sql`select status from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  // Die Spalte traegt den CHECK auf die Literal-Werte; parse macht den Typ ohne `as`-Cast.
  const from = OrderStatusSchema.parse(row.status);

  const check = canTransition(from, data.to);
  if (check === 'already_in_target') return { ok: true, status: from, changed: false };
  if (check === 'invalid') return { ok: false, error: 'invalid_transition', from, to: data.to };

  let reasonCode: EndedUnpaidReason | undefined;
  let note: string | undefined;
  if (data.to === 'ended_unpaid') {
    const verdict = checkEndReason({
      kind: 'ended_unpaid',
      role: data.role,
      from,
      reason: data.reason,
      note: data.note,
    });
    if (verdict === 'reason_required') return { ok: false, error: 'reason_required' };
    if (verdict === 'invalid_reason') return { ok: false, error: 'invalid_reason' };
    // Bereits von `checkEndReason` geprueft; der parse verengt nur den Typ ohne `as`-Cast.
    reasonCode = EndedUnpaidReasonSchema.parse(data.reason);
    note = data.note;
  }

  // Vor dem Schreiben: Gehoert der Schluessel schon einer anderen Aktion, wird nichts geschrieben.
  const eventType = EVENT_BY_TARGET[data.to];
  if (
    data.idempotency_key !== undefined &&
    (await keyUseOf(tx, data.idempotency_key, eventType, data.order_id)) === 'other'
  ) {
    return { ok: false, error: 'idempotency_key_reused' };
  }

  await writeTransition(tx, {
    orderId: data.order_id,
    from,
    to: data.to,
    eventType,
    actor: data.actor,
    ...(reasonCode !== undefined ? { reasonCode } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(data.idempotency_key !== undefined ? { idempotencyKey: data.idempotency_key } : {}),
  });

  return { ok: true, status: data.to, changed: true };
}
