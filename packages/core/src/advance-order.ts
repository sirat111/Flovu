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
import type { Clock, IdSource } from './menu-item-commands.js';
import { canTransition } from './order-transitions.js';
import { writeTransition } from './order-state-write.js';

// Kern-Befehl `advanceOrder` (AP-022, Plan B4, ADR 0020): Vorwaerts-Ende einer Bestellung aus
// `received` — `delivered` | `handed_over` | `ended_unpaid`. Der SERVER entscheidet jeden Uebergang
// ([FEST 4]); der Client sendet nur die Absicht (`to`). Transaktion `tx` hereingereicht, den Tenant
// setzt der Aufrufer ueber `withTenant`. Ablauf in EINER Transaktion:
//  1. Zod am Eingang (diskriminierte Union auf `to`, `.strict()`). Scheitert sie → `invalid_input`;
//     Sonderfall „ended_unpaid ohne Grund" → `reason_required` (eigenes, nutzerseitiges Ergebnis).
//  2. Bestellzeile `select … for update` sperren und Status lesen → unbekannt/fremd (RLS) `not_found`.
//  3. `canTransition`: schon im Ziel → `{ changed:false }` (kein Ereignis); ungueltig →
//     `invalid_transition` mit from/to (nie stumm); erlaubt → weiter.
//  4. Nur `ended_unpaid`: Pflichtgrund-Regel (`checkEndReason`) → `reason_required`/`invalid_reason`.
//  5. Status bedingt setzen + genau ein Ereignis (`writeTransition`); Freitext (nur `sonstiges`) geht
//     GETRENNT nach order_customer_details, nie in den Payload.
// Erwartbare Faelle sind typisierte Ergebnisse; geworfen wird nur Unerwartetes. `deps` (Uhr/ID) bleibt
// in der Signatur (ADR 0020, Einheitlichkeit), wird hier aber nicht gebraucht: die `seq`/id vergibt
// der Event-Writer, `occurred_at` die DB.

// Zielzustand → Ereignisart (bedeutungsstabil, K3). Storno laeuft ueber `cancelOrder`, nicht hier.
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
  // Schemawidrige Eingabe (unbekanntes Feld, Freitext > 200, falscher Akteur …) → `invalid_input`.
  // Die Grund-PFLICHT und die Code-Gueltigkeit bei `ended_unpaid` liegen NICHT im Schema (reason ist
  // dort optionaler String), sondern allein in `checkEndReason` unten (eine Stelle).
  const parsed = AdvanceOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const res = await tx.execute<{ status: string }>(
    sql`select status from orders where id = ${data.order_id} for update`,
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
    // `checkEndReason` hat den Code bereits gegen die Basisliste geprueft; der parse verengt hier nur
    // den Typ (string → EndedUnpaidReason) ohne `as`-Cast.
    reasonCode = EndedUnpaidReasonSchema.parse(data.reason);
    note = data.note;
  }

  await writeTransition(tx, {
    orderId: data.order_id,
    from,
    to: data.to,
    eventType: EVENT_BY_TARGET[data.to],
    actor: data.actor,
    ...(reasonCode !== undefined ? { reasonCode } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(data.idempotency_key !== undefined ? { idempotencyKey: data.idempotency_key } : {}),
  });

  return { ok: true, status: data.to, changed: true };
}
