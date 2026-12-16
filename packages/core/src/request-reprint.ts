import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OrderReprintedPayloadSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  printCopiesFor,
  RequestReprintInputSchema,
  type RequestReprintInput,
  type RequestReprintResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, keyUseOf, TENANT } from './sql-helpers.js';

// Protokolliert den Nachdruck eines Exemplars als ausdrueckliche Aktion des Personals (FA-06 4d). Nur das Ereignis:
// kein Statuswechsel, keine Kopfaenderung und kein Druckauftrag. Den Auftrag legt das Druck-Modul an, wenn es
// `order.reprinted` erhaelt (Regel 2, ADR 0056); ob fuer das Exemplar schon ein Auftrag offen ist, entscheidet es
// dort. `deps` bleibt der Einheitlichkeit halber in der Signatur (ADR 0020): seq/id vergibt der Event-Writer,
// `occurred_at` die DB.
export async function requestReprint(
  tx: Tx,
  input: RequestReprintInput,
  _deps: Clock & IdSource,
): Promise<RequestReprintResult> {
  const parsed = RequestReprintInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // `for share`: Ein gleichzeitiger Storno wartet, bis der Nachdruck geschrieben ist, und nie wird einer fuer eine
  // inzwischen stornierte Bestellung protokolliert; zwei Nachdrucke blockieren sich dabei nicht. `id` aus der Zeile,
  // weil die Eingabe die UUID gross schreiben darf.
  const res = await tx.execute<{
    id: string;
    status: string;
    order_type: string;
    acknowledged: boolean;
  }>(sql`
    select id, status, order_type, acknowledged from orders
     where id = ${data.order_id} and tenant_id = ${TENANT} for share
  `);
  const order = res.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  // Vor den Sperrgruenden: Ein Doppeltipp bleibt wirkungslos, auch wenn die Bestellung inzwischen storniert ist.
  const keyUse = await keyUseOf(tx, data.idempotency_key, 'order.reprinted', order.id);
  if (keyUse === 'other') return { ok: false, error: 'idempotency_key_reused' };
  if (keyUse === 'same') {
    const stored = await tx.execute<{ copy_label: string | null }>(sql`
      select payload->>'copy_label' as copy_label from order_events
       where tenant_id = ${TENANT} and idempotency_key = ${data.idempotency_key}
    `);
    return stored.rows[0]?.copy_label === data.copy_label
      ? { ok: true, changed: false }
      : { ok: false, error: 'replay_mismatch' };
  }

  if (OrderStatusSchema.parse(order.status) === 'cancelled') {
    return { ok: false, error: 'order_cancelled' };
  }
  // Am Merkmal, nie am Kanal (Regel 3): Erst quittieren, dann nachdrucken, auch wenn der Bon schon von selbst kam
  // (FA-06 2a).
  if (!order.acknowledged) return { ok: false, error: 'not_acknowledged' };
  // Die heutige Bestellart zaehlt, denn eine Aenderung kann sie gewechselt haben.
  if (!printCopiesFor(OrderTypeSchema.parse(order.order_type)).includes(data.copy_label)) {
    return { ok: false, error: 'copy_not_for_order_type' };
  }

  const event = await appendOrderEvent(tx, {
    type: 'order.reprinted',
    order_id: order.id,
    actor: data.actor,
    payload: OrderReprintedPayloadSchema.parse({ copy_label: data.copy_label }),
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'requestReprint: Ereignis wurde nicht neu aufgezeichnet');

  return { ok: true, changed: true };
}

export interface ReprintRequestKey {
  readonly orderId: string;
  readonly idempotencyKey: string;
}

// Ist fuer diese Bestellung schon ein Nachdruck mit diesem Schluessel protokolliert? Fuer eine Route, die eine
// Wiederholung erkennen muss, bevor sie Drucker und offene Auftraege prueft: Nach dem ersten Tipp ist der eigene Auftrag
// offen, die Wiederholung soll trotzdem dieselbe Antwort bekommen. Ob der Schluessel zum selben Exemplar gehoert,
// entscheidet danach `requestReprint`. Dieselbe Schluessel-Regel wie dort; das Restaurant kommt aus der Transaktion.
export async function isReprintRequested(tx: Tx, request: ReprintRequestKey): Promise<boolean> {
  const keyUse = await keyUseOf(tx, request.idempotencyKey, 'order.reprinted', request.orderId);
  return keyUse === 'same';
}
