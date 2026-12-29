import { updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';
import {
  acknowledge,
  cancel,
  CENTRE_FEE_CENTS,
  CENTRE_MINUTES,
  created,
  handOver,
  limitsWith,
  OWNER,
  PICKUP_MINUTES,
  PIZZA_CENTS,
  placeWebsiteOrder,
  removeTablet,
  seedWebsiteShop,
  silenceTablet,
  websiteDelivery,
  websiteKey,
  websitePickup,
  WIDE_LIMITS,
  writtenState,
  type CreatedWebsiteOrder,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Wiederholung zuerst (ADR 0081 Punkte 5 bis 7): Derselbe Schluessel liefert dieselbe Bestellung mit ihrer
// gespeicherten Summe und Zeit und ihrem heutigen Status, bevor eine Grenze zaehlt oder das Tablet gefragt wird. So
// scheitert die Wiederholung der letzten erlaubten Bestellung nicht an ihrer eigenen Grenze, und eine Antwort, die den
// Browser nicht erreicht hat, laesst sich gefahrlos erneut holen. Je Fall ein frisches Restaurant. Laufzeitrolle,
// erfundene Daten.

const LATE_EVENING_BERLIN = new Date('2026-10-06T21:30:00.000Z');

describe('createWebsiteOrder — the same key again', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  beforeEach(async () => {
    shop = await seedWebsiteShop(migrator, 'Wiederholung');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function eventCount(orderId: string): Promise<number> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ n: number }>(
        `select count(*)::int as n from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return res.rows[0]?.n ?? -1;
    });
  }

  // Liefert die erste Bestellung und prueft, dass die Wiederholung nichts schreibt.
  async function repeatWithoutWrite(
    first: CreatedWebsiteOrder,
    call: () => ReturnType<typeof placeWebsiteOrder>,
  ) {
    const before = await writtenState(migrator, shop.tenantId);
    const again = await call();
    expect(await writtenState(migrator, shop.tenantId)).toEqual(before);
    expect(await eventCount(first.order_id)).toBe(1);
    return again;
  }

  it('returns the same order with its stored total and time', async () => {
    const input = websiteDelivery(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    const again = await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, input));
    expect(again).toEqual({
      ok: true,
      order_id: first.order_id,
      order_number: first.order_number,
      status: 'received',
      total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
      quoted_minutes: CENTRE_MINUTES,
    });
  });

  it.each([
    ['acknowledged', acknowledge, 'received'],
    ['handed over', handOver, 'handed_over'],
    ['cancelled', cancel, 'cancelled'],
  ] as const)('reports the status of today once %s', async (_label, step, status) => {
    const input = websitePickup(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    await step(shop.tenantId, first.order_id);
    const again = await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, input));
    expect(again).toEqual({ ...first, status });
  });

  it('keeps the stored total after the price changed', async () => {
    const input = websitePickup(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    const changed = await withTenant(shop.tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: shop.pizza.itemId,
          variant_prices: [{ variant_id: shop.pizza.variantId, price_cents: PIZZA_CENTS + 300 }],
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    expect(changed).toEqual({ ok: true, changed: true });
    const again = await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, input));
    expect(again).toEqual(first);
  });

  it('returns the order although its own limit is reached now', async () => {
    const limits = limitsWith({ max_waiting: 1, max_open_per_phone: 1 });
    const input = websitePickup(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input, limits));
    expect(await placeWebsiteOrder(shop.tenantId, websitePickup(shop), limits)).toEqual({
      ok: false,
      error: 'waiting_limit_reached',
    });
    const again = await repeatWithoutWrite(first, () =>
      placeWebsiteOrder(shop.tenantId, input, limits),
    );
    expect(again).toEqual(first);
  });

  it('returns the order although the total now exceeds the limit', async () => {
    const input = websitePickup(shop, { pizzas: 2 });
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    const again = await repeatWithoutWrite(first, () =>
      placeWebsiteOrder(shop.tenantId, input, limitsWith({ max_total_cents: PIZZA_CENTS })),
    );
    expect(again).toEqual(first);
  });

  it('returns the order although the tablet is silent or gone now', async () => {
    const input = websitePickup(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    await silenceTablet(migrator, shop);
    expect(await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, input))).toEqual(
      first,
    );
    await removeTablet(migrator, shop);
    expect(await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, input))).toEqual(
      first,
    );
  });

  it('returns the order although the restaurant is closed now', async () => {
    const input = websitePickup(shop);
    const first = created(await placeWebsiteOrder(shop.tenantId, input));
    for (const now of [LATE_EVENING_BERLIN, TUESDAY_BEFORE_OPEN_BERLIN]) {
      const again = await repeatWithoutWrite(first, () =>
        placeWebsiteOrder(shop.tenantId, input, WIDE_LIMITS, now),
      );
      expect(again).toEqual(first);
    }
  });

  it('returns the first order although the basket of the repeat differs', async () => {
    const key = websiteKey();
    const first = created(await placeWebsiteOrder(shop.tenantId, websitePickup(shop, { key })));
    const other = websiteDelivery(shop, {
      key,
      pizzas: 3,
      phone: '+',
      expected_total_cents: 1,
      shown_minutes: 90,
    });
    const again = await repeatWithoutWrite(first, () => placeWebsiteOrder(shop.tenantId, other));
    expect(again).toEqual({
      ok: true,
      order_id: first.order_id,
      order_number: first.order_number,
      status: 'received',
      total_cents: PIZZA_CENTS,
      quoted_minutes: PICKUP_MINUTES,
    });
  });
});
