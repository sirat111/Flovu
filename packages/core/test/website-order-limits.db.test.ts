import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { DEFAULT_WEBSITE_ORDER_LIMITS } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  acknowledge,
  cancel,
  CENTRE_FEE_CENTS,
  created,
  handOver,
  largeOrderThreshold,
  limitsWith,
  otherChannelOrder,
  PIZZA_CENTS,
  placeWebsiteOrder,
  refusedWithoutTrace,
  seedWebsiteShop,
  WEBSITE_PHONE,
  WEBSITE_PHONE_NATIONAL,
  websiteDelivery,
  websitePickup,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Grenzen des Bestellwegs der Website (ADR 0081 Punkt 6): wartende Website-Bestellungen je Restaurant, offene
// Website-Bestellungen je Rufnummer (ueber den Suchschluessel), der zahlbare Betrag und die Artikelzahl der
// Grossbestellung. Jede Grenze ist genau an ihrem Wert erlaubt und eins darueber abgelehnt. Gezaehlt wird nur, was von
// der Website kam und noch offen ist. Nach jeder Ablehnung ist nichts geschrieben. Je Fall ein frisches Restaurant,
// damit Zaehlungen einander nicht beruehren. Laufzeitrolle, erfundene Rufnummern.

const PHONE_B = '+49 30 23125 622';
const PHONE_C = '+49 30 23125 623';

