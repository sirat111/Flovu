import { createOrder, type EventRegistry } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  freshToken,
  runAsTenant,
  seedAlwaysOpen,
  seedDevice,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput, CreateOrderResult, DispatchedEvent } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { createModuleRegistry } from '../../src/modules.js';

// Gemeinsame Helfer der Druckauftrags-Tests: ein geoeffnetes Restaurant mit Karte, Liefergebiet und
// Druckern; Bestellungen ueber den echten Kern-Befehl `createOrder`; Auftraege gelesen als Laufzeitrolle
// `fluvo_app` unter dem Tenant (RLS greift). Erfundene, erkennbar unechte Testdaten.

export const STAFF = 'user:0a11ce00-0000-4000-8000-000000000128';
export const POSTAL = '99P28';

export interface PrintingRestaurant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

export async function seedPrintingRestaurant(
  migrator: DbClient,
  label: string,
): Promise<PrintingRestaurant> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria Druck ${label} ${randomUUID()} (erfunden)`,
  });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    priceCents: 1500,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Druck (erfunden)',
    deliveryFeeCents: 300,
    minOrderCents: 1500,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
  return { tenantId: tenant.id, itemId, variantId };
}

export async function seedPrinter(
  migrator: DbClient,
  tenantId: string,
  opts: { readonly createdAt: Date; readonly revokedAt?: Date; readonly id?: string },
): Promise<string> {
  return seedDevice(migrator, tenantId, {
    kind: 'printer',
    tokenHash: sha256Hex(freshToken()),
    label: 'Drucker Tresen (erfunden)',
    createdAt: opts.createdAt,
    ...(opts.revokedAt === undefined ? {} : { revokedAt: opts.revokedAt }),
  });
}

export type OrderKind = 'delivery' | 'pickup' | 'takeaway';

export interface OrderOptions {
  readonly channel?: 'manual' | 'voice';
  // Fehlt das Feld, ist die Bestellung nicht quittiert (wie im Kern).
  readonly acknowledged?: boolean;
}

export function orderInput(
  restaurant: PrintingRestaurant,
  kind: OrderKind,
  opts: OrderOptions = {},
): CreateOrderInput {
  const channel = opts.channel ?? 'manual';
  const common = {
    channel,
    actor: channel === 'voice' ? 'voice' : STAFF,
    idempotency_key: `print-order-${randomUUID()}`,
    items: [{ item_id: restaurant.itemId, variant_id: restaurant.variantId, quantity: 1 }],
    contact_name: 'Testkunde Druck (erfunden)',
    contact_phone: '+49 30 23125 128',
    ...(opts.acknowledged === undefined ? {} : { acknowledged: opts.acknowledged }),
  } as const;
  if (kind === 'delivery') {
    return {
      ...common,
      order_type: 'delivery',
      delivery_address: { street: 'Probeweg (erfunden)', house_number: '1D', postal_code: POSTAL },
    };
  }
  return { ...common, order_type: kind };
}

export async function placeOrder(
  restaurant: PrintingRestaurant,
  input: CreateOrderInput,
  now: Date,
): Promise<string> {
  const result = await withTenant<CreateOrderResult>(restaurant.tenantId, (tx) =>
    createOrder(tx, input, { now: () => now, newId: () => randomUUID() }),
  );
  if (!result.ok) throw new Error(`createOrder failed: ${result.error}`);
  return result.order_id;
}

export interface PrintJobRow {
  readonly tenant_id: string;
  readonly order_id: string;
  readonly device_id: string;
  readonly copy_label: string;
  readonly bon_type: string;
  readonly revision: number;
  readonly idempotency_key: string;
  readonly status: string;
  readonly triggered_by: string;
}

// Alle Auftraege, die `fluvo_app` unter dem Tenant sieht, nach Exemplar sortiert.
export async function printJobsOf(
  reader: DbClient,
  tenantId: string,
  orderId?: string,
): Promise<readonly PrintJobRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrintJobRow>(
      `select tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key,
              status, triggered_by
         from print_jobs
        where ($1::uuid is null or order_id = $1::uuid)
        order by order_id, copy_label`,
      [orderId ?? null],
    );
    return res.rows;
  });
}

// Die Registry des Servers mit einem Pruef-Modul dahinter, das jedes zugestellte `order.created`
// festhaelt — so laesst sich genau dieses Ereignis spaeter ein zweites Mal zustellen.
export function serverRegistryWithProbe(captured: DispatchedEvent[]): EventRegistry {
  const registry = createModuleRegistry();
  registry.module('probe', (ctx) => {
    ctx.events.on('order.created', (_tx, event) => {
      captured.push(event);
      return Promise.resolve();
    });
  });
  return registry;
}

// Stellt ein Ereignis noch einmal an die Handler des Druck-Moduls zu, in der Tenant-Transaktion — wie
// der Verteiler nach einem Absturz zwischen Handler und `dispatched`.
export async function redeliverToPrinting(event: DispatchedEvent): Promise<number> {
  const printing = createModuleRegistry()
    .modules()
    .find((module) => module.key === 'printing');
  const handlers = (printing?.handlers ?? []).filter(
    (registered) => registered.type === event.type || registered.type === '*',
  );
  await withTenant(event.tenant_id, async (tx) => {
    for (const registered of handlers) await registered.handler(tx, event);
  });
  return handlers.length;
}
