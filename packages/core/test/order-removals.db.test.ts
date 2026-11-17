import {
  amendOrder,
  createOrder,
  quoteOrder,
  readOrderDetail,
  readOrderHistory,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderItem, CreateOrderResult, OrderDetail } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// „Ohne“ im Kern gegen echtes PostgreSQL (ADR 0049): `quoteOrder`, `createOrder` und `amendOrder` rechnen
// mit denselben Bausteinen. Der Betrag kommt nur vom Server, die Eingabe nennt nur Zutaten. Eine fremde,
// archivierte oder gerichtsfremde Zutat ist `not_found`. Uhr und IDs hereingereicht, erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000075';
const ARCHIVED = '2026-10-01T00:00:00.000Z';
const CHAMPIGNONS = 'Champignons (erfunden)';
const SAUCE = 'Tomatensoße (erfunden)';
const ONION = 'Zwiebeln (erfunden)';
const NAME_PRIVATE = 'Testkunde Ohne (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly otherItemId: string;
  readonly otherVariantId: string;
  readonly small: string;
  readonly large: string;
  readonly onion: string;
  readonly cheese: string;
  readonly mushrooms: string;
  readonly sauce: string;
  readonly archivedIngredient: string;
  readonly unnamedIngredient: string;
  readonly otherItemIngredient: string;
}

async function seedFixture(migrator: DbClient, label: string): Promise<Fixture> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const categoryId = await seedCategory(migrator, t, menuId);
  const itemId = await seedItem(migrator, t, categoryId, {
    name: 'Pizza Funghi (erfunden)',
    taxRate: 'reduced',
  });
  const small = await seedVariant(migrator, t, itemId, { name: 'klein', priceCents: 850 });
  const large = await seedVariant(migrator, t, itemId, { name: 'groß', priceCents: 1150 });
  const onion = await seedOption(migrator, t, itemId, { name: ONION, sortOrder: 0 });
  const cheese = await seedOption(migrator, t, itemId, {
    name: 'Extra Käse (erfunden)',
    sortOrder: 1,
  });
  for (const [optionId, variantId, surchargeCents] of [
    [onion, small, 50],
    [onion, large, 80],
    [cheese, small, 100],
    [cheese, large, 150],
  ] as const) {
    await seedOptionVariantPrice(migrator, t, { itemId, optionId, variantId, surchargeCents });
  }
  const mushrooms = await seedIngredient(migrator, t, itemId, {
    name: CHAMPIGNONS,
    creditCents: 50,
    sortOrder: 1,
  });
  const sauce = await seedIngredient(migrator, t, itemId, {
    name: SAUCE,
    creditCents: 0,
    sortOrder: 0,
  });
  const archivedIngredient = await seedIngredient(migrator, t, itemId, {
    name: 'Mais (erfunden)',
    creditCents: 50,
    archivedAt: ARCHIVED,
  });
  const unnamedIngredient = await seedIngredient(migrator, t, itemId, {
    name: '',
    creditCents: 50,
  });
  const otherItemId = await seedItem(migrator, t, categoryId, { name: 'Pizza Salami (erfunden)' });
  const otherVariantId = await seedVariant(migrator, t, otherItemId, {
    name: 'klein',
    priceCents: 900,
  });
  const otherItemIngredient = await seedIngredient(migrator, t, otherItemId, {
    name: 'Salami (erfunden)',
    creditCents: 50,
  });
  return {
    tenantId: t,
    itemId,
    otherItemId,
    otherVariantId,
    small,
    large,
    onion,
    cheese,
    mushrooms,
    sauce,
    archivedIngredient,
    unnamedIngredient,
    otherItemIngredient,
  };
}

interface LineRow {
  readonly revision: number;
  readonly position_no: number;
  readonly unit_price_cents: number;
  readonly line_total_cents: number;
  readonly options_snapshot: unknown;
  readonly removals_snapshot: unknown;
  readonly credit_cents: number;
}

