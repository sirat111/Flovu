import { sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  OrderStatusSchema,
  OrderTypeSchema,
  StoredIdSchema,
  type OrderTimeOptions,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { clockIn, dueAtOf, rasterOf, rasterValues } from './order-time.js';
import { TENANT } from './sql-helpers.js';

// Was sich an der Zeit einer offenen Bestellung umstellen laesst, mit denselben Grenzen wie `rescheduleOrder`.
// Das Tablet zeigt nur an: Die Uhrzeit je Rasterwert rechnet der Server, Werte in der Vergangenheit fallen weg.

export type OrderTimeOptionsResult =
  | { readonly ok: true; readonly options: OrderTimeOptions }
  | { readonly ok: false; readonly reason: 'not_found' | 'not_open' | 'not_today' };

type Row = {
  status: string;
  order_type: string;
  created_at: Date;
  confirmed_minutes: number | null;
  requested_time: Date | null;
  business_date: string;
  timezone: string;
  business_day_cutoff: string;
  delivery_time_step_minutes: number;
  delivery_time_max_minutes: number;
  pickup_time_step_minutes: number;
  pickup_time_max_minutes: number;
};

export async function readOrderTimeOptions(
  tx: Tx,
  orderId: string,
  now: Date,
): Promise<OrderTimeOptionsResult> {
  // Ungueltige, unbekannte und fremde IDs geben dasselbe `not_found` (kein Orakel).
  // Eine fehlerhafte ID erreicht die Abfrage nie: Postgres liest den Parameter als uuid und braeche
  // sonst Abfrage und Transaktion mit einem Fehler ab.
  if (!StoredIdSchema.safeParse(orderId).success) return { ok: false, reason: 'not_found' };
  const res = await tx.execute<Row>(sql`
    select o.status, o.order_type, o.created_at, o.confirmed_minutes, o.requested_time,
           o.business_date::text as business_date,
           t.timezone, t.business_day_cutoff, t.delivery_time_step_minutes,
           t.delivery_time_max_minutes, t.pickup_time_step_minutes, t.pickup_time_max_minutes
      from orders o
      join tenants t on t.id = o.tenant_id
     where o.id = ${orderId} and o.tenant_id = ${TENANT}
  `);
  const row = res.rows[0];
  if (row === undefined) return { ok: false, reason: 'not_found' };
  if (!OPEN_STATES.includes(OrderStatusSchema.parse(row.status))) {
    return { ok: false, reason: 'not_open' };
  }
  if (row.business_date !== businessDateFor(now, row.timezone, row.business_day_cutoff)) {
    return { ok: false, reason: 'not_today' };
  }

  if (row.requested_time !== null) {
    const requested = new Date(row.requested_time);
    return {
      ok: true,
      options: {
        kind: 'requested',
        due_at: requested.toISOString(),
        clock: clockIn(requested, row.timezone),
      },
    };
  }

  const raster = rasterOf(OrderTypeSchema.parse(row.order_type), row);
  const options = rasterValues(raster).flatMap((minutes) => {
    const dueAt = dueAtOf({
      created_at: row.created_at,
      confirmed_minutes: minutes,
      requested_time: null,
    });
    if (dueAt === null) return [];
    // Der geltende Wert bleibt sichtbar, auch wenn seine Zeit schon vorbei ist: Die Annahme sieht, was gilt.
    const current = minutes === row.confirmed_minutes;
    return current || Date.parse(dueAt) > now.getTime() ? [{ minutes, due_at: dueAt }] : [];
  });
  return {
    ok: true,
    options: {
      kind: 'minutes',
      confirmed_minutes: row.confirmed_minutes,
      due_at: dueAtOf({
        created_at: row.created_at,
        confirmed_minutes: row.confirmed_minutes,
        requested_time: null,
      }),
      options,
    },
  };
}
