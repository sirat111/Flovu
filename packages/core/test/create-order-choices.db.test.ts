import {
  amendOrder,
  createOrder,
  includedTax,
  quoteOrder,
  readOrderDetail,
  readOrderingMenu,
  readOutageOrders,
} from '@fluvo/core';
import type { CreateOrderItem, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';

// Pflicht-Auswahl am Gericht (ADR 0055) in `createOrder` und der Vorschau: Je aktiver Wahlgruppe genau eine Option,
// sonst `choice_missing` bzw. `choice_conflict`; Unbekanntes, Fremdes, Entferntes oder die Option eines anderen
// Gerichts ist `not_found`. Der pauschale Aufpreis kommt zum Stueckpreis, der Ausgleich gleicht nur Extras aus, und
// die Wahl friert in `choices_snapshot` ein. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const TZ = 'Europe/Berlin';

interface Pasta {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly groupId: string;
  readonly spaghetti: string;
  readonly tagliatelle: string;
  readonly archivedChoice: string;
  readonly parmesan: string;
  readonly basil: string;
  readonly otherDish: string;
  readonly otherDishVariant: string;
  readonly otherDishChoice: string;
}

interface ItemRow {
  readonly line_total_cents: string | number;
  readonly tax_cents: string | number | null;
  readonly credit_cents: string | number;
  readonly choices_snapshot: unknown;
}

describe('createOrder — mandatory choice on a dish (ADR 0055)', () => {
  let migrator: DbClient;
  let a: Pasta;
  let b: Pasta;

  async function seedPasta(label: string): Promise<Pasta> {
    const tenant = await seedTenant(migrator, { name: `Test-Trattoria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pasta' });
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pasta della Casa (erfunden)',
      taxRate: 'reduced',
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, {
      name: 'Standard',
      priceCents: 990,
    });
    const groupId = await seedChoiceGroup(migrator, tenant.id, itemId, { name: 'Nudelsorte' });
    const choice = (name: string, surchargeCents: number, sortOrder: number, archived = false) =>
      seedChoice(migrator, tenant.id, {
        itemId,
        groupId,
        name,
        surchargeCents,
        sortOrder,
        ...(archived ? { archivedAt: '2026-10-01T00:00:00Z' } : {}),
      });
    const spaghetti = await choice('Spaghetti', 0, 0);
    await choice('Rigatoni', 0, 1);
    const tagliatelle = await choice('Tagliatelle', 50, 2);
    const archivedChoice = await choice('Penne', 0, 3, true);
    const parmesan = await seedOption(migrator, tenant.id, itemId, { name: 'Parmesan' });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId: parmesan,
      variantId,
      surchargeCents: 80,
    });
    const basil = await seedIngredient(migrator, tenant.id, itemId, {
      name: 'Basilikum',
      creditCents: 200,
    });
    const otherDish = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Lasagne (erfunden)',
    });
    const otherDishVariant = await seedVariant(migrator, tenant.id, otherDish, {
      name: 'Standard',
      priceCents: 1100,
    });
    const otherGroup = await seedChoiceGroup(migrator, tenant.id, otherDish, { name: 'Sauce' });
    const otherDishChoice = await seedChoice(migrator, tenant.id, {
      itemId: otherDish,
      groupId: otherGroup,
      name: 'Bechamel',
    });
    return {
      tenantId: tenant.id,
      itemId,
      variantId,
      groupId,
      spaghetti,
      tagliatelle,
      archivedChoice,
      parmesan,
      basil,
      otherDish,
      otherDishVariant,
      otherDishChoice,
    };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPasta('A');
    b = await seedPasta('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function order(side: Pasta, items: readonly CreateOrderItem[]): Promise<CreateOrderResult> {
    return withTenant(side.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: 'user:0a11ce00-0000-4000-8000-000000000001',
          idempotency_key: `choice-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
  }

  const pasta = (side: Pasta, extra: Partial<CreateOrderItem> = {}): CreateOrderItem => ({
    item_id: side.itemId,
    variant_id: side.variantId,
    quantity: 2,
    ...extra,
  });

  async function itemRow(side: Pasta, orderId: string): Promise<ItemRow | undefined> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<ItemRow>(
        `select line_total_cents, tax_cents, credit_cents, choices_snapshot
           from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function orderCount(side: Pasta): Promise<number> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ n: string }>('select count(*)::text as n from orders');
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('adds the flat surcharge of the choice to the piece and freezes the choice', async () => {
    const result = await order(a, [pasta(a, { choice_ids: [a.tagliatelle] })]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await itemRow(a, result.order_id);
    expect(Number(row?.line_total_cents)).toBe((990 + 50) * 2);
    expect(Number(row?.tax_cents)).toBe(includedTax((990 + 50) * 2, 'reduced'));
    expect(row?.choices_snapshot).toEqual([
      { group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 },
    ]);
  });

  it('refuses a dish without its choice, or with two choices of one group, and writes nothing', async () => {
    const before = await orderCount(a);
    expect(await order(a, [pasta(a)])).toEqual({ ok: false, error: 'choice_missing' });
    expect(await order(a, [pasta(a, { choice_ids: [a.spaghetti, a.tagliatelle] })])).toEqual({
      ok: false,
      error: 'choice_conflict',
    });
    expect(await orderCount(a)).toBe(before);
  });

  it('shows the choice in the order detail and the outage view', async () => {
    const result = await order(a, [pasta(a, { quantity: 1, choice_ids: [a.tagliatelle] })]);
    if (!result.ok) throw new Error('Testaufbau');
    const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, result.order_id));
    expect(detail.ok && detail.detail.positions[0]).toMatchObject({
      choices: [{ group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 }],
      line_total_cents: 1040,
    });
    const outage = await withTenant(a.tenantId, (tx) =>
      readOutageOrders(tx, TUESDAY_NOON_BERLIN, { limit: 50 }),
    );
    const shown = outage.orders.find((o) => o.id === result.order_id);
    expect(shown?.positions[0]?.choices).toEqual(['Tagliatelle']);
  });

  it('keeps the choice when the order is changed, and asks for it like createOrder', async () => {
    const result = await order(a, [pasta(a, { quantity: 1, choice_ids: [a.spaghetti] })]);
    if (!result.ok) throw new Error('Testaufbau');
    const amend = (items: readonly CreateOrderItem[]) =>
      withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: result.order_id,
            role: 'annahme',
            actor: 'user:0a11ce00-0000-4000-8000-000000000001',
            idempotency_key: `amend-choice-${randomUUID()}`,
            items,
          },
          deps,
        ),
      );
    expect(await amend([pasta(a, { quantity: 3 })])).toEqual({
      ok: false,
      error: 'choice_missing',
    });
    expect((await amend([pasta(a, { quantity: 3, choice_ids: [a.spaghetti] })])).ok).toBe(true);
    const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, result.order_id));
    expect(detail.ok && detail.detail.positions[0]?.choices).toEqual([
      { group: 'Nudelsorte', name: 'Spaghetti', surcharge_cents: 0 },
    ]);
  });

  it('treats a removed choice or a choice of another dish as unknown', async () => {
    for (const choice of [a.archivedChoice, a.otherDishChoice]) {
      expect(await order(a, [pasta(a, { choice_ids: [choice] })])).toEqual({
        ok: false,
        error: 'not_found',
      });
    }
  });

  it('treats a choice of another restaurant as unknown, even with the own dish', async () => {
    expect(await order(a, [pasta(a, { choice_ids: [b.spaghetti] })])).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(await order(a, [pasta(a, { choice_ids: [a.spaghetti, b.tagliatelle] })])).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('treats a choice of another restaurant as unknown in the preview and when changing an order', async () => {
    const quote = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        { order_type: 'pickup', items: [pasta(a, { choice_ids: [b.spaghetti] })] },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    expect(quote).toMatchObject({ goods: { ok: false, error: 'not_found', item_index: 0 } });
    const placed = await order(a, [pasta(a, { choice_ids: [a.spaghetti] })]);
    if (!placed.ok) throw new Error('Testaufbau');
    const amended = await withTenant(a.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: placed.order_id,
          role: 'annahme',
          actor: 'user:0a11ce00-0000-4000-8000-000000000001',
          idempotency_key: `amend-foreign-${randomUUID()}`,
          items: [pasta(a, { choice_ids: [b.spaghetti] })],
        },
        deps,
      ),
    );
    expect(amended).toEqual({ ok: false, error: 'not_found' });
  });

  it('treats a badly kept choice as unknown instead of failing', async () => {
    const side = await seedPasta('Kaputt');
    const broken = await seedChoice(migrator, side.tenantId, {
      itemId: side.itemId,
      groupId: side.groupId,
      name: '',
      sortOrder: 9,
    });
    expect(await order(side, [pasta(side, { choice_ids: [broken] })])).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('lets the credit of a removed ingredient offset the extras, never the choice', async () => {
    const result = await order(a, [
      pasta(a, {
        quantity: 1,
        choice_ids: [a.tagliatelle],
        option_ids: [a.parmesan],
        removed_ingredient_ids: [a.basil],
      }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await itemRow(a, result.order_id);
    expect(Number(row?.credit_cents)).toBe(80);
    expect(Number(row?.line_total_cents)).toBe(990 + 50 + 80 - 80);
  });

  it('asks nothing of a dish whose groups were all removed', async () => {
    const side = await seedPasta('Gruppe weg');
    await runAsTenant(migrator, side.tenantId, () =>
      migrator.query(`update menu_item_choice_groups set archived_at = now() where id = $1`, [
        side.groupId,
      ]),
    );
    expect((await order(side, [pasta(side)])).ok).toBe(true);
    expect(await order(side, [pasta(side, { choice_ids: [side.spaghetti] })])).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('names the position without its choice in the preview', async () => {
    const quote = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        {
          order_type: 'pickup',
          items: [
            {
              item_id: a.otherDish,
              variant_id: a.otherDishVariant,
              quantity: 1,
              choice_ids: [a.otherDishChoice],
            },
            pasta(a),
          ],
        },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    expect(quote).toMatchObject({ goods: { ok: false, error: 'choice_missing', item_index: 1 } });
  });

  it('shows the choice of a priced position in the preview', async () => {
    const quote = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        { order_type: 'pickup', items: [pasta(a, { quantity: 1, choice_ids: [a.tagliatelle] })] },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    expect(quote).toMatchObject({
      goods: {
        ok: true,
        subtotal_cents: 1040,
        lines: [
          {
            piece_total_cents: 1040,
            choices_snapshot: [{ group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 }],
          },
        ],
      },
    });
  });

  it('offers the dish with its groups and active choices on the ordering menu', async () => {
    const menu = await withTenant(a.tenantId, (tx) => readOrderingMenu(tx));
    const dish = menu.categories.flatMap((c) => c.items).find((i) => i.id === a.itemId);
    expect(dish?.choice_groups).toEqual([
      {
        id: a.groupId,
        name: 'Nudelsorte',
        choices: [
          { id: a.spaghetti, name: 'Spaghetti', surcharge_cents: 0 },
          { id: expect.any(String), name: 'Rigatoni', surcharge_cents: 0 },
          { id: a.tagliatelle, name: 'Tagliatelle', surcharge_cents: 50 },
        ],
      },
    ]);
  });

  it('does not offer a dish whose group has no active choice', async () => {
    const side = await seedPasta('Leer');
    await runAsTenant(migrator, side.tenantId, () =>
      migrator.query(`update menu_item_choices set archived_at = now() where group_id = $1`, [
        side.groupId,
      ]),
    );
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    expect(menu.categories.flatMap((c) => c.items).map((i) => i.id)).not.toContain(side.itemId);
    expect(menu.incomplete).toContainEqual({ item_id: side.itemId, problem: 'no_choice' });
  });
});
