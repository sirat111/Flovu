import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CloseBusinessDayInputSchema,
  OPEN_STATES,
  type CloseBusinessDayInput,
  type CloseBusinessDayResult,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { closingLockKey, LOCK_TENANT_ID } from './closing-lock.js';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Tagesabschluss (ADR 0023, seit ADR 0033 ohne Geld). Geschlossen werden kann nur, wenn keine faellige
// Bestellung mehr offen ist; sonst kommen die offenen Bestellungen als IDs zurueck, nie stumm.
// Schichten und Mitarbeiter-Abschluesse ruhen mit dem Kassieren und blockieren nicht mehr.
//
// Sperr-Reihenfolge, deadlockfrei: hier zuerst der Advisory-Lock auf (Tenant, Geschaeftstag), dann
// FOR UPDATE auf die offenen Bestellungen. Der Endzustands-Storno nimmt zuerst FOR UPDATE auf eine
// Endzustands-Zeile, dann denselben Advisory-Lock. Die Zeilenmengen (offen vs. Endzustand) sind
// disjunkt, also entsteht kein Wartezyklus. `createOrder` nimmt denselben Lock geteilt und haelt dabei
// keine Zeile, auf die dieser Befehl wartet (siehe `business-day-gate.ts`).

export async function closeBusinessDay(
  tx: Tx,
  input: CloseBusinessDayInput,
  deps: Clock & IdSource,
): Promise<CloseBusinessDayResult> {
  const parsed = CloseBusinessDayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // Ein kuenftiger Tag hat noch keine Zahlen, und sein Abschluss wuerde jede spaetere Bestellung dieses
  // Tages sperren (Q50). „Heute" ist der Geschaeftstag nach Zeitzone und Tagesgrenze des Restaurants.
  const settingsRes = await tx.execute<{ timezone: string; business_day_cutoff: string }>(
    sql`select timezone, business_day_cutoff from tenants where id = ${TENANT}`,
  );
  const settings = settingsRes.rows[0];
  if (settings === undefined)
    throw new Error('closeBusinessDay: Tenant-Einstellungen nicht lesbar');
  const today = businessDateFor(deps.now(), settings.timezone, settings.business_day_cutoff);
  // ISO-Daten vergleichen sich als Text richtig.
  if (data.business_date > today) return { ok: false, error: 'future_day' };

  // Derselbe Schluessel wie im Endzustands-Storno.
  const tenantRes = await tx.execute<{ tid: string }>(sql`select ${LOCK_TENANT_ID} as tid`);
  const tid = tenantRes.rows[0]?.tid;
  if (tid === undefined) throw new Error('closeBusinessDay: app.tenant_id nicht gesetzt');
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${closingLockKey(tid, data.business_date)}, 0))`,
  );

  const existingRes = await tx.execute<{ id: string }>(
    sql`select id from business_day_closings where tenant_id = ${TENANT} and business_date = ${data.business_date}::date`,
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
     where tenant_id = ${TENANT} and business_date = ${data.business_date}::date and status in (${openStates})
     for update
  `);
  const openDueOrders = openOrdersRes.rows.map((r) => r.id);

  if (openDueOrders.length > 0) {
    return { ok: false, error: 'day_not_closable', open_due_orders: openDueOrders };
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
