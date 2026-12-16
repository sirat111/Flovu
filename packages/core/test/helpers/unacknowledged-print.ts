import { createOrder, recordUnacknowledgedPrint } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, type DbClient, type OrderableTenant } from '@fluvo/db/testing';
import type {
  CreateOrderResult,
  RecordUnacknowledgedPrintResult,
  RequestedTime,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './clock.js';

// Bausteine der Tests zum Druck ohne Quittieren: eine Bestellung ueber den echten Kern-Befehl, nicht quittiert, wie die
// Telefon-KI sie anlegt; das Festhalten zu einer genannten Zeit; Kopf und Ereignisse, wie sie in der Datenbank stehen.
// Erfundene, erkennbar unechte Testdaten.

export const PLACED_AT = TUESDAY_NOON_BERLIN;
export const PRINT_STAFF = 'user:0a11ce00-0000-4000-8000-0000000002f9';

export function afterPlaced(ms: number): Date {
  return new Date(PLACED_AT.getTime() + ms);
}

export interface PlaceOptions {
  readonly at?: Date;
  readonly channel?: 'voice' | 'manual';
  readonly acknowledged?: boolean;
  readonly requestedTime?: RequestedTime;
}

// Abholung; ohne Angabe ueber die Telefon-KI, nicht quittiert, zur Zeit `PLACED_AT`.
export async function placeOrder(shop: OrderableTenant, opts: PlaceOptions = {}): Promise<string> {
  const channel = opts.channel ?? 'voice';
  const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel,
        actor: channel === 'voice' ? 'voice' : PRINT_STAFF,
        idempotency_key: `unack-print-${randomUUID()}`,
        items: [{ item_id: shop.itemId, variant_id: shop.variantId, quantity: 1 }],
        contact_name: 'Testkunde Frist (erfunden)',
        contact_phone: '+49 30 23125 229',
        ...(opts.acknowledged === undefined ? {} : { acknowledged: opts.acknowledged }),
        ...(opts.requestedTime === undefined ? {} : { requested_time: opts.requestedTime }),
      },
      fixedDeps(opts.at ?? PLACED_AT),
    ),
  );
  if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
  return result.order_id;
}

export function recordPrint(
  tenantId: string,
  orderId: string,
  at: Date,
): Promise<RecordUnacknowledgedPrintResult> {
  return withTenant(tenantId, (tx) =>
    recordUnacknowledgedPrint(tx, { order_id: orderId }, fixedDeps(at)),
  );
}

export interface PrintEventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
  readonly idempotency_key: string | null;
}

// In der Reihenfolge des Protokolls, gelesen unter dem Tenant.
export async function eventsOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly PrintEventRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrintEventRow>(
      `select type, actor, payload, idempotency_key from order_events where order_id = $1 order by seq`,
      [orderId],
    );
    return res.rows;
  });
}

export async function eventTypesOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly string[]> {
  return (await eventsOf(reader, tenantId, orderId)).map((event) => event.type);
}

export interface PrintHeadRow {
  readonly status: string;
  readonly acknowledged: boolean;
  readonly is_preorder: boolean;
  readonly current_revision: number;
  readonly total_cents: number;
}

export async function headOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<PrintHeadRow> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrintHeadRow>(
      `select status, acknowledged, is_preorder, current_revision, total_cents from orders where id = $1`,
      [orderId],
    );
    const row = res.rows[0];
    if (row === undefined) throw new Error('order missing');
    return row;
  });
}
