import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ChangeOrderNoteInputSchema,
  OrderStatusSchema,
  type ChangeOrderNoteInput,
  type ChangeOrderNoteResult,
} from '@fluvo/schemas';
import { mayAmend } from './amend-right.js';
import { cashCollectionExists } from './collection-fact.js';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Aendert die Notiz einer offenen, unbezahlten Bestellung (FA-11 3d). Geschrieben wird nur die Klasse-a-Zeile
// und ein leeres Ereignis: keine Fassung, kein Kopf, kein Betrag, denn eine Notiz bestimmt nichts davon
// (ADR 0022 Punkt 7 und 8, Nachtrag 2026-11-04). Ein gesetzter Gesamtpreis bleibt deshalb stehen. Der Text
// steht nie im Ereignis (Regel 8, ADR 0016). Upsert, weil Mitnehmen ohne Angaben keine Kundenzeile hat.
// `deps` bleibt der Einheitlichkeit halber in der Signatur (ADR 0020).

export async function changeOrderNote(
  tx: Tx,
  input: ChangeOrderNoteInput,
  _deps: Clock & IdSource,
): Promise<ChangeOrderNoteResult> {
  const parsed = ChangeOrderNoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Zeilensperre serialisiert zwei Geraete und jede laufende Aenderung derselben Bestellung.
  // `id` aus der Zeile: Die Eingabe darf die UUID in Grossbuchstaben tragen, die Datenbank liefert sie klein.
  const orderRes = await tx.execute<{ id: string; status: string }>(sql`
    select id, status from orders
     where id = ${data.order_id} and tenant_id = ${TENANT} for update
  `);
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  // Bewusst nach der Sperre: Ein Join in der Sperr-Abfrage saehe nach dem Warten den alten Text.
  const detailsRes = await tx.execute<{ note: string | null }>(sql`
    select note from order_customer_details
     where order_id = ${order.id} and tenant_id = ${TENANT}
  `);
  const storedNote = detailsRes.rows[0]?.note ?? null;

  // Vor der Offen-Pruefung: Eine Wiederholung bleibt wirkungslos, auch wenn die Bestellung inzwischen
  // beendet ist. Vergleichen laesst sich nur mit der Zeile, weil das Ereignis den Text nie traegt, auch
  // keinen Hash. Gilt ihr Text nicht mehr, ist auch die echte Wiederholung kein Erfolg.
  const dup = await tx.execute<{ order_id: string | null; type: string }>(sql`
    select order_id, type from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${data.idempotency_key} limit 1
  `);
  const dupRow = dup.rows[0];
  if (dupRow !== undefined) {
    if (dupRow.type !== 'order.note_changed' || dupRow.order_id !== order.id) {
      throw new Error(
        'changeOrderNote: idempotency_key bereits für ein anderes Ereignis verwendet',
      );
    }
    return storedNote === data.note
      ? { ok: true, changed: false }
      : { ok: false, error: 'replay_mismatch' };
  }

  // Der Zahlungsstand wird serverseitig abgeleitet, nie vom Client uebernommen (ADR 0023).
  const paymentRecorded = await cashCollectionExists(tx, order.id);
  const status = OrderStatusSchema.parse(order.status);
  if (mayAmend({ status, payment_recorded: paymentRecorded }) === 'not_amendable') {
    return { ok: false, error: 'not_amendable' };
  }

  // Ein Ereignis nur bei einer tatsaechlichen Aenderung.
  if (storedNote === data.note) return { ok: true, changed: false };

  await tx.execute(sql`
    insert into order_customer_details (order_id, tenant_id, note)
    values (${order.id}, ${TENANT}, ${data.note})
    on conflict (order_id) do update set note = ${data.note}
  `);

  // Leere Payload: Akteur und Zeit stehen in der Ereigniszeile, der Text nie.
  const event = await appendOrderEvent(tx, {
    type: 'order.note_changed',
    order_id: order.id,
    actor: data.actor,
    payload: {},
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'changeOrderNote: Ereignis wurde nicht neu aufgezeichnet');

  return { ok: true, changed: true };
}
