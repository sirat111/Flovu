import { amendOrder, createOrder, previewAmendment, previewOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  Actor,
  AmendOrderResult,
  AmendOrderItem,
  ComboChoice,
  CreateOrderItem,
  CreateOrderResult,
  OrderPreviewResponse,
  OrderQuoteDraft,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { MONDAY, OFFER_DESK, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';

// Der Betreiber handelt im Betrieb eines Restaurants wie dessen Personal (ADR 0075 Punkt 3) und darf deshalb eine
// Kombi waehlen: Sie ist ein Preis der Karte, kein Rabatt (ADR 0065). Anlegen, Vorschau samt Vorschlaegen und Aendern
// rechnen fuer `operator:<uuid>` cent-genau wie fuer einen Mitarbeiter. Alles als Laufzeitrolle gegen echtes
// PostgreSQL, die Uhr hereingereicht. Erfundene Namen, Preise und IDs.

// November in Europe/Berlin ist UTC+1. 2026-11-16 ist ein Montag.
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const MONDAY_EVENING = new Date('2026-11-16T18:00:00.000Z');

const COMBO_NAME = 'Abend-Kombi (erfunden)';
const COMBO_PRICE = 2800;
// Margherita 28 cm 950, Salami 28 cm 1050, Penne 890, Cola 300; 2800 im Verhaeltnis der Kartenpreise verteilt.
const SHARES = [834, 922, 781, 263] as const;

const OPERATOR: Actor = 'operator:0b0b0b0b-0000-4000-8000-000000000302';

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
  quantity: number;
  unit_price_cents: number;
  list_price_cents: number | null;
  combo_group_no: number | null;
  options_snapshot: unknown;
  line_total_cents: number;
};

describe('the operator choosing a combo', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: OfferShop;
  let comboId: string;

  // „Abend-Kombi": montags zwei Pizzen in 28 cm, eine Penne und eine Cola fuer 28,00 EUR, zum Abholen und Liefern.
  async function seedEveningCombo(target: OfferShop): Promise<string> {
    const offerId = await seedComboOffer(migrator, target.tenantId, {
      name: COMBO_NAME,
      priceCents: COMBO_PRICE,
      weekdays: [MONDAY],
      orderTypes: ['pickup', 'delivery'],
    });
    await seedComboComponent(migrator, target.tenantId, {
      offerId,
      sortOrder: 0,
      quantity: 2,
      categoryId: target.pizza,
      sizeId: target.s28,
    });
    for (const [sortOrder, itemId] of [
      [1, target.penne],
      [2, target.cola],
    ] as const) {
      const componentId = await seedComboComponent(migrator, target.tenantId, {
        offerId,
        sortOrder,
      });
      await seedComboComponentItem(migrator, target.tenantId, { componentId, itemId });
    }
    return offerId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedOfferShop(migrator, 'Kombi-Betreiber');
    comboId = await seedEveningCombo(shop);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const evening = (): CreateOrderItem[] => [
    { item_id: shop.margherita, variant_id: shop.margherita28, quantity: 1 },
    { item_id: shop.salami, variant_id: shop.salami28, quantity: 1 },
    { item_id: shop.penne, variant_id: shop.pennePlain, quantity: 1 },
    { item_id: shop.cola, variant_id: shop.cola05, quantity: 1 },
  ];
  const cola = (): CreateOrderItem => ({
    item_id: shop.cola,
    variant_id: shop.cola05,
    quantity: 1,
  });
  const choice = (itemIndexes: readonly number[]): ComboChoice => ({
    offer_id: comboId,
    item_indexes: itemIndexes,
  });
  const carry = (positionNo: number) => ({ from_position_no: positionNo, quantity: 1 });

  function create(
    items: readonly CreateOrderItem[],
    combos: readonly ComboChoice[],
    actor: Actor,
    now = MONDAY_NOON,
  ): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor,
          idempotency_key: `combo-operator-${randomUUID()}`,
          items,
          combos,
        },
        fixedDeps(now),
      ),
    );
  }

  async function created(
    items: readonly CreateOrderItem[],
    combos: readonly ComboChoice[],
    actor: Actor,
    now = MONDAY_NOON,
  ): Promise<string> {
    const result = await create(items, combos, actor, now);
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  function amend(
    orderId: string,
    items: readonly AmendOrderItem[],
    combos: readonly ComboChoice[],
    actor: Actor,
  ): Promise<AmendOrderResult> {
    return withTenant<AmendOrderResult>(shop.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor,
          idempotency_key: `combo-operator-amend-${randomUUID()}`,
          expected_revision: 1,
          items,
          combos,
        },
        fixedDeps(MONDAY_EVENING),
      ),
    );
  }

  function preview(draft: OrderQuoteDraft, actor: Actor): Promise<OrderPreviewResponse> {
    return withTenant(shop.tenantId, (tx) => previewOrder(tx, draft, MONDAY_NOON, { actor }));
  }

  function storedGroups(orderId: string): Promise<StoredGroup[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredGroup>(
        `select revision, group_no, offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
           from order_combo_groups where order_id = $1 order by revision, group_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  function storedLines(orderId: string): Promise<StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select revision, position_no, quantity, unit_price_cents, list_price_cents, combo_group_no,
                options_snapshot, line_total_cents
           from order_items where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  describe('when an order is created', () => {
    it('freezes the same group and the same lines as for a staff member', async () => {
      const combos = [choice([0, 1, 2, 3])];
      const byOperator = await created(evening(), combos, OPERATOR);
      const byStaff = await created(evening(), combos, OFFER_DESK);

      const groups = await storedGroups(byOperator);
      expect(groups).toEqual(await storedGroups(byStaff));
      expect(groups).toMatchObject([
        { group_no: 1, offer_id: comboId, combo_price_cents: COMBO_PRICE },
      ]);
      const lines = await storedLines(byOperator);
      expect(lines).toEqual(await storedLines(byStaff));
      expect(lines.map((line) => line.unit_price_cents)).toEqual([...SHARES]);
      expect(lines.map((line) => line.combo_group_no)).toEqual([1, 1, 1, 1]);
    });
  });

  describe('in the preview', () => {
    it('suggests the operator the same combos as a staff member', async () => {
      const draft: OrderQuoteDraft = { order_type: 'pickup', items: evening() };
      const byOperator = await preview(draft, OPERATOR);
      expect(byOperator.combo_suggestions).toMatchObject([
        { offer_id: comboId, item_indexes: [0, 1, 2, 3] },
      ]);
      expect(byOperator).toEqual(await preview(draft, OFFER_DESK));
    });

    it('prices a choice of the operator like one of a staff member', async () => {
      const draft: OrderQuoteDraft = {
        order_type: 'pickup',
        items: evening(),
        combos: [choice([0, 1, 2, 3])],
      };
      const byOperator = await preview(draft, OPERATOR);
      expect(byOperator.verdict).toEqual({ ok: true });
      expect(byOperator.chosen_combos).toMatchObject({ ok: true, groups: [{ group_no: 1 }] });
      expect(byOperator).toEqual(await preview(draft, OFFER_DESK));
    });

    it('prices a new choice of the operator in an amendment like one of a staff member', async () => {
      const orderId = await created([cola()], [], OFFER_DESK);
      const amendmentBy = (actor: Actor) =>
        withTenant(shop.tenantId, (tx) =>
          previewAmendment(
            tx,
            { order_type: 'pickup', items: [cola(), ...evening()], combos: [choice([1, 2, 3, 4])] },
            {
              order_id: orderId,
              expected_revision: 1,
              carried: [{ item_index: 0, from_position_no: 1 }],
            },
            MONDAY_EVENING,
            { actor },
          ),
        );
      const byOperator = await amendmentBy(OPERATOR);
      if (!byOperator.ok) throw new Error('test: amendment preview rejected');
      expect(byOperator.preview.chosen_combos).toMatchObject({ ok: true });
      expect(byOperator).toEqual(await amendmentBy(OFFER_DESK));
    });
  });

  describe('when an order is amended', () => {
    it('binds new positions to a combo the operator chooses', async () => {
      const orderId = await created([cola()], [], OFFER_DESK, MONDAY_EVENING);
      const result = await amend(
        orderId,
        [carry(1), ...evening()],
        [choice([1, 2, 3, 4])],
        OPERATOR,
      );
      expect(result).toMatchObject({ ok: true, revision: 2 });

      const lines = (await storedLines(orderId)).filter((line) => line.revision === 2);
      expect(lines.map((line) => line.unit_price_cents)).toEqual([300, ...SHARES]);
      expect(lines.map((line) => line.combo_group_no)).toEqual([null, 1, 1, 1, 1]);
      expect((await storedGroups(orderId)).filter((group) => group.revision === 2)).toMatchObject([
        { group_no: 1, offer_id: comboId, combo_price_cents: COMBO_PRICE },
      ]);
    });
  });
});
