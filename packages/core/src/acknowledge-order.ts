import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AcknowledgeOrderInputSchema,
  OPEN_STATES,
  OrderStatusSchema,
  type AcknowledgeOrderInput,
  type AcknowledgeOrderResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertAffected, assertRecorded, keyUseOf, TENANT } from './sql-helpers.js';

// Quittieren setzt ein Merkmal am Kopf, keinen Zustand (ADR 0010, ADR 0015): der Status bleibt, es
// entsteht genau ein `order.acknowledged`. Der Befehl liest `channel` bewusst nie (Regel 3): ob eine
// Bestellung quittiert werden muss, entscheidet die Eingangsschicht beim Anlegen. `deps` bleibt der
// Einheitlichkeit halber in der Signatur (ADR 0020): seq/id vergibt der Event-Writer, `occurred_at`
// die DB.

export async function acknowledgeOrder(
  tx: Tx,
  input: AcknowledgeOrderInput,
  _deps: Clock & IdSource,
): Promise<AcknowledgeOrderResult> {
  const parsed = AcknowledgeOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Zeilensperre serialisiert zwei gleichzeitige Tipps: der zweite sieht das gesetzte Merkmal.
  const res = await tx.execute<{ status: string; acknowledged: boolean }>(
    sql`select status, acknowledged from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };

  // Gehoert der Schluessel schon einer anderen Aktion, wird nichts geschrieben.
  if (
    data.idempotency_key !== undefined &&
    (await keyUseOf(tx, data.idempotency_key, 'order.acknowledged', data.order_id)) === 'other'
  ) {
    return { ok: false, error: 'idempotency_key_reused' };
  }

  // Vor der Offen-Pruefung: eine quittierte und inzwischen beendete Bestellung ist kein Fehler,
  // sondern eine wirkungslose Wiederholung (K3-T17).
  if (row.acknowledged) return { ok: true, acknowledged: true, changed: false };

  // Die Spalte traegt den CHECK auf die Literal-Werte; parse macht den Typ ohne `as`-Cast.
  const status = OrderStatusSchema.parse(row.status);
  if (!OPEN_STATES.includes(status)) return { ok: false, error: 'not_open' };

  const upd = await tx.execute(
    sql`update orders set acknowledged = true where id = ${data.order_id} and acknowledged = false`,
  );
  assertAffected(upd, 'Quittieren trotz Zeilensperre ohne Wirkung (Invariante verletzt)');

  // Leere Payload: der Akteur steht in der Spalte, mehr gibt es zu dieser Tatsache nicht zu sagen.
  const event = await appendOrderEvent(tx, {
    type: 'order.acknowledged',
    order_id: data.order_id,
    actor: data.actor,
    payload: {},
    ...(data.idempotency_key !== undefined ? { idempotency_key: data.idempotency_key } : {}),
  });
  assertRecorded(event, 'Quittieren ohne neues Ereignis (already_recorded trotz Aenderung)');

  return { ok: true, acknowledged: true, changed: true };
}
