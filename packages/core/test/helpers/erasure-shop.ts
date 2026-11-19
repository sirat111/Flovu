import { randomUUID } from 'node:crypto';
import { advanceOrder, amendOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput, RememberCustomerAnswer } from '@fluvo/schemas';
import {
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './clock.js';

// Ein Restaurant fuer die Tests des Loeschwegs: Lieferungen mit Personendaten, Positionsnotizen ueber mehrere Fassungen
// und „Adresse merken?", angelegt und beendet ueber die echten Kern-Befehle. Dazu Lesehelfer, die als `fluvo_app` unter
// RLS zeigen, welche Personendaten und welcher Beleg zu einer Bestellung noch da sind. Erfundene Testdaten.

export const ERASURE_STAFF = 'user:0a11ce00-0000-4000-8000-000000000301';
export const ERASURE_OWNER = 'user:0a11ce00-0000-4000-8000-000000000302';
export const ERASURE_POSTAL = '99Q30';
export const erasureDeps = fixedDeps(TUESDAY_NOON_BERLIN);

export interface ErasureShop {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

export async function seedErasureShop(migrator: DbClient, name: string): Promise<ErasureShop> {
  const tenant = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    priceCents: 1500,
  });
  const zoneId = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Loeschweg (erfunden)',
    deliveryFeeCents: 250,
    minOrderCents: 1000,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zoneId, ERASURE_POSTAL);
  return { tenantId: tenant.id, itemId, variantId };
}

const ADDRESS = {
  street: 'Loeschgasse (erfunden)',
  house_number: '7Q',
  postal_code: ERASURE_POSTAL,
  city_district: 'Loeschviertel (erfunden)',
  floor: '2. OG (erfunden)',
} as const;

export interface DeliverySpec {
  readonly phone: string;
  readonly remember?: RememberCustomerAnswer;
  readonly positionNote?: string;
}

export async function createDelivery(shop: ErasureShop, spec: DeliverySpec): Promise<string> {
  const input: CreateOrderInput = {
    order_type: 'delivery',
    channel: 'manual',
    actor: ERASURE_STAFF,
    idempotency_key: `erase-${randomUUID()}`,
    items: [
      {
        item_id: shop.itemId,
        variant_id: shop.variantId,
        quantity: 1,
        ...(spec.positionNote === undefined ? {} : { note: spec.positionNote }),
      },
    ],
    contact_name: 'Testkundin Loeschweg (erfunden)',
    contact_phone: spec.phone,
    note: 'Bitte klingeln (erfunden)',
    delivery_address: ADDRESS,
    remember_customer: spec.remember ?? 'no',
  };
  const result = await withTenant(shop.tenantId, (tx) => createOrder(tx, input, erasureDeps));
  if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
  return result.order_id;
}

// Eine neue Fassung mit einer anderen Positionsnotiz: Danach liegen Notizen in zwei Fassungen.
export async function amendWithNote(
  shop: ErasureShop,
  orderId: string,
  note: string,
): Promise<void> {
  const result = await withTenant(shop.tenantId, (tx) =>
    amendOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: ERASURE_STAFF,
        idempotency_key: `erase-amend-${randomUUID()}`,
        items: [{ item_id: shop.itemId, variant_id: shop.variantId, quantity: 2, note }],
        order_type: 'delivery',
        delivery_address: ADDRESS,
      },
      erasureDeps,
    ),
  );
  if (!result.ok) throw new Error(`Bestellung nicht geaendert: ${result.error}`);
}

export async function deliver(shop: ErasureShop, orderId: string): Promise<void> {
  const result = await withTenant(shop.tenantId, (tx) =>
    advanceOrder(
      tx,
      { order_id: orderId, role: 'annahme', actor: ERASURE_STAFF, to: 'delivered' },
      erasureDeps,
    ),
  );
  if (!result.ok) throw new Error(`Bestellung nicht geliefert: ${result.error}`);
}

// Was zu einer Bestellung an Personendaten (Klasse a) noch da ist.
export interface PersonalData {
  readonly details: readonly Record<string, unknown>[];
  readonly notes: readonly { revision: number; note: string }[];
}

export async function personalDataOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<PersonalData> {
  return runAsTenant(reader, tenantId, async () => {
    const details = await reader.query<Record<string, unknown>>(
      `select contact_name, contact_phone, contact_phone_key, customer_id, note, delivery_street,
              delivery_house_number, delivery_postal_code, delivery_city_district, delivery_floor
         from order_customer_details where order_id = $1`,
      [orderId],
    );
    const notes = await reader.query<{ revision: number; note: string }>(
      `select revision, note from order_item_notes where order_id = $1 order by revision, position_no`,
      [orderId],
    );
    return { details: details.rows, notes: notes.rows };
  });
}

export async function customerIdsWithKey(
  reader: DbClient,
  tenantId: string,
  phoneKey: string,
): Promise<readonly string[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ id: string }>(
      `select id from customers where phone_key = $1`,
      [phoneKey],
    );
    return res.rows.map((row) => row.id);
  });
}

// Der Beleg einer Bestellung (Klasse b) und ihre Ereignisse: Kopf, alle Positionen aller Fassungen, die Fassungen
// und die Ereigniszeilen, so wie sie gespeichert sind.
export interface Receipt {
  readonly order: Record<string, unknown> | undefined;
  readonly items: readonly unknown[];
  readonly revisions: readonly unknown[];
  readonly events: readonly { id: string; seq: string; type: string; payload: unknown }[];
}

export async function receiptOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<Receipt> {
  return runAsTenant(reader, tenantId, async () => {
    const order = await reader.query<Record<string, unknown>>(
      `select * from orders where id = $1`,
      [orderId],
    );
    const items = await reader.query(
      `select * from order_items where order_id = $1 order by revision, position_no`,
      [orderId],
    );
    const revisions = await reader.query(
      `select * from order_revisions where order_id = $1 order by revision`,
      [orderId],
    );
    const events = await reader.query<{ id: string; seq: string; type: string; payload: unknown }>(
      `select id, seq, type, payload from order_events where order_id = $1 order by seq`,
      [orderId],
    );
    return {
      order: order.rows[0],
      items: items.rows,
      revisions: revisions.rows,
      events: events.rows,
    };
  });
}

export interface LogEntry {
  readonly seq: string;
  readonly target_kind: string;
  readonly target_id: string;
}

// Das Register liest `fluvo_app` nicht (nur anfuegen); hier liest der Eigentuemer, unter gesetztem Restaurant, denn
// FORCE RLS gilt auch fuer ihn.
export async function deletionLogOf(owner: DbClient, tenantId: string): Promise<LogEntry[]> {
  return runAsTenant(owner, tenantId, async () => {
    const res = await owner.query<LogEntry>(
      `select seq, target_kind, target_id from deletion_log order by seq`,
    );
    return res.rows;
  });
}

export interface ErasureEvent {
  readonly type: string;
  readonly order_id: string | null;
  readonly actor: string;
  readonly payload: unknown;
}

export async function erasureEventsOf(reader: DbClient, tenantId: string): Promise<ErasureEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<ErasureEvent>(
      `select type, order_id, actor, payload from order_events
        where type in ('customer_data.erased', 'consent.revoked')
        order by occurred_at, id`,
    );
    return res.rows;
  });
}
