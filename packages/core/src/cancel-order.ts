import { sql, type Tx } from '@fluvo/db';
import {
  CancelOrderInputSchema,
  OrderStatusSchema,
  type CancelOrderInput,
  type CancelOrderResult,
} from '@fluvo/schemas';
import { cashCollectionExists } from './collection-fact.js';
import { mayCancel } from './cancel-right.js';
import { closingLockKey } from './closing-lock.js';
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
//  4. Zahlungsstand SERVERSEITIG ableiten (B3, ADR 0023 Punkt 2): existiert eine Kassierung dieser
//     Bestellung in `order_collections` (unter der gehaltenen `FOR UPDATE`-Sperre)? Der Client meldet
//     `payment_recorded` nicht mehr. `mayCancel` (Boolean-Eingang) bleibt unveraendert.
//  5. Storno-Recht (`mayCancel`, Merkmal „Zahlung erfasst"/Endzustand): nicht diese Rolle → `forbidden`.
//  6. Pflichtgrund-Regel (`checkEndReason`): `reklamation` nur Inhaber aus Endzustand; Freitext nur
//     bei `sonstiges` → sonst `invalid_reason`.
//  7. Storno aus Endzustand nur bis zum Tagesabschluss: VOR der Pruefung `pg_advisory_xact_lock` auf
//     (Tenant, Geschaeftstag) (ADR 0023 Punkt 6) — serialisiert gegen `closeBusinessDay`, das denselben
//     Schluessel haelt. Danach `business_day_closings` ERNEUT lesen (schliesst die Read-Committed-Luecke):
//     vorhanden → `day_closed` (nie stumm). RLS filtert den Tenant.
//  8. Status bedingt auf `cancelled` + genau ein `order.cancelled` (`writeTransition`); Freitext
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

  // Zahlungsstand serverseitig ableiten (B3): existiert eine Kassierung dieser Bestellung? Unter der
  // oben gehaltenen `FOR UPDATE`-Sperre konsistent (ADR 0023 Punkt 2).
  const paymentRecorded = await cashCollectionExists(tx, data.order_id);

  // Ab hier ist der Uebergang strukturell erlaubt (from ∈ received/delivered/handed_over) → `mayCancel`
  // liefert nur noch `allowed`/`forbidden`.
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

  // Storno aus einem Endzustand nur bis zum Tagesabschluss des Faelligkeitstags (K3/Runde 56, ADR 0023
  // Punkt 6). Advisory-Lock auf (Tenant, Geschaeftstag) VOR der Pruefung — serialisiert gegen
  // `closeBusinessDay`; danach `business_day_closings` erneut lesen (kein Abschluss kann sich zwischen
  // Pruefung und Commit schieben). Ein Abschluss eines ANDEREN Tenants sperrt nicht (RLS).
  //
  // Sperr-Reihenfolge (deadlockfrei): Hier wird zuerst die Bestellzeile (FOR UPDATE, oben) und DANN der
  // Advisory-Lock genommen; `closeBusinessDay` nimmt zuerst den Advisory-Lock und DANN `FOR UPDATE` auf
  // die OFFENEN (`OPEN_STATES`) Bestellungen. Die Zeilen-Mengen sind DISJUNKT — Storno hier laeuft nur
  // aus einem ENDzustand (delivered/handed_over), der Abschluss sperrt nur OFFENE Zeilen —, also kann
  // keine Transaktion auf eine Zeile warten, die die andere haelt; es entsteht kein Zyklus.
  if (from === 'delivered' || from === 'handed_over') {
    const tenantRes = await tx.execute<{ tid: string }>(
      sql`select current_setting('app.tenant_id') as tid`,
    );
    const tid = tenantRes.rows[0]?.tid;
    if (tid === undefined) throw new Error('cancelOrder: app.tenant_id nicht gesetzt');
    // Derselbe Schluessel wie `closeBusinessDay` (closingLockKey) → beide serialisieren auf (Tenant, Tag).
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, row.business_date)}, 0))`,
    );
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
