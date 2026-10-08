import { sql, type Tx } from '@fluvo/db';
import {
  CancelOrderInputSchema,
  OrderStatusSchema,
  type CancelOrderInput,
  type CancelOrderResult,
} from '@fluvo/schemas';
import { mayCancel } from './cancel-right.js';
import { checkEndReason } from './end-reason-rule.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { writeTransition } from './order-state-write.js';
import { canTransition } from './order-transitions.js';

// Kern-Befehl `cancelOrder` (AP-022, Plan B4, ADR 0020): eigener, protokollierter Storno-Pfad (FA-11).
// Aus `received` (Annahme, solange keine Zahlung erfasst; sonst nur Inhaber) ODER aus einem Endzustand
// `delivered`/`handed_over` (nur Inhaber, nur bis zum Tagesabschluss des Faelligkeitstags). Ablauf in
// EINER Transaktion:
//  1. Zod am Eingang (`.strict()`) → `invalid_input`.
//  2. Bestellzeile `select … for update` sperren, Status + Faelligkeitstag lesen → `not_found`.
//  3. Uebergang `… → cancelled` einordnen (`canTransition`): schon storniert → `{ changed:false }`
//     (Doppelklick wirkungslos, kein Fehler — K3); aus einem anderen Ende (`ended_unpaid`) →
//     `invalid_transition` (nie stumm); sonst weiter.
//  4. Storno-Recht (`mayCancel`, Merkmal „Zahlung erfasst"/Endzustand): nicht diese Rolle → `forbidden`.
//  5. Pflichtgrund-Regel (`checkEndReason`): `reklamation` nur Inhaber aus Endzustand; Freitext nur
//     bei `sonstiges` → sonst `invalid_reason`.
//  6. Storno aus Endzustand nur bis zum Tagesabschluss: `business_day_closings` (nur gelesen, RLS
//     filtert den Tenant) → vorhanden → `day_closed` (nie stumm).
//  7. Status bedingt auf `cancelled` + genau ein `order.cancelled` (`writeTransition`); Freitext
//     getrennt. `deps` ungenutzt (seq/id vom Event-Writer, occurred_at von der DB).

export async function cancelOrder(
  tx: Tx,
  input: CancelOrderInput,
  _deps: Clock & IdSource,
): Promise<CancelOrderResult> {
  const parsed = CancelOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // business_date direkt als TEXT lesen (ein pg-`date` verrutscht als JS-Date in der Tenant-Zeitzone
  // beim toISOString um einen Tag) — so bleibt der Abschluss-Vergleich unten reines SQL date = date,
  // ohne zweites Subselect und ohne stillen Bypass bei NULL.
  const res = await tx.execute<{ status: string; business_date: string }>(
    sql`select status, business_date::text as business_date from orders where id = ${data.order_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(row.status);

  // Doppelklick / wiederholter Storno ist WIRKUNGSLOS, kein Fehler (K3, wie bei advanceOrder). Der
  // Kurzschluss gehoert in den Befehl, nicht in die reine `mayCancel`-Funktion (die fuer `cancelled`
  // weiterhin `invalid` liefert). Aus `ended_unpaid` bleibt es ein `invalid_transition`.
  const check = canTransition(from, 'cancelled');
  if (check === 'already_in_target') return { ok: true, status: 'cancelled', changed: false };
  if (check === 'invalid') return { ok: false, error: 'invalid_transition', from, to: 'cancelled' };

  // Ab hier ist der Uebergang strukturell erlaubt (from ∈ received/delivered/handed_over) → `mayCancel`
  // liefert nur noch `allowed`/`forbidden`.
  const right = mayCancel({
    role: data.role,
    status: from,
    payment_recorded: data.payment_recorded,
  });
  if (right === 'forbidden') return { ok: false, error: 'forbidden' };

  const verdict = checkEndReason({
    kind: 'cancelled',
    role: data.role,
    from,
    reason: data.reason,
    note: data.note,
  });
  // `reason_required` ist hier unerreichbar (das Schema verlangt den Grund); nur `invalid_reason` bleibt.
  if (verdict !== 'ok') return { ok: false, error: 'invalid_reason' };

  // Storno aus einem Endzustand nur bis zum Tagesabschluss des Faelligkeitstags (K3/Runde 56).
  // Vergleich reines SQL (gelesener Faelligkeitstag gegen die Abschluesse des Tenants); ein Abschluss
  // eines ANDEREN Tenants sperrt nicht (RLS filtert den Tenant-Kontext).
  if (from === 'delivered' || from === 'handed_over') {
    const closed = await tx.execute(
      sql`select 1 from business_day_closings where business_date = ${row.business_date}::date`,
    );
    if (closed.rows[0] !== undefined) return { ok: false, error: 'day_closed' };
  }

  await writeTransition(tx, {
    orderId: data.order_id,
    from,
    to: 'cancelled',
    eventType: 'order.cancelled',
    actor: data.actor,
    reasonCode: data.reason,
    ...(data.note !== undefined ? { note: data.note } : {}),
    ...(data.idempotency_key !== undefined ? { idempotencyKey: data.idempotency_key } : {}),
  });

  return { ok: true, status: 'cancelled', changed: true };
}
