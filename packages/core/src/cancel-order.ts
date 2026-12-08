import { sql, type Tx } from '@fluvo/db';
import {
  CancelOrderInputSchema,
  COMPLETED_STATES,
  OrderStatusSchema,
  type CancelOrderInput,
  type CancelOrderResult,
} from '@fluvo/schemas';
import { cashCollectionExists } from './collection-fact.js';
import { mayCancel } from './cancel-right.js';
import { closingLockKey, LOCK_TENANT_ID } from './closing-lock.js';
import { checkEndReason } from './end-reason-rule.js';
import type { Clock, IdSource } from './deps.js';
import { writeTransition } from './order-state-write.js';
import { canTransition } from './order-transitions.js';
import { keyUseOf, TENANT } from './sql-helpers.js';

// Storno als eigener, protokollierter Pfad neben der Vorwaerts-Zustandsmaschine (FA-11). Moeglich aus
// `received` (Annahme, solange keine Zahlung erfasst ist, sonst nur Inhaber) oder aus einem Endzustand
// `delivered`/`handed_over` (nur Inhaber und nur bis zum Tagesabschluss des Faelligkeitstags).
// `deps` bleibt ungenutzt: seq/id vergibt der Event-Writer, occurred_at die DB.

export async function cancelOrder(
  tx: Tx,
  input: CancelOrderInput,
  _deps: Clock & IdSource,
): Promise<CancelOrderResult> {
  const parsed = CancelOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // business_date als Text lesen: ein pg-`date` verrutscht als JS-Date beim toISOString um einen Tag.
  // So bleibt der Abschluss-Vergleich unten reines SQL date = date.
  const res = await tx.execute<{ status: string; business_date: string }>(
    sql`select status, business_date::text as business_date from orders where tenant_id = ${TENANT} and id = ${data.order_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(row.status);

  // Ein wiederholter Storno ist wirkungslos, kein Fehler. Der Kurzschluss gehoert in den Befehl, nicht
  // in die reine `mayCancel`-Funktion (die fuer `cancelled` weiterhin `invalid` liefert).
  const check = canTransition(from, 'cancelled');
  if (check === 'already_in_target') return { ok: true, status: 'cancelled', changed: false };
  if (check === 'invalid') return { ok: false, error: 'invalid_transition', from, to: 'cancelled' };

  // Der Zahlungsstand wird serverseitig abgeleitet, nie vom Client gemeldet; unter der Zeilensperre
  // oben ist er konsistent (ADR 0023).
  const paymentRecorded = await cashCollectionExists(tx, data.order_id);

  // Der Uebergang ist hier strukturell erlaubt, `mayCancel` liefert nur noch `allowed`/`forbidden`.
  const right = mayCancel({
    role: data.role,
    status: from,
    payment_recorded: paymentRecorded,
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

  // Storno aus einem Endzustand nur bis zum Tagesabschluss (ADR 0023). Der Advisory-Lock auf (Tenant,
  // Geschaeftstag) VOR der Pruefung serialisiert gegen `closeBusinessDay`, sodass sich kein Abschluss
  // zwischen Pruefung und Commit schieben kann.
  //
  // Sperr-Reihenfolge, deadlockfrei: hier erst die Bestellzeile, dann der Advisory-Lock;
  // `closeBusinessDay` erst den Advisory-Lock, dann die offenen Bestellungen. Hier geht es nur um
  // Endzustands-Zeilen, dort nur um offene, die Mengen sind disjunkt, also entsteht kein Zyklus.
  if (COMPLETED_STATES.includes(from)) {
    const tenantRes = await tx.execute<{ tid: string }>(sql`select ${LOCK_TENANT_ID} as tid`);
    const tid = tenantRes.rows[0]?.tid;
    if (tid === undefined) throw new Error('cancelOrder: app.tenant_id nicht gesetzt');
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, row.business_date)}, 0))`,
    );
    const closed = await tx.execute(
      sql`select 1 from business_day_closings where tenant_id = ${TENANT} and business_date = ${row.business_date}::date`,
    );
    if (closed.rows[0] !== undefined) return { ok: false, error: 'day_closed' };
  }

  // Vor dem Schreiben: Gehoert der Schluessel schon einer anderen Aktion, wird nichts geschrieben.
  if (
    data.idempotency_key !== undefined &&
    (await keyUseOf(tx, data.idempotency_key, 'order.cancelled', data.order_id)) === 'other'
  ) {
    return { ok: false, error: 'idempotency_key_reused' };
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
