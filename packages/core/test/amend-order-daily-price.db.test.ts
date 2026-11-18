import { amendOrder, createOrder, previewAmendment } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedDailyPriceOffer,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedItem,
  seedMenu,
  seedOfferItem,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  AmendOrderInput,
  AmendOrderResult,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
  OrderPreviewResponse,
  OrderQuoteDraft,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Tagespreis beim Aendern (ADR 0065 Punkt 5, ADR 0022 Nachtrag 2026-11-13): Neue und geaenderte Positionen gelten am
// gespeicherten Geschaeftstag der Bestellung und fuer die Bestellart nach der Aenderung, nie am Tag der Aenderung.
// Uebernommene Positionen bleiben wortgleich, mit oder ohne Angebot. Vorschau und Speichern rechnen gleich. Alles als
// Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht. Erfundene Namen, Nummern und Adressen.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000177';
const POSTAL = '99932';
const ADDRESS = { street: 'Teststraße', house_number: '9', postal_code: POSTAL } as const;

// November in Europe/Berlin ist UTC+1. 2026-11-15 ist ein Sonntag, 2026-11-16 ein Montag, 2026-11-17 ein Dienstag,
// 2026-11-23 wieder Montag.
const SUNDAY_NOON = new Date('2026-11-15T11:00:00.000Z');
const SUNDAY_EVENING = new Date('2026-11-15T19:00:00.000Z');
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const NEXT_MONDAY_NOON = new Date('2026-11-23T11:00:00.000Z');
const MONDAY = 1;

// Kartenpreise und Angebotspreis in Cent.
const MARGHERITA_28 = 950;
const MARGHERITA_32 = 1250;
const SALAMI_28 = 1050;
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
}

interface StoredLine {
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly item_number_snapshot: string | null;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly tax_rate: string;
  readonly tax_cents: number;
  readonly line_total_cents: number;
  readonly offer_id: string | null;
  readonly offer_name_snapshot: string | null;
  readonly list_price_cents: number | null;
}

interface StoredHead {
  readonly order_type: string;
  readonly current_revision: number;
  readonly subtotal_cents: number;
  readonly delivery_fee_cents: number | null;
  readonly total_cents: number;
}

type AmendChange =
  | Pick<AmendOrderInput, 'items'>
  | { readonly items: AmendItems; readonly order_type: 'pickup' }
  | {
      readonly items: AmendItems;
      readonly order_type: 'delivery';
      readonly delivery_address: typeof ADDRESS;
    }
  | { readonly order_type: 'delivery'; readonly delivery_address: typeof ADDRESS };
type AmendItems = NonNullable<AmendOrderInput['items']>;