describe('removals in the order commands', () => {
  let migrator: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedFixture(migrator, 'A');
    b = await seedFixture(migrator, 'B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function create(
    fixture: Fixture,
    items: readonly CreateOrderItem[],
    extra: { readonly key?: string; readonly manual_total_cents?: number } = {},
  ): Promise<CreateOrderResult> {
    const { key, ...rest } = extra;
    return withTenant<CreateOrderResult>(fixture.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: key ?? `removals-${randomUUID()}`,
          contact_name: NAME_PRIVATE,
          items,
          ...rest,
        },
        deps,
      ),
    );
  }

  async function created(fixture: Fixture, items: readonly CreateOrderItem[]): Promise<string> {
    const result = await create(fixture, items);
    if (!result.ok) throw new Error(`createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function linesOf(tenantId: string, orderId: string): Promise<readonly LineRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<LineRow>(
        `select revision, position_no, unit_price_cents, line_total_cents, options_snapshot,
                removals_snapshot, credit_cents
           from order_items where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function headOf(tenantId: string, orderId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ subtotal_cents: number; total_cents: number }>(
        'select subtotal_cents, total_cents from orders where id = $1',
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function orderCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>('select count(*)::text as n from orders');
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function detailOf(tenantId: string, orderId: string): Promise<OrderDetail> {
    const result = await withTenant(tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!result.ok) throw new Error('detail not found');
    return result.detail;
  }

  describe('createOrder', () => {
    it('freezes „without mushrooms, with onions“ with no surcharge', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      expect(await linesOf(a.tenantId, orderId)).toEqual([
        {
          revision: 1,
          position_no: 1,
          unit_price_cents: 850,
          line_total_cents: 850,
          options_snapshot: [{ name: ONION, surcharge_cents: 50 }],
          removals_snapshot: [{ name: CHAMPIGNONS, credit_cents: 50 }],
          credit_cents: 50,
        },
      ]);
      expect(await headOf(a.tenantId, orderId)).toMatchObject({
        subtotal_cents: 850,
        total_cents: 850,
      });
    });

    it('does not get cheaper from removing alone, and still freezes what was removed', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      const [line] = await linesOf(a.tenantId, orderId);
      expect(line?.line_total_cents).toBe(850);
      expect(line?.credit_cents).toBe(0);
      expect(line?.removals_snapshot).toEqual([{ name: CHAMPIGNONS, credit_cents: 50 }]);
    });

    it('caps against the extras of the chosen size', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.large,
          quantity: 2,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      const [line] = await linesOf(a.tenantId, orderId);
      // Groß: Zwiebeln kosten 80, der flache Ausgleich ist 50, es bleiben 30 je Stück.
      expect(line?.credit_cents).toBe(50);
      expect(line?.line_total_cents).toBe((1150 + 80 - 50) * 2);
    });

    it('gives no credit for an ingredient the owner set to 0', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.sauce],
        },
      ]);
      const [line] = await linesOf(a.tenantId, orderId);
      expect(line?.credit_cents).toBe(0);
      expect(line?.line_total_cents).toBe(900);
    });

    it('freezes several removals in the order of the menu, whatever order they came in', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms, a.sauce],
        },
      ]);
      const [line] = await linesOf(a.tenantId, orderId);
      expect(line?.removals_snapshot).toEqual([
        { name: SAUCE, credit_cents: 0 },
        { name: CHAMPIGNONS, credit_cents: 50 },
      ]);
    });

    it('credits each split piece on its own line', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
        { item_id: a.itemId, variant_id: a.small, quantity: 1, option_ids: [a.onion] },
        { item_id: a.itemId, variant_id: a.small, quantity: 1 },
      ]);
      const lines = await linesOf(a.tenantId, orderId);
      expect(lines.map((line) => line.credit_cents)).toEqual([50, 0, 0]);
      expect(lines.map((line) => line.line_total_cents)).toEqual([850, 900, 850]);
      expect((await headOf(a.tenantId, orderId))?.subtotal_cents).toBe(2600);
    });

    it('leaves a total set by hand as the amount to pay, the credit only changes what is computed', async () => {
      const result = await create(
        a,
        [
          {
            item_id: a.itemId,
            variant_id: a.small,
            quantity: 1,
            option_ids: [a.onion],
            removed_ingredient_ids: [a.mushrooms],
          },
        ],
        { manual_total_cents: 700 },
      );
      if (!result.ok) throw new Error(result.error);
      expect(await headOf(a.tenantId, result.order_id)).toMatchObject({
        subtotal_cents: 850,
        total_cents: 700,
      });
      const detail = await detailOf(a.tenantId, result.order_id);
      expect(detail.manual_total).toEqual({ computed_total_cents: 850 });
    });

    it('stays frozen when the owner changes the credit later', async () => {
      const frozenTenant = await seedFixture(migrator, 'Eingefroren');
      const orderId = await created(frozenTenant, [
        {
          item_id: frozenTenant.itemId,
          variant_id: frozenTenant.small,
          quantity: 1,
          option_ids: [frozenTenant.onion],
          removed_ingredient_ids: [frozenTenant.mushrooms],
        },
      ]);
      await runAsTenant(migrator, frozenTenant.tenantId, () =>
        migrator.query(
          `update menu_item_ingredients set credit_cents = 5, name = 'Neu (erfunden)' where id = $1`,
          [frozenTenant.mushrooms],
        ),
      );
      const detail = await detailOf(frozenTenant.tenantId, orderId);
      expect(detail.positions[0]?.removals).toEqual([{ name: CHAMPIGNONS, credit_cents: 50 }]);
      expect(detail.positions[0]?.credit_cents).toBe(50);
      expect(detail.positions[0]?.line_total_cents).toBe(850);
    });

    it.each([
      ['an unknown ingredient', () => randomUUID()],
      ['an archived ingredient', () => a.archivedIngredient],
      ['an ingredient of another dish', () => a.otherItemIngredient],
      ['an ingredient of another tenant', () => b.mushrooms],
      ['an ingredient the menu would leave out', () => a.unnamedIngredient],
    ])('rejects %s as not_found and writes nothing', async (_name, ingredient) => {
      const before = await orderCount(a.tenantId);
      const result = await create(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms, ingredient()],
        },
      ]);
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect(await orderCount(a.tenantId)).toBe(before);
    });

    it('rejects duplicates at the entrance', async () => {
      const result = await create(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms, a.mushrooms],
        },
      ]);
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('keeps the first answer on a replay: one order, one event', async () => {
      const key = `removals-replay-${randomUUID()}`;
      const items = [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ];
      const first = await create(a, items, { key });
      const second = await create(
        a,
        [{ item_id: a.itemId, variant_id: a.small, quantity: 1, option_ids: [a.onion] }],
        { key },
      );
      if (!first.ok || !second.ok) throw new Error('createOrder failed');
      expect(second.order_id).toBe(first.order_id);
      expect((await linesOf(a.tenantId, first.order_id))[0]?.credit_cents).toBe(50);
      const events = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query('select id from order_events where order_id = $1', [
          first.order_id,
        ]);
        return res.rows.length;
      });
      expect(events).toBe(1);
    });

    it('writes the same event as before, no ingredient in its payload', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      const payload = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query<{ payload: unknown }>(
          `select payload from order_events where order_id = $1 and type = 'order.created'`,
          [orderId],
        );
        return JSON.stringify(res.rows[0]?.payload);
      });
      expect(payload).not.toContain(CHAMPIGNONS);
      expect(payload).not.toContain('credit');
      expect(payload).not.toContain('removed');
    });
  });

  describe('quoteOrder', () => {
    it('reckons exactly what createOrder writes', async () => {
      const items = [
        {
          item_id: a.itemId,
          variant_id: a.large,
          quantity: 2,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ];
      const quote = await withTenant(a.tenantId, (tx) =>
        quoteOrder(
          tx,
          { order_type: 'pickup', items },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      const orderId = await created(a, items);
      const [written] = await linesOf(a.tenantId, orderId);
      if (!quote.goods.ok) throw new Error('quote rejected');
      const [line] = quote.goods.lines;
      expect(line?.removals_snapshot).toEqual(written?.removals_snapshot);
      expect(line?.credit_cents).toBe(written?.credit_cents);
      expect(line?.line_total_cents).toBe(written?.line_total_cents);
      expect(line?.piece_total_cents).toBe(1150 + 80 - 50);
      expect(quote.goods.subtotal_cents).toBe((await headOf(a.tenantId, orderId))?.subtotal_cents);
      expect(quote.goods.item_totals).toEqual([{ item_id: a.itemId, total_cents: 2360 }]);
    });

    it('names the position of a rejected ingredient', async () => {
      const quote = await withTenant(a.tenantId, (tx) =>
        quoteOrder(
          tx,
          {
            order_type: 'pickup',
            items: [
              { item_id: a.itemId, variant_id: a.small, quantity: 1 },
              {
                item_id: a.itemId,
                variant_id: a.small,
                quantity: 1,
                removed_ingredient_ids: [b.mushrooms],
              },
            ],
          },
          'Europe/Berlin',
          TUESDAY_NOON_BERLIN,
          '04:00',
        ),
      );
      expect(quote.goods).toEqual({ ok: false, error: 'not_found', item_index: 1 });
    });
  });

  describe('amendOrder', () => {
    function amend(fixture: Fixture, orderId: string, change: Record<string, unknown>) {
      return withTenant(fixture.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: ANNAHME,
            idempotency_key: `amend-removals-${randomUUID()}`,
            ...change,
          },
          deps,
        ),
      );
    }

    const offset = (fixture: Fixture) => ({
      item_id: fixture.itemId,
      variant_id: fixture.small,
      quantity: 1,
      option_ids: [fixture.onion],
      removed_ingredient_ids: [fixture.mushrooms],
    });

    it('keeps removals and credit when only the order type switches', async () => {
      const orderId = await created(a, [offset(a)]);
      const result = await amend(a, orderId, { order_type: 'takeaway' });
      expect(result.ok).toBe(true);
      const [first, second] = await linesOf(a.tenantId, orderId);
      expect(second?.revision).toBe(2);
      expect(second?.removals_snapshot).toEqual(first?.removals_snapshot);
      expect(second?.credit_cents).toBe(50);
      expect(second?.line_total_cents).toBe(850);
      expect((await headOf(a.tenantId, orderId))?.subtotal_cents).toBe(850);
    });

    it('reckons a new revision like a new order', async () => {
      const orderId = await created(a, [
        { item_id: a.itemId, variant_id: a.small, quantity: 1, option_ids: [a.onion] },
      ]);
      expect((await headOf(a.tenantId, orderId))?.subtotal_cents).toBe(900);
      const result = await amend(a, orderId, { items: [offset(a)] });
      expect(result.ok).toBe(true);
      const lines = await linesOf(a.tenantId, orderId);
      expect(lines.map((line) => line.credit_cents)).toEqual([0, 50]);
      expect((await headOf(a.tenantId, orderId))?.subtotal_cents).toBe(850);
    });

    it('drops removals when a new revision no longer has them, and the old one keeps them', async () => {
      const orderId = await created(a, [offset(a)]);
      const result = await amend(a, orderId, {
        items: [{ item_id: a.itemId, variant_id: a.small, quantity: 1, option_ids: [a.onion] }],
      });
      expect(result.ok).toBe(true);
      const [first, second] = await linesOf(a.tenantId, orderId);
      expect(first?.credit_cents).toBe(50);
      expect(second?.removals_snapshot).toEqual([]);
      expect(second?.credit_cents).toBe(0);
      expect(second?.line_total_cents).toBe(900);
    });

    it.each([
      ['an archived ingredient', () => a.archivedIngredient],
      ['an ingredient of another dish', () => a.otherItemIngredient],
      ['an ingredient of another tenant', () => b.mushrooms],
    ])('rejects %s as not_found and adds no revision', async (_name, ingredient) => {
      const orderId = await created(a, [offset(a)]);
      const result = await amend(a, orderId, {
        items: [
          {
            item_id: a.itemId,
            variant_id: a.small,
            quantity: 1,
            removed_ingredient_ids: [ingredient()],
          },
        ],
      });
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect((await linesOf(a.tenantId, orderId)).map((line) => line.revision)).toEqual([1]);
    });
  });

  describe('reading an order back', () => {
    it('shows removals and the credit on the positions of the detail', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          option_ids: [a.onion],
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      const detail = await detailOf(a.tenantId, orderId);
      expect(detail.positions[0]).toMatchObject({
        options: [{ name: ONION, surcharge_cents: 50 }],
        removals: [{ name: CHAMPIGNONS, credit_cents: 50 }],
        credit_cents: 50,
        line_total_cents: 850,
      });
    });

    it('shows an order without removals as before', async () => {
      const orderId = await created(a, [{ item_id: a.itemId, variant_id: a.small, quantity: 1 }]);
      const detail = await detailOf(a.tenantId, orderId);
      expect(detail.positions[0]).toMatchObject({ removals: [], credit_cents: 0 });
    });

    it('does not read an order of another tenant', async () => {
      const orderId = await created(b, [
        {
          item_id: b.itemId,
          variant_id: b.small,
          quantity: 1,
          removed_ingredient_ids: [b.mushrooms],
        },
      ]);
      const asA = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));
      expect(asA).toEqual({ ok: false, reason: 'not_found' });
      const history = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, orderId));
      expect(history).toEqual({ ok: false, reason: 'not_found' });
    });

    it('names the removals of each revision in the history, never a person or an amount', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.sauce, a.mushrooms],
        },
        {
          item_id: a.itemId,
          variant_id: a.large,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      const amended = await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: ANNAHME,
            idempotency_key: `amend-history-${randomUUID()}`,
            items: [{ item_id: a.itemId, variant_id: a.small, quantity: 1 }],
          },
          deps,
        ),
      );
      expect(amended.ok).toBe(true);

      const result = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, orderId));
      if (!result.ok) throw new Error('history not found');
      const [createdEntry, amendedEntry] = result.history;
      expect(createdEntry).toMatchObject({
        type: 'order.created',
        removed_ingredients: [SAUCE, CHAMPIGNONS],
      });
      expect(amendedEntry?.type).toBe('order.amended');
      expect(amendedEntry).not.toHaveProperty('removed_ingredients');
      const text = JSON.stringify(result.history);
      expect(text).not.toContain(NAME_PRIVATE);
      expect(text).not.toContain('credit');
    });

    it('reports a broken frozen removal instead of losing the entry', async () => {
      const orderId = await created(a, [
        {
          item_id: a.itemId,
          variant_id: a.small,
          quantity: 1,
          removed_ingredient_ids: [a.mushrooms],
        },
      ]);
      await runAsTenant(migrator, a.tenantId, () =>
        migrator.query(
          `update order_items set removals_snapshot = '[{"oops":1}]'::jsonb where order_id = $1`,
          [orderId],
        ),
      );
      const result = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, orderId));
      if (!result.ok) throw new Error('history not found');
      expect(result.history[0]?.type).toBe('order.created');
      expect(result.history[0]).not.toHaveProperty('removed_ingredients');
      expect(result.degraded).toEqual([
        { seq: 1, type: 'order.created', field: 'removed_ingredients' },
      ]);
    });
  });
});
