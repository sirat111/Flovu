import { createOrder, previewAmendment, previewOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedOfferHoliday,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  Actor,
  CreateOrderItem,
  CreateOrderResult,
  OrderPreviewResponse,
  OrderQuoteDraft,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { MONDAY, OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Kombi-Vorschlaege in der Vorschau (ADR 0065 Punkt 6, Nachtrag 2026-11-19): Die Vorschau nennt passende Kombis, aber
// nur dem Personal; KI, System und Geraete bekommen eine leere Liste, ohne dass der Kern einen Kanal kennt. Ein
// Vorschlag aendert keinen Preis. Er gilt am Geschaeftstag der Bestellung (auch nach Mitternacht und bei einer
// Vorbestellung), an eingetragenen Feiertagen und nur fuer freigegebene Bestellarten; beim Aendern nur auf neuen
// Positionen und am Geschaeftstag der Bestellung. Ein anderes Restaurant sieht die Kombi nie. Alles als Laufzeitrolle
// gegen echtes PostgreSQL, die Uhr hereingereicht. Erfundene Namen und Preise.

// November in Europe/Berlin ist UTC+1. 2026-11-15 ist ein Sonntag, 2026-11-16 ein Montag, 2026-11-17 ein Dienstag,
// 2026-11-18 und 2026-11-25 sind Mittwoche.
const SUNDAY_NOON = new Date('2026-11-15T11:00:00.000Z');
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_0030 = new Date('2026-11-16T23:30:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const HOLIDAY_NOON = new Date('2026-11-18T11:00:00.000Z');
const ORDINARY_WEDNESDAY_NOON = new Date('2026-11-25T11:00:00.000Z');

const COMBO_NAME = 'Abend-Kombi (erfunden)';
const COMBO_PRICE = 2800;
// Margherita 28 cm 950, Salami 28 cm 1050, Penne 890, Cola 300.
const REGULAR = 950 + 1050 + 890 + 300;

const VOICE: Actor = 'voice';
const SYSTEM: Actor = 'system';
const DEVICE: Actor = 'device:0d0d0d0d-0000-4000-8000-000000000182';

describe('combo suggestions in the order preview', () => {
  let migrator: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboId: string;

  // „Abend-Kombi": montags zwei Pizzen in 28 cm, eine Penne und eine Cola fuer 28,00 EUR, zum Abholen und Liefern.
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
    await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 0,
      quantity: 2,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    for (const [sortOrder, itemId] of [
      [1, shop.penne],
      [2, shop.cola],
    ] as const) {
      const componentId = await seedComboComponent(migrator, shop.tenantId, { offerId, sortOrder });
      await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId });
    }
    return offerId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferShop(migrator, 'Kombi-Vorschlag A');
    b = await seedOfferShop(migrator, 'Kombi-Vorschlag B');
    comboId = await seedEveningCombo(a);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const evening = (shop: OfferShop): CreateOrderItem[] => [
    { item_id: shop.margherita, variant_id: shop.margherita28, quantity: 1 },
    { item_id: shop.salami, variant_id: shop.salami28, quantity: 1 },
    { item_id: shop.penne, variant_id: shop.pennePlain, quantity: 1 },
    { item_id: shop.cola, variant_id: shop.cola05, quantity: 1 },
  ];

  const pickup = (shop: OfferShop): OrderQuoteDraft => ({
    order_type: 'pickup',
    items: evening(shop),
  });

  function preview(
    shop: OfferShop,
    draft: OrderQuoteDraft,
    now: Date,
    actor?: Actor,
  ): Promise<OrderPreviewResponse> {
    return withTenant(shop.tenantId, (tx) =>
      previewOrder(tx, draft, now, actor === undefined ? {} : { actor }),
    );
  }

  const suggestion = (itemIndexes: readonly number[], needsSplit = false) => ({
    offer_id: comboId,
    name: COMBO_NAME,
    item_indexes: itemIndexes,
    needs_split: needsSplit,
    combo_total_cents: COMBO_PRICE,
    regular_total_cents: REGULAR,
    saving_cents: REGULAR - COMBO_PRICE,
  });

  describe('for the staff', () => {
    it('suggests a matching combo and leaves the price of the order as it is', async () => {
      const result = await preview(a, pickup(a), MONDAY_NOON, OFFER_DESK);

      expect(result.combo_suggestions).toEqual([suggestion([0, 1, 2, 3])]);
      expect(result.quote).toMatchObject({
        goods: { ok: true, subtotal_cents: REGULAR },
        charge: { kind: 'collect', computed_total_cents: REGULAR },
      });
      // Dieselbe Rechnung wie ohne Vorschlag: der Vorschlag ist keine Wahl.
      const withoutSuggestion = await preview(a, pickup(a), MONDAY_NOON, VOICE);
      expect(result.quote).toEqual(withoutSuggestion.quote);
      expect(result.verdict).toEqual(withoutSuggestion.verdict);
    });

    it('marks a position with several pieces for splitting', async () => {
      const [margherita, , penne, cola] = evening(a);
      if (margherita === undefined || penne === undefined || cola === undefined) {
        throw new Error('test: positions missing');
      }
      const result = await preview(
        a,
        { order_type: 'pickup', items: [{ ...margherita, quantity: 2 }, penne, cola] },
        MONDAY_NOON,
        OFFER_DESK,
      );
      expect(result.combo_suggestions).toEqual([
        {
          ...suggestion([0, 0, 1, 2], true),
          regular_total_cents: 2 * 950 + 890 + 300,
          saving_cents: 2 * 950 + 890 + 300 - COMBO_PRICE,
        },
      ]);
    });

    it('counts 00:30 after a Monday evening as Monday', async () => {
      const result = await preview(a, pickup(a), TUESDAY_0030, OFFER_DESK);
      expect(result.combo_suggestions).toEqual([suggestion([0, 1, 2, 3])]);
    });

    it('counts a pre-order by the business day of its requested time', async () => {
      const result = await preview(
        a,
        { ...pickup(a), requested_time: { date: '2026-11-16', time: '12:00' } },
        SUNDAY_NOON,
        OFFER_DESK,
      );
      expect(result.combo_suggestions).toEqual([suggestion([0, 1, 2, 3])]);
    });

    it('suggests nothing on a day the combo does not apply', async () => {
      expect((await preview(a, pickup(a), TUESDAY_NOON, OFFER_DESK)).combo_suggestions).toEqual([]);
    });

    it('suggests nothing for an order type the combo is not released for', async () => {
      const takeaway: OrderQuoteDraft = { order_type: 'takeaway', items: evening(a) };
      expect((await preview(a, takeaway, MONDAY_NOON, OFFER_DESK)).combo_suggestions).toEqual([]);
    });

    it('suggests a holiday combo on an entered holiday only', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Vorschlag Feiertag');
      const holidayCombo = await seedEveningCombo(shop, { weekdays: [], holidays: true });
      await seedOfferHoliday(migrator, shop.tenantId, { date: '2026-11-18' });

      const onHoliday = await preview(shop, pickup(shop), HOLIDAY_NOON, OFFER_DESK);
      expect(onHoliday.combo_suggestions).toMatchObject([
        { offer_id: holidayCombo, item_indexes: [0, 1, 2, 3] },
      ]);
      const ordinary = await preview(shop, pickup(shop), ORDINARY_WEDNESDAY_NOON, OFFER_DESK);
      expect(ordinary.combo_suggestions).toEqual([]);
    });
  });

  describe('for anyone else', () => {
    it('suggests the same to the voice agent, who may choose a combo', async () => {
      const voice = await preview(a, pickup(a), MONDAY_NOON, VOICE);
      expect(voice.combo_suggestions).not.toEqual([]);
      expect(voice).toEqual(await preview(a, pickup(a), MONDAY_NOON, OFFER_DESK));
    });

    it.each([
      ['the system', SYSTEM],
      ['a device', DEVICE],
    ])('suggests nothing to %s, with the same quote', async (_name, actor) => {
      const result = await preview(a, pickup(a), MONDAY_NOON, actor);
      expect(result.combo_suggestions).toEqual([]);
      expect(result.quote).toEqual((await preview(a, pickup(a), MONDAY_NOON, OFFER_DESK)).quote);
    });

    it('suggests nothing without a known actor', async () => {
      expect((await preview(a, pickup(a), MONDAY_NOON)).combo_suggestions).toEqual([]);
    });
  });

  it('two-tenant: the same positions at restaurant B, which has no combo, get no suggestion', async () => {
    const result = await preview(b, pickup(b), MONDAY_NOON, OFFER_DESK);
    expect(result.combo_suggestions).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(comboId);
    expect(JSON.stringify(result)).not.toContain(COMBO_NAME);
  });

  describe('two-tenant: two restaurants with look-alike combos', () => {
    const HOLIDAY_COMBO = 'Feiertags-Kombi (erfunden)';
    let left: OfferShop;
    let right: OfferShop;
    let leftCombo: string;
    let rightCombo: string;
    let leftHoliday: string;

    // Beide Restaurants haben dieselbe Abend-Kombi (Name, Preis, Wochentag) und dieselbe Feiertags-Kombi; den Feiertag
    // hat nur das linke eingetragen.
    beforeAll(async () => {
      left = await seedOfferShop(migrator, 'Kombi-Zwilling links');
      right = await seedOfferShop(migrator, 'Kombi-Zwilling rechts');
      leftCombo = await seedEveningCombo(left);
      rightCombo = await seedEveningCombo(right);
      leftHoliday = await seedEveningCombo(left, {
        name: HOLIDAY_COMBO,
        weekdays: [],
        holidays: true,
      });
      await seedEveningCombo(right, { name: HOLIDAY_COMBO, weekdays: [], holidays: true });
      await seedOfferHoliday(migrator, left.tenantId, { date: '2026-11-18' });
    });

    it('suggests each restaurant only its own combo', async () => {
      const ofLeft = await preview(left, pickup(left), MONDAY_NOON, OFFER_DESK);
      const ofRight = await preview(right, pickup(right), MONDAY_NOON, OFFER_DESK);
      expect(ofLeft.combo_suggestions.map((s) => s.offer_id)).toEqual([leftCombo]);
      expect(ofRight.combo_suggestions.map((s) => s.offer_id)).toEqual([rightCombo]);
      expect(JSON.stringify(ofLeft)).not.toContain(rightCombo);
      expect(JSON.stringify(ofRight)).not.toContain(leftCombo);
    });

    it('counts a holiday only where it is entered', async () => {
      const ofLeft = await preview(left, pickup(left), HOLIDAY_NOON, OFFER_DESK);
      const ofRight = await preview(right, pickup(right), HOLIDAY_NOON, OFFER_DESK);
      expect(ofLeft.combo_suggestions.map((s) => s.offer_id)).toEqual([leftHoliday]);
      expect(ofRight.combo_suggestions).toEqual([]);
    });

    it('never suggests on the dishes of the other restaurant', async () => {
      const foreign = await preview(right, pickup(left), MONDAY_NOON, OFFER_DESK);
      expect(foreign.quote.goods).toMatchObject({ ok: false, error: 'not_found', item_index: 0 });
      expect(foreign.combo_suggestions).toEqual([]);
      expect(JSON.stringify(foreign)).not.toContain(leftCombo);
    });
  });

  describe('when an order is amended', () => {
    async function createdOn(shop: OfferShop, items: CreateOrderItem[], now: Date) {
      const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: OFFER_DESK,
            idempotency_key: `combo-preview-${randomUUID()}`,
            items,
          },
          fixedDeps(now),
        ),
      );
      if (!result.ok) throw new Error(`test: order not created (${result.error})`);
      return result.order_id;
    }

    async function amendPreview(
      orderId: string,
      items: CreateOrderItem[],
      carried: readonly { item_index: number; from_position_no: number }[],
      now: Date,
      actor: Actor = OFFER_DESK,
      shop: OfferShop = a,
    ): Promise<OrderPreviewResponse> {
      const result = await withTenant(shop.tenantId, (tx) =>
        previewAmendment(
          tx,
          { order_type: 'pickup', items },
          { order_id: orderId, expected_revision: 1, carried },
          now,
          { actor },
        ),
      );
      if (!result.ok) throw new Error(`test: preview rejected (${result.error})`);
      return result.preview;
    }

    describe('with a holiday combo', () => {
      let shop: OfferShop;
      let holidayCombo: string;

      // Nur die Feiertags-Kombi; eingetragen ist der Mittwoch 2026-11-18, nicht der 2026-11-25.
      beforeAll(async () => {
        shop = await seedOfferShop(migrator, 'Kombi-Vorschlag Feiertag Aendern');
        holidayCombo = await seedEveningCombo(shop, { weekdays: [], holidays: true });
        await seedOfferHoliday(migrator, shop.tenantId, { date: '2026-11-18' });
      });

      const carriedTwo = [
        { item_index: 0, from_position_no: 1 },
        { item_index: 1, from_position_no: 2 },
      ];

      it('suggests it on an order of the holiday, changed a week later', async () => {
        const [margherita, salami] = evening(shop);
        if (!margherita || !salami) throw new Error('test: positions missing');
        const orderId = await createdOn(shop, [margherita, salami], HOLIDAY_NOON);
        const result = await amendPreview(
          orderId,
          [margherita, salami, ...evening(shop)],
          carriedTwo,
          ORDINARY_WEDNESDAY_NOON,
          OFFER_DESK,
          shop,
        );
        expect(result.combo_suggestions).toMatchObject([
          { offer_id: holidayCombo, item_indexes: [2, 3, 4, 5] },
        ]);
      });

      it('does not suggest it on an ordinary order changed on the holiday', async () => {
        const [margherita, salami] = evening(shop);
        if (!margherita || !salami) throw new Error('test: positions missing');
        const orderId = await createdOn(shop, [margherita, salami], TUESDAY_NOON);
        const result = await amendPreview(
          orderId,
          [margherita, salami, ...evening(shop)],
          carriedTwo,
          HOLIDAY_NOON,
          OFFER_DESK,
          shop,
        );
        expect(result.combo_suggestions).toEqual([]);
      });
    });

    it('suggests only on new positions, never on carried ones', async () => {
      const [margherita, salami, penne, cola] = evening(a);
      if (!margherita || !salami || !penne || !cola) throw new Error('test: positions missing');
      const orderId = await createdOn(a, [margherita, salami], MONDAY_NOON);
      const carried = [
        { item_index: 0, from_position_no: 1 },
        { item_index: 1, from_position_no: 2 },
      ];

      const onCarried = await amendPreview(
        orderId,
        [margherita, salami, penne, cola],
        carried,
        MONDAY_NOON,
      );
      expect(onCarried.combo_suggestions).toEqual([]);

      const onNew = await amendPreview(
        orderId,
        [margherita, salami, ...evening(a)],
        carried,
        MONDAY_NOON,
      );
      expect(onNew.combo_suggestions).toEqual([suggestion([2, 3, 4, 5])]);
    });

    it('counts the business day of the order, not the day of the change', async () => {
      const orderId = await createdOn(a, evening(a), MONDAY_NOON);
      const result = await amendPreview(orderId, evening(a), [], TUESDAY_NOON);
      expect(result.combo_suggestions).toEqual([suggestion([0, 1, 2, 3])]);
      const system = await amendPreview(orderId, evening(a), [], TUESDAY_NOON, SYSTEM);
      expect(system.combo_suggestions).toEqual([]);
    });
  });
});
