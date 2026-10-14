import { amendOrder, beginShift, createOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
} from '../../db/test/helpers/seed-delivery.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B5 (FA-11-T15/T16/T26, K3-T9/T10): Bestellartwechsel. Der Server rechnet Zone,
// Liefergebuehr und Mindestbestellwert neu und legt eine neue Fassung an — KEIN Statuswechsel.
//  - Lieferung → Abholung: Gebuehr entfaellt (total == subtotal), neue Fassung auch ohne
//    Positionsaenderung (ADR 0022 Punkt 8).
//  - Abholung → Lieferung mit Adresse in Zone: Gebuehr/Zone gesetzt, Adresse in
//    order_customer_details aktualisiert, NIE im Ereignis.
//  - Abholung → Lieferung ausserhalb aller Zonen: `outside_delivery_area`, nichts geschrieben.
//  - Wechsel nach erfasster Zahlung: `not_amendable`.
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").
// 2026-10-06 ist Dienstag (weekday 2); FIXED_NOW = 12:00 Europe/Berlin liegt im Fenster 11:00–22:00.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000028';
const PRICE = 1500; // Warenwert erreicht den Mindestbestellwert (1500) der Zone
const FEE = 250;
const IN_ZONE = '99901';
const OUT_OF_ZONE = '00000';
const ADDRESS_IN_ZONE = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Nord (erfunden)',
} as const;

interface OrderRow {
  readonly order_type: string;
  readonly status: string;
  readonly current_revision: number;
  readonly delivery_zone_id: string | null;
  readonly delivery_fee_cents: string | number | null;
  readonly subtotal_cents: string | number;
  readonly total_cents: string | number;
}
interface DetailsRow {
  readonly delivery_street: string | null;
  readonly delivery_postal_code: string | null;
}

describe('amendOrder — order-type switch recomputes delivery terms, no status change', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let zoneId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
    zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Nord (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: IN_ZONE });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makePickup(): Promise<string> {
    const r = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `ts-pick-${randomUUID()}`,
          contact_name: 'Testkunde (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!r.ok) throw new Error(`setup pickup failed: ${r.error}`);
    return r.order_id;
  }
  async function makeDelivery(): Promise<string> {
    const r = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `ts-del-${randomUUID()}`,
          contact_name: 'Testkunde (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          delivery_address: ADDRESS_IN_ZONE,
        },
        deps,
      ),
    );
    if (!r.ok) throw new Error(`setup delivery failed: ${r.error}`);
    return r.order_id;
  }

  async function orderRow(orderId: string): Promise<OrderRow> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<OrderRow>(
        `select order_type, status, current_revision, delivery_zone_id, delivery_fee_cents,
                subtotal_cents, total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return row;
    });
  }
  async function detailsRow(orderId: string): Promise<DetailsRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<DetailsRow>(
        `select delivery_street, delivery_postal_code from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }
  async function amendedPayloads(orderId: string): Promise<readonly Record<string, unknown>[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ payload: Record<string, unknown> | null }>(
        `select payload from order_events where order_id = $1 and type = 'order.amended' order by seq`,
        [orderId],
      );
      return res.rows.map((r) => r.payload ?? {});
    });
  }

  it('FA-11-T15: delivery -> pickup removes the fee, keeps status, new revision without item change', async () => {
    const orderId = await makeDelivery();
    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `ts-op-${randomUUID()}`,
          order_type: 'pickup',
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, revision: 2, status: 'received', changed: true });

    const order = await orderRow(orderId);
    expect(order.order_type).toBe('pickup');
    expect(order.status).toBe('received');
    expect(order.current_revision).toBe(2);
    expect(order.delivery_fee_cents === null || Number(order.delivery_fee_cents) === 0).toBe(true);
    expect(order.delivery_zone_id).toBeNull();
    // Gebuehr entfaellt → Gesamt == Warenwert.
    expect(Number(order.total_cents)).toBe(Number(order.subtotal_cents));
    expect(Number(order.total_cents)).toBe(PRICE);
    expect(await amendedPayloads(orderId)).toHaveLength(1);
  });

  it('FA-11-T16: pickup -> delivery with an in-zone address sets fee/zone, address in details not event', async () => {
    const orderId = await makePickup();
    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `ts-op-${randomUUID()}`,
          order_type: 'delivery',
          delivery_address: ADDRESS_IN_ZONE,
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, revision: 2, status: 'received', changed: true });

    const order = await orderRow(orderId);
    expect(order.order_type).toBe('delivery');
    expect(order.delivery_zone_id).toBe(zoneId);
    expect(Number(order.delivery_fee_cents)).toBe(FEE);
    expect(Number(order.total_cents)).toBe(PRICE + FEE);

    // Adresse in order_customer_details aktualisiert ...
    const details = await detailsRow(orderId);
    expect(details?.delivery_street).toBe(ADDRESS_IN_ZONE.street);
    expect(details?.delivery_postal_code).toBe(IN_ZONE);

    // ... aber NIE im Ereignis (personenfrei).
    for (const payload of await amendedPayloads(orderId)) {
      for (const key of ['delivery_street', 'delivery_postal_code', 'address', 'street']) {
        expect(Object.prototype.hasOwnProperty.call(payload, key)).toBe(false);
      }
    }
  });

  it('K3-T9: pickup -> delivery outside all zones is rejected (outside_delivery_area), nothing written', async () => {
    const orderId = await makePickup();
    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `ts-op-${randomUUID()}`,
          order_type: 'delivery',
          delivery_address: { ...ADDRESS_IN_ZONE, postal_code: OUT_OF_ZONE },
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });

    // Nichts geschrieben: Bestellart/Fassung unveraendert, kein order.amended.
    const order = await orderRow(orderId);
    expect(order.order_type).toBe('pickup');
    expect(order.current_revision).toBe(1);
    expect(await amendedPayloads(orderId)).toHaveLength(0);
  });

  // REFORMULIERT (B3, ADR 0023 Punkt 8): „erfasste Zahlung in received" ist nicht mehr darstellbar —
  // eine Kassierung fuehrt die Bestellung nach `handed_over`. K3-T10 „Bestellartwechsel nach Zahlung
  // abgelehnt" wird daher ueber eine echte Kassierung geprueft (→ handed_over → not_amendable).
  it('K3-T10/FA-11-T26: switching order type after a recorded collection (handed_over) is rejected (not_amendable)', async () => {
    const orderId = await makePickup();
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(tenant.id, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: ANNAHME }, deps),
    );
    if (!shift.ok) throw new Error(`setup beginShift failed: ${shift.error}`);
    const collected = await withTenant(tenant.id, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 795,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!collected.ok) throw new Error(`setup recordCollection failed: ${collected.error}`);
    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `ts-op-${randomUUID()}`,
          order_type: 'delivery',
          delivery_address: ADDRESS_IN_ZONE,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_amendable' });
    const order = await orderRow(orderId);
    expect(order.order_type).toBe('pickup');
    expect(order.current_revision).toBe(1);
  });
});
