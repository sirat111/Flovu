import { randomUUID } from 'node:crypto';
import { closeBusinessDay, previewWebsiteOrder, setWebsiteOrderLimits } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  setLastSeenAt,
  type DbClient,
} from '@fluvo/db/testing';
import type { WebsitePreviewInput } from '@fluvo/schemas/site';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, TUESDAY_BEFORE_OPEN_BERLIN } from './helpers/quote-fixture.js';
import {
  CENTRE_FEE_CENTS,
  CENTRE_MINUTES,
  created,
  EDGE_FEE_CENTS,
  largeOrderThreshold,
  OWNER,
  PICKUP_MINUTES,
  PIZZA_CENTS,
  placeWebsiteOrder,
  removeTablet,
  seedWebsiteShop,
  silenceTablet,
  wakeTablet,
  websiteDelivery,
  websitePickup,
  writtenState,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Vorschau der Website (ADR 0081 Punkte 5 bis 8): Summe, Gebuehr und Zeit ueber dieselbe Rechnung wie das Anlegen. Was
// sie nennt, nimmt die Bestellung unveraendert an. Geht es so nicht, nennt sie genau einen Grund, bevor der Gast seine
// Daten eintippt. Sie liest nur. Als Laufzeitrolle gegen echtes PostgreSQL, erfundene Restaurants.

const NOW = TUESDAY_NOON_BERLIN;

let migrator: DbClient;
let shop: WebsiteShop;

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await seedWebsiteShop(migrator, 'Vorschau');
});

afterAll(async () => {
  await closeQuietly(migrator);
});

const preview = (tenantId: string, input: WebsitePreviewInput, now = NOW) =>
  withTenant(tenantId, (tx) => previewWebsiteOrder(tx, input, { now: () => now }));

const pizzas = (from: WebsiteShop, quantity = 1) => ({
  item_id: from.pizza.itemId,
  variant_id: from.pizza.variantId,
  quantity,
});
const pickup = (
  from: WebsiteShop,
  items: WebsitePreviewInput['items'] = [pizzas(from)],
): WebsitePreviewInput => ({ order_type: 'pickup', items });
const delivery = (
  from: WebsiteShop,
  postalCode: string,
  items: WebsitePreviewInput['items'] = [pizzas(from, 2)],
): WebsitePreviewInput => ({
  order_type: 'delivery',
  items,
  delivery_address: { postal_code: postalCode },
});

describe('previewWebsiteOrder — goods, fee and time', () => {
  it('names the lines, the total and the pickup time', async () => {
    const drink = { item_id: shop.drink.itemId, variant_id: shop.drink.variantId, quantity: 2 };
    const pizza = { ...pizzas(shop), option_ids: [shop.pizzaOptions.basil] };
    expect(await preview(shop.tenantId, pickup(shop, [pizza, drink]))).toEqual({
      ok: true,
      order_type: 'pickup',
      lines: [
        {
          item_name: 'Pizza Testfall (erfunden)',
          variant_name: 'gross',
          quantity: 1,
          line_total_cents: PIZZA_CENTS + 50,
        },
        expect.objectContaining({
          item_name: 'Limonade (erfunden)',
          quantity: 2,
          line_total_cents: 500,
        }),
      ],
      subtotal_cents: PIZZA_CENTS + 550,
      delivery_fee_cents: null,
      total_cents: PIZZA_CENTS + 550,
      promised_minutes: PICKUP_MINUTES,
    });
  });

  it('adds the fee and names the time of the zone', async () => {
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.centre))).toMatchObject({
      ok: true,
      order_type: 'delivery',
      subtotal_cents: 2 * PIZZA_CENTS,
      delivery_fee_cents: CENTRE_FEE_CENTS,
      total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
      promised_minutes: CENTRE_MINUTES,
    });
  });

  it('names no time when the zone has none', async () => {
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.edge))).toMatchObject({
      ok: true,
      delivery_fee_cents: EDGE_FEE_CENTS,
      promised_minutes: null,
    });
  });

  // Eine Abholzeit neben dem Raster der Annahme: Die Bestellung nennt sie, also muss die Vorschau sie auch nennen.
  it('names a time beside the steps of the tablet, as the order does', async () => {
    const odd = await seedWebsiteShop(migrator, 'Krumme Zeit');
    await runAsTenant(migrator, odd.tenantId, async () => {
      await migrator.query('update tenants set pickup_time_minutes = 17 where id = $1', [
        odd.tenantId,
      ]);
    });
    expect(await preview(odd.tenantId, pickup(odd))).toMatchObject({ promised_minutes: 17 });
  });

  it.each(['pickup', 'centre', 'edge'] as const)(
    'names what the order then accepts unchanged: %s',
    async (kind) => {
      const own = await seedWebsiteShop(migrator, `Gleich ${kind}`);
      const seen = await preview(
        own.tenantId,
        kind === 'pickup' ? pickup(own) : delivery(own, POSTAL[kind]),
      );
      if (!seen.ok) throw new Error(`Vorschau lehnte ab: ${seen.error}`);
      const shown = {
        expected_total_cents: seen.total_cents,
        shown_minutes: seen.promised_minutes,
      };
      const input =
        kind === 'pickup'
          ? websitePickup(own, shown)
          : websiteDelivery(own, { ...shown, postal_code: POSTAL[kind] });
      expect(created(await placeWebsiteOrder(own.tenantId, input))).toMatchObject({
        total_cents: seen.total_cents,
        quoted_minutes: seen.promised_minutes,
      });
    },
  );

  it('writes nothing', async () => {
    const before = await writtenState(migrator, shop.tenantId);
    expect((await preview(shop.tenantId, pickup(shop))).ok).toBe(true);
    expect((await preview(shop.tenantId, delivery(shop, POSTAL.outside))).ok).toBe(false);
    expect(await writtenState(migrator, shop.tenantId)).toEqual(before);
  });
});

