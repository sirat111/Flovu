import { sql, type Tx } from '@fluvo/db';
import {
  OrderStatusSchema,
  RecordCollectionInputSchema,
  type RecordCollectionInput,
  type RecordCollectionResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { writeTransition } from './order-state-write.js';
import { canTransition } from './order-transitions.js';

// Kern-Befehl `recordCollection` (AP-024, Plan B2; FA-15, K3-T2, ADR 0023 Punkt 1). Kassieren am Tresen
// in EINER Transaktion: eine append-only Zeile `order_collections` UND der Vorwaerts-Uebergang
// `received → handed_over` ueber den bestehenden Schreibweg (`writeTransition`), mit genau einem
// `order.handed_over` (Betraege, `collected_late`, tatsaechliche/erfasste Zeit — personenfrei). Ablauf:
//  1. Zod am Eingang (`.strict()`) → `invalid_input`.
//  2. Bestellzeile `select … for update` sperren, Status lesen → `not_found` (RLS: fremd == unbekannt).
//  3. Offene Schicht pruefen (gehoert dem Tenant, Status open) → sonst `no_active_shift`.
//  4. Uebergang `received → handed_over` einordnen: schon `handed_over` (bereits kassiert) →
//     `already_collected`; aus einem anderen Zustand (storniert/ended_unpaid/delivered) →
//     `invalid_transition`; aus `received` → weiter.
//  5. INSERT `order_collections` (bar/Gutschein, Schicht, Person; `collected_at` = Uhr, `occurred_at` =
//     tatsaechliche Zeit nur beim Nachtrag) + `writeTransition` nach `handed_over` mit personenfreier
//     Zusatz-Payload. Uhr/ID hereingereicht; den Tenant setzt der Aufrufer ueber `withTenant`.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

export async function recordCollection(
  tx: Tx,
  input: RecordCollectionInput,
  deps: Clock & IdSource,
): Promise<RecordCollectionResult> {
  const parsed = RecordCollectionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const orderRes = await tx.execute<{ status: string; order_type: string }>(
    sql`select status, order_type from orders where id = ${data.order_id} for update`,
  );
  const orderRow = orderRes.rows[0];
  if (orderRow === undefined) return { ok: false, error: 'not_found' };
  const from = OrderStatusSchema.parse(orderRow.status);

  // Offene Schicht desselben Tenants (RLS filtert) — ohne sie kein Kassieren (FA-15-T2). `for update`
  // schliesst das Rennen mit `settleShift` (TOCTOU, Review P2-1): Schliesst `settleShift` die Schicht
  // zuerst, liefert dieser gefilterte Lock KEINE Zeile mehr (`status='open'` trifft nicht) → die
  // Kassierung wird mit `no_active_shift` abgelehnt; committet diese Kassierung zuerst, rechnet
  // `settleShift` sie ins Soll ein. Nie „Kassierung existiert, fehlt im Soll".
  //
  // Sperr-Reihenfolge (deadlockfrei): `recordCollection` sperrt zuerst die BESTELLzeile (oben, FOR
  // UPDATE) und DANN die SCHICHTzeile hier; `settleShift` sperrt NUR die Schichtzeile (keine Bestellung).
  // Kein Pfad sperrt Schicht-dann-Bestellung — es gibt keinen Zyklus.
  const shiftRes = await tx.execute<{ user_id: string }>(
    sql`select user_id from staff_shifts where id = ${data.shift_id} and status = 'open' for update`,
  );
  const shift = shiftRes.rows[0];
  if (shift === undefined) return { ok: false, error: 'no_active_shift' };

  // Die kassierende Person MUSS die Person der offenen Schicht sein (FA-15: jede Kassierung ist der
  // angemeldeten Person zugeordnet) — sonst liefe die Zuordnung ins Leere.
  if (data.collected_by !== shift.user_id) return { ok: false, error: 'collector_mismatch' };

  // Nur Tresen-Bestellarten (Abholung/Mitnehmen) laufen ueber diesen Pfad; eine Lieferung wird nicht am
  // Tresen kassiert (ADR 0008 — kein Bar-Eingang fuer Lieferungen im Piloten).
  if (orderRow.order_type !== 'pickup' && orderRow.order_type !== 'takeaway') {
    return { ok: false, error: 'not_counter_order' };
  }

  const check = canTransition(from, 'handed_over');
  // Schon `handed_over` = bereits kassiert (eine Kassierung je Bestellung) → `already_collected`.
  if (check === 'already_in_target') return { ok: false, error: 'already_collected' };
  if (check === 'invalid') return { ok: false, error: 'invalid_transition' };

  const now = deps.now();
  const collectedLate = data.collected_late ?? false;
  // Tatsaechliche Zeit: nur beim bewussten Nachtrag nach Ausfall weicht sie von der erfassten (Uhr) ab.
  const occurredAt =
    collectedLate && data.occurred_at !== undefined ? new Date(data.occurred_at) : now;

  await tx.execute(sql`
    insert into order_collections
      (id, tenant_id, order_id, shift_id, collected_by, cash_cents, voucher_cents,
       collected_at, occurred_at, collected_late)
    values
      (${deps.newId()}, ${TENANT}, ${data.order_id}, ${data.shift_id}, ${data.collected_by},
       ${data.cash_cents}, ${data.voucher_cents}, ${now}, ${occurredAt}, ${collectedLate})
  `);

  await writeTransition(tx, {
    orderId: data.order_id,
    from,
    to: 'handed_over',
    eventType: 'order.handed_over',
    actor: data.actor,
    // Personenfrei: nur Betraege, Nachtrag-Marker und Zeiten (keine Namen/Adressen).
    extraPayload: {
      cash_cents: data.cash_cents,
      voucher_cents: data.voucher_cents,
      collected_late: collectedLate,
      collected_at: now.toISOString(),
      occurred_at: occurredAt.toISOString(),
    },
  });

  return {
    ok: true,
    order_id: data.order_id,
    status: 'handed_over',
    collected_late: collectedLate,
    changed: true,
  };
}
