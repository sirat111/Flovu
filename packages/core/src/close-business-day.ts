import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  actorKindOf,
  CloseBusinessDayInputSchema,
  OPEN_STATES,
  type CloseBusinessDayInput,
  type CloseBusinessDayResult,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { lockBusinessDay } from './closing-lock.js';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';
import { readStandingClosingId } from './standing-closing.js';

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

  // Die Sitzung des Betreibers im Betrieb traegt die Rolle des Inhabers (ADR 0075); den Tag schliesst nur er selbst.
  if (data.role !== 'owner' || actorKindOf(data.actor) === 'operator') {
    return { ok: false, error: 'forbidden' };
  }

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

  await lockBusinessDay(tx, data.business_date);

  const standing = await readStandingClosingId(tx, data.business_date);
  if (standing !== undefined) {
    return { ok: true, business_date: data.business_date, closing_id: standing, changed: false };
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
  // Nach einem Wieder-Oeffnen (ADR 0082) ein weiterer Abschluss desselben Tages. Die Sperre oben haelt die Nummer
  // frei; die Eindeutigkeit in der Datenbank ist die zweite Sicherung.
  await tx.execute(sql`
    insert into business_day_closings (id, tenant_id, business_date, closing_no, closed_by, closed_at)
    select ${closingId}, ${TENANT}, ${data.business_date}::date, coalesce(max(c.closing_no), 0) + 1,
           ${data.closed_by}::uuid, ${deps.now()}
      from business_day_closings c
     where c.tenant_id = ${TENANT} and c.business_date = ${data.business_date}::date
  `);

  const event = await appendOrderEvent(tx, {
    type: 'business_day.closed',
    actor: data.actor,
    payload: { business_date: data.business_date, closing_id: closingId },
  });
  assertRecorded(event, 'closeBusinessDay: business_day.closed wurde nicht neu aufgezeichnet');

  return { ok: true, business_date: data.business_date, closing_id: closingId, changed: true };
}
