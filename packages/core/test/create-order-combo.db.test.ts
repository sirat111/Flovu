import { amendOrder, createOrder, previewOrder, readOrderDetail } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedDailyPriceOffer,
  seedDeliveryZone,
  seedIncludedTopping,
  seedIngredient,
  seedItem,
  seedOfferHoliday,
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  Actor,
  AmendOrderResult,
  ComboChoice,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
  OrderPreviewResponse,
  OrderQuoteDraft,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { MONDAY, OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Ausdrueckliche Wahl einer Kombi beim Anlegen (ADR 0065 Punkte 6 und 7, Nachtrag 2026-11-19): Die Annahme nennt nur
// Angebot und Positionen, nie einen Betrag. Der Server prueft Geltung, Bestellart und Bestandteile, verteilt den
// Kombipreis im Verhaeltnis der Kartenpreise auf die Zeilen und friert Gruppe und Zeilen ein. Die Vorschau rechnet mit
// derselben Wahl cent-genau dasselbe. Alles als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht.
// Erfundene Namen und Preise.

// November in Europe/Berlin ist UTC+1. 2026-11-16 ist ein Montag, 2026-11-17 ein Dienstag, 2026-11-18 ein Mittwoch.
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const HOLIDAY_NOON = new Date('2026-11-18T11:00:00.000Z');
const ORDINARY_WEDNESDAY_NOON = new Date('2026-11-25T11:00:00.000Z');

const COMBO_NAME = 'Abend-Kombi (erfunden)';
const COMBO_PRICE = 2800;
// Margherita 28 cm 950, Salami 28 cm 1050, Penne 890, Cola 300.
const LIST = [950, 1050, 890, 300] as const;
const LIST_SUM = 3190;
// 2800 im Verhaeltnis der Kartenpreise: abgerundet 833, 921, 781, 263 (zusammen 2798); die zwei fehlenden Cent gehen
// an die groessten Reste (Margherita, dann Salami).
const SHARES = [834, 922, 781, 263] as const;

const VOICE: Actor = 'voice';
const SYSTEM: Actor = 'system';
const DEVICE: Actor = 'device:0d0d0d0d-0000-4000-8000-000000000183';
const WEBSITE: Actor = 'website';

type StoredGroup = {
  group_no: number;
  offer_id: string;
  offer_name_snapshot: string;
  combo_price_cents: number;
  list_price_sum_cents: number;
};

type StoredLine = {
  position_no: number;
  quantity: number;
  unit_price_cents: number;
  list_price_cents: number | null;
  offer_id: string | null;
  offer_name_snapshot: string | null;
  combo_group_no: number | null;
  options_snapshot: unknown;
  credit_cents: number;
  line_total_cents: number;
};

describe('choosing a combo when an order is created', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboId: string;

  // „Abend-Kombi": montags zwei Pizzen in 28 cm (je zwei Belaege aus Schinken, Pilze, Zwiebeln inklusive), eine Penne
  // und eine Cola fuer 28,00 EUR, zum Abholen und Liefern.
  async function seedEveningCombo(
    shop: OfferShop,
    change: Parameters<typeof seedComboOffer>[2] = {},
  ): Promise<string> {
    const offerId = await seedComboOffer(migrator, shop.tenantId, {
      name: COMBO_NAME,
      priceCents: COMBO_PRICE,
      weekdays: [MONDAY],
      orderTypes: ['pickup', 'delivery'],
      ...change,
    });
    const pizzas = await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 0,
      quantity: 2,
      includedToppingCount: 2,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    for (const name of ['schinken', 'pilze', 'zwiebeln']) {
      await seedIncludedTopping(migrator, shop.tenantId, { componentId: pizzas, name });
    }
    for (const [sortOrder, itemId] of [
      [1, shop.penne],
      [2, shop.cola],
    ] as const) {
      const componentId = await seedComboComponent(migrator, shop.tenantId, { offerId, sortOrder });
      await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId });
    }
    return offerId;
  }

  // Extras der Margherita in 28 cm in der Reihenfolge der Karte: Schinken 1,50, Pilze 1,00, Zwiebeln 0,80 (alle drei
  // inklusiv-faehig), extra Kaese 1,20 (kein Belag der Kombi). Die Salami hat extra Kaese 1,20 und die Zutat Salami mit
  // 2,00 Ausgleich.
  interface Extras {
    readonly schinken: string;
    readonly pilze: string;
    readonly zwiebeln: string;
    readonly kaese: string;
    readonly salamiKaese: string;
    readonly ohneSalami: string;
  }

  async function seedExtras(shop: OfferShop): Promise<Extras> {
    const option = async (
      itemId: string,
      variantId: string,
      name: string,
      sortOrder: number,
      surchargeCents: number,
    ): Promise<string> => {
      const optionId = await seedOption(migrator, shop.tenantId, itemId, { name, sortOrder });
      await seedOptionVariantPrice(migrator, shop.tenantId, {
        itemId,
        optionId,
        variantId,
        surchargeCents,
      });
      return optionId;
    };
    const m = shop.margherita;
    const m28 = shop.margherita28;
    return {
      schinken: await option(m, m28, 'Schinken', 0, 150),
      pilze: await option(m, m28, 'Pilze', 1, 100),
      zwiebeln: await option(m, m28, 'Zwiebeln', 2, 80),
      kaese: await option(m, m28, 'extra Käse', 3, 120),
      salamiKaese: await option(shop.salami, shop.salami28, 'extra Käse', 0, 120),
      ohneSalami: await seedIngredient(migrator, shop.tenantId, shop.salami, {
        name: 'Salami',
        creditCents: 200,
      }),
    };
  }

  let extras: Extras;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Kombi-Wahl A');
    b = await seedOfferShop(migrator, 'Kombi-Wahl B');
    comboId = await seedEveningCombo(a);
    extras = await seedExtras(a);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const evening = (shop: OfferShop): CreateOrderItem[] => [
    { item_id: shop.margherita, variant_id: shop.margherita28, quantity: 1 },
    { item_id: shop.salami, variant_id: shop.salami28, quantity: 1 },
    { item_id: shop.penne, variant_id: shop.pennePlain, quantity: 1 },
    { item_id: shop.cola, variant_id: shop.cola05, quantity: 1 },
  ];

  const choice = (offerId: string, itemIndexes: readonly number[]): ComboChoice => ({
    offer_id: offerId,
    item_indexes: itemIndexes,
  });

  const base = (
    items: readonly CreateOrderItem[],
    combos: readonly ComboChoice[],
    actor: Actor,
  ) => ({
    channel: 'manual' as const,
    actor,
    idempotency_key: `combo-choice-${randomUUID()}`,
    items,
    combos,
  });

  function input(
    items: readonly CreateOrderItem[],
    combos: readonly ComboChoice[],
    actor: Actor = OFFER_DESK,
  ): CreateOrderInput {
    return { order_type: 'pickup', ...base(items, combos, actor) };
  }

  function create(shop: OfferShop, order: CreateOrderInput, now = MONDAY_NOON) {
    return withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(tx, order, fixedDeps(now)),
    );
  }

  async function created(shop: OfferShop, order: CreateOrderInput, now = MONDAY_NOON) {
    const result = await create(shop, order, now);
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  function preview(
    shop: OfferShop,
    draft: OrderQuoteDraft,
    now = MONDAY_NOON,
    actor: Actor = OFFER_DESK,
  ): Promise<OrderPreviewResponse> {
    return withTenant(shop.tenantId, (tx) => previewOrder(tx, draft, now, { actor }));
  }

  function storedGroups(shop: OfferShop, orderId: string): Promise<StoredGroup[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredGroup>(
        `select group_no, offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
           from order_combo_groups where order_id = $1 order by revision, group_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  function storedLines(shop: OfferShop, orderId: string): Promise<StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select position_no, quantity, unit_price_cents, list_price_cents, offer_id, offer_name_snapshot,
                combo_group_no, options_snapshot, credit_cents, line_total_cents
           from order_items where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  type Counts = { orders: number; groups: number; items: number; events: number };
  function counts(shop: OfferShop): Promise<Counts> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<Counts>(
        `select (select count(*)::int from orders) as orders,
                (select count(*)::int from order_combo_groups) as groups,
                (select count(*)::int from order_items) as items,
                (select count(*)::int from order_events) as events`,
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: counts not readable');
      return row;
    });
  }

  describe('a valid choice', () => {
    it('of the voice agent costs the same as one of the staff', async () => {
      const combos = [choice(comboId, [0, 1, 2, 3])];
      const byVoice = await created(a, input(evening(a), combos, VOICE));
      const byStaff = await created(a, input(evening(a), combos));
      expect(await storedGroups(a, byVoice)).toEqual(await storedGroups(a, byStaff));
      expect(await storedLines(a, byVoice)).toEqual(await storedLines(a, byStaff));
    });

    it('freezes the group and its lines; the shares add up to the combo price exactly', async () => {
      const orderId = await created(a, input(evening(a), [choice(comboId, [0, 1, 2, 3])]));

      expect(await storedGroups(a, orderId)).toEqual([
        {
          group_no: 1,
          offer_id: comboId,
          offer_name_snapshot: COMBO_NAME,
          combo_price_cents: COMBO_PRICE,
          list_price_sum_cents: LIST_SUM,
        },
      ]);
      const lines = await storedLines(a, orderId);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES]);
      expect(lines.map((line) => line.list_price_cents)).toEqual([...LIST]);
      expect(lines.map((line) => line.line_total_cents)).toEqual([...SHARES]);
      for (const line of lines) {
        expect(line).toMatchObject({
          quantity: 1,
          combo_group_no: 1,
          offer_id: null,
          offer_name_snapshot: null,
        });
      }
      const subtotal = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ subtotal_cents: number; total_cents: number }>(
          `select subtotal_cents, total_cents from orders where id = $1`,
          [orderId],
        );
        return res.rows[0];
      });
      expect(subtotal).toEqual({ subtotal_cents: COMBO_PRICE, total_cents: COMBO_PRICE });
    });

    it('per SQL: each group adds its shares up to the combo price and its menu prices to the stored sum', async () => {
      const items = [...evening(a), ...evening(a)];
      const orderId = await created(
        a,
        input(items, [choice(comboId, [4, 5, 6, 7]), choice(comboId, [0, 1, 2, 3])]),
      );
      const sums = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{
          group_no: number;
          lines: number;
          shares: number;
          combo_price_cents: number;
          list_prices: number;
          list_price_sum_cents: number;
        }>(
          `select g.group_no, count(i.id)::int as lines, sum(i.unit_price_cents)::int as shares,
                  g.combo_price_cents, sum(i.list_price_cents)::int as list_prices, g.list_price_sum_cents
             from order_combo_groups g
             join order_items i
               on i.tenant_id = g.tenant_id and i.order_id = g.order_id and i.revision = g.revision
              and i.combo_group_no = g.group_no
            where g.order_id = $1
            group by g.group_no, g.combo_price_cents, g.list_price_sum_cents
            order by g.group_no`,
          [orderId],
        );
        return res.rows;
      });
      expect(sums).toEqual([
        {
          group_no: 1,
          lines: 4,
          shares: COMBO_PRICE,
          combo_price_cents: COMBO_PRICE,
          list_prices: LIST_SUM,
          list_price_sum_cents: LIST_SUM,
        },
        {
          group_no: 2,
          lines: 4,
          shares: COMBO_PRICE,
          combo_price_cents: COMBO_PRICE,
          list_prices: LIST_SUM,
          list_price_sum_cents: LIST_SUM,
        },
      ]);
      const lines = await storedLines(a, orderId);
      expect(lines.map((line) => line.combo_group_no)).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
    });

    it('gives the same shares whatever order the choice names the positions in', async () => {
      const orderId = await created(a, input(evening(a), [choice(comboId, [3, 1, 2, 0])]));
      const lines = await storedLines(a, orderId);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES]);
    });

    it('breaks a tie in the rounding remainder by position, also beyond the ninth position', async () => {
      const duo = await seedComboOffer(migrator, a.tenantId, {
        name: 'Pizza-Duo (erfunden)',
        priceCents: 1501,
      });
      await seedComboComponent(migrator, a.tenantId, {
        offerId: duo,
        quantity: 2,
        categoryId: a.pizza,
        sizeId: a.s28,
      });
      const cola = { item_id: a.cola, variant_id: a.cola05, quantity: 1 };
      const margherita = { item_id: a.margherita, variant_id: a.margherita28, quantity: 1 };
      const items = [...Array.from({ length: 9 }, () => cola), margherita, margherita];
      const orderId = await created(a, input(items, [choice(duo, [10, 9])]));
      const lines = await storedLines(a, orderId);
      expect(lines.slice(9).map((line) => line.unit_price_cents)).toEqual([751, 750]);
    });

    it('puts toppings beyond the included count, other extras and the credit on top of the share', async () => {
      const [margherita, salami, penne, cola] = evening(a);
      if (!margherita || !salami || !penne || !cola) throw new Error('test: positions missing');
      const items = [
        {
          ...margherita,
          option_ids: [extras.kaese, extras.zwiebeln, extras.schinken, extras.pilze],
        },
        {
          ...salami,
          option_ids: [extras.salamiKaese],
          removed_ingredient_ids: [extras.ohneSalami],
        },
        penne,
        cola,
      ];
      const orderId = await created(a, input(items, [choice(comboId, [0, 1, 2, 3])]));
      const lines = await storedLines(a, orderId);

      // Die billigsten zwei Belaege sind gratis (Zwiebeln, Pilze), der dritte kostet den Kartenaufpreis; extra Kaese
      // kommt obendrauf. Belegordnung wie die Karte, gratis und bezahlt gemischt.
      expect(lines[0]?.options_snapshot).toEqual([
        { name: 'Schinken', surcharge_cents: 150 },
        { name: 'Pilze', surcharge_cents: 0, included: true },
        { name: 'Zwiebeln', surcharge_cents: 0, included: true },
        { name: 'extra Käse', surcharge_cents: 120 },
      ]);
      expect(lines[0]).toMatchObject({
        unit_price_cents: SHARES[0],
        line_total_cents: SHARES[0] + 150 + 120,
      });
      // Der Ausgleich gleicht nur das Extra aus, nie unter den Anteil.
      expect(lines[1]).toMatchObject({
        unit_price_cents: SHARES[1],
        credit_cents: 120,
        line_total_cents: SHARES[1],
      });
    });

    it('binds a dish with a daily price at its menu price', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl Tagespreis');
      const combo = await seedEveningCombo(shop);
      // Nur die Margherita: Mit Tagespreis kosten die vier Positionen 700 + 1050 + 890 + 300 = 2940, die Kombi ist
      // also billiger.
      const daily = await seedDailyPriceOffer(migrator, shop.tenantId, {
        name: 'Montagspizza (erfunden)',
        priceCents: 700,
        weekdays: [MONDAY],
      });
      await seedOfferItem(migrator, shop.tenantId, { offerId: daily, itemId: shop.margherita });
      const [margherita] = evening(shop);
      if (!margherita) throw new Error('test: positions missing');
      const items = [...evening(shop), margherita];
      const orderId = await created(shop, input(items, [choice(combo, [0, 1, 2, 3])]));
      const lines = await storedLines(shop, orderId);

      expect(lines.slice(0, 4).map((line) => line.unit_price_cents)).toEqual([...SHARES]);
      expect(lines.slice(0, 4).map((line) => line.list_price_cents)).toEqual([...LIST]);
      // Die freie Margherita daneben behaelt ihren Tagespreis.
      expect(lines[4]).toMatchObject({
        unit_price_cents: 700,
        list_price_cents: 950,
        offer_name_snapshot: 'Montagspizza (erfunden)',
        combo_group_no: null,
      });
    });

    it('applies a chosen combo even where the daily price would be cheaper for the guest', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl teurer als Tagespreis');
      const combo = await seedEveningCombo(shop);
      await seedDailyPriceOffer(migrator, shop.tenantId, {
        name: 'Billige Pizza (erfunden)',
        priceCents: 500,
        weekdays: [MONDAY],
        categoryId: shop.pizza,
        sizeId: shop.s28,
      });
      // Mit Tagespreis 500 + 500 + 890 + 300 = 2190, weniger als die Kombi; gewaehlt gilt sie trotzdem.
      const orderId = await created(shop, input(evening(shop), [choice(combo, [0, 1, 2, 3])]));
      const lines = await storedLines(shop, orderId);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES]);
      expect(lines.map((line) => line.offer_id)).toEqual([null, null, null, null]);
    });

    it('takes the offer ID in capitals as well', async () => {
      const orderId = await created(
        a,
        input(evening(a), [choice(comboId.toUpperCase(), [0, 1, 2, 3])]),
      );
      expect((await storedGroups(a, orderId)).map((group) => group.offer_id)).toEqual([comboId]);
    });

    it('applies a holiday combo on an entered holiday only', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl Feiertag');
      const combo = await seedEveningCombo(shop, { weekdays: [], holidays: true });
      await seedOfferHoliday(migrator, shop.tenantId, { date: '2026-11-18' });

      const onHoliday = await create(
        shop,
        input(evening(shop), [choice(combo, [0, 1, 2, 3])]),
        HOLIDAY_NOON,
      );
      expect(onHoliday.ok).toBe(true);
      const ordinary = await create(
        shop,
        input(evening(shop), [choice(combo, [0, 1, 2, 3])]),
        ORDINARY_WEDNESDAY_NOON,
      );
      expect(ordinary).toEqual({
        ok: false,
        error: 'combo_not_valid_today',
        combo_index: 0,
        item_index: null,
      });
    });

    it('creates one order, one group and one event when the same key arrives twice', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl Wiederholung');
      const combo = await seedEveningCombo(shop);
      const order = input(evening(shop), [choice(combo, [0, 1, 2, 3])]);

      const first = await create(shop, order);
      const second = await create(shop, order);

      expect(first.ok).toBe(true);
      expect(second).toEqual(first);
      expect(await counts(shop)).toEqual({ orders: 1, groups: 1, items: 4, events: 1 });
    });
  });

  describe('an order with a chosen combo afterwards', () => {
    it('keeps its group frozen when only the order type changes', async () => {
      const orderId = await created(a, input(evening(a), [choice(comboId, [0, 1, 2, 3])]));
      const result = await withTenant<AmendOrderResult>(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: OFFER_DESK,
            idempotency_key: `combo-switch-${randomUUID()}`,
            order_type: 'takeaway',
          },
          fixedDeps(MONDAY_NOON),
        ),
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });

      const groups = await storedGroups(a, orderId);
      expect(groups).toHaveLength(2);
      expect(groups[1]).toEqual(groups[0]);
      const lines = await storedLines(a, orderId);
      expect(lines.slice(4).map((line) => line.unit_price_cents)).toEqual([...SHARES]);
      expect(lines.slice(4).map((line) => line.combo_group_no)).toEqual([1, 1, 1, 1]);
    });
  });

  describe('the preview', () => {
    it('computes cent for cent what createOrder freezes', async () => {
      const [margherita, salami, penne, cola] = evening(a);
      if (!margherita || !salami || !penne || !cola) throw new Error('test: positions missing');
      const items = [
        { ...margherita, option_ids: [extras.schinken, extras.pilze, extras.zwiebeln] },
        {
          ...salami,
          option_ids: [extras.salamiKaese],
          removed_ingredient_ids: [extras.ohneSalami],
        },
        penne,
        cola,
        { ...margherita, quantity: 2 },
      ];
      const combos = [choice(comboId, [2, 0, 3, 1])];

      const shown = await preview(a, { order_type: 'pickup', items, combos });
      const orderId = await created(a, input(items, combos));
      const lines = await storedLines(a, orderId);

      if (!shown.quote.goods.ok) throw new Error('test: goods rejected');
      expect(shown.quote.goods.lines.map((line) => line.unit_price_cents)).toEqual(
        lines.map((line) => line.unit_price_cents),
      );
      expect(shown.quote.goods.lines.map((line) => line.line_total_cents)).toEqual(
        lines.map((line) => line.line_total_cents),
      );
      expect(shown.quote.goods.lines.map((line) => line.options_snapshot)).toEqual(
        lines.map((line) => line.options_snapshot),
      );
      expect(shown.quote.goods.subtotal_cents).toBe(
        lines.reduce((sum, line) => sum + line.line_total_cents, 0),
      );
      expect(shown.verdict).toEqual({ ok: true });
      expect(shown.chosen_combos).toEqual({
        ok: true,
        groups: [
          {
            group_no: 1,
            offer_id: comboId,
            name: COMBO_NAME,
            combo_price_cents: COMBO_PRICE,
            list_price_sum_cents: LIST_SUM,
            // Obendrauf: der bezahlte Schinken der Margherita; extra Kaese der Salami gleicht der Ausgleich aus.
            pieces: SHARES.map((share, index) => ({
              item_index: index,
              list_price_cents: LIST[index],
              share_cents: share,
              on_top_cents: [150, 0, 0, 0][index],
            })),
          },
        ],
      });
    });

    it('names per piece the same on-top amount that the detail of the created order reads', async () => {
      const [margherita, salami, penne, cola] = evening(a);
      if (!margherita || !salami || !penne || !cola) throw new Error('test: positions missing');
      const items = [
        {
          ...margherita,
          option_ids: [extras.kaese, extras.zwiebeln, extras.schinken, extras.pilze],
        },
        { ...salami, option_ids: [extras.salamiKaese] },
        penne,
        cola,
      ];
      const combos = [choice(comboId, [0, 1, 2, 3])];

      const shown = await preview(a, { order_type: 'pickup', items, combos });
      const orderId = await created(a, input(items, combos));
      if (!shown.chosen_combos.ok) throw new Error('test: choice rejected');
      const read = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));
      if (!read.ok) throw new Error(`test: detail not readable (${read.reason})`);

      const previewed = shown.chosen_combos.groups.map((group) =>
        group.pieces.map((piece) => ({
          position_no: piece.item_index + 1,
          on_top_cents: piece.on_top_cents,
        })),
      );
      const stored = read.detail.combo_groups.map((group) =>
        group.positions.map((part) => ({
          position_no: part.position_no,
          on_top_cents: part.on_top_cents,
        })),
      );
      expect(previewed).toEqual(stored);
      // Margherita: dritter Belag und extra Käse; Salami: extra Käse ohne Ausgleich.
      expect(stored[0]?.map((part) => part.on_top_cents)).toEqual([270, 120, 0, 0]);
    });

    it('suggests no combo on positions already bound to a chosen one', async () => {
      const items = [...evening(a), ...evening(a)];
      const shown = await preview(a, {
        order_type: 'pickup',
        items,
        combos: [choice(comboId, [0, 1, 2, 3])],
      });
      const suggested = shown.combo_suggestions.flatMap((s) => s.item_indexes);
      expect(suggested.length).toBeGreaterThan(0);
      expect(suggested.every((index) => index >= 4)).toBe(true);
    });

    it('rejects the same way as createOrder', async () => {
      const draft: OrderQuoteDraft = {
        order_type: 'pickup',
        items: evening(a),
        combos: [choice(comboId, [0, 1, 2, 3])],
      };
      const shown = await preview(a, draft, TUESDAY_NOON);
      const rejection = {
        ok: false,
        error: 'combo_not_valid_today',
        combo_index: 0,
        item_index: null,
      } as const;
      expect(shown.verdict).toEqual({ ok: false, error: 'combo_not_valid_today' });
      expect(shown.chosen_combos).toEqual(rejection);
      expect(await create(a, input(evening(a), draft.combos ?? []), TUESDAY_NOON)).toEqual(
        rejection,
      );
    });

    it.each([
      ['the system', SYSTEM],
      ['a device', DEVICE],
      ['the website', WEBSITE],
    ])('rejects a choice of %s', async (_name, actor) => {
      const shown = await preview(
        a,
        { order_type: 'pickup', items: evening(a), combos: [choice(comboId, [0, 1, 2, 3])] },
        MONDAY_NOON,
        actor,
      );
      expect(shown.verdict).toEqual({ ok: false, error: 'combo_not_allowed' });
    });

    it('prices a choice of the voice agent like one of the staff', async () => {
      const draft: OrderQuoteDraft = {
        order_type: 'pickup',
        items: evening(a),
        combos: [choice(comboId, [0, 1, 2, 3])],
      };
      const voice = await preview(a, draft, MONDAY_NOON, VOICE);
      expect(voice.verdict).toMatchObject({ ok: true });
      expect(voice).toEqual(await preview(a, draft, MONDAY_NOON, OFFER_DESK));
    });
  });

  describe('the minimum order value', () => {
    it('counts the goods after the combo price', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl Mindestwert');
      const combo = await seedEveningCombo(shop);
      await seedDeliveryZone(migrator, shop.tenantId, {
        postalCode: '99901',
        minOrderCents: 3000,
        deliveryFeeCents: 250,
      });
      const delivery = (combos: readonly ComboChoice[]): CreateOrderInput => ({
        order_type: 'delivery',
        ...base(evening(shop), combos, OFFER_DESK),
        delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: '99901' },
      });

      expect(await create(shop, delivery([choice(combo, [0, 1, 2, 3])]))).toEqual({
        ok: false,
        error: 'below_minimum_order',
      });
      const shown = await preview(shop, {
        order_type: 'delivery',
        items: evening(shop),
        delivery_address: { postal_code: '99901' },
        combos: [choice(combo, [0, 1, 2, 3])],
      });
      expect(shown.quote.charge).toMatchObject({
        kind: 'delivery',
        minimum_order_shortfall_cents: 3000 - COMBO_PRICE,
      });
      expect((await create(shop, delivery([]))).ok).toBe(true);
    });
  });

  describe('a rejected choice writes nothing', () => {
    async function rejected(
      shop: OfferShop,
      order: CreateOrderInput,
      now = MONDAY_NOON,
    ): Promise<CreateOrderResult> {
      const before = await counts(shop);
      const result = await create(shop, order, now);
      expect(await counts(shop)).toEqual(before);
      return result;
    }

    const rejection = (error: string, comboIndex = 0, itemIndex: number | null = null) => ({
      ok: false,
      error,
      combo_index: comboIndex,
      item_index: itemIndex,
    });

    it('two-tenant: a combo of another restaurant is unknown', async () => {
      const result = await rejected(b, input(evening(b), [choice(comboId, [0, 1, 2, 3])]));
      expect(result).toEqual(rejection('combo_not_found'));
      expect(JSON.stringify(result)).not.toContain(COMBO_NAME);
    });

    it('two-tenant: the preview of another restaurant does not know the combo either', async () => {
      const shown = await preview(b, {
        order_type: 'pickup',
        items: evening(b),
        combos: [choice(comboId, [0, 1, 2, 3])],
      });
      expect(shown.chosen_combos).toEqual(rejection('combo_not_found'));
      expect(JSON.stringify(shown)).not.toContain(COMBO_NAME);
    });

    it('treats a switched-off or removed combo as unknown', async () => {
      const off = await seedEveningCombo(a, { active: false });
      const gone = await seedEveningCombo(a, { archivedAt: '2026-11-10T10:00:00.000Z' });
      for (const offerId of [off, gone]) {
        expect(await rejected(a, input(evening(a), [choice(offerId, [0, 1, 2, 3])]))).toEqual(
          rejection('combo_not_found'),
        );
      }
    });

    it('on a day the combo does not apply', async () => {
      expect(
        await rejected(a, input(evening(a), [choice(comboId, [0, 1, 2, 3])]), TUESDAY_NOON),
      ).toEqual(rejection('combo_not_valid_today'));
    });

    it('for an order type the combo is not released for', async () => {
      const order: CreateOrderInput = {
        order_type: 'takeaway',
        ...base(evening(a), [choice(comboId, [0, 1, 2, 3])], OFFER_DESK),
      };
      expect(await rejected(a, order)).toEqual(rejection('combo_wrong_order_type'));
    });

    it('for a position with more than one piece', async () => {
      const items = evening(a).map((item, index) =>
        index === 1 ? { ...item, quantity: 2 } : item,
      );
      expect(await rejected(a, input(items, [choice(comboId, [0, 1, 2, 3])]))).toEqual(
        rejection('combo_position_not_single', 0, 1),
      );
    });

    it('for a position named twice in one choice', async () => {
      expect(await rejected(a, input(evening(a), [choice(comboId, [0, 1, 2, 2])]))).toEqual(
        rejection('combo_position_conflict', 0, 2),
      );
    });

    it('for a position named in two choices', async () => {
      const items = [...evening(a), ...evening(a)];
      const order = input(items, [choice(comboId, [0, 1, 2, 3]), choice(comboId, [4, 1, 6, 7])]);
      expect(await rejected(a, order)).toEqual(rejection('combo_position_conflict', 1, 1));
    });

    it('for a position the order does not have', async () => {
      expect(await rejected(a, input(evening(a), [choice(comboId, [0, 1, 2, 7])]))).toEqual(
        rejection('combo_position_unknown', 0, 7),
      );
    });

    it('for positions that do not fill the combo', async () => {
      const items = evening(a).map((item, index) =>
        index === 2 ? { item_id: a.cola, variant_id: a.cola05, quantity: 1 } : item,
      );
      expect(await rejected(a, input(items, [choice(comboId, [0, 1, 2, 3])]))).toEqual(
        rejection('combo_mismatch'),
      );
      expect(await rejected(a, input(evening(a), [choice(comboId, [0, 1, 2])]))).toEqual(
        rejection('combo_mismatch'),
      );
    });

    it('for a combo price not below the menu prices', async () => {
      const dear = await seedEveningCombo(a, { name: 'Teure Kombi (erfunden)', priceCents: 3190 });
      expect(await rejected(a, input(evening(a), [choice(dear, [0, 1, 2, 3])]))).toEqual(
        rejection('combo_not_cheaper'),
      );
    });

    it('for menu prices that together exceed what a whole order may cost', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Wahl ueber der Grenze');
      const banquet = await seedItem(migrator, shop.tenantId, shop.pasta, {
        name: 'Festplatte (erfunden)',
      });
      const banquetVariant = await seedVariant(migrator, shop.tenantId, banquet, {
        name: 'Standard',
        priceCents: 600_000,
      });
      const combo = await seedComboOffer(migrator, shop.tenantId, {
        name: 'Doppelte Festplatte (erfunden)',
        priceCents: 1000,
      });
      const componentId = await seedComboComponent(migrator, shop.tenantId, {
        offerId: combo,
        quantity: 2,
      });
      await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId: banquet });
      const plate = { item_id: banquet, variant_id: banquetVariant, quantity: 1 };
      expect(await rejected(shop, input([plate, plate], [choice(combo, [0, 1])]))).toEqual(
        rejection('combo_over_limit'),
      );
    });

    it.each([
      ['the system', SYSTEM],
      ['a device', DEVICE],
    ])('for %s, who may not choose a combo', async (_name, actor) => {
      const order = input(evening(a), [choice(comboId, [0, 1, 2, 3])], actor);
      expect(await rejected(a, order)).toEqual(rejection('combo_not_allowed'));
    });

    // Die Website bestellt ueber ihren eigenen Kanal und darf keine Kombi waehlen (ADR 0081 Punkt 1).
    it('for the website, which may not choose a combo', async () => {
      const order: CreateOrderInput = {
        ...input(evening(a), [choice(comboId, [0, 1, 2, 3])], WEBSITE),
        channel: 'website',
      };
      expect(await rejected(a, order)).toEqual(rejection('combo_not_allowed'));
    });
  });
});