describe('previewWebsiteOrder — what does not work', () => {
  it('names the position that is sold out', async () => {
    const soldOut = {
      item_id: shop.soldOut.itemId,
      variant_id: shop.soldOut.variantId,
      quantity: 1,
    };
    expect(await preview(shop.tenantId, pickup(shop, [pizzas(shop), soldOut]))).toEqual({
      ok: false,
      error: 'item_unavailable',
      item_index: 1,
    });
  });

  it('names the position it does not know', async () => {
    const unknown = { ...pizzas(shop), item_id: randomUUID() };
    expect(await preview(shop.tenantId, pickup(shop, [unknown]))).toEqual({
      ok: false,
      error: 'not_found',
      item_index: 0,
    });
  });

  it('says outside the delivery area', async () => {
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.outside))).toEqual({
      ok: false,
      error: 'outside_delivery_area',
    });
  });

  it('says that a zone without a fee is not served', async () => {
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.noFee))).toEqual({
      ok: false,
      error: 'delivery_unavailable',
    });
  });

  it('names minimum and shortfall below the minimum order', async () => {
    const small = { item_id: shop.small.itemId, variant_id: shop.small.variantId, quantity: 1 };
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.centre, [small]))).toEqual({
      ok: false,
      error: 'below_minimum_order',
      subtotal_cents: 795,
      min_order_cents: 1500,
      shortfall_cents: 705,
    });
  });

  it('says closed with the next opening, for pickup and delivery', async () => {
    const closed = {
      ok: false,
      error: 'closed',
      reopens_at: '2026-10-06T09:00:00.000Z',
      timezone: 'Europe/Berlin',
    };
    const early = TUESDAY_BEFORE_OPEN_BERLIN;
    expect(await preview(shop.tenantId, pickup(shop), early)).toEqual(closed);
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.centre), early)).toEqual(closed);
  });

  it('says closed once the business day is closed, although the hours still run', async () => {
    const own = await seedWebsiteShop(migrator, 'Tag zu');
    const owner = OWNER.replace('user:', '');
    const done = await withTenant(own.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: '2026-10-06', closed_by: owner, role: 'owner', actor: OWNER },
        fixedDeps(NOW),
      ),
    );
    expect(done).toMatchObject({ ok: true });
    expect(await preview(own.tenantId, pickup(own))).toMatchObject({ ok: false, error: 'closed' });
  });

  it('refuses a quantity whose price leaves the range of an order', async () => {
    const own = await seedWebsiteShop(migrator, 'Zu teuer');
    const over = { item_id: own.overUnit.itemId, variant_id: own.overUnit.variantId, quantity: 1 };
    expect(await preview(own.tenantId, pickup(own, [over]))).toEqual({
      ok: false,
      error: 'invalid_input',
    });
  });

  it('refuses a form it does not know, before any query', async () => {
    const withPhone = { ...pickup(shop), contact_phone: '+49 30 23125 611' };
    expect(await preview(shop.tenantId, withPhone)).toEqual({ ok: false, error: 'invalid_input' });
  });
});

