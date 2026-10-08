import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ReprintDecisionInputSchema,
  type ReprintDecisionInput,
  type ReprintDecisionResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';

// Kern-Befehl `recordReprintDecision` (AP-023, Plan B6; FA-11 Runde 64, ADR 0022 Punkt 9). Protokolliert
// die Wahl aus dem nicht wegklickbaren Hinweis nach Betragsaenderung eines gedruckten Liefer-Bons:
// genau ein Ereignis `order.reprint_decision` (decision `printed` | `driver_informed`, actor-ID,
// von/nach-Summe — personenfrei, nie Adresse/Notiz). KEIN Statuswechsel, KEINE Kopfaenderung — nur das
// Ereignis. Idempotenz ueber den optionalen Schluessel (doppelte Zustellung → ein Ereignis). Eigener,
// schlanker Befehl; der Druckzustand kommt als Parameter herein, bis die Druck-Stufe ihn liefert.
// Erwartbare Faelle als typisiertes Ergebnis; geworfen wird nur Unerwartetes. `deps` bleibt in der
// Signatur (ADR 0020, Einheitlichkeit): seq/id vergibt der Event-Writer, occurred_at die DB.
export async function recordReprintDecision(
  tx: Tx,
  input: ReprintDecisionInput,
  _deps: Clock & IdSource,
): Promise<ReprintDecisionResult> {
  const parsed = ReprintDecisionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Existenz pruefen UND die aktuelle Kopf-Summe lesen (RLS: fremd == unbekannt → not_found). Ohne die
  // Pruefung schluege der Fremdschluessel order_events → orders erst beim INSERT mit 23503 fehl
  // (geworfen statt typisiert). `to_total_cents` kommt SERVERSEITIG aus `orders.total_cents` — nie aus
  // der Eingabe (Pruefrunde 1 SOLLTE 5): der Server kennt die neue Summe, der Client soll sie nicht
  // diktieren koennen.
  const head = await tx.execute<{ total_cents: string | number }>(
    sql`select total_cents from orders where id = ${data.order_id}`,
  );
  const row = head.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  const toTotalCents = Number(row.total_cents);

  // Genau ein Ereignis, Payload personenfrei. Idempotenz ueber den (Pflicht-)Schluessel: wiederholte
  // Zustellung → `already_recorded` (kein zweites Ereignis) → `changed:false`.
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
