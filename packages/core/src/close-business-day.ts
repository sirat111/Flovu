import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CloseBusinessDayInputSchema,
  OPEN_STATES,
  type CloseBusinessDayInput,
  type CloseBusinessDayResult,
} from '@fluvo/schemas';
import { closingLockKey } from './closing-lock.js';
import type { Clock, IdSource } from './menu-item-commands.js';

// Kern-Befehl `closeBusinessDay` (AP-024, Plan B5; FA-16 Schritt b, K3-T23/T24, ADR 0023 Punkt 5/6) in
// EINER Transaktion:
//  1. Zod am Eingang (`.strict()`) → `invalid_input`.
//  2. Nur der Inhaber schliesst → sonst `forbidden`.
//  3. `pg_advisory_xact_lock` auf (Tenant, Geschaeftstag) (`closingLockKey`) — serialisiert gegen den
//     Endzustands-Storno (cancelOrder) und gegen parallele Abschluesse. Sperr-Reihenfolge (deadlockfrei):
//     hier zuerst Advisory, DANN `FOR UPDATE` auf die OFFENEN Bestellungen; der Endzustands-Storno nimmt
//     zuerst `FOR UPDATE` auf eine ENDzustands-Zeile, DANN den Advisory-Lock. Die Zeilen-Mengen (offen vs.
//     Endzustand) sind disjunkt → kein Wartezyklus.
//  4. Bereits geschlossen? (unique je (tenant, business_date)) → `changed:false`.
//  5. Zwei Bedingungen pruefen (nie stumm): keine an diesem `business_date` faellige Bestellung mehr in
//     einem offenen Zustand (`OPEN_STATES`, `SELECT … FOR UPDATE` — kein Uebergang schiebt sich dazwischen)
//     UND alle Schichten des Tages abgeschlossen (settled) und bestaetigt (confirmed). Fehlt etwas →
//     `day_not_closable` mit den drei offenen Listen (reine IDs).
//  6. INSERT `business_day_closings` + Ereignis `business_day.closed` (`order_id` null, Payload
//     `{ business_date, closing_id }`). `changed:true`.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

export async function closeBusinessDay(
  tx: Tx,
  input: CloseBusinessDayInput,
  deps: Clock & IdSource,
): Promise<CloseBusinessDayResult> {
  const parsed = CloseBusinessDayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // Advisory-Lock auf (Tenant, Geschaeftstag) — derselbe Schluessel wie im Endzustands-Storno.
  const tenantRes = await tx.execute<{ tid: string }>(
    sql`select current_setting('app.tenant_id') as tid`,
  );
  const tid = tenantRes.rows[0]?.tid;
  if (tid === undefined) throw new Error('closeBusinessDay: app.tenant_id nicht gesetzt');
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, data.business_date)}, 0))`,
  );

  // Bereits geschlossen → Wiederholung (changed:false), kein zweites Ereignis.
  const existingRes = await tx.execute<{ id: string }>(
    sql`select id from business_day_closings where business_date = ${data.business_date}::date`,
  );
  const existing = existingRes.rows[0];
  if (existing !== undefined) {
    return { ok: true, business_date: data.business_date, closing_id: existing.id, changed: false };
  }

  // (1) An diesem Geschaeftstag faellige, noch OFFENE Bestellungen (OPEN_STATES, nicht `received`
  //     verdrahtet) — `FOR UPDATE`, damit sich kein Uebergang zwischen Pruefung und Commit schiebt.
  const openStates = sql.join(
    OPEN_STATES.map((s) => sql`${s}`),
    sql`, `,
  );
  const openOrdersRes = await tx.execute<{ id: string }>(sql`
    select id from orders
     where business_date = ${data.business_date}::date and status in (${openStates})
     for update
  `);
  const openDueOrders = openOrdersRes.rows.map((r) => r.id);

  // (2a) Schichten des Tages OHNE Abschluss.
  const unsettledRes = await tx.execute<{ id: string }>(sql`
    select s.id from staff_shifts s
     where s.business_date = ${data.business_date}::date
       and not exists (select 1 from cash_settlements c where c.shift_id = s.id)
  `);
  const unsettledShifts = unsettledRes.rows.map((r) => r.id);

  // (2b) Abschluesse des Tages OHNE Inhaber-Bestaetigung.
  const unconfirmedRes = await tx.execute<{ id: string }>(sql`
    select c.id from cash_settlements c
      join staff_shifts s on s.id = c.shift_id
     where s.business_date = ${data.business_date}::date
       and not exists (
         select 1 from cash_settlement_confirmations k where k.settlement_id = c.id
       )
  `);
  const unconfirmedSettlements = unconfirmedRes.rows.map((r) => r.id);

  if (openDueOrders.length > 0 || unsettledShifts.length > 0 || unconfirmedSettlements.length > 0) {
    return {
      ok: false,
      error: 'day_not_closable',
      open_due_orders: openDueOrders,
      unsettled_shifts: unsettledShifts,
      unconfirmed_settlements: unconfirmedSettlements,
    };
  }

  const closingId = deps.newId();
  await tx.execute(sql`
    insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
    values (${closingId}, ${TENANT}, ${data.business_date}::date, ${data.closed_by}, ${deps.now()})
  `);

  // Ereignis OHNE Bestellbezug (order_id null), Payload personenfrei.
  const event = await appendOrderEvent(tx, {
    type: 'business_day.closed',
    actor: data.actor,
    payload: { business_date: data.business_date, closing_id: closingId },
  });
  if (event.status !== 'recorded') {
    throw new Error('closeBusinessDay: business_day.closed wurde nicht neu aufgezeichnet');
  }

  return { ok: true, business_date: data.business_date, closing_id: closingId, changed: true };
}
