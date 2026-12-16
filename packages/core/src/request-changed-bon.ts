import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OrderChangedBonRequestedPayloadSchema,
  OrderStatusSchema,
  RequestChangedBonInputSchema,
  isTerminalStatus,
  type OrderStatus,
  type OrderChangedBonRequestedPayload,
  type RequestChangedBonInput,
  type RequestChangedBonResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, keyUseOf, TENANT } from './sql-helpers.js';

// Protokolliert den Wunsch nach einem geänderten Bon als ausdrückliche Aktion des Personals (FA-06 4e, FA-11): Nach
// einer Änderung wird er nur angeboten, nie von selbst gedruckt. Nur das Ereignis, kein Statuswechsel und kein
// Druckauftrag; die Aufträge legt das Druck-Modul an, wenn es `order.changed_bon_requested` erhält (Regel 2, ADR 0056).
// Die genannte Fassung muss die heutige sein: Sonst druckte der Bon eine Fassung, die die Annahme nicht gesehen hat.
// `deps` bleibt der Einheitlichkeit halber in der Signatur (ADR 0020).

export async function requestChangedBon(
  tx: Tx,
  input: RequestChangedBonInput,
  _deps: Clock & IdSource,
): Promise<RequestChangedBonResult> {
  const parsed = RequestChangedBonInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // `for share` wie beim Nachdruck: Ein gleichzeitiger Storno oder eine Änderung wartet, bis der Wunsch geschrieben
  // ist; zwei Wünsche blockieren sich nicht. `id` aus der Zeile, weil die Eingabe die UUID groß schreiben darf.
  const res = await tx.execute<{
    id: string;
    status: string;
    acknowledged: boolean;
    current_revision: number;
  }>(sql`
    select id, status, acknowledged, current_revision from orders
     where id = ${data.order_id} and tenant_id = ${TENANT} for share
  `);
  const order = res.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  // Vor den Sperrgründen: Ein Doppeltipp bleibt wirkungslos, auch wenn die Bestellung inzwischen storniert ist.
  const keyUse = await keyUseOf(tx, data.idempotency_key, 'order.changed_bon_requested', order.id);
  if (keyUse === 'other') return { ok: false, error: 'idempotency_key_reused' };
  if (keyUse === 'same') {
    // Verglichen wird nur die Fassung: `only_copy` setzt allein der Server (`readReprintCopies`), und
    // der Schlüssel des Pflicht-Hinweises hängt an der protokollierten Wahl; eine Wiederholung trägt denselben Wert.
    // Welche Exemplare angefordert sind, sagt das Ereignis: Die Wiederholung antwortet wie der erste Tipp.
    const payload = await storedPayloadOf(tx, data.idempotency_key);
    if (payload === null || payload.revision !== data.revision) {
      return { ok: false, error: 'replay_mismatch' };
    }
    return {
      ok: true,
      changed: false,
      ...(payload.only_copy === undefined ? {} : { only_copy: payload.only_copy }),
    };
  }

  const status = OrderStatusSchema.parse(order.status);
  if (status === 'cancelled') return { ok: false, error: 'order_cancelled' };
  if (isTerminalStatus(status)) return { ok: false, error: 'order_ended' };
  // Am Merkmal, nie am Kanal (Regel 3): Erst quittieren, auch wenn der Bon schon von selbst kam (FA-06 2a).
  if (!order.acknowledged) return { ok: false, error: 'not_acknowledged' };
  if (Number(order.current_revision) !== data.revision) {
    return { ok: false, error: 'revision_changed' };
  }

  const event = await appendOrderEvent(tx, {
    type: 'order.changed_bon_requested',
    order_id: order.id,
    actor: data.actor,
    payload: OrderChangedBonRequestedPayloadSchema.parse({
      revision: data.revision,
      ...(data.only_copy === undefined ? {} : { only_copy: data.only_copy }),
    }),
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'requestChangedBon: Ereignis wurde nicht neu aufgezeichnet');

  return {
    ok: true,
    changed: true,
    ...(data.only_copy === undefined ? {} : { only_copy: data.only_copy }),
  };
}

async function storedPayloadOf(
  tx: Tx,
  idempotencyKey: string,
): Promise<OrderChangedBonRequestedPayload | null> {
  const stored = await tx.execute<{ payload: unknown }>(sql`
    select payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${idempotencyKey}
  `);
  const payload = OrderChangedBonRequestedPayloadSchema.safeParse(stored.rows[0]?.payload);
  return payload.success ? payload.data : null;
}

// Das gespeicherte Ereignis zum Schlüssel, der schon zu diesem Wunsch gehört: Ist es nicht zu lesen, ist eine
// Invariante verletzt (der Kern schreibt die Payload nur über das Schema) — laut abbrechen, nie „nicht angefordert“.
async function requiredPayloadOf(
  tx: Tx,
  idempotencyKey: string,
): Promise<OrderChangedBonRequestedPayload> {
  const payload = await storedPayloadOf(tx, idempotencyKey);
  if (payload === null) throw new Error('readChangedBonRequest: stored payload is unreadable');
  return payload;
}

// Sperrt die Bestellzeile geteilt für den Wunsch nach einem geänderten Bon, bevor die Route Papier und Aufträge liest:
// Welche Exemplare, die Vorab-Prüfungen und das Ereignis gelten so für einen Stand — eine Änderung wartet, bis der
// Wunsch geschrieben ist. `for share` wie im Kern-Befehl: Zwei Wünsche blockieren sich nicht. Eine fremde oder
// unbekannte Bestellung sperrt nichts; das sagt danach der Kern-Befehl (`not_found`).
export async function lockOrderForChangedBon(tx: Tx, orderId: string): Promise<void> {
  await tx.execute(
    sql`select id from orders where tenant_id = ${TENANT} and id = ${orderId} for share`,
  );
}

export interface ChangedBonRequestKey {
  readonly orderId: string;
  readonly idempotencyKey: string;
}

// Ist für diese Bestellung schon ein geänderter Bon mit diesem Schlüssel protokolliert? Für die Route, die eine
// Wiederholung erkennen muss, bevor sie Drucker und Aufträge prüft: Nach dem ersten Tipp ist der Auftrag offen, die
// Wiederholung soll trotzdem dieselbe Antwort bekommen. Dieselbe Schlüssel-Regel wie in `requestChangedBon`.
export async function isChangedBonRequested(
  tx: Tx,
  request: ChangedBonRequestKey,
): Promise<boolean> {
  const keyUse = await keyUseOf(
    tx,
    request.idempotencyKey,
    'order.changed_bon_requested',
    request.orderId,
  );
  return keyUse === 'same';
}

// Der schon protokollierte Wunsch mit diesem Schlüssel, sonst `null`: Für eine Wiederholung, die sagen muss, welche
// Exemplare der erste Tipp angefordert hat (`only_copy`; fehlt es, alle der Bestellart).
export async function readChangedBonRequest(
  tx: Tx,
  request: ChangedBonRequestKey,
): Promise<OrderChangedBonRequestedPayload | null> {
  if (!(await isChangedBonRequested(tx, request))) return null;
  return requiredPayloadOf(tx, request.idempotencyKey);
}
