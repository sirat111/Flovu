import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ReprintDecisionInputSchema,
  type ReprintDecisionInput,
  type ReprintDecisionResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';

// Protokolliert die Wahl aus dem nicht wegklickbaren Hinweis nach Betragsaenderung eines gedruckten
// Liefer-Bons (ADR 0022). Nur das Ereignis, kein Statuswechsel und keine Kopfaenderung. `deps` bleibt
// der Einheitlichkeit halber in der Signatur (ADR 0020): seq/id vergibt der Event-Writer, occurred_at
// die DB.
export async function recordReprintDecision(
  tx: Tx,
  input: ReprintDecisionInput,
  _deps: Clock & IdSource,
): Promise<ReprintDecisionResult> {
  const parsed = ReprintDecisionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Ohne diese Pruefung schluege der FK order_events → orders erst beim INSERT mit 23503 fehl (geworfen
  // statt typisiert). `to_total_cents` kommt vom Server, nie aus der Eingabe: der Client soll die neue
  // Summe nicht diktieren koennen.
  const head = await tx.execute<{ total_cents: string | number }>(
    sql`select total_cents from orders where id = ${data.order_id}`,
  );
  const row = head.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  const toTotalCents = Number(row.total_cents);

  // Payload personenfrei. Eine wiederholte Zustellung liefert ueber den Idempotenz-Schluessel
  // `already_recorded` und damit `changed:false`.
  const event = await appendOrderEvent(tx, {
    type: 'order.reprint_decision',
    order_id: data.order_id,
    actor: data.actor,
    payload: {
      decision: data.decision,
      from_total_cents: data.from_total_cents,
      to_total_cents: toTotalCents,
    },
    idempotency_key: data.idempotency_key,
  });

  return { ok: true, changed: event.status === 'recorded' };
}
