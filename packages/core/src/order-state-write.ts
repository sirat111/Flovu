import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  type Actor,
  type CancelReason,
  type EndedUnpaidReason,
  type OrderEventType,
  type OrderStatus,
} from '@fluvo/schemas';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';

// Gemeinsamer Schreibweg der Zustandsmaschine: Status setzen und in derselben Transaktion genau ein
// Ereignis schreiben, damit Kopf und Audit-Trail nie auseinanderlaufen. Die Entscheidung ueber Uebergang,
// Recht und Grund faellt im jeweiligen Befehl. Der Aufrufer haelt bereits die Zeilensperre; das
// bedingte UPDATE ist Tiefenverteidigung.

export interface TransitionWrite {
  readonly orderId: string;
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly eventType: OrderEventType;
  readonly actor: Actor;
  // Eng typisiert, damit kein beliebiger String als Grund ins Ereignis gelangt.
  readonly reasonCode?: EndedUnpaidReason | CancelReason;
  // Freitext ist Personendatum der Klasse a: er wird getrennt in order_customer_details gespeichert,
  // nie im Ereignis.
  readonly note?: string;
  readonly idempotencyKey?: string;
  // Wird in den Payload gemischt, muss also personenfrei sein: nur IDs, Betraege, Zeiten, Flags.
  readonly extraPayload?: Record<string, unknown>;
}

export async function writeTransition(tx: Tx, w: TransitionWrite): Promise<void> {
  const upd = await tx.execute(
    sql`update orders set status = ${w.to} where id = ${w.orderId} and status = ${w.from}`,
  );
  assertAffected(upd, 'Statuswechsel trotz Zeilensperre ohne Wirkung (Invariante verletzt)');

  // Upsert, weil z. B. Mitnehmen ohne Angaben noch keine Kundendaten-Zeile hat.
  if (w.note !== undefined) {
    await tx.execute(sql`
      insert into order_customer_details (order_id, tenant_id, end_reason_note)
      values (${w.orderId}, ${TENANT}, ${w.note})
      on conflict (order_id) do update set end_reason_note = ${w.note}
    `);
  }

  const event = await appendOrderEvent(tx, {
    type: w.eventType,
    order_id: w.orderId,
    actor: w.actor,
    payload: {
      from: w.from,
      to: w.to,
      ...(w.reasonCode !== undefined ? { reason_code: w.reasonCode } : {}),
      ...(w.extraPayload ?? {}),
    },
    ...(w.idempotencyKey !== undefined ? { idempotency_key: w.idempotencyKey } : {}),
  });
  // Der Status wurde gerade geaendert, also muss das Ereignis neu sein. Ein `already_recorded` hiesse,
  // Kopf und Protokoll liefen still auseinander.
  assertRecorded(event, 'Statuswechsel ohne neues Ereignis (already_recorded trotz Aenderung)');
}
