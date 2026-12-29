import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  actorKindOf,
  ReopenBusinessDayInputSchema,
  type ReopenBusinessDayInput,
  type ReopenBusinessDayResult,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { lockBusinessDay } from './closing-lock.js';
import type { Clock, IdSource } from './deps.js';
import { assertRecorded, TENANT } from './sql-helpers.js';
import { readStandingClosingId } from './standing-closing.js';

// Einen versehentlichen Tagesabschluss wieder oeffnen (ADR 0082). Der Abschluss bleibt stehen; das Oeffnen ist eine
// eigene Zeile, die auf ihn verweist, und ein eigenes Ereignis. Danach ist der Tag wieder ein offener Tag und laesst
// sich erneut abschliessen.
//
// Sperr-Reihenfolge, deadlockfrei: Hier gibt es nur den Advisory-Lock auf (Tenant, Geschaeftstag), denselben wie im
// Abschluss, und danach keine Bestellzeile, auf die gewartet wuerde.

export async function reopenBusinessDay(
  tx: Tx,
  input: ReopenBusinessDayInput,
  deps: Clock & IdSource,
): Promise<ReopenBusinessDayResult> {
  const parsed = ReopenBusinessDayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Sitzung des Betreibers im Betrieb traegt die Rolle des Inhabers (ADR 0075); den Tag oeffnet nur er selbst.
  if (data.role !== 'owner' || actorKindOf(data.actor) === 'operator') {
    return { ok: false, error: 'forbidden' };
  }

  // Vor der Sperre gelesen: Eine Abschluss-Zeile aendert sich nie, und ihr Tag nennt erst den Schluessel der Sperre.
  const closingRes = await tx.execute<{
    id: string;
    business_date: string;
    timezone: string;
    business_day_cutoff: string;
  }>(sql`
    select c.id, c.business_date::text as business_date, t.timezone, t.business_day_cutoff
      from business_day_closings c
      join tenants t on t.id = c.tenant_id
     where c.tenant_id = ${TENANT} and c.id = ${data.closing_id}
  `);
  const closing = closingRes.rows[0];
  if (closing === undefined) return { ok: false, error: 'not_found' };

  const today = businessDateFor(deps.now(), closing.timezone, closing.business_day_cutoff);
  if (closing.business_date !== today) return { ok: false, error: 'not_current_day' };

  await lockBusinessDay(tx, closing.business_date);

  const existingRes = await tx.execute<{ id: string }>(sql`
    select r.id from business_day_reopenings r
     where r.tenant_id = ${TENANT} and r.closing_id = ${closing.id}
  `);
  const existing = existingRes.rows[0];
  const done = { ok: true, business_date: closing.business_date, closing_id: closing.id } as const;
  if (existing !== undefined) {
    const standing = await readStandingClosingId(tx, closing.business_date);
    const dayOpen = standing === undefined;
    return { ...done, reopening_id: existing.id, changed: false, day_open: dayOpen };
  }

  const reopeningId = deps.newId();
  await tx.execute(sql`
    insert into business_day_reopenings
      (id, tenant_id, closing_id, reason_code, reopened_by, reopened_at)
    values (${reopeningId}, ${TENANT}, ${closing.id}, ${data.reason}, ${data.reopened_by}, ${deps.now()})
  `);

  const event = await appendOrderEvent(tx, {
    type: 'business_day.reopened',
    actor: data.actor,
    payload: {
      business_date: closing.business_date,
      closing_id: closing.id,
      reopening_id: reopeningId,
      reason_code: data.reason,
    },
  });
  assertRecorded(event, 'reopenBusinessDay: business_day.reopened wurde nicht neu aufgezeichnet');

  // Unter der Sperre galt hoechstens dieser eine Abschluss.
  return { ...done, reopening_id: reopeningId, changed: true, day_open: true };
}
