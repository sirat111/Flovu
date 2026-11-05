import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  OrderStatusSchema,
  OrderTypeSchema,
  RescheduleOrderInputSchema,
  type RescheduleOrderInput,
  type RescheduleOrderResult,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import type { Clock, IdSource } from './deps.js';
import { isOpenAt } from './opening-hours-rule.js';
import { readOpeningRules } from './opening-state.js';
import { businessClockInstant, dueAtOf, isOnRaster, rasterOf } from './order-time.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Stellt die Zeit einer offenen Bestellung um (FA-05): ein Merkmal, keine Fassung, kein Statuswechsel und kein
// Betrag, deshalb neben `amendOrder` und nach dem Muster `changeOrderNote`. Ein gesetzter Gesamtpreis bleibt
// stehen, und `expected_revision` einer laufenden Aenderung passt weiter. Nur offen, nur am heutigen Geschaeftstag
// und nie in die Vergangenheit; die Rechte haengen nicht an einer erfassten Zahlung, die Zeit bestimmt keinen
// Betrag. Der Geschaeftstag bleibt fest. Das Ereignis traegt nur Minuten oder Zeiten, nie eine Person.

type OrderRow = {
  id: string;
  status: string;
  order_type: string;
  created_at: Date;
  confirmed_minutes: number | null;
  requested_time: Date | null;
  business_date: string;
};
type TenantRow = {
  timezone: string;
  business_day_cutoff: string;
  delivery_time_step_minutes: number;
  delivery_time_max_minutes: number;
  pickup_time_step_minutes: number;
  pickup_time_max_minutes: number;
};

function isMinutes(
  data: RescheduleOrderInput,
): data is Extract<RescheduleOrderInput, { readonly confirmed_minutes: number }> {
  return 'confirmed_minutes' in data;
}

export async function rescheduleOrder(
  tx: Tx,
  input: RescheduleOrderInput,
  deps: Clock & IdSource,
): Promise<RescheduleOrderResult> {
  const parsed = RescheduleOrderInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Zeilensperre serialisiert zwei Geraete und jede laufende Aenderung derselben Bestellung.
  // `id` aus der Zeile: Die Eingabe darf die UUID in Grossbuchstaben tragen, die Datenbank liefert sie klein.
  const orderRes = await tx.execute<OrderRow>(sql`
    select id, status, order_type, created_at, confirmed_minutes, requested_time,
           business_date::text as business_date
      from orders
     where id = ${data.order_id} and tenant_id = ${TENANT} for update
  `);
  const order = orderRes.rows[0];
  if (order === undefined) return { ok: false, error: 'not_found' };

  const tenantRes = await tx.execute<TenantRow>(sql`
    select timezone, business_day_cutoff, delivery_time_step_minutes, delivery_time_max_minutes,
           pickup_time_step_minutes, pickup_time_max_minutes
      from tenants where id = ${TENANT}
  `);
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) throw new Error('rescheduleOrder: Tenant-Einstellungen nicht lesbar');

  const requestedAt = isMinutes(data)
    ? null
    : businessClockInstant(
        order.business_date,
        data.requested_clock,
        tenant.timezone,
        tenant.business_day_cutoff,
      );
  const isStored = isMinutes(data)
    ? order.confirmed_minutes === data.confirmed_minutes
    : requestedAt !== null &&
      order.requested_time !== null &&
      new Date(order.requested_time).getTime() === requestedAt.getTime();

  // Vor der Offen-Pruefung: Eine Wiederholung bleibt wirkungslos, auch wenn die Bestellung inzwischen beendet
  // ist. Gilt ihr Wert nicht mehr, ist auch die echte Wiederholung kein Erfolg.
  const dup = await tx.execute<{ order_id: string | null; type: string }>(sql`
    select order_id, type from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${data.idempotency_key} limit 1
  `);
  const dupRow = dup.rows[0];
  if (dupRow !== undefined) {
    if (dupRow.type !== 'order.time_changed' || dupRow.order_id !== order.id) {
      throw new Error(
        'rescheduleOrder: idempotency_key bereits für ein anderes Ereignis verwendet',
      );
    }
    return isStored ? { ok: true, changed: false } : { ok: false, error: 'replay_mismatch' };
  }

  if (!OPEN_STATES.includes(OrderStatusSchema.parse(order.status))) {
    return { ok: false, error: 'not_open' };
  }
  const now = deps.now();
  const today = businessDateFor(now, tenant.timezone, tenant.business_day_cutoff);
  if (order.business_date !== today) return { ok: false, error: 'not_today' };

  // Eine Vorbestellung bleibt Vorbestellung: Das Merkmal haengt an der Wunschzeit und ist nicht aenderbar.
  const preorder = order.requested_time !== null;
  if (isMinutes(data) === preorder) return { ok: false, error: 'invalid_input' };

  if (isMinutes(data)) {
    const raster = rasterOf(OrderTypeSchema.parse(order.order_type), tenant);
    if (!isOnRaster(raster, data.confirmed_minutes)) return { ok: false, error: 'invalid_input' };
    // Ein Ereignis nur bei einer tatsaechlichen Aenderung.
    if (isStored) return { ok: true, changed: false };
    const dueAt = dueAtOf({
      created_at: order.created_at,
      confirmed_minutes: data.confirmed_minutes,
      requested_time: null,
    });
    if (dueAt === null || Date.parse(dueAt) <= now.getTime()) {
      return { ok: false, error: 'time_past' };
    }
    await tx.execute(sql`
      update orders set confirmed_minutes = ${data.confirmed_minutes}
       where id = ${order.id} and tenant_id = ${TENANT}
    `);
    const event = await appendOrderEvent(tx, {
      type: 'order.time_changed',
      order_id: order.id,
      actor: data.actor,
      payload: { from_minutes: order.confirmed_minutes, to_minutes: data.confirmed_minutes },
      idempotency_key: data.idempotency_key,
    });
    assertRecorded(event, 'rescheduleOrder: Ereignis wurde nicht neu aufgezeichnet');
    return { ok: true, changed: true };
  }

  if (requestedAt === null || order.requested_time === null) {
    throw new Error('rescheduleOrder: Vorbestellung ohne Wunschzeit (Invariante)');
  }
  if (isStored) return { ok: true, changed: false };
  if (requestedAt.getTime() <= now.getTime()) return { ok: false, error: 'time_past' };
  const rules = await readOpeningRules(tx, tenant.timezone, requestedAt);
  if (!isOpenAt(requestedAt, tenant.timezone, rules.windows, rules.closures)) {
    return { ok: false, error: 'closed' };
  }
  await tx.execute(sql`
    update orders set requested_time = ${requestedAt}
     where id = ${order.id} and tenant_id = ${TENANT}
  `);
  const event = await appendOrderEvent(tx, {
    type: 'order.time_changed',
    order_id: order.id,
    actor: data.actor,
    payload: {
      from_requested_time: new Date(order.requested_time).toISOString(),
      to_requested_time: requestedAt.toISOString(),
    },
    idempotency_key: data.idempotency_key,
  });
  assertRecorded(event, 'rescheduleOrder: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, changed: true };
}
