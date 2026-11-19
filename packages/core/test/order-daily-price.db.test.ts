import { createOrder, previewOrder, quoteOrder, readOrderDetail } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedChoice,
  seedChoiceGroup,
  seedDailyPriceOffer,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
  OrderQuote,
  OrderQuoteDraft,
  OrderType,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDailyPriceOffers } from '../src/offer-reads.js';
import { fixedDeps } from './helpers/clock.js';

// Tagespreis-Angebote in der einen Rechnung (ADR 0065 Punkte 3 bis 5, ADR 0040): Der Angebotspreis ersetzt den
// Kartenpreis der Variante am Geschaeftstag der Bestellung; Wahl, Extras und Ausgleich rechnen darauf, und die
// Bestellzeile friert Angebot, Namen und Kartenpreis ein. Alles als Laufzeitrolle gegen echtes PostgreSQL, die Uhr
// hereingereicht. Erfundene Namen, Nummern und Adressen.

const TZ = 'Europe/Berlin';
// Tagesgrenze, wie `seedTenant` sie per Vorgabe der Spalte bekommt.
const CUTOFF = '04:00';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000176';
const POSTAL = '99931';

// November in Europe/Berlin ist UTC+1. 2026-11-15 ist ein Sonntag, 2026-11-16 ein Montag, 2026-11-17 ein Dienstag.
const SUNDAY_NOON = new Date('2026-11-15T11:00:00.000Z');
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const MONDAY_0030 = new Date('2026-11-15T23:30:00.000Z');
const TUESDAY_0030 = new Date('2026-11-16T23:30:00.000Z');
const TUESDAY_0430 = new Date('2026-11-17T03:30:00.000Z');
const MONDAY = 1;

// Kartenpreise und Angebotspreise in Cent.
const MARGHERITA_28 = 950;
const MARGHERITA_32 = 1250;
const SALAMI_28 = 1050;
const PASTA = 890;
const PIZZA_DAY = 700;

interface Dish {
  readonly itemId: string;
  readonly variantId: string;
}

interface Shop {
  readonly tenantId: string;
  readonly pizzaCategoryId: string;
  readonly size28: string;
  readonly margherita28: Dish;
  readonly margherita32: Dish;
  readonly salami28: Dish;
  readonly pasta: Dish;
  // Wahl, Extra und Zutat der Pasta.
  readonly pastaChoice: string;
  readonly pastaOption: string;
  readonly pastaIngredient: string;
}

interface StoredLine {
  readonly unit_price_cents: number;
  readonly line_total_cents: number;
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: number | null;
}

