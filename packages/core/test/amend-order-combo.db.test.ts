import { amendOrder, createOrder, previewAmendment, readOrderDetail } from '@fluvo/core';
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
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  AmendOrderInput,
  AmendOrderItem,
  AmendOrderResult,
  ComboChoice,
  CreateOrderItem,
  CreateOrderResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AmendmentPreview } from '../src/preview-amendment.js';
import { fixedDeps } from './helpers/clock.js';
import { MONDAY, OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Aendern einer Bestellung mit Kombi (ADR 0065, Nachtrag 2026-11-19 „Aendern“; ADR 0022, Nachtrag 2026-11-13): Eine
// Gruppe geht nur als Ganzes mit, alle ihre Positionen per Verweis mit Menge 1; dann werden Gruppe und Anteile
// eingefroren in die neue Fassung kopiert, gleich was inzwischen aus der Kombi wurde. Fehlt eine Position der Gruppe
// oder aendert sich ihre Menge, wird nichts geschrieben. Aufgeloest wird, indem die Positionen neu gesendet werden; sie
// rechnen dann frisch gegen den Geschaeftstag der Bestellung. Eine neue Wahl nimmt nur neue Positionen. Vorschau und
// Speichern rechnen gleich. Alles als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht. Erfunden.

// November in Europe/Berlin ist UTC+1. 2026-11-16 ist ein Montag, 2026-11-17 ein Dienstag.
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const MONDAY_EVENING = new Date('2026-11-16T18:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');

const COMBO_NAME = 'Abend-Kombi (erfunden)';
const COMBO_PRICE = 2800;
// Margherita 950, Salami 1050, Penne 890, Cola 300; 2800 im Verhaeltnis der Kartenpreise verteilt.
const LIST_SUM = 3190;
const SHARES = [834, 922, 781, 263] as const;

// Eine Aenderung ohne die Felder, die der Test vorgibt; je Form der Eingabe (mit oder ohne Wechsel der Bestellart).
type AmendChange = AmendOrderInput extends infer Input
  ? Input extends unknown
    ? Omit<Input, 'order_id' | 'role' | 'actor' | 'idempotency_key'> & {
        readonly idempotency_key?: string;
      }
    : never
  : never;

type StoredGroup = {
  revision: number;
  group_no: number;
  offer_id: string;
  offer_name_snapshot: string;
  combo_price_cents: number;
  list_price_sum_cents: number;
};

type StoredLine = {
  revision: number;
  position_no: number;
  unit_price_cents: number;
  list_price_cents: number | null;
  offer_id: string | null;
  combo_group_no: number | null;
  line_total_cents: number;
};

describe('amending an order with a combo', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let comboA: string;
  let comboB: string;

  // Montags zwei Pizzen in 28 cm, eine Penne und eine Cola fuer 28,00 EUR, zum Abholen und Liefern.
  async function seedEveningCombo(shop: OfferShop): Promise<string> {
    const offerId = await seedComboOffer(migrator, shop.tenantId, {
      name: COMBO_NAME,
      priceCents: COMBO_PRICE,
      weekdays: [MONDAY],
      orderTypes: ['pickup', 'delivery'],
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
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Kombi-Aendern A');
    b = await seedOfferShop(migrator, 'Kombi-Aendern B');
    comboA = await seedEveningCombo(a);
    comboB = await seedEveningCombo(b);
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
  const cola = (shop: OfferShop): CreateOrderItem => ({
    item_id: shop.cola,
    variant_id: shop.cola05,
    quantity: 1,
  });
  const choice = (offerId: string, itemIndexes: readonly number[]): ComboChoice => ({
    offer_id: offerId,
    item_indexes: itemIndexes,
  });
  const carry = (positionNo: number, quantity = 1) => ({ from_position_no: positionNo, quantity });

  async function created(
    shop: OfferShop,
    items: readonly CreateOrderItem[],
    combos: readonly ComboChoice[],
    now = MONDAY_NOON,
  ): Promise<string> {
    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: OFFER_DESK,
          idempotency_key: `combo-amend-${randomUUID()}`,
          items,
          combos,
        },
        fixedDeps(now),
      ),
    );
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  function amend(
    shop: OfferShop,
    orderId: string,
    items: readonly AmendOrderItem[],
    combos: readonly ComboChoice[] = [],
    now = TUESDAY_NOON,
  ): Promise<AmendOrderResult> {
    return withTenant<AmendOrderResult>(shop.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: OFFER_DESK,
          idempotency_key: `combo-amend-op-${randomUUID()}`,
          expected_revision: 1,
          items,
          ...(combos.length === 0 ? {} : { combos }),
        },
        fixedDeps(now),
      ),
    );
  }

  // Eine Aenderung mit allen Feldern in der Hand des Tests; Bestellung, Akteur und Fassung 1 sind vorgegeben.
  function amendWith(
    shop: OfferShop,
    orderId: string,
    change: AmendChange,
    now = TUESDAY_NOON,
  ): Promise<AmendOrderResult> {
    return withTenant<AmendOrderResult>(shop.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: OFFER_DESK,
          idempotency_key: `combo-amend-op-${randomUUID()}`,
          expected_revision: 1,
          ...change,
        },
        fixedDeps(now),
      ),
    );
  }

  // Dieselbe Aenderung als Vorschau: Die Positionen der Eingabe tragen ihr Gericht, die uebernommenen den Verweis.
  function preview(
    shop: OfferShop,
    orderId: string,
    items: readonly CreateOrderItem[],
    carried: readonly { item_index: number; from_position_no: number }[],
    combos: readonly ComboChoice[] = [],
    now = TUESDAY_NOON,
  ): Promise<AmendmentPreview> {
    return withTenant(shop.tenantId, (tx) =>
      previewAmendment(
        tx,
        { order_type: 'pickup', items, combos },
        { order_id: orderId, expected_revision: 1, carried },
        now,
        { actor: OFFER_DESK },
      ),
    );
  }

  function storedGroups(shop: OfferShop, orderId: string): Promise<StoredGroup[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredGroup>(
        `select revision, group_no, offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
           from order_combo_groups where order_id = $1 order by revision, group_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  function storedLines(shop: OfferShop, orderId: string, revision: number): Promise<StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select revision, position_no, unit_price_cents, list_price_cents, offer_id, combo_group_no,
                line_total_cents
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  function revisions(shop: OfferShop, orderId: string): Promise<number> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ n: number }>(
        `select (select count(*)::int from order_revisions where order_id = $1)
              + (select count(*)::int from order_combo_groups where order_id = $1)
              + (select count(*)::int from order_items where order_id = $1) as n`,
        [orderId],
      );
      return res.rows[0]?.n ?? 0;
    });
  }

  // Per SQL je Gruppe einer Fassung: Summe der Anteile, Summe der Kartenpreise und Zahl der Zeilen.
  function groupSums(shop: OfferShop, orderId: string, revision: number) {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{
        group_no: number;
        lines: number;
        shares_match: boolean;
        list_match: boolean;
      }>(
        `select g.group_no, count(i.id)::int as lines,
                sum(i.unit_price_cents) = g.combo_price_cents as shares_match,
                sum(i.list_price_cents) = g.list_price_sum_cents as list_match
           from order_combo_groups g
           left join order_items i
             on i.tenant_id = g.tenant_id and i.order_id = g.order_id and i.revision = g.revision
            and i.combo_group_no = g.group_no
          where g.order_id = $1 and g.revision = $2
          group by g.group_no, g.combo_price_cents, g.list_price_sum_cents
          order by g.group_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  describe('a group carried as a whole', () => {
    it('is copied frozen into the new revision and renumbered', async () => {
      const orderId = await created(
        a,
        [...evening(a), ...evening(a)],
        [choice(comboA, [0, 1, 2, 3]), choice(comboA, [4, 5, 6, 7])],
      );
      // Nur die zweite Gruppe bleibt, dazu eine neue Cola.
      const result = await amend(a, orderId, [carry(5), carry(6), carry(7), carry(8), cola(a)]);
      expect(result).toMatchObject({ ok: true, revision: 2 });

      const groups = (await storedGroups(a, orderId)).filter((group) => group.revision === 2);
      expect(groups).toEqual([
        {
          revision: 2,
          group_no: 1,
          offer_id: comboA,
          offer_name_snapshot: COMBO_NAME,
          combo_price_cents: COMBO_PRICE,
          list_price_sum_cents: LIST_SUM,
        },
      ]);
      const lines = await storedLines(a, orderId, 2);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES, 300]);
      expect(lines.map((line) => line.combo_group_no)).toEqual([1, 1, 1, 1, null]);
      expect(await groupSums(a, orderId, 2)).toEqual([
        { group_no: 1, lines: 4, shares_match: true, list_match: true },
      ]);
    });

    it('is copied even after the combo was switched off and its price changed', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Aendern ausgeschaltet');
      const combo = await seedEveningCombo(shop);
      const orderId = await created(shop, evening(shop), [choice(combo, [0, 1, 2, 3])]);
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(`update offers set active = false, price_cents = 1000 where id = $1`, [
          combo,
        ]);
      });

      const result = await amend(shop, orderId, [
        carry(1),
        carry(2),
        carry(3),
        carry(4),
        cola(shop),
      ]);
      expect(result).toMatchObject({ ok: true, revision: 2 });
      const lines = await storedLines(shop, orderId, 2);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES, 300]);
      expect((await storedGroups(shop, orderId)).map((group) => group.combo_price_cents)).toEqual([
        COMBO_PRICE,
        COMBO_PRICE,
      ]);
    });
  });

  describe('a group carried only in part', () => {
    it('is rejected without writing, in the preview the same way', async () => {
      const orderId = await created(a, [...evening(a), cola(a)], [choice(comboA, [0, 1, 2, 3])]);
      const before = await revisions(a, orderId);
      const rejection = { ok: false, error: 'combo_partially_carried', item_index: 1 } as const;

      // Die Cola der Gruppe (Position 4) fehlt.
      expect(await amend(a, orderId, [carry(5), carry(1), carry(2), carry(3)])).toEqual(rejection);
      expect(await revisions(a, orderId)).toBe(before);
      const [m, s, p] = evening(a);
      if (!m || !s || !p) throw new Error('test: positions missing');
      expect(
        await preview(
          a,
          orderId,
          [cola(a), m, s, p],
          [
            { item_index: 0, from_position_no: 5 },
            { item_index: 1, from_position_no: 1 },
            { item_index: 2, from_position_no: 2 },
            { item_index: 3, from_position_no: 3 },
          ],
        ),
      ).toEqual(rejection);
    });

    it('is rejected when a position of the group changes its quantity', async () => {
      const orderId = await created(a, evening(a), [choice(comboA, [0, 1, 2, 3])]);
      const before = await revisions(a, orderId);
      const rejection = { ok: false, error: 'combo_partially_carried', item_index: 2 } as const;

      expect(await amend(a, orderId, [carry(1), carry(2), carry(3, 2), carry(4)])).toEqual(
        rejection,
      );
      expect(await revisions(a, orderId)).toBe(before);
      const items = evening(a).map((item, index) =>
        index === 2 ? { ...item, quantity: 2 } : item,
      );
      expect(
        await preview(
          a,
          orderId,
          items,
          [1, 2, 3, 4].map((positionNo, index) => ({
            item_index: index,
            from_position_no: positionNo,
          })),
        ),
      ).toEqual(rejection);
    });
  });

  it('dissolves a group sent as new positions: they are priced afresh on the business day of the order', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi-Aendern aufloesen');
    const combo = await seedEveningCombo(shop);
    const daily = await seedDailyPriceOffer(migrator, shop.tenantId, {
      name: 'Montagspizza (erfunden)',
      priceCents: 700,
      weekdays: [MONDAY],
    });
    await seedOfferItem(migrator, shop.tenantId, { offerId: daily, itemId: shop.margherita });
    const orderId = await created(shop, evening(shop), [choice(combo, [0, 1, 2, 3])]);

    // Geaendert am Dienstag; der Geschaeftstag der Bestellung ist der Montag.
    const result = await amend(shop, orderId, evening(shop));
    expect(result).toMatchObject({ ok: true, revision: 2 });
    const lines = await storedLines(shop, orderId, 2);
    expect(lines.map((line) => line.unit_price_cents)).toEqual([700, 1050, 890, 300]);
    expect(lines.map((line) => line.combo_group_no)).toEqual([null, null, null, null]);
    expect((await storedGroups(shop, orderId)).map((group) => group.revision)).toEqual([1]);
  });

  describe('a new choice', () => {
    it('binds new positions on the business day of the order', async () => {
      const orderId = await created(a, [cola(a)], [], MONDAY_EVENING);
      const result = await amend(
        a,
        orderId,
        [carry(1), ...evening(a)],
        [choice(comboA, [1, 2, 3, 4])],
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });
      const lines = await storedLines(a, orderId, 2);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([300, ...SHARES]);
      expect(lines.map((line) => line.combo_group_no)).toEqual([null, 1, 1, 1, 1]);
      expect(await groupSums(a, orderId, 2)).toEqual([
        { group_no: 1, lines: 4, shares_match: true, list_match: true },
      ]);
    });

    it('never takes a carried position', async () => {
      const orderId = await created(a, evening(a), []);
      const before = await revisions(a, orderId);
      const result = await amend(
        a,
        orderId,
        [carry(1), carry(2), carry(3), carry(4)],
        [choice(comboA, [0, 1, 2, 3])],
      );
      expect(result).toEqual({
        ok: false,
        error: 'combo_position_carried',
        combo_index: 0,
        item_index: 0,
      });
      expect(await revisions(a, orderId)).toBe(before);
    });

    it('two-tenant: never takes the combo of another restaurant', async () => {
      const orderId = await created(b, [cola(b)], []);
      const result = await amend(
        b,
        orderId,
        [carry(1), ...evening(b)],
        [choice(comboA, [1, 2, 3, 4])],
      );
      expect(result).toEqual({
        ok: false,
        error: 'combo_not_found',
        combo_index: 0,
        item_index: null,
      });
    });

    it('two-tenant: never reaches the order of another restaurant', async () => {
      const orderId = await created(a, evening(a), [choice(comboA, [0, 1, 2, 3])]);
      const result = await amend(
        b,
        orderId,
        [carry(1), carry(2), carry(3), carry(4)],
        [choice(comboB, [0, 1, 2, 3])],
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
    });
  });

  it('shows in the preview cent for cent what amendOrder saves, carried and new groups alike', async () => {
    const orderId = await created(a, evening(a), [choice(comboA, [0, 1, 2, 3])]);
    const items = [...evening(a), ...evening(a)];
    const carried = [1, 2, 3, 4].map((positionNo, index) => ({
      item_index: index,
      from_position_no: positionNo,
    }));
    const combos = [choice(comboA, [4, 5, 6, 7])];

    const shown = await preview(a, orderId, items, carried, combos);
    const result = await amend(
      a,
      orderId,
      [carry(1), carry(2), carry(3), carry(4), ...evening(a)],
      combos,
    );
    expect(result).toMatchObject({ ok: true, revision: 2 });
    const lines = await storedLines(a, orderId, 2);

    if (!shown.ok || !shown.preview.quote.goods.ok) throw new Error('test: preview rejected');
    const goods = shown.preview.quote.goods;
    expect(goods.lines.map((line) => line.unit_price_cents)).toEqual(
      lines.map((line) => line.unit_price_cents),
    );
    expect(goods.subtotal_cents).toBe(lines.reduce((sum, line) => sum + line.line_total_cents, 0));
    expect(lines.map((line) => line.combo_group_no)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(shown.preview.chosen_combos).toMatchObject({
      ok: true,
      groups: [
        { group_no: 1, offer_id: comboA, combo_price_cents: COMBO_PRICE },
        { group_no: 2, offer_id: comboA, combo_price_cents: COMBO_PRICE },
      ],
    });
    expect(await groupSums(a, orderId, 2)).toEqual([
      { group_no: 1, lines: 4, shares_match: true, list_match: true },
      { group_no: 2, lines: 4, shares_match: true, list_match: true },
    ]);
  });

  describe('with toppings, extras and a credit on the bound positions', () => {
    let shop: OfferShop;
    let combo: string;
    let toppings: { schinken: string; pilze: string; zwiebeln: string; kaese: string };
    let ohneSalami: string;

    // Je Pizza zwei Belaege inklusive aus Schinken, Pilze, Zwiebeln; extra Kaese ist kein Belag der Kombi. Die Salami
    // hat extra Kaese und die Zutat Salami mit 2,00 Ausgleich.
    beforeAll(async () => {
      shop = await seedOfferShop(migrator, 'Kombi-Aendern Belaege');
      combo = await seedComboOffer(migrator, shop.tenantId, {
        name: COMBO_NAME,
        priceCents: COMBO_PRICE,
        weekdays: [MONDAY],
        orderTypes: ['pickup', 'delivery'],
      });
      const pizzas = await seedComboComponent(migrator, shop.tenantId, {
        offerId: combo,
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
        const componentId = await seedComboComponent(migrator, shop.tenantId, {
          offerId: combo,
          sortOrder,
        });
        await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId });
      }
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
      toppings = {
        schinken: await option(shop.margherita, shop.margherita28, 'Schinken', 0, 150),
        pilze: await option(shop.margherita, shop.margherita28, 'Pilze', 1, 100),
        zwiebeln: await option(shop.margherita, shop.margherita28, 'Zwiebeln', 2, 80),
        kaese: await option(shop.salami, shop.salami28, 'extra Käse', 0, 120),
      };
      ohneSalami = await seedIngredient(migrator, shop.tenantId, shop.salami, {
        name: 'Salami',
        creditCents: 200,
      });
    });

    const dressed = (): CreateOrderItem[] => {
      const [m, s, p, c] = evening(shop);
      if (!m || !s || !p || !c) throw new Error('test: positions missing');
      return [
        { ...m, option_ids: [toppings.schinken, toppings.pilze, toppings.zwiebeln] },
        { ...s, option_ids: [toppings.kaese], removed_ingredient_ids: [ohneSalami] },
        p,
        c,
      ];
    };

    type FullLine = Record<string, unknown>;
    function fullLines(orderId: string, revision: number): Promise<FullLine[]> {
      return runAsTenant(reader, shop.tenantId, async () => {
        const res = await reader.query<FullLine>(
          `select position_no, item_name_snapshot, item_number_snapshot, variant_name_snapshot, quantity,
                  unit_price_cents, tax_rate, tax_cents, choices_snapshot, options_snapshot, removals_snapshot,
                  credit_cents, line_total_cents, offer_id, offer_name_snapshot, offer_kind, list_price_cents
             from order_items where order_id = $1 and revision = $2 order by position_no`,
          [orderId, revision],
        );
        return res.rows;
      });
    }

    it('carries the bound lines word for word', async () => {
      const orderId = await created(shop, dressed(), [choice(combo, [0, 1, 2, 3])]);
      const result = await amend(shop, orderId, [carry(1), carry(2), carry(3), carry(4)]);
      expect(result).toMatchObject({ ok: true, revision: 2 });

      const before = await fullLines(orderId, 1);
      expect(before[0]?.options_snapshot).toContainEqual({
        name: 'Pilze',
        surcharge_cents: 0,
        included: true,
      });
      expect(await fullLines(orderId, 2)).toEqual(before);
    });

    it('shows in the preview the same line totals, taxes and extras that amendOrder saves', async () => {
      const orderId = await created(shop, dressed(), [choice(combo, [0, 1, 2, 3])]);
      const items = [...dressed(), ...dressed()];
      const carried = [1, 2, 3, 4].map((positionNo, index) => ({
        item_index: index,
        from_position_no: positionNo,
      }));
      const combos = [choice(combo, [4, 5, 6, 7])];

      const shown = await preview(shop, orderId, items, carried, combos);
      const result = await amend(
        shop,
        orderId,
        [carry(1), carry(2), carry(3), carry(4), ...dressed()],
        combos,
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });
      if (!shown.ok || !shown.preview.quote.goods.ok) throw new Error('test: preview rejected');
      const stored = await fullLines(orderId, 2);
      const pick = (line: Record<string, unknown>) => ({
        unit_price_cents: line['unit_price_cents'],
        line_total_cents: line['line_total_cents'],
        tax_cents: line['tax_cents'],
        options_snapshot: line['options_snapshot'],
        credit_cents: line['credit_cents'],
      });
      expect(shown.preview.quote.goods.lines.map(pick)).toEqual(stored.map(pick));
    });

    it('names in the preview, for the carried and the new group, the on-top amount per piece that the detail reads', async () => {
      const orderId = await created(shop, dressed(), [choice(combo, [0, 1, 2, 3])]);
      const carried = [1, 2, 3, 4].map((positionNo, index) => ({
        item_index: index,
        from_position_no: positionNo,
      }));
      const combos = [choice(combo, [4, 5, 6, 7])];

      const shown = await preview(shop, orderId, [...dressed(), ...dressed()], carried, combos);
      const result = await amend(
        shop,
        orderId,
        [carry(1), carry(2), carry(3), carry(4), ...dressed()],
        combos,
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });
      if (!shown.ok || !shown.preview.chosen_combos.ok) throw new Error('test: preview rejected');
      const read = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
      if (!read.ok) throw new Error(`test: detail not readable (${read.reason})`);

      const previewed = shown.preview.chosen_combos.groups.map((group) =>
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
      expect(stored).toHaveLength(2);
      // Bezahlter Belag und Extra stehen obendrauf; ohne sie prüfte der Vergleich nur Nullen.
      expect(stored.flat().some((part) => part.on_top_cents > 0)).toBe(true);
    });
  });

  describe('more about carrying and choosing', () => {
    it('rejects a new choice for an order type the combo is not released for', async () => {
      const orderId = await created(a, [cola(a)], []);
      const before = await revisions(a, orderId);
      const result = await amendWith(a, orderId, {
        order_type: 'takeaway',
        items: [carry(1), ...evening(a)],
        combos: [choice(comboA, [1, 2, 3, 4])],
      });
      expect(result).toEqual({
        ok: false,
        error: 'combo_wrong_order_type',
        combo_index: 0,
        item_index: null,
      });
      expect(await revisions(a, orderId)).toBe(before);
    });

    it('carries a group with its frozen name after the combo was renamed and removed', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Aendern umbenannt');
      const combo = await seedEveningCombo(shop);
      const orderId = await created(shop, evening(shop), [choice(combo, [0, 1, 2, 3])]);
      await runAsTenant(migrator, shop.tenantId, async () => {
        await migrator.query(
          `update offers set name = 'Neuer Name (erfunden)', archived_at = now() where id = $1`,
          [combo],
        );
      });
      const result = await amend(shop, orderId, [carry(1), carry(2), carry(3), carry(4)]);
      expect(result).toMatchObject({ ok: true, revision: 2 });
      expect((await storedGroups(shop, orderId)).map((g) => g.offer_name_snapshot)).toEqual([
        COMBO_NAME,
        COMBO_NAME,
      ]);
    });

    it('writes one revision and one set of groups when the same change arrives twice', async () => {
      const orderId = await created(a, [cola(a)], []);
      const change = {
        idempotency_key: `combo-amend-twice-${randomUUID()}`,
        items: [carry(1), ...evening(a)],
        combos: [choice(comboA, [1, 2, 3, 4])],
      };
      const first = await amendWith(a, orderId, change);
      const second = await amendWith(a, orderId, change);
      expect(first).toMatchObject({ ok: true, revision: 2, changed: true });
      expect(second).toMatchObject({ ok: true, revision: 2, changed: false });
      expect((await storedGroups(a, orderId)).map((g) => [g.revision, g.group_no])).toEqual([
        [2, 1],
      ]);
    });

    it('closes the gap of a dissolved group: carried groups first, then the new one', async () => {
      const orderId = await created(
        a,
        [...evening(a), ...evening(a), ...evening(a)],
        [
          choice(comboA, [0, 1, 2, 3]),
          choice(comboA, [4, 5, 6, 7]),
          choice(comboA, [8, 9, 10, 11]),
        ],
      );
      // Gruppe 1 und 3 gehen mit, Gruppe 2 kommt als neue Positionen und wird neu gewaehlt.
      const result = await amend(
        a,
        orderId,
        [
          carry(1),
          carry(2),
          carry(3),
          carry(4),
          ...evening(a),
          carry(9),
          carry(10),
          carry(11),
          carry(12),
        ],
        [choice(comboA, [4, 5, 6, 7])],
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });
      const lines = await storedLines(a, orderId, 2);
      expect(lines.map((line) => line.combo_group_no)).toEqual([
        1, 1, 1, 1, 3, 3, 3, 3, 2, 2, 2, 2,
      ]);
      expect(
        (await storedGroups(a, orderId)).filter((g) => g.revision === 2).map((g) => g.group_no),
      ).toEqual([1, 2, 3]);
      expect(await groupSums(a, orderId, 2)).toEqual([
        { group_no: 1, lines: 4, shares_match: true, list_match: true },
        { group_no: 2, lines: 4, shares_match: true, list_match: true },
        { group_no: 3, lines: 4, shares_match: true, list_match: true },
      ]);
    });

    it('drops a set total and warns below the minimum order value after the combo price', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Aendern Lieferung');
      const combo = await seedEveningCombo(shop);
      await seedDeliveryZone(migrator, shop.tenantId, {
        postalCode: '99901',
        minOrderCents: 3000,
        deliveryFeeCents: 250,
      });
      const address = { street: 'Erfundene Gasse', house_number: '1', postal_code: '99901' };
      const createdOrder = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'delivery',
            channel: 'manual',
            actor: OFFER_DESK,
            idempotency_key: `combo-amend-delivery-${randomUUID()}`,
            items: evening(shop),
            combos: [choice(combo, [0, 1, 2, 3])],
            delivery_address: address,
            waive_minimum_order: true,
            manual_total_cents: 2500,
          },
          fixedDeps(MONDAY_NOON),
        ),
      );
      if (!createdOrder.ok) throw new Error('test: order not created');
      const orderId = createdOrder.order_id;

      const result = await amend(shop, orderId, [carry(1), carry(2), carry(3), carry(4)]);
      expect(result).toMatchObject({ ok: true, revision: 2, warnings: ['below_minimum_order'] });
      const head = await runAsTenant(reader, shop.tenantId, async () => {
        const res = await reader.query<{ manual_total_cents: number | null; total_cents: number }>(
          `select manual_total_cents, total_cents from orders where id = $1`,
          [orderId],
        );
        return res.rows[0];
      });
      expect(head).toEqual({ manual_total_cents: null, total_cents: COMBO_PRICE + 250 });
    });

    it('rejects an address outside the delivery area before a broken choice, saving and previewing alike', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi-Aendern Reihenfolge');
      const combo = await seedEveningCombo(shop);
      await seedDeliveryZone(migrator, shop.tenantId, { postalCode: '99901' });
      const orderId = await created(shop, [cola(shop)], []);
      // Die Wahl nennt nur drei Positionen und passt nicht; die PLZ liegt in keiner Zone.
      const combos = [choice(combo, [1, 2, 3])];

      const saved = await amendWith(shop, orderId, {
        order_type: 'delivery',
        delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: '99999' },
        items: [carry(1), ...evening(shop)],
        combos,
      });
      expect(saved).toEqual({ ok: false, error: 'outside_delivery_area' });

      const shown = await withTenant(shop.tenantId, (tx) =>
        previewAmendment(
          tx,
          {
            order_type: 'delivery',
            delivery_address: { postal_code: '99999' },
            items: [cola(shop), ...evening(shop)],
            combos,
          },
          {
            order_id: orderId,
            expected_revision: 1,
            carried: [{ item_index: 0, from_position_no: 1 }],
          },
          TUESDAY_NOON,
          { actor: OFFER_DESK },
        ),
      );
      if (!shown.ok) throw new Error('test: preview rejected');
      expect(shown.preview.verdict).toEqual({ ok: false, error: 'outside_delivery_area' });
    });
  });
});