describe('createWebsiteOrder — limits', () => {
  let migrator: DbClient;
  let shop: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(async () => {
    shop = await seedWebsiteShop(migrator, 'Grenzen');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const place = (input = websitePickup(shop), limits = limitsWith()) =>
    placeWebsiteOrder(shop.tenantId, input, limits);
  const placed = async (phone: string, limits = limitsWith()) =>
    created(await place(websitePickup(shop, { phone }), limits)).order_id;
  const refused = (input = websitePickup(shop), limits = limitsWith()) =>
    refusedWithoutTrace(migrator, shop.tenantId, () => place(input, limits));

  describe('waiting website orders', () => {
    const limits = limitsWith({ max_waiting: 2, max_open_per_phone: 100 });

    it('allows orders up to the limit and refuses the next one', async () => {
      await placed(WEBSITE_PHONE, limits);
      await placed(PHONE_B, limits);
      const result = await refused(websitePickup(shop, { phone: PHONE_C }), limits);
      expect(result).toEqual({ ok: false, error: 'waiting_limit_reached' });
    });

    it('an acknowledged website order no longer waits', async () => {
      await placed(WEBSITE_PHONE, limits);
      await acknowledge(shop.tenantId, await placed(PHONE_B, limits));
      expect(await place(websitePickup(shop, { phone: PHONE_C }), limits)).toMatchObject({
        ok: true,
      });
    });

    it('finished and cancelled website orders no longer wait', async () => {
      await handOver(shop.tenantId, await placed(WEBSITE_PHONE, limits));
      await cancel(shop.tenantId, await placed(PHONE_B, limits));
      await placed(PHONE_C, limits);
      await placed(WEBSITE_PHONE, limits);
      const result = await refused(websitePickup(shop, { phone: PHONE_B }), limits);
      expect(result).toEqual({ ok: false, error: 'waiting_limit_reached' });
    });

    it('unacknowledged phone and counter orders never count', async () => {
      for (const channel of ['voice', 'manual', 'voice'] as const) {
        expect(await otherChannelOrder(shop, channel, { phone: PHONE_C })).toMatchObject({
          ok: true,
        });
      }
      await placed(WEBSITE_PHONE, limits);
      expect(await place(websitePickup(shop, { phone: PHONE_B }), limits)).toMatchObject({
        ok: true,
      });
    });
  });

  describe('open website orders per phone number', () => {
    const limits = limitsWith({ max_open_per_phone: 2, max_waiting: 100 });

    it('allows orders up to the limit and refuses the next one of that number only', async () => {
      await placed(WEBSITE_PHONE, limits);
      await placed(WEBSITE_PHONE, limits);
      const result = await refused(websitePickup(shop, { phone: WEBSITE_PHONE }), limits);
      expect(result).toEqual({ ok: false, error: 'phone_limit_reached' });
      expect(await place(websitePickup(shop, { phone: PHONE_B }), limits)).toMatchObject({
        ok: true,
      });
    });

    it('counts the same number in another spelling together', async () => {
      await placed(WEBSITE_PHONE, limits);
      await placed(WEBSITE_PHONE_NATIONAL, limits);
      const result = await refused(websitePickup(shop, { phone: '0049 (0)30 23125-611' }), limits);
      expect(result).toEqual({ ok: false, error: 'phone_limit_reached' });
    });

    it('an acknowledged order still counts as open', async () => {
      await acknowledge(shop.tenantId, await placed(WEBSITE_PHONE, limits));
      await acknowledge(shop.tenantId, await placed(WEBSITE_PHONE, limits));
      const result = await refused(websitePickup(shop, { phone: WEBSITE_PHONE }), limits);
      expect(result).toEqual({ ok: false, error: 'phone_limit_reached' });
    });

    it('finished and cancelled orders no longer count', async () => {
      await handOver(shop.tenantId, await placed(WEBSITE_PHONE, limits));
      await cancel(shop.tenantId, await placed(WEBSITE_PHONE, limits));
      await placed(WEBSITE_PHONE, limits);
      expect(await place(websitePickup(shop, { phone: WEBSITE_PHONE }), limits)).toMatchObject({
        ok: true,
      });
    });

    it('phone and counter orders of the same number never count', async () => {
      await otherChannelOrder(shop, 'voice');
      await otherChannelOrder(shop, 'manual');
      await otherChannelOrder(shop, 'voice', { phone: WEBSITE_PHONE_NATIONAL });
      await placed(WEBSITE_PHONE, limits);
      expect(await place(websitePickup(shop, { phone: WEBSITE_PHONE }), limits)).toMatchObject({
        ok: true,
      });
    });

    it('the waiting limit is named first when both are reached', async () => {
      const tight = limitsWith({ max_open_per_phone: 1, max_waiting: 1 });
      await placed(WEBSITE_PHONE, tight);
      const result = await refused(websitePickup(shop, { phone: WEBSITE_PHONE }), tight);
      expect(result).toEqual({ ok: false, error: 'waiting_limit_reached' });
    });
  });

  describe('a phone number without a search key', () => {
    it.each([
      ['words only', 'keine Nummer (erfunden)'],
      ['a lone plus', '+'],
      ['a lone trunk zero', '(0)'],
      ['more than twenty digits', '+49 30 23125 611 000 000 000 00'],
    ])('refuses %s', async (_label, phone) => {
      const result = await refused(websitePickup(shop, { phone }));
      expect(result).toEqual({ ok: false, error: 'phone_unusable' });
    });

    it('is refused before the limits are counted', async () => {
      const tight = limitsWith({ max_waiting: 1 });
      await placed(WEBSITE_PHONE, tight);
      const result = await refused(websitePickup(shop, { phone: '+' }), tight);
      expect(result).toEqual({ ok: false, error: 'phone_unusable' });
    });
  });

  describe('the payable total', () => {
    it('allows exactly the limit, fee included', async () => {
      const limits = limitsWith({ max_total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS });
      expect(await place(websiteDelivery(shop), limits)).toMatchObject({
        ok: true,
        total_cents: 2 * PIZZA_CENTS + CENTRE_FEE_CENTS,
      });
    });

    it('refuses one cent above and names the limit', async () => {
      const max = 2 * PIZZA_CENTS + CENTRE_FEE_CENTS - 1;
      const result = await refused(websiteDelivery(shop), limitsWith({ max_total_cents: max }));
      expect(result).toEqual({ ok: false, error: 'total_limit_exceeded', max_total_cents: max });
    });

    // Sieben Pizzen zu 1200, eine mit Zwiebeln (+150) und eine Limonade (250): genau 10 000 Cent.
    function nearDefault(extraOptions: readonly string[]) {
      const items = [
        { item_id: shop.pizza.itemId, variant_id: shop.pizza.variantId, quantity: 7 },
        {
          item_id: shop.pizza.itemId,
          variant_id: shop.pizza.variantId,
          quantity: 1,
          option_ids: [shop.pizzaOptions.onion, ...extraOptions],
        },
        { item_id: shop.drink.itemId, variant_id: shop.drink.variantId, quantity: 1 },
      ];
      const basil = extraOptions.length === 0 ? 0 : 50;
      return websitePickup(shop, { items, expected_total_cents: 10_000 + basil });
    }

    it('allows the start value of 100 euros exactly', async () => {
      const result = await place(nearDefault([]), DEFAULT_WEBSITE_ORDER_LIMITS);
      expect(result).toMatchObject({ ok: true, total_cents: 10_000 });
    });

    it('refuses above the start value', async () => {
      const input = nearDefault([shop.pizzaOptions.basil]);
      const result = await refused(input, DEFAULT_WEBSITE_ORDER_LIMITS);
      expect(result).toEqual({
        ok: false,
        error: 'total_limit_exceeded',
        max_total_cents: 10_000,
      });
    });

    it('is named before a changed total', async () => {
      const input = websitePickup(shop, { pizzas: 2, expected_total_cents: 1 });
      const result = await refused(input, limitsWith({ max_total_cents: PIZZA_CENTS }));
      expect(result).toEqual({
        ok: false,
        error: 'total_limit_exceeded',
        max_total_cents: PIZZA_CENTS,
      });
    });
  });

  describe('a large order', () => {
    const drinks = (quantity: number) =>
      websitePickup(shop, {
        items: [{ item_id: shop.drink.itemId, variant_id: shop.drink.variantId, quantity }],
        expected_total_cents: 250 * quantity,
      });

    it('allows the start value of 30 pieces and refuses 31', async () => {
      expect(await place(drinks(30))).toMatchObject({ ok: true });
      expect(await refused(drinks(31))).toEqual({ ok: false, error: 'large_order' });
    });

    it('uses the setting of the restaurant and counts pieces across positions', async () => {
      await largeOrderThreshold(shop.tenantId, 3);
      expect(await place(websitePickup(shop, { pizzas: 3 }))).toMatchObject({ ok: true });
      expect(await refused(websitePickup(shop, { pizzas: 4 }))).toEqual({
        ok: false,
        error: 'large_order',
      });
      const items = [
        { item_id: shop.pizza.itemId, variant_id: shop.pizza.variantId, quantity: 2 },
        { item_id: shop.drink.itemId, variant_id: shop.drink.variantId, quantity: 2 },
      ];
      const mixed = websitePickup(shop, { items, expected_total_cents: 2 * PIZZA_CENTS + 500 });
      expect(await refused(mixed)).toEqual({ ok: false, error: 'large_order' });
    });
  });
});
