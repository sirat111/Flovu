import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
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

// Liefer-Durchstich (AP-020, FA-01-T1): `createOrder` legt eine Lieferbestellung an, wenn Adresse in
// einer Zone liegt, das Restaurant geoeffnet ist und der Warenwert den Mindestbestellwert erreicht.
// Die Liefergebuehr der Zone fliesst in `total_cents = subtotal_cents + delivery_fee_cents`; die
// Adresse wird in `order_customer_details.delivery_*` EINGEFROREN. Uhr/ID hereingereicht; `withTenant`
// ruft der Aufrufer. 2026-10-06 ist ein Dienstag (weekday 2); FIXED_NOW = 12:00 Europe/Berlin liegt im
// Fenster 11:00–22:00. Rot aus dem richtigen Grund, solange Liefer-Zweig/Tabellen/Spalten fehlen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Dienstag
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

interface OrderRow {
  readonly order_type: string;
  readonly status: string;
  readonly delivery_zone_id: string | null;
  readonly delivery_fee_cents: string | number | null;
  readonly subtotal_cents: string | number;
  readonly total_cents: string | number;
  readonly business_date: string | Date;
}
interface DetailsRow {
  readonly contact_name: string | null;
  readonly delivery_street: string | null;
  readonly delivery_house_number: string | null;
  readonly delivery_postal_code: string | null;
  readonly delivery_city_district: string | null;
  readonly delivery_floor: string | null;
}

describe('createOrder — delivery (FA-01-T1: zone fee in total, address frozen)', () => {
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
      priceCents: 795,
    }));
    zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Nord (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: '99901' });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function orderRow(orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<OrderRow>(
        `select order_type, status, delivery_zone_id, delivery_fee_cents,
                subtotal_cents, total_cents, business_date::text as business_date
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }
  async function detailsRow(orderId: string): Promise<DetailsRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<DetailsRow>(
        `select contact_name, delivery_street, delivery_house_number, delivery_postal_code,
                delivery_city_district, delivery_floor
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('FA-01-T1: creates a received delivery order, zone fee added to total, address frozen', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `call-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          contact_name: 'Testkunde',
          contact_phone: '+49 30 23125 111',
          delivery_address: {
            street: 'Teststraße',
            house_number: '7a',
            postal_code: '99901',
            city_district: 'Testviertel-Nord (erfunden)',
            floor: '2. OG (erfunden)',
          },
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('received');

    const order = await orderRow(result.order_id);
    expect(order).toBeDefined();
    expect(order?.order_type).toBe('delivery');
    expect(order?.status).toBe('received');
    expect(order?.delivery_zone_id).toBe(zoneId);
    expect(Number(order?.delivery_fee_cents)).toBe(250);
    // Warenwert 2 × 795 = 1590; Gesamt = Warenwert + Liefergebuehr.
    expect(Number(order?.subtotal_cents)).toBe(1590);
    expect(Number(order?.total_cents)).toBe(1590 + 250);
    expect(String(order?.business_date).slice(0, 10)).toBe('2026-10-06');

    const details = await detailsRow(result.order_id);
    expect(details).toBeDefined();
    expect(details?.contact_name).toBe('Testkunde');
    expect(details?.delivery_street).toBe('Teststraße');
    expect(details?.delivery_house_number).toBe('7a');
    expect(details?.delivery_postal_code).toBe('99901');
    expect(details?.delivery_city_district).toBe('Testviertel-Nord (erfunden)');
    expect(details?.delivery_floor).toBe('2. OG (erfunden)');
  });
});