describe('daily-price offers when an order is amended', () => {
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

  // Ein Restaurant rund um die Uhr offen: Pizzen in 28 cm und 32 cm, eine Lieferzone mit Mindestbestellwert 15,00 EUR
  // und 2,50 EUR Gebuehr. Gleiche Namen und Artikelnummern in jedem Restaurant.
  async function seedShop(label: string): Promise<Shop> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Aendern ${label} (erfunden)`,
    });
    const tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const menuId = await seedMenu(migrator, tenantId);
    const pizzaCategoryId = await seedCategory(migrator, tenantId, menuId, {
      name: 'Pizza (erfunden)',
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
    };
  }

  // „Pizzatag": montags jede Pizza in 28 cm ausser der Salami, wahlweise nur fuer bestimmte Bestellarten.
  async function seedPizzaDay(
    shop: Shop,
    orderTypes?: readonly ('delivery' | 'pickup' | 'takeaway')[],
  ): Promise<string> {
    const offerId = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Pizzatag (erfunden)',
      priceCents: PIZZA_DAY,
      weekdays: [MONDAY],
      categoryId: shop.pizzaCategoryId,
      sizeId: shop.size28,
      ...(orderTypes === undefined ? {} : { orderTypes }),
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

  async function create(
    shop: Shop,
    items: readonly CreateOrderItem[],
    now: Date,
    delivery = false,
  ): Promise<string> {
    const input: CreateOrderInput = delivery
      ? {
          order_type: 'delivery',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `amend-day-${randomUUID()}`,
          items,
          delivery_address: ADDRESS,
        }
      : {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `amend-day-${randomUUID()}`,
          items,
        };
    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(tx, input, fixedDeps(now)),
    );
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  function amendInput(orderId: string, change: AmendChange): AmendOrderInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `amend-day-op-${randomUUID()}`,
      expected_revision: 1,
      ...change,
    };
  }

  function amend(
    shop: Shop,
    orderId: string,
    change: AmendChange,
    now: Date,
  ): Promise<AmendOrderResult> {
    return withTenant(shop.tenantId, (tx) =>
      amendOrder(tx, amendInput(orderId, change), fixedDeps(now)),
    );
  }

  async function preview(
    shop: Shop,
    orderId: string,
    draft: OrderQuoteDraft,
    carried: readonly { item_index: number; from_position_no: number }[],
    now: Date,
  ): Promise<OrderPreviewResponse> {
    const result = await withTenant(shop.tenantId, (tx) =>
      previewAmendment(tx, draft, { order_id: orderId, expected_revision: 1, carried }, now),
    );
    if (!result.ok) throw new Error(`test: preview rejected (${result.error})`);
    return result.preview;
  }

  async function storedLines(
    shop: Shop,
    orderId: string,
    revision: number,
  ): Promise<readonly StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select position_no::int as position_no, item_name_snapshot, item_number_snapshot, variant_name_snapshot,
                quantity::int as quantity, unit_price_cents::int as unit_price_cents, tax_rate,
                tax_cents::int as tax_cents, line_total_cents::int as line_total_cents, offer_id,
                offer_name_snapshot, list_price_cents::int as list_price_cents
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  async function storedHead(shop: Shop, orderId: string): Promise<StoredHead> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredHead>(
        `select order_type, current_revision::int as current_revision, subtotal_cents::int as subtotal_cents,
                delivery_fee_cents::int as delivery_fee_cents, total_cents::int as total_cents
           from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: order not readable');
      return row;
    });
  }

  // Preis und Angebot einer Zeile, ohne Position, Texte und Steuer.
  function priceOf(line: StoredLine | undefined) {
    if (line === undefined) throw new Error('test: line missing');
    return {
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      line_total_cents: line.line_total_cents,
      offer_id: line.offer_id,
      offer_name_snapshot: line.offer_name_snapshot,
      list_price_cents: line.list_price_cents,
    };
  }

  const menuPriced = (unit: number, quantity = 1) => ({
    quantity,
    unit_price_cents: unit,
    line_total_cents: unit * quantity,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: null,
  });

  const offerPriced = (offerId: string, quantity = 1) => ({
    quantity,
    unit_price_cents: PIZZA_DAY,
    line_total_cents: PIZZA_DAY * quantity,
    offer_id: offerId,
    offer_name_snapshot: 'Pizzatag (erfunden)',
    list_price_cents: MARGHERITA_28,
  });

  describe('the business day of the order counts, not the day of the change', () => {
    let shop: Shop;
    let pizzaDayId: string;
    beforeAll(async () => {
      shop = await seedShop('Tag');
      pizzaDayId = await seedPizzaDay(shop);
    });

    it('prices a pizza added on Tuesday to a Monday order at the Monday offer and freezes it', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);

      const result = await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(shop.margherita28)] },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2, warnings: [] });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        offerPriced(pizzaDayId),
        offerPriced(pizzaDayId),
      ]);
      expect(await storedHead(shop, orderId)).toMatchObject({
        current_revision: 2,
        subtotal_cents: 1400,
        total_cents: 1400,
      });
    });

    it('prices a pizza added on a Monday to a Tuesday order at the menu price', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], TUESDAY_NOON);

      const result = await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(shop.margherita28)] },
        NEXT_MONDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2 });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        menuPriced(MARGHERITA_28),
        menuPriced(MARGHERITA_28),
      ]);
      expect(await storedHead(shop, orderId)).toMatchObject({
        subtotal_cents: 1900,
        total_cents: 1900,
      });
    });

    it('gives a changed position the offer when its new size is in the offer', async () => {
      const orderId = await create(shop, [one(shop.margherita32, 2)], MONDAY_NOON);
      expect((await storedLines(shop, orderId, 1)).map(priceOf)).toEqual([
        menuPriced(MARGHERITA_32, 2),
      ]);

      const result = await amend(
        shop,
        orderId,
        { items: [one(shop.margherita28, 2)] },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2 });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        offerPriced(pizzaDayId, 2),
      ]);
      expect(await storedHead(shop, orderId)).toMatchObject({ subtotal_cents: 1400 });
    });

    it('keeps the menu price for an excluded dish added to a Monday order', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);

      await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(shop.salami28)] },
        TUESDAY_NOON,
      );

      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        offerPriced(pizzaDayId),
        menuPriced(SALAMI_28),
      ]);
    });
  });

  it.each<{ readonly name: string; readonly change: string }>([
    { name: 'switched off', change: `update offers set active = false where id = $1` },
    { name: 'archived', change: `update offers set archived_at = now() where id = $1` },
  ])(
    'keeps a carried offer line word for word after the offer was $name, a new pizza costs the menu price',
    async ({ change }) => {
      const shop = await seedShop('Spaeter');
      const offerId = await seedPizzaDay(shop);
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON);
      const [frozen] = await storedLines(shop, orderId, 1);
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(change, [offerId]);
      });

      const result = await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 2 }, one(shop.margherita28)] },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2 });
      const [kept, added] = await storedLines(shop, orderId, 2);
      expect(kept).toEqual(frozen);
      expect(kept).toMatchObject({
        item_name_snapshot: 'Pizza Margherita (erfunden)',
        item_number_snapshot: '10',
        variant_name_snapshot: '28 cm',
        ...offerPriced(offerId, 2),
      });
      expect(priceOf(added)).toEqual(menuPriced(MARGHERITA_28));
      expect(await storedHead(shop, orderId)).toMatchObject({ subtotal_cents: 2350 });
    },
  );

  it('shows a carried line with its frozen offer in the preview after the offer was switched off, a new line without one', async () => {
    const shop = await seedShop('Vorschau aus');
    const offerId = await seedPizzaDay(shop);
    const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON);
    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update offers set active = false where id = $1`, [offerId]);
    });

    const answer = await preview(
      shop,
      orderId,
      { order_type: 'pickup', items: [one(shop.margherita28, 2), one(shop.margherita28)] },
      [{ item_index: 0, from_position_no: 1 }],
      TUESDAY_NOON,
    );

    if (!answer.quote.goods.ok) throw new Error('test: goods rejected');
    expect(
      answer.quote.goods.lines.map((line) => ({
        unit_price_cents: line.unit_price_cents,
        offer: line.offer,
      })),
    ).toEqual([
      {
        unit_price_cents: PIZZA_DAY,
        offer: { offer_id: offerId, name: 'Pizzatag (erfunden)', list_price_cents: MARGHERITA_28 },
      },
      { unit_price_cents: MARGHERITA_28, offer: null },
    ]);
  });

  it('keeps a carried line without an offer at its menu price on a Monday order', async () => {
    const shop = await seedShop('Ohne');
    const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);
    const offerId = await seedPizzaDay(shop);

    await amend(
      shop,
      orderId,
      { items: [{ from_position_no: 1, quantity: 1 }, one(shop.margherita28)] },
      TUESDAY_NOON,
    );

    expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
      menuPriced(MARGHERITA_28),
      offerPriced(offerId),
    ]);
  });

  describe('the order type after the change counts', () => {
    let shop: Shop;
    let pickupDayId: string;
    beforeAll(async () => {
      shop = await seedShop('Bestellart');
      pickupDayId = await seedPizzaDay(shop, ['pickup']);
    });

    it('keeps the offer on carried lines when a pickup order becomes a delivery, new lines cost the menu price', async () => {
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON);

      const result = await amend(
        shop,
        orderId,
        {
          items: [{ from_position_no: 1, quantity: 2 }, one(shop.margherita28)],
          order_type: 'delivery',
          delivery_address: ADDRESS,
        },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2, warnings: [] });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        offerPriced(pickupDayId, 2),
        menuPriced(MARGHERITA_28),
      ]);
      expect(await storedHead(shop, orderId)).toEqual({
        order_type: 'delivery',
        current_revision: 2,
        subtotal_cents: 2350,
        delivery_fee_cents: 250,
        total_cents: 2600,
      });
    });

    it('gives new lines the offer when a delivery order becomes a pickup, carried lines keep the menu price', async () => {
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON, true);
      expect((await storedLines(shop, orderId, 1)).map(priceOf)).toEqual([
        menuPriced(MARGHERITA_28, 2),
      ]);

      const result = await amend(
        shop,
        orderId,
        {
          items: [{ from_position_no: 1, quantity: 2 }, one(shop.margherita28)],
          order_type: 'pickup',
        },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2, warnings: [] });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        menuPriced(MARGHERITA_28, 2),
        offerPriced(pickupDayId),
      ]);
      expect(await storedHead(shop, orderId)).toEqual({
        order_type: 'pickup',
        current_revision: 2,
        subtotal_cents: 2600,
        delivery_fee_cents: null,
        total_cents: 2600,
      });
    });
  });

  it('warns below the minimum order measured at offer prices and keeps the fixed totals', async () => {
    const shop = await seedShop('Mindest');
    const offerId = await seedPizzaDay(shop);
    const orderId = await create(shop, [one(shop.salami28, 2)], MONDAY_NOON, true);

    const result = await amend(shop, orderId, { items: [one(shop.margherita28, 2)] }, TUESDAY_NOON);

    // 2 × 7,00 EUR = 14,00 EUR liegt unter 15,00 EUR; zum Kartenpreis waeren es 19,00 EUR.
    expect(result).toMatchObject({ ok: true, revision: 2, warnings: ['below_minimum_order'] });
    expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([offerPriced(offerId, 2)]);
    expect(await storedHead(shop, orderId)).toEqual({
      order_type: 'delivery',
      current_revision: 2,
      subtotal_cents: 1400,
      delivery_fee_cents: 250,
      total_cents: 1650,
    });
  });

  describe('preview and save name the same amounts', () => {
    let shop: Shop;
    beforeAll(async () => {
      shop = await seedShop('Vorschau');
      await seedPizzaDay(shop, ['pickup']);
    });

    it('for a pizza added on Tuesday to a Monday order', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);

      const answer = await preview(
        shop,
        orderId,
        { order_type: 'pickup', items: [one(shop.margherita28), one(shop.margherita28)] },
        [{ item_index: 0, from_position_no: 1 }],
        TUESDAY_NOON,
      );
      await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(shop.margherita28)] },
        TUESDAY_NOON,
      );

      if (!answer.quote.goods.ok) throw new Error('test: goods rejected');
      expect(answer.quote.goods.lines.map((line) => line.unit_price_cents)).toEqual([
        PIZZA_DAY,
        PIZZA_DAY,
      ]);
      expect(answer.quote.charge).toMatchObject({ computed_total_cents: 1400 });
      expect(await storedHead(shop, orderId)).toMatchObject({ total_cents: 1400 });
    });

    it('for a delivery order switched to pickup with an added pizza', async () => {
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON, true);

      const answer = await preview(
        shop,
        orderId,
        { order_type: 'pickup', items: [one(shop.margherita28, 2), one(shop.margherita28)] },
        [{ item_index: 0, from_position_no: 1 }],
        TUESDAY_NOON,
      );
      await amend(
        shop,
        orderId,
        {
          items: [{ from_position_no: 1, quantity: 2 }, one(shop.margherita28)],
          order_type: 'pickup',
        },
        TUESDAY_NOON,
      );

      expect(answer.quote.charge).toMatchObject({ computed_total_cents: 2600 });
      expect(await storedHead(shop, orderId)).toMatchObject({ total_cents: 2600 });
    });
  });

  // Diese beiden Faelle zeigen den Ablauf ueber zwei Restaurants: B zahlt den Kartenpreis, Gerichte von A sind unter B
  // unbekannt. Ein Lese-Leck der Angebots-Abfrage koennen sie nicht zeigen, denn ein Angebot von A waehlt nur Kategorie,
  // Groesse und Gerichte von A aus und traefe auf eine Position von B nie zu. Den Nachweis tragen der direkte Aufruf
  // von `readDailyPriceOffers` unter dem anderen Restaurant (order-daily-price.db.test.ts) und die Formpruefung der
  // Abfragen (amend-order-tenant-bound-success.db.test.ts, preview-amendment-tenant-bound.db.test.ts).
  it('never applies an offer of one restaurant when amending an order of another', async () => {
    const a = await seedShop('A');
    const b = await seedShop('B');
    const aDayId = await seedPizzaDay(a);
    const aOrder = await create(a, [one(a.margherita28)], MONDAY_NOON);
    const bOrder = await create(b, [one(b.margherita28)], MONDAY_NOON);
    const addOne = (shop: Shop, orderId: string, dish: Dish) =>
      amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(dish)] },
        TUESDAY_NOON,
      );

    expect(await addOne(a, aOrder, a.margherita28)).toMatchObject({ ok: true });
    expect(await addOne(b, bOrder, b.margherita28)).toMatchObject({ ok: true });

    expect((await storedLines(a, aOrder, 2)).map(priceOf)).toEqual([
      offerPriced(aDayId),
      offerPriced(aDayId),
    ]);
    expect((await storedLines(b, bOrder, 2)).map(priceOf)).toEqual([
      menuPriced(MARGHERITA_28),
      menuPriced(MARGHERITA_28),
    ]);
  });

  it('rejects dishes of another restaurant when amending, offer or not', async () => {
    const a = await seedShop('Fremd A');
    const b = await seedShop('Fremd B');
    await seedPizzaDay(a);
    const bOrder = await create(b, [one(b.margherita28)], MONDAY_NOON);

    const result = await amend(
      b,
      bOrder,
      { items: [{ from_position_no: 1, quantity: 1 }, one(a.margherita28)] },
      TUESDAY_NOON,
    );

    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await storedHead(b, bOrder)).toMatchObject({ current_revision: 1 });
  });

  describe('reads the offers once per calculation, not once per position', () => {
    let shop: Shop;
    beforeAll(async () => {
      shop = await seedShop('Einmal');
      await seedPizzaDay(shop);
    });

    // Zwoelf neue Positionen: Wer je Position liest, greift mindestens zwoelfmal auf die Tabelle zu.
    const twelve = (dishes: readonly Dish[]): CreateOrderItem[] => {
      return Array.from({ length: 12 }, (_, index) => {
        const dish = dishes[index % dishes.length];
        if (dish === undefined) throw new Error('test: no dish');
        return one(dish, 1 + (index % 2));
      });
    };

    // Gezaehlt wird nur der Zuwachs waehrend des Befehls; die Zaehler der Sitzung koennen fruehere Zugriffe tragen.
    // Wie viele Zugriffe eine Abfrage im Plan braucht, legt der Test nicht fest, nur die Grenze weit unter zwoelf.
    const offerScans = async (tx: Tx): Promise<number> => {
      const res = await tx.execute<{ scans: string | number }>(sql`
        select coalesce(seq_scan, 0) + coalesce(idx_scan, 0) as scans
          from pg_stat_xact_user_tables where relid = 'public.offers'::regclass
      `);
      return Number(res.rows[0]?.scans ?? 0);
    };

    // Beim Speichern prueft der Fremdschluessel jeder geschriebenen Angebotszeile die Tabelle `offers` und zaehlte mit.
    // Darum hier nur Gerichte, die das Angebot pruefen muss, aber nicht bekommen: die ausgenommene Salami und 32 cm.
    it('in amendOrder', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);
      const scans = await withTenant(shop.tenantId, async (tx: Tx) => {
        const before = await offerScans(tx);
        const result = await amendOrder(
          tx,
          amendInput(orderId, { items: twelve([shop.margherita32, shop.salami28]) }),
          fixedDeps(TUESDAY_NOON),
        );
        const after = await offerScans(tx);
        expect(result).toMatchObject({ ok: true, revision: 2 });
        return after - before;
      });
      expect((await storedLines(shop, orderId, 2)).map((l) => l.unit_price_cents)).toEqual(
        Array.from({ length: 6 }, () => [MARGHERITA_32, SALAMI_28]).flat(),
      );
      expect(scans).toBeGreaterThan(0);
      expect(scans).toBeLessThanOrEqual(3);
    });

    it('in previewAmendment', async () => {
      const orderId = await create(shop, [one(shop.margherita28)], MONDAY_NOON);
      const scans = await withTenant(shop.tenantId, async (tx: Tx) => {
        const before = await offerScans(tx);
        const result = await previewAmendment(
          tx,
          {
            order_type: 'pickup',
            items: twelve([shop.margherita28, shop.margherita32, shop.salami28]),
          },
          { order_id: orderId, expected_revision: 1, carried: [] },
          TUESDAY_NOON,
        );
        const after = await offerScans(tx);
        if (!result.ok) throw new Error(`test: preview rejected (${result.error})`);
        if (!result.preview.quote.goods.ok) throw new Error('test: goods rejected');
        expect(result.preview.quote.goods.lines.map((l) => l.unit_price_cents)).toEqual(
          Array.from({ length: 4 }, () => [PIZZA_DAY, MARGHERITA_32, SALAMI_28]).flat(),
        );
        return after - before;
      });
      expect(scans).toBeGreaterThan(0);
      expect(scans).toBeLessThanOrEqual(3);
    });

    // Nur uebernommene Positionen: Nichts wird neu bepreist, also gibt es nichts zu lesen. Die Zeile traegt kein
    // Angebot, weil der Fremdschluessel einer geschriebenen Angebotszeile die Tabelle sonst selbst beruehrte.
    it('not at all in amendOrder when only carried positions change their quantity', async () => {
      const orderId = await create(shop, [one(shop.salami28)], MONDAY_NOON);
      const scans = await withTenant(shop.tenantId, async (tx: Tx) => {
        const before = await offerScans(tx);
        const result = await amendOrder(
          tx,
          amendInput(orderId, { items: [{ from_position_no: 1, quantity: 2 }] }),
          fixedDeps(TUESDAY_NOON),
        );
        const after = await offerScans(tx);
        expect(result).toMatchObject({ ok: true, revision: 2 });
        return after - before;
      });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        menuPriced(SALAMI_28, 2),
      ]);
      expect(scans).toBe(0);
    });

    it('not at all in previewAmendment when only carried positions are shown', async () => {
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON);
      const scans = await withTenant(shop.tenantId, async (tx: Tx) => {
        const before = await offerScans(tx);
        const result = await previewAmendment(
          tx,
          { order_type: 'pickup', items: [one(shop.margherita28, 3)] },
          {
            order_id: orderId,
            expected_revision: 1,
            carried: [{ item_index: 0, from_position_no: 1 }],
          },
          TUESDAY_NOON,
        );
        const after = await offerScans(tx);
        if (!result.ok) throw new Error(`test: preview rejected (${result.error})`);
        expect(result.preview.quote.charge).toMatchObject({ computed_total_cents: 2100 });
        return after - before;
      });
      expect(scans).toBe(0);
    });
  });

  describe('positions sent again, pre-orders and a pure change of the order type', () => {
    it('re-prices a position sent again in full instead of carried, so it loses the offer that is now switched off', async () => {
      const shop = await seedShop('Erneut');
      const offerId = await seedPizzaDay(shop);
      const orderId = await create(shop, [one(shop.margherita28, 2)], MONDAY_NOON);
      expect((await storedLines(shop, orderId, 1)).map(priceOf)).toEqual([offerPriced(offerId, 2)]);
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(`update offers set active = false where id = $1`, [offerId]);
      });

      const result = await amend(
        shop,
        orderId,
        { items: [one(shop.margherita28, 2)] },
        TUESDAY_NOON,
      );

      // Eine volle Position ist nach ADR 0022 neu aufgeloest, nicht uebernommen: Sie kostet, was heute gilt.
      expect(result).toMatchObject({ ok: true, revision: 2 });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        menuPriced(MARGHERITA_28, 2),
      ]);
      expect(await storedHead(shop, orderId)).toMatchObject({ subtotal_cents: 1900 });
    });

    it('prices a position added to a pre-order on the stored business day, not on the day it was taken', async () => {
      const shop = await seedShop('Vorbestellung');
      const offerId = await seedPizzaDay(shop);
      const created = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: STAFF,
            idempotency_key: `amend-day-pre-${randomUUID()}`,
            items: [one(shop.salami28)],
            requested_time: { date: '2026-11-16', time: '18:00' },
          },
          fixedDeps(SUNDAY_NOON),
        ),
      );
      if (!created.ok) throw new Error(`test: order not created (${created.error})`);
      const orderId = created.order_id;

      // Am Sonntagabend geaendert: Die Uhr sagt Sonntag, der gespeicherte Geschaeftstag Montag.
      const result = await amend(
        shop,
        orderId,
        { items: [{ from_position_no: 1, quantity: 1 }, one(shop.margherita28)] },
        SUNDAY_EVENING,
      );

      expect(result).toMatchObject({ ok: true, revision: 2 });
      expect((await storedLines(shop, orderId, 2)).map(priceOf)).toEqual([
        menuPriced(SALAMI_28),
        offerPriced(offerId),
      ]);
      expect(await storedHead(shop, orderId)).toMatchObject({ subtotal_cents: 1750 });
    });

    it('copies every line with its offer word for word on a pure switch to an order type the offer does not allow', async () => {
      const shop = await seedShop('Nur Bestellart');
      const pickupDayId = await seedPizzaDay(shop, ['pickup']);
      const orderId = await create(
        shop,
        [one(shop.margherita28, 2), one(shop.salami28)],
        MONDAY_NOON,
      );
      const before = await storedLines(shop, orderId, 1);

      const result = await amend(
        shop,
        orderId,
        { order_type: 'delivery', delivery_address: ADDRESS },
        TUESDAY_NOON,
      );

      expect(result).toMatchObject({ ok: true, revision: 2, warnings: [] });
      expect(await storedLines(shop, orderId, 2)).toEqual(before);
      expect(before.map(priceOf)).toEqual([offerPriced(pickupDayId, 2), menuPriced(SALAMI_28)]);
      expect(await storedHead(shop, orderId)).toEqual({
        order_type: 'delivery',
        current_revision: 2,
        subtotal_cents: 2450,
        delivery_fee_cents: 250,
        total_cents: 2700,
      });
    });
  });
});
