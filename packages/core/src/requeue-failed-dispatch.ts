import { sql, type Tx } from '@fluvo/db';
import {
  DispatchErrorCodeSchema,
  RequeueFailedDispatchInputSchema,
  type DispatchErrorCode,
  type RequeueFailedDispatchInput,
  type RequeueFailedDispatchResult,
} from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Einziger Rueckweg einer Zustellung aus `failed` (ADR 0056 Punkt 8): Alle `failed`-Zeilen einer
// Bestellung — die gescheiterte und die dahinter blockierten — gehen zurueck auf `pending`, sofort
// faellig und mit frischer Versuchszahl; danach gilt wieder die Reihenfolge je Bestellung.
// `last_error_code` bleibt als Spur. Geschrieben wird nur der Zustellzustand in `event_dispatch`;
// `order_events` wird nur gelesen und nie gesperrt (Regel 7). Erneute Zustellung ist unschaedlich, weil
// Handler idempotent sein muessen. Ereignisse ohne Bestellbezug deckt der Befehl nicht ab.

// Roh aus der Spalte; geprueft wird unten, bevor ein Code ins Ergebnis geht.
type RequeuedRow = { last_error_code: unknown };

export async function requeueFailedDispatch(
  tx: Tx,
  input: RequeueFailedDispatchInput,
): Promise<RequeueFailedDispatchResult> {
  const parsed = RequeueFailedDispatchInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const orderId = parsed.data.order_id;

  // RLS blendet fremde Bestellungen aus; die Tenant-Bedingung steht trotzdem da (Regel 6, doppelt).
  const order = await tx.execute(
    sql`select 1 from orders where tenant_id = ${TENANT} and id = ${orderId}`,
  );
  if (order.rows.length === 0) return { ok: false, error: 'order_not_found' };

  const res = await tx.execute<RequeuedRow>(sql`
    update event_dispatch
       set status = 'pending', attempts = 0, next_attempt_at = null
     where tenant_id = ${TENANT}
       and status = 'failed'
       and event_id in (
         select e.id from order_events e where e.tenant_id = ${TENANT} and e.order_id = ${orderId}
       )
    returning last_error_code
  `);

  const byCode = new Map<DispatchErrorCode, number>();
  for (const row of res.rows) {
    // Eine `failed`-Zeile traegt immer einen Code (CHECK aus Migration 0035); ohne gueltigen Code zaehlt
    // sie nur in `requeued`.
    const code = DispatchErrorCodeSchema.safeParse(row.last_error_code);
    if (!code.success) continue;
    byCode.set(code.data, (byCode.get(code.data) ?? 0) + 1);
  }
  return { ok: true, requeued: res.rows.length, byCode: Object.fromEntries(byCode) };
}
