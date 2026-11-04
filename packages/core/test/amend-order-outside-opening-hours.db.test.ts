import { amendOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { createReceivedOrder } from './helpers/received-order.js';

// Die Oeffnungszeit sperrt nur das Anlegen (ADR 0040, Nachtrag 2026-11-03). Eine angelegte Bestellung
// laesst sich auch nach Ladenschluss aendern, auch beim Wechsel zu Lieferung und beim Adresswechsel;
// die Zone wird dabei weiter geprueft.

const AFTER_CLOSE = new Date('2026-10-06T21:00:00.000Z');
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000086';
const ZONE_POSTAL = '99901';
const OTHER_ZONE_POSTAL = '99902';

describe('amendOrder — opening hours never block a change', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1500,
    }));
    const zone = await seedDeliveryZone(migrator, tenant.id, {
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: ZONE_POSTAL });
    const other = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Sued (erfunden)',
      deliveryFeeCents: 400,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, other, { postalCode: OTHER_ZONE_POSTAL });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function receivedOrder(): Promise<string> {
    return createReceivedOrder(
      { tenantId: tenant.id, itemId, variantId, actor: ACTOR, keyPrefix: 'after-close' },
      fixedDeps(TUESDAY_NOON_BERLIN),
    );
  }

  type Change =
    | { order_id: string; items: { item_id: string; variant_id: string; quantity: number }[] }
    | {
        order_id: string;
        order_type: 'delivery';
        delivery_address: ReturnType<typeof address>;
      };

  function amend(input: Change) {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          role: 'annahme',
          actor: ACTOR,
          idempotency_key: `after-close-${randomUUID()}`,
          ...input,
        },
        fixedDeps(AFTER_CLOSE),
      ),
    );
  }

  const address = (postal_code: string) => ({
    street: 'Teststraße',
    house_number: '7a',
    postal_code,
  });

  it('changes the positions of an order after closing time', async () => {
    const orderId = await receivedOrder();
    const result = await amend({
      order_id: orderId,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    });
    expect(result).toMatchObject({ ok: true, changed: true });
  });

  it('switches to delivery after closing time, the zone is still determined', async () => {
    const orderId = await receivedOrder();
    const result = await amend({
      order_id: orderId,
      order_type: 'delivery',
      delivery_address: address(ZONE_POSTAL),
    });
    expect(result).toMatchObject({ ok: true, changed: true });
  });

  it('changes the address of a delivery after closing time', async () => {
    const orderId = await receivedOrder();
    await amend({
      order_id: orderId,
      order_type: 'delivery',
      delivery_address: address(ZONE_POSTAL),
    });
    const result = await amend({
      order_id: orderId,
      order_type: 'delivery',
      delivery_address: address(OTHER_ZONE_POSTAL),
    });
    expect(result).toMatchObject({ ok: true, changed: true });
  });

  it('still rejects a place outside the area after closing time', async () => {
    const orderId = await receivedOrder();
    const result = await amend({
      order_id: orderId,
      order_type: 'delivery',
      delivery_address: address('99999'),
    });
    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
  });
});