describe('previewWebsiteOrder — the intake tablet', () => {
  it('refuses while no tablet answers and goes on once it does', async () => {
    const own = await seedWebsiteShop(migrator, 'Still');
    await silenceTablet(migrator, own);
    const unreachable = { ok: false, error: 'intake_unreachable' };
    expect(await preview(own.tenantId, pickup(own))).toEqual(unreachable);
    await wakeTablet(migrator, own);
    expect(await preview(own.tenantId, pickup(own))).toMatchObject({ ok: true });
    await removeTablet(migrator, own);
    expect(await preview(own.tenantId, pickup(own))).toEqual(unreachable);
  });

  // Nachts sind die Tablets aus: Der Gast soll lesen, wann geoeffnet wird, nicht dass er anrufen soll.
  it('says closed, not silent, when both are true', async () => {
    const own = await seedWebsiteShop(migrator, 'Nachts');
    await setLastSeenAt(migrator, own.tenantId, own.tabletId, null);
    expect(await preview(own.tenantId, pickup(own), TUESDAY_BEFORE_OPEN_BERLIN)).toMatchObject({
      ok: false,
      error: 'closed',
    });
  });
});

describe('previewWebsiteOrder — the limits of the restaurant', () => {
  it('takes the start value of 100 euros up to the cent, fee included', async () => {
    // 8 Pizzen: 9600 Cent; mit Gebuehr 250 bleibt es darunter, mit Gebuehr 400 liegt es genau auf 10 000.
    expect(await preview(shop.tenantId, delivery(shop, POSTAL.edge, [pizzas(shop, 8)]))).toEqual(
      expect.objectContaining({ ok: true, total_cents: 10_000 }),
    );
    expect(await preview(shop.tenantId, pickup(shop, [pizzas(shop, 9)]))).toEqual({
      ok: false,
      error: 'total_limit_exceeded',
      max_total_cents: 10_000,
    });
  });

  it('follows a changed limit at once', async () => {
    const own = await seedWebsiteShop(migrator, 'Grenze');
    const set = await withTenant(own.tenantId, (tx) =>
      setWebsiteOrderLimits(tx, {
        max_total_cents: PIZZA_CENTS,
        max_open_per_phone: 3,
        max_waiting: 10,
        role: 'owner',
        actor: OWNER,
      }),
    );
    expect(set).toMatchObject({ ok: true });
    expect(await preview(own.tenantId, pickup(own))).toMatchObject({ ok: true });
    expect(await preview(own.tenantId, pickup(own, [pizzas(own, 2)]))).toEqual({
      ok: false,
      error: 'total_limit_exceeded',
      max_total_cents: PIZZA_CENTS,
    });
  });

  it('refuses more pieces than a large order of the restaurant', async () => {
    const own = await seedWebsiteShop(migrator, 'Gross');
    await largeOrderThreshold(own.tenantId, 3);
    expect(await preview(own.tenantId, pickup(own, [pizzas(own, 3)]))).toMatchObject({ ok: true });
    expect(await preview(own.tenantId, pickup(own, [pizzas(own, 4)]))).toEqual({
      ok: false,
      error: 'large_order',
    });
  });
});

describe('previewWebsiteOrder — two restaurants', () => {
  it('never prices a dish of the other one and keeps to its own tablet, limits and zones', async () => {
    const a = await seedWebsiteShop(migrator, 'A');
    const b = await seedWebsiteShop(migrator, 'B');
    const unknown = { ok: false, error: 'not_found', item_index: 0 };
    expect(await preview(a.tenantId, pickup(b))).toEqual(unknown);
    expect(await preview(b.tenantId, pickup(a))).toEqual(unknown);

    await silenceTablet(migrator, b);
    await largeOrderThreshold(b.tenantId, 1);
    expect(await preview(a.tenantId, pickup(a, [pizzas(a, 2)]))).toMatchObject({ ok: true });
    expect(await preview(b.tenantId, pickup(b))).toEqual({
      ok: false,
      error: 'intake_unreachable',
    });
  });
});