describe('daily-price offers in the order calculation', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Ein Restaurant rund um die Uhr offen: Pizzen in 28 cm und 32 cm, eine Pasta mit Einheitspreis, Pflicht-Wahl, Extra
  // und Zutat, eine Lieferzone mit Mindestbestellwert. Gleiche Kategorienamen und Artikelnummern in jedem Restaurant.
  async function seedShop(label: string): Promise<Shop> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Angebot ${label} (erfunden)`,
    });
    const tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const menuId = await seedMenu(migrator, tenantId);
    const pizzaCategoryId = await seedCategory(migrator, tenantId, menuId, {
      name: 'Pizza (erfunden)',
    });
    const pastaCategoryId = await seedCategory(migrator, tenantId, menuId, {
      name: 'Pasta (erfunden)',
      sortOrder: 1,
    });
    const size28 = await seedCategorySize(migrator, tenantId, pizzaCategoryId, { name: '28 cm' });
    await seedCategorySize(migrator, tenantId, pizzaCategoryId, { name: '32 cm', sortOrder: 1 });

    const margherita = await seedItem(migrator, tenantId, pizzaCategoryId, {
      name: 'Pizza Margherita (erfunden)',
      itemNumber: '10',
    });
    const margherita28 = await seedVariant(migrator, tenantId, margherita, {
      name: '28 cm',
      priceCents: MARGHERITA_28,
    });
    const margherita32 = await seedVariant(migrator, tenantId, margherita, {
      name: '32 cm',
      priceCents: MARGHERITA_32,
    });
    const salami = await seedItem(migrator, tenantId, pizzaCategoryId, {
      name: 'Pizza Salami (erfunden)',
      itemNumber: '21',
    });
    const salami28 = await seedVariant(migrator, tenantId, salami, {
      name: '28 cm',
      priceCents: SALAMI_28,
    });

    const pasta = await seedItem(migrator, tenantId, pastaCategoryId, {
      name: 'Pasta Testfall (erfunden)',
      itemNumber: '40',
    });
    const pastaVariant = await seedVariant(migrator, tenantId, pasta, {
      name: 'Standard',
      priceCents: PASTA,
    });
    const group = await seedChoiceGroup(migrator, tenantId, pasta);
    const pastaChoice = await seedChoice(migrator, tenantId, {
      itemId: pasta,
      groupId: group,
      surchargeCents: 50,
    });
    const pastaOption = await seedOption(migrator, tenantId, pasta, { name: 'Käse (erfunden)' });
    await seedOptionVariantPrice(migrator, tenantId, {
      itemId: pasta,
      optionId: pastaOption,
      variantId: pastaVariant,
      surchargeCents: 150,
    });
    const pastaIngredient = await seedIngredient(migrator, tenantId, pasta, { creditCents: 100 });

    const zone = await seedDeliveryZone(migrator, tenantId, {
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZonePostalCode(migrator, tenantId, zone, POSTAL);

    return {
      tenantId,
      pizzaCategoryId,
      size28,
      margherita28: { itemId: margherita, variantId: margherita28 },
      margherita32: { itemId: margherita, variantId: margherita32 },
      salami28: { itemId: salami, variantId: salami28 },
      pasta: { itemId: pasta, variantId: pastaVariant },
      pastaChoice,
      pastaOption,
      pastaIngredient,
    };
  }

  // „Pizzatag": montags jede Pizza in 28 cm ausser der Salami.
  async function seedPizzaDay(shop: Shop, overrides: { readonly name?: string } = {}) {
    const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: overrides.name ?? 'Pizzatag (erfunden)',
      priceCents: PIZZA_DAY,
      weekdays: [MONDAY],
      categoryId: shop.pizzaCategoryId,
      sizeId: shop.size28,
    });
    await seedOfferItem(migrator, shop.tenantId, {
      offerId,
      itemId: shop.salami28.itemId,
      role: 'exclude',
    });
    return offerId;
  }

  const one = (dish: Dish, quantity = 1): CreateOrderItem => ({
    item_id: dish.itemId,
    variant_id: dish.variantId,
    quantity,
  });

  function input(
    items: readonly CreateOrderItem[],
    extra: Partial<Pick<CreateOrderInput, 'requested_time'>> = {},
  ): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `daily-price-${randomUUID()}`,
      items,
      ...extra,
    };
  }

  async function create(shop: Shop, order: CreateOrderInput, now: Date): Promise<string> {
    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(tx, order, fixedDeps(now)),
    );
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  async function storedLines(shop: Shop, orderId: string): Promise<readonly StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select unit_price_cents::int as unit_price_cents, line_total_cents::int as line_total_cents,
                offer_id, offer_name_snapshot, list_price_cents::int as list_price_cents
           from order_items where order_id = $1 and revision = 1 order by position_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function storedOrder(
    shop: Shop,
    orderId: string,
  ): Promise<{ subtotal_cents: number; business_date: string }> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ subtotal_cents: number; business_date: string }>(
        `select subtotal_cents::int as subtotal_cents, business_date::text as business_date
           from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: order not readable');
      return row;
    });
  }

  type StoredHead = {
    subtotal_cents: number;
    delivery_fee_cents: number | null;
    total_cents: number;
    manual_total_cents: number | null;
  };

  async function storedHead(shop: Shop, orderId: string): Promise<StoredHead> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredHead>(
        `select subtotal_cents::int as subtotal_cents, delivery_fee_cents::int as delivery_fee_cents,
                total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: order not readable');
      return row;
    });
  }

  async function createdPayload(shop: Shop, orderId: string): Promise<unknown> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ payload: unknown }>(
        `select payload from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return res.rows[0]?.payload;
    });
  }

  async function unitPricesOf(shop: Shop, items: readonly CreateOrderItem[], now: Date) {
    const id = await create(shop, input(items), now);
    return (await storedLines(shop, id)).map((line) => line.unit_price_cents);
  }

  function quote(shop: Shop, draft: OrderQuoteDraft, now: Date): Promise<OrderQuote> {
    return withTenant(shop.tenantId, (tx) => quoteOrder(tx, draft, TZ, now, CUTOFF));
  }

  function quotedUnitPrices(q: OrderQuote): readonly number[] {
    if (!q.goods.ok) throw new Error(`test: goods rejected (${q.goods.error})`);
    return q.goods.lines.map((line) => line.unit_price_cents);
  }

  describe('category and size', () => {
    let shop: Shop;
    let pizzaDayId: string;
    beforeAll(async () => {
      shop = await seedShop('Kategorie');
      pizzaDayId = await seedPizzaDay(shop);
    });

    it('charges the offer price on a Monday and the menu price on a Tuesday', async () => {
      expect(await unitPricesOf(shop, [one(shop.margherita28)], MONDAY_NOON)).toEqual([PIZZA_DAY]);
      expect(await unitPricesOf(shop, [one(shop.margherita28)], TUESDAY_NOON)).toEqual([
        MARGHERITA_28,
      ]);
    });

    it('keeps the menu price for an excluded dish and for another size', async () => {
      expect(
        await unitPricesOf(
          shop,
          [one(shop.salami28), one(shop.margherita32), one(shop.margherita28)],
          MONDAY_NOON,
        ),
      ).toEqual([SALAMI_28, MARGHERITA_32, PIZZA_DAY]);
    });

    it('freezes offer, name copy and menu price on the line, and nothing on a line without offer', async () => {
      const id = await create(
        shop,
        input([one(shop.margherita28, 2), one(shop.salami28)]),
        MONDAY_NOON,
      );
      expect(await storedLines(shop, id)).toEqual([
        {
          unit_price_cents: 700,
          line_total_cents: 1400,
          offer_id: pizzaDayId,
          offer_name_snapshot: 'Pizzatag (erfunden)',
          list_price_cents: 950,
        },
        {
          unit_price_cents: 1050,
          line_total_cents: 1050,
          offer_id: null,
          offer_name_snapshot: null,
          list_price_cents: null,
        },
      ]);
      expect((await storedOrder(shop, id)).subtotal_cents).toBe(2450);
    });

    it('names the offer with its menu price on each quoted line on the offer day, and no offer otherwise', async () => {
      const draft: OrderQuoteDraft = {
        order_type: 'pickup',
        items: [one(shop.margherita28, 2), one(shop.salami28)],
      };
      const monday = await quote(shop, draft, MONDAY_NOON);
      const tuesday = await quote(shop, draft, TUESDAY_NOON);
      if (!monday.goods.ok || !tuesday.goods.ok) throw new Error('test: goods rejected');

      expect(monday.goods.lines.map((line) => line.offer)).toEqual([
        { offer_id: pizzaDayId, name: 'Pizzatag (erfunden)', list_price_cents: MARGHERITA_28 },
        null,
      ]);
      expect(tuesday.goods.lines.map((line) => line.offer)).toEqual([null, null]);
    });
  });

  it('applies a list offer to the listed dishes only', async () => {
    const shop = await seedShop('Liste');
    const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Salami-Montag (erfunden)',
      priceCents: 800,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, shop.tenantId, { offerId, itemId: shop.salami28.itemId });

    expect(
      await unitPricesOf(shop, [one(shop.salami28), one(shop.margherita28)], MONDAY_NOON),
    ).toEqual([800, MARGHERITA_28]);
  });

  describe('the day that counts', () => {
    let shop: Shop;
    beforeAll(async () => {
      shop = await seedShop('Tag');
      await seedPizzaDay(shop);
    });

    it('prices a pre-order on the business day of the requested time', async () => {
      const forMonday = await create(
        shop,
        input([one(shop.margherita28)], { requested_time: { date: '2026-11-16', time: '12:00' } }),
        SUNDAY_NOON,
      );
      const forTuesday = await create(
        shop,
        input([one(shop.margherita28)], { requested_time: { date: '2026-11-17', time: '12:00' } }),
        MONDAY_NOON,
      );
      expect((await storedLines(shop, forMonday)).map((l) => l.unit_price_cents)).toEqual([
        PIZZA_DAY,
      ]);
      expect((await storedLines(shop, forTuesday)).map((l) => l.unit_price_cents)).toEqual([
        MARGHERITA_28,
      ]);
    });

    it('counts an order after midnight to the business day before the cutoff', async () => {
      const tuesdayNight = await create(shop, input([one(shop.margherita28)]), TUESDAY_0030);
      const mondayNight = await create(shop, input([one(shop.margherita28)]), MONDAY_0030);

      expect((await storedLines(shop, tuesdayNight)).map((l) => l.unit_price_cents)).toEqual([
        PIZZA_DAY,
      ]);
      expect((await storedOrder(shop, tuesdayNight)).business_date).toBe('2026-11-16');
      expect((await storedLines(shop, mondayNight)).map((l) => l.unit_price_cents)).toEqual([
        MARGHERITA_28,
      ]);
      expect((await storedOrder(shop, mondayNight)).business_date).toBe('2026-11-15');
    });

    it.each<{
      readonly name: string;
      readonly now: Date;
      readonly requested?: { readonly date: string; readonly time: string };
      readonly business_date: string;
      readonly unit_price_cents: number;
    }>([
      { name: 'Monday noon', now: MONDAY_NOON, business_date: '2026-11-16', unit_price_cents: 700 },
      {
        name: 'Tuesday 00:30',
        now: TUESDAY_0030,
        business_date: '2026-11-16',
        unit_price_cents: 700,
      },
      {
        name: 'Tuesday 04:30',
        now: TUESDAY_0430,
        business_date: '2026-11-17',
        unit_price_cents: 950,
      },
      {
        name: 'Monday 00:30',
        now: MONDAY_0030,
        business_date: '2026-11-15',
        unit_price_cents: 950,
      },
      {
        name: 'on Sunday for Monday noon',
        now: SUNDAY_NOON,
        requested: { date: '2026-11-16', time: '12:00' },
        business_date: '2026-11-16',
        unit_price_cents: 700,
      },
      {
        name: 'on Monday for Tuesday 01:00',
        now: MONDAY_NOON,
        requested: { date: '2026-11-17', time: '01:00' },
        business_date: '2026-11-16',
        unit_price_cents: 700,
      },
      {
        name: 'on Monday for Tuesday noon',
        now: MONDAY_NOON,
        requested: { date: '2026-11-17', time: '12:00' },
        business_date: '2026-11-17',
        unit_price_cents: 950,
      },
    ])(
      'prices on the stored business day: $name',
      async ({ now, requested, business_date, unit_price_cents }) => {
        const id = await create(
          shop,
          input(
            [one(shop.margherita28)],
            requested === undefined ? {} : { requested_time: requested },
          ),
          now,
        );
        expect((await storedOrder(shop, id)).business_date).toBe(business_date);
        expect((await storedLines(shop, id)).map((l) => l.unit_price_cents)).toEqual([
          unit_price_cents,
        ]);
      },
    );

    it('prices a preview with a date but no time on the chosen date', async () => {
      const previewOn = (date: string) =>
        withTenant(shop.tenantId, (tx) =>
          previewOrder(
            tx,
            {
              order_type: 'pickup',
              items: [one(shop.margherita28, 2)],
              requested_time: { date, time: null },
            },
            SUNDAY_NOON,
          ),
        );
      const monday = await previewOn('2026-11-16');
      const tuesday = await previewOn('2026-11-17');
      expect(quotedUnitPrices(monday.quote)).toEqual([PIZZA_DAY]);
      expect(monday.quote.goods).toMatchObject({ subtotal_cents: 1400 });
      expect(monday.verdict).toEqual({ ok: false, incomplete: 'requested_time_missing' });
      expect(quotedUnitPrices(tuesday.quote)).toEqual([MARGHERITA_28]);
    });

    it('shows the same amount in the preview as the created pre-order', async () => {
      const requested_time = { date: '2026-11-16', time: '12:00' } as const;
      const preview = await withTenant(shop.tenantId, (tx) =>
        previewOrder(
          tx,
          { order_type: 'pickup', items: [one(shop.margherita28, 3)], requested_time },
          SUNDAY_NOON,
        ),
      );
      const id = await create(
        shop,
        input([one(shop.margherita28, 3)], { requested_time }),
        SUNDAY_NOON,
      );
      expect(preview.quote.charge?.computed_total_cents).toBe(2100);
      expect((await storedOrder(shop, id)).subtotal_cents).toBe(2100);
    });
  });

  it('keeps the menu price for an order type the offer does not allow', async () => {
    const shop = await seedShop('Bestellart');
    await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Abholtag (erfunden)',
      priceCents: PIZZA_DAY,
      weekdays: [MONDAY],
      orderTypes: ['pickup'],
      categoryId: shop.pizzaCategoryId,
      sizeId: shop.size28,
    });
    const items = [one(shop.margherita28, 2)];
    const byType = (order_type: OrderType): OrderQuoteDraft =>
      order_type === 'delivery'
        ? { order_type, items, delivery_address: { postal_code: POSTAL } }
        : { order_type, items };

    expect(quotedUnitPrices(await quote(shop, byType('pickup'), MONDAY_NOON))).toEqual([PIZZA_DAY]);
    expect(quotedUnitPrices(await quote(shop, byType('delivery'), MONDAY_NOON))).toEqual([
      MARGHERITA_28,
    ]);
    expect(quotedUnitPrices(await quote(shop, byType('takeaway'), MONDAY_NOON))).toEqual([
      MARGHERITA_28,
    ]);
  });

  describe('choice, extras and credit on the offer price', () => {
    let shop: Shop;
    beforeAll(async () => {
      shop = await seedShop('Aufpreis');
      const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
        name: 'Pastatag (erfunden)',
        priceCents: 600,
        weekdays: [MONDAY],
      });
      await seedOfferItem(migrator, shop.tenantId, { offerId, itemId: shop.pasta.itemId });
      await seedPizzaDay(shop);
    });

    const pastaWithEverything = (s: Shop): CreateOrderItem => ({
      ...one(s.pasta, 2),
      choice_ids: [s.pastaChoice],
      option_ids: [s.pastaOption],
      removed_ingredient_ids: [s.pastaIngredient],
    });

    it('adds choice and extras and subtracts the credit on top of the offer price', async () => {
      const monday = await create(shop, input([pastaWithEverything(shop)]), MONDAY_NOON);
      const tuesday = await create(shop, input([pastaWithEverything(shop)]), TUESDAY_NOON);

      // (600 + 50 + 150 − 100) × 2 am Montag, (890 + 50 + 150 − 100) × 2 am Dienstag.
      expect((await storedLines(shop, monday)).map((l) => l.line_total_cents)).toEqual([1400]);
      expect((await storedOrder(shop, monday)).subtotal_cents).toBe(1400);
      expect((await storedLines(shop, tuesday)).map((l) => l.line_total_cents)).toEqual([1980]);
    });

    it('checks the minimum order against the goods value at offer prices', async () => {
      const draft: OrderQuoteDraft = {
        order_type: 'delivery',
        items: [one(shop.margherita28, 2)],
        delivery_address: { postal_code: POSTAL },
      };
      const monday = await quote(shop, draft, MONDAY_NOON);
      const tuesday = await quote(shop, draft, TUESDAY_NOON);
      expect(monday.charge).toMatchObject({ kind: 'delivery', minimum_order_shortfall_cents: 100 });
      expect(tuesday.charge).toMatchObject({ kind: 'delivery', minimum_order_shortfall_cents: 0 });

      const delivery = (now: Date) =>
        withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
          createOrder(
            tx,
            {
              ...input(draft.items),
              order_type: 'delivery',
              delivery_address: { street: 'Teststraße', house_number: '7', postal_code: POSTAL },
            },
            fixedDeps(now),
          ),
        );
      expect(await delivery(MONDAY_NOON)).toEqual({ ok: false, error: 'below_minimum_order' });
      expect(await delivery(TUESDAY_NOON)).toMatchObject({ ok: true });
    });

    it('waives the minimum order that is missed only at the offer price', async () => {
      const id = await create(
        shop,
        {
          ...input([one(shop.margherita28, 2)]),
          order_type: 'delivery',
          delivery_address: { street: 'Teststraße', house_number: '7', postal_code: POSTAL },
          waive_minimum_order: true,
        },
        MONDAY_NOON,
      );
      expect(await storedHead(shop, id)).toEqual({
        subtotal_cents: 1400,
        delivery_fee_cents: 250,
        total_cents: 1650,
        manual_total_cents: null,
      });
      expect(await createdPayload(shop, id)).toMatchObject({
        subtotal_cents: 1400,
        total_cents: 1650,
        minimum_order_waived: true,
        min_order_cents: 1500,
        manual_total: false,
      });
    });

    it('keeps a set total as payable and the offer-priced sum as computed', async () => {
      const preview = await withTenant(shop.tenantId, (tx) =>
        previewOrder(
          tx,
          { order_type: 'pickup', items: [one(shop.margherita28, 2)], manual_total_cents: 1200 },
          MONDAY_NOON,
        ),
      );
      expect(preview.manual_total).toEqual({ total_cents: 1200, computed_total_cents: 1400 });

      const id = await create(
        shop,
        { ...input([one(shop.margherita28, 2)]), manual_total_cents: 1200 },
        MONDAY_NOON,
      );
      expect(await storedHead(shop, id)).toEqual({
        subtotal_cents: 1400,
        delivery_fee_cents: null,
        total_cents: 1200,
        manual_total_cents: 1200,
      });
      expect((await storedLines(shop, id)).map((l) => l.unit_price_cents)).toEqual([PIZZA_DAY]);
      expect(await createdPayload(shop, id)).toMatchObject({
        subtotal_cents: 1400,
        total_cents: 1200,
        manual_total: true,
        computed_total_cents: 1400,
      });
    });
  });

  it('takes the cheaper of two applicable offers and freezes its name', async () => {
    const shop = await seedShop('Zwei');
    await seedPizzaDay(shop);
    const cheaper = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Margherita-Montag (erfunden)',
      priceCents: 650,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, shop.tenantId, {
      offerId: cheaper,
      itemId: shop.margherita28.itemId,
    });

    const id = await create(shop, input([one(shop.margherita28)]), MONDAY_NOON);
    expect(await storedLines(shop, id)).toEqual([
      {
        unit_price_cents: 650,
        line_total_cents: 650,
        offer_id: cheaper,
        offer_name_snapshot: 'Margherita-Montag (erfunden)',
        list_price_cents: 950,
      },
    ]);
  });

  it('ignores a switched-off offer, an archived offer and an archived entry', async () => {
    const shop = await seedShop('Aus');
    await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Ausgeschaltet (erfunden)',
      priceCents: 500,
      weekdays: [MONDAY],
      active: false,
      categoryId: shop.pizzaCategoryId,
    });
    await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Entfernt (erfunden)',
      priceCents: 500,
      weekdays: [MONDAY],
      archivedAt: '2026-11-01T10:00:00.000Z',
      categoryId: shop.pizzaCategoryId,
    });
    const listed = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Eintrag entfernt (erfunden)',
      priceCents: 500,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, shop.tenantId, {
      offerId: listed,
      itemId: shop.pasta.itemId,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });

    expect(
      await unitPricesOf(
        shop,
        [
          one(shop.margherita28),
          one(shop.salami28),
          { ...one(shop.pasta), choice_ids: [shop.pastaChoice] },
        ],
        MONDAY_NOON,
      ),
    ).toEqual([MARGHERITA_28, SALAMI_28, PASTA]);
  });

  it('keeps a created order unchanged when the offer is changed or archived later', async () => {
    const shop = await seedShop('Spaeter');
    const offerId = await seedPizzaDay(shop);
    const id = await create(shop, input([one(shop.margherita28, 2)]), MONDAY_NOON);
    const before = await storedLines(shop, id);

    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(
        `update offers set name = 'Pizzatag neu (erfunden)', price_cents = 500 where id = $1`,
        [offerId],
      );
    });
    expect(await storedLines(shop, id)).toEqual(before);

    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update offers set archived_at = now() where id = $1`, [offerId]);
    });
    expect(await storedLines(shop, id)).toEqual(before);
    expect(before).toEqual([
      {
        unit_price_cents: 700,
        line_total_cents: 1400,
        offer_id: offerId,
        offer_name_snapshot: 'Pizzatag (erfunden)',
        list_price_cents: 950,
      },
    ]);
    expect((await storedOrder(shop, id)).subtotal_cents).toBe(1400);
  });

  describe('the detail of an order reads the frozen offer', () => {
    async function detailOffers(shop: Shop, orderId: string) {
      const result = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
      if (!result.ok) throw new Error('test: detail not found');
      return result.detail.positions.map((position) => ({
        unit_price_cents: position.unit_price_cents,
        offer: position.offer,
      }));
    }

    it('names offer and menu price on an offer-day position and nothing on the others', async () => {
      const shop = await seedShop('Detail');
      const offerId = await seedPizzaDay(shop);
      const id = await create(
        shop,
        input([one(shop.margherita28, 2), one(shop.salami28)]),
        MONDAY_NOON,
      );
      expect(await detailOffers(shop, id)).toEqual([
        {
          unit_price_cents: PIZZA_DAY,
          offer: {
            offer_id: offerId,
            name: 'Pizzatag (erfunden)',
            list_price_cents: MARGHERITA_28,
          },
        },
        { unit_price_cents: SALAMI_28, offer: null },
      ]);
    });

    it('carries null on every position of an order without an offer', async () => {
      const shop = await seedShop('Detail ohne');
      await seedPizzaDay(shop);
      const id = await create(shop, input([one(shop.margherita28)]), TUESDAY_NOON);
      expect(await detailOffers(shop, id)).toEqual([
        { unit_price_cents: MARGHERITA_28, offer: null },
      ]);
    });

    it('shows the frozen copy unchanged after the offer is renamed and after it is removed', async () => {
      const shop = await seedShop('Detail spaeter');
      const offerId = await seedPizzaDay(shop);
      const id = await create(shop, input([one(shop.margherita28)]), MONDAY_NOON);
      const before = await detailOffers(shop, id);

      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(
          `update offers set name = 'Pizzatag neu (erfunden)', price_cents = 500 where id = $1`,
          [offerId],
        );
      });
      expect(await detailOffers(shop, id)).toEqual(before);

      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(`update offers set archived_at = now() where id = $1`, [offerId]);
      });
      expect(await detailOffers(shop, id)).toEqual(before);
      expect(before).toEqual([
        {
          unit_price_cents: PIZZA_DAY,
          offer: {
            offer_id: offerId,
            name: 'Pizzatag (erfunden)',
            list_price_cents: MARGHERITA_28,
          },
        },
      ]);
    });

    it('names the same offer in the preview as in the detail of the created order', async () => {
      const shop = await seedShop('Detail Vorschau');
      await seedPizzaDay(shop);
      const items = [one(shop.salami28), one(shop.margherita28, 3)];
      const preview = await quote(shop, { order_type: 'pickup', items }, MONDAY_NOON);
      if (!preview.goods.ok) throw new Error('test: goods rejected');
      const id = await create(shop, input(items), MONDAY_NOON);

      expect(await detailOffers(shop, id)).toEqual(
        preview.goods.lines.map((line) => ({
          unit_price_cents: line.unit_price_cents,
          offer: line.offer,
        })),
      );
      expect(preview.goods.lines.map((line) => line.offer?.name ?? null)).toEqual([
        null,
        'Pizzatag (erfunden)',
      ]);
    });
  });

  it('never applies an offer of one restaurant to an order of another', async () => {
    const a = await seedShop('A');
    const b = await seedShop('B');
    await seedPizzaDay(a);
    const listed = await seedDailyPriceOffer(migrator, a.tenantId, {
      name: 'Salami-Liste A (erfunden)',
      priceCents: 600,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, a.tenantId, { offerId: listed, itemId: a.salami28.itemId });

    expect(await unitPricesOf(a, [one(a.margherita28), one(a.salami28)], MONDAY_NOON)).toEqual([
      PIZZA_DAY,
      600,
    ]);
    expect(await unitPricesOf(b, [one(b.margherita28), one(b.salami28)], MONDAY_NOON)).toEqual([
      MARGHERITA_28,
      SALAMI_28,
    ]);
    const bLines = await storedLines(b, await create(b, input([one(b.margherita28)]), MONDAY_NOON));
    expect(bLines.map((l) => l.offer_id)).toEqual([null]);
  });

  it('reads no offer of another restaurant, even with entries', async () => {
    const a = await seedShop('Lesen A');
    const b = await seedShop('Lesen B');
    const aDay = await seedPizzaDay(a);
    const aList = await seedDailyPriceOffer(migrator, a.tenantId, {
      name: 'Salami-Liste A (erfunden)',
      priceCents: 600,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, a.tenantId, { offerId: aList, itemId: a.salami28.itemId });

    expect(
      (await withTenant(b.tenantId, (tx) => readDailyPriceOffers(tx, '2026-11-16'))).offers,
    ).toEqual([]);

    const bDay = await seedPizzaDay(b);
    const idsOf = async (tenantId: string) =>
      (await withTenant(tenantId, (tx) => readDailyPriceOffers(tx, '2026-11-16'))).offers
        .map((o) => o.id)
        .sort();
    expect(await idsOf(a.tenantId)).toEqual([aDay, aList].sort());
    expect(await idsOf(b.tenantId)).toEqual([bDay]);
  });

  it('rejects dishes of another restaurant as unknown, without an offer', async () => {
    const a = await seedShop('Fremd A');
    const b = await seedShop('Fremd B');
    await seedPizzaDay(a);
    const q = await quote(b, { order_type: 'pickup', items: [one(a.margherita28)] }, MONDAY_NOON);
    expect(q.goods).toEqual({ ok: false, error: 'not_found', item_index: 0 });
    expect(q.charge).toBeNull();
    const created = await withTenant<CreateOrderResult>(b.tenantId, (tx) =>
      createOrder(tx, input([one(a.margherita28)]), fixedDeps(MONDAY_NOON)),
    );
    expect(created).toEqual({ ok: false, error: 'not_found' });
  });

  it('loads an offer without its archived entries and leaves out an archived offer', async () => {
    const shop = await seedShop('Archiv');
    const listed = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Liste mit Archiv (erfunden)',
      priceCents: 600,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, shop.tenantId, {
      offerId: listed,
      itemId: shop.salami28.itemId,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
    await seedOfferItem(migrator, shop.tenantId, {
      offerId: listed,
      itemId: shop.margherita28.itemId,
    });
    await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Archiviert (erfunden)',
      priceCents: 500,
      weekdays: [MONDAY],
      archivedAt: '2026-11-01T10:00:00.000Z',
    });

    const read = await withTenant(shop.tenantId, (tx) => readDailyPriceOffers(tx, '2026-11-16'));
    expect(read.offers).toEqual([
      {
        id: listed,
        kind: 'daily_price',
        name: 'Liste mit Archiv (erfunden)',
        price_cents: 600,
        weekdays: [MONDAY],
        holidays: false,
        order_types: ['delivery', 'pickup', 'takeaway'],
        active: true,
        category_id: null,
        size_id: null,
        archived_at: null,
        items: [
          { item_id: shop.margherita28.itemId, size_id: null, role: 'include', archived_at: null },
        ],
      },
    ]);
  });

  it('reads the offers once per calculation, not once per position', async () => {
    const shop = await seedShop('Einmal');
    await seedPizzaDay(shop);
    const dishes = [shop.margherita28, shop.margherita32, shop.salami28];
    // Zwoelf Positionen: Wer je Position liest, greift mindestens zwoelfmal auf die Tabelle zu.
    const items = Array.from({ length: 12 }, (_, index) => {
      const dish = dishes[index % dishes.length];
      if (dish === undefined) throw new Error('test: no dish');
      return one(dish, 1 + (index % 2));
    });
    // Gezaehlt wird jeder Zugriff auf die Tabelle `offers`. Die Zaehler der Sitzung koennen noch Zugriffe frueherer
    // Transaktionen tragen, darum zaehlt nur der Zuwachs waehrend der Rechnung. Wie viele Zugriffe eine Abfrage im
    // Plan braucht, legt der Test nicht fest; nur die Grenze weit unter der Zahl der Positionen.
    const offerScans = async (tx: Tx): Promise<number> => {
      const res = await tx.execute<{ scans: string | number }>(sql`
        select coalesce(seq_scan, 0) + coalesce(idx_scan, 0) as scans
          from pg_stat_xact_user_tables where relid = 'public.offers'::regclass
      `);
      return Number(res.rows[0]?.scans ?? 0);
    };
    const scans = await withTenant(shop.tenantId, async (tx: Tx) => {
      const before = await offerScans(tx);
      const q = await quoteOrder(tx, { order_type: 'pickup', items }, TZ, MONDAY_NOON, CUTOFF);
      const after = await offerScans(tx);
      expect(quotedUnitPrices(q)).toEqual(
        Array.from({ length: 4 }, () => [PIZZA_DAY, MARGHERITA_32, SALAMI_28]).flat(),
      );
      return after - before;
    });
    expect(scans).toBeGreaterThan(0);
    expect(scans).toBeLessThanOrEqual(3);
  });
});
