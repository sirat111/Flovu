import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CloseBusinessDayInputSchema,
  OPEN_STATES,
  type CloseBusinessDayInput,
  type CloseBusinessDayResult,
} from '@fluvo/schemas';
import { closingLockKey } from './closing-lock.js';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Tagesabschluss (ADR 0023). Geschlossen werden kann nur, wenn keine faellige Bestellung mehr offen ist
// und alle Schichten des Tages abgeschlossen und bestaetigt sind; sonst kommen die offenen Punkte als
// ID-Listen zurueck, nie stumm.
//
// Sperr-Reihenfolge, deadlockfrei: hier zuerst der Advisory-Lock auf (Tenant, Geschaeftstag), dann
// FOR UPDATE auf die offenen Bestellungen. Der Endzustands-Storno nimmt zuerst FOR UPDATE auf eine
// Endzustands-Zeile, dann denselben Advisory-Lock. Die Zeilenmengen (offen vs. Endzustand) sind
// disjunkt, also entsteht kein Wartezyklus.

export async function closeBusinessDay(
  tx: Tx,
  input: CloseBusinessDayInput,
  deps: Clock & IdSource,
): Promise<CloseBusinessDayResult> {
  const parsed = CloseBusinessDayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // Derselbe Schluessel wie im Endzustands-Storno.
  const tenantRes = await tx.execute<{ tid: string }>(
    sql`select current_setting('app.tenant_id') as tid`,
  );
  const tid = tenantRes.rows[0]?.tid;
  if (tid === undefined) throw new Error('closeBusinessDay: app.tenant_id nicht gesetzt');
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, data.business_date)}, 0))`,
  );

  const existingRes = await tx.execute<{ id: string }>(
    sql`select id from business_day_closings where business_date = ${data.business_date}::date`,
  );
  const existing = existingRes.rows[0];
  if (existing !== undefined) {
    return { ok: true, business_date: data.business_date, closing_id: existing.id, changed: false };
  }

  // FOR UPDATE, damit sich kein Uebergang zwischen Pruefung und Commit schiebt.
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

  const unsettledRes = await tx.execute<{ id: string }>(sql`
    select s.id from staff_shifts s
     where s.business_date = ${data.business_date}::date
       and not exists (select 1 from cash_settlements c where c.shift_id = s.id)
  `);
  const unsettledShifts = unsettledRes.rows.map((r) => r.id);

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

  const event = await appendOrderEvent(tx, {
    type: 'business_day.closed',
    actor: data.actor,
    payload: { business_date: data.business_date, closing_id: closingId },
  });
  assertRecorded(event, 'closeBusinessDay: business_day.closed wurde nicht neu aufgezeichnet');

  return { ok: true, business_date: data.business_date, closing_id: closingId, changed: true };
}
