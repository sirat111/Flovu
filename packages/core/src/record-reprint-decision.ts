import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OrderReprintDecisionPayloadSchema,
  ReprintDecisionInputSchema,
  type OrderReprintDecisionPayload,
  type ReprintDecision,
  type ReprintDecisionInput,
  type ReprintDecisionResult,
  type ReprintReason,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { TENANT } from './sql-helpers.js';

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
  // Summe nicht diktieren können. Die Zeile wird gesperrt, bevor der Ereignis-Schreiber seine Sperre nimmt — dieselbe
  // Reihenfolge wie beim Ändern, sonst warten beide aufeinander.
  const head = await tx.execute<{ total_cents: string | number }>(
    sql`select total_cents from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update`,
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
      // Nur ein Code; ohne Grund bleibt die bisherige Form, wie sie ältere Ereignisse tragen.
      ...(data.reason === undefined ? {} : { reason: data.reason }),
    },
    idempotency_key: data.idempotency_key,
  });

  // Vor dem Ereignis wird nichts geschrieben, deshalb genuegt hier das Ergebnis des Event-Writers.
  if (event.status === 'idempotency_key_reused')
    return { ok: false, error: 'idempotency_key_reused' };
  if (event.status === 'recorded') return { ok: true, changed: true };

  // Wiederholung: Nur dieselbe Wahl zum selben gedruckten Betrag und Grund ist wirkungslos. Die neue Summe zählt nicht,
  // sie kommt vom Kopf und darf sich inzwischen geaendert haben.
  const stored = await tx.execute<{ same: boolean }>(sql`
    select (payload->>'decision') = ${data.decision}
           and (payload->>'from_total_cents')::bigint = ${data.from_total_cents}
           and (payload->>'reason') is not distinct from ${data.reason ?? null} as same
      from order_events where tenant_id = ${TENANT} and id = ${event.id}
  `);
  return stored.rows[0]?.same === true
    ? { ok: true, changed: false }
    : { ok: false, error: 'replay_mismatch' };
}

// Sperrt die Bestellzeile für eine Wahl, bevor jemand den Hinweis liest (ADR 0022 Punkt 9): Eine Änderung oder eine
// zweite Wahl wartet, bis diese Wahl steht. `for update`, nicht `for share`: Zwei geteilte Sperren hielten zwei Wahlen
// nicht hintereinander. Dieselbe Reihenfolge wie beim Ändern — erst die Zeile, dann die Sperre des Ereignis-Schreibers.
// `false`: Die Bestellung ist in diesem Restaurant nicht zu sehen.
export async function lockOrderForDecision(tx: Tx, orderId: string): Promise<boolean> {
  const res = await tx.execute<{ id: string }>(
    sql`select id from orders where tenant_id = ${TENANT} and id = ${orderId} for update`,
  );
  return res.rows.length > 0;
}

// Eine schon protokollierte Wahl mit diesem Schlüssel, sonst `null`: ID, Wahl, gedruckter Betrag und Grund. Für die
// Route, die Betrag und Grund selbst ableitet: Ist der Hinweis inzwischen geschlossen oder der geänderte Bon gedruckt,
// ergäbe die Ableitung etwas anderes, und die Wiederholung desselben Tipps wäre ein `replay_mismatch`. Die ID bindet
// den geänderten Bon an genau diese Wahl. Nur ein Ereignis dieser Art und Bestellung zählt.
export interface RecordedReprintDecision {
  readonly id: string;
  readonly decision: ReprintDecision;
  readonly from_total_cents: OrderReprintDecisionPayload['from_total_cents'];
  readonly reason: ReprintReason | undefined;
}

export async function readRecordedReprintDecision(
  tx: Tx,
  request: { readonly orderId: string; readonly idempotencyKey: string },
): Promise<RecordedReprintDecision | null> {
  const res = await tx.execute<{ id: string; payload: unknown }>(sql`
    select id, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${request.idempotencyKey}
       and type = 'order.reprint_decision' and order_id = ${request.orderId}
     limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return null;
  // Der Befehl schreibt die Payload mit demselben Schema; passt sie nicht, ist eine Invariante verletzt.
  const payload = OrderReprintDecisionPayloadSchema.parse(row.payload);
  return {
    id: row.id,
    decision: payload.decision,
    from_total_cents: payload.from_total_cents,
    reason: payload.reason,
  };
}
