import { readOrderingMenu, type MenuIssue } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedCategory,
  seedIngredient,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OrderingMenuSchema,
  type IncompleteMenuItem,
  type OrderingMenu,
  type OrderingMenuItem,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OfferPricing } from '../src/offer-pricing.js';
import { resolveOrderLines } from '../src/order-lines.js';

// Diese Pruefung fragt, ob eine Position angenommen wird, nicht was sie kostet: ohne Angebote, also zum Kartenpreis.
// Tag und Bestellart sind fest, sie wirken ohne Angebot nicht.
const NO_OFFERS: OfferPricing = {
  offers: [],
  is_holiday: false,
  on: { business_date: '2026-10-06', order_type: 'pickup' },
};

// Zutaten auf der Karte zum Bestellen (ADR 0049 Punkt 6): je Gericht in ihrer Reihenfolge, archivierte
// fehlen, eine kaputt gepflegte fällt einzeln heraus und nennt nur ID und Grund. Zwei-Tenant-Fall: dieselben
// Namen bei B bleiben unsichtbar. Erfundene Testdaten.

const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly mushrooms: string;
  readonly sauce: string;
  readonly archived: string;
  readonly unnamed: string;
  readonly plainItemId: string;
  readonly archivedItemIngredient: string;
}

async function seedFixture(migrator: DbClient, label: string): Promise<Fixture> {
  const tenant = await seedTenant(migrator, { name: `Karte ${label} (erfunden)` });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const categoryId = await seedCategory(migrator, t, menuId);
  const itemId = await seedItem(migrator, t, categoryId, { name: 'Pizza Funghi (erfunden)' });
  await seedVariant(migrator, t, itemId, { name: 'klein', priceCents: 850 });
  // Bewusst gegen die Reihenfolge angelegt: sortiert wird nach `sort_order`.
  const mushrooms = await seedIngredient(migrator, t, itemId, {
    name: 'Champignons (erfunden)',
    creditCents: 50,
    sortOrder: 2,
  });
  const sauce = await seedIngredient(migrator, t, itemId, {
    name: 'Tomatensoße (erfunden)',
    creditCents: 0,
    sortOrder: 1,
  });
  const archived = await seedIngredient(migrator, t, itemId, {
    name: 'Mais (erfunden)',
    creditCents: 50,
    archivedAt: ARCHIVED,
  });
  const unnamed = await seedIngredient(migrator, t, itemId, { name: '', sortOrder: 3 });
  const plainItemId = await seedItem(migrator, t, categoryId, {
    name: 'Pizza Pur (erfunden)',
    sortOrder: 1,
  });
  await seedVariant(migrator, t, plainItemId, { name: 'klein', priceCents: 800 });
  const archivedItem = await seedItem(migrator, t, categoryId, {
    name: 'Alte Pizza (erfunden)',
    archivedAt: ARCHIVED,
    sortOrder: 2,
  });
  await seedVariant(migrator, t, archivedItem, { name: 'klein', priceCents: 800 });
  const archivedItemIngredient = await seedIngredient(migrator, t, archivedItem, {
    name: 'Kapern (erfunden)',
  });
  return {
    tenantId: t,
    itemId,
    mushrooms,
    sauce,
    archived,
    unnamed,
    plainItemId,
    archivedItemIngredient,
  };
}

describe('readOrderingMenu with ingredients', () => {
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

  function menuOf(tenantId: string): Promise<OrderingMenu> {
    return withTenant(tenantId, (tx) => readOrderingMenu(tx));
  }

  function itemOf(menu: OrderingMenu, itemId: string): OrderingMenuItem | undefined {
    return menu.categories.flatMap((c) => c.items).find((item) => item.id === itemId);
  }

  it('lists the ingredients of a dish in their order, with the credit', async () => {
    const item = itemOf(await menuOf(a.tenantId), a.itemId);
    expect(item?.ingredients).toEqual([
      { id: a.sauce, name: 'Tomatensoße (erfunden)', credit_cents: 0 },
      { id: a.mushrooms, name: 'Champignons (erfunden)', credit_cents: 50 },
    ]);
  });

  it('gives a dish without ingredients an empty list', async () => {
    expect(itemOf(await menuOf(a.tenantId), a.plainItemId)?.ingredients).toEqual([]);
  });

  it('leaves archived ingredients out', async () => {
    const text = JSON.stringify(await menuOf(a.tenantId));
    expect(text).not.toContain(a.archived);
    expect(text).not.toContain(a.archivedItemIngredient);
  });

  it('keeps the dish when one ingredient is badly kept, and names it by id and reason only', async () => {
    const reported: { entry: IncompleteMenuItem; issues: readonly MenuIssue[] }[] = [];
    const menu = await withTenant(a.tenantId, (tx) =>
      readOrderingMenu(tx, { onInvalid: (entry, issues) => reported.push({ entry, issues }) }),
    );
    expect(itemOf(menu, a.itemId)?.ingredients.map((i) => i.id)).toEqual([a.sauce, a.mushrooms]);
    const expected = { item_id: a.itemId, ingredient_id: a.unnamed, problem: 'invalid_ingredient' };
    expect(menu.incomplete).toContainEqual(expected);
    expect(reported).toEqual([{ entry: expected, issues: [{ path: 'name', code: 'too_small' }] }]);
  });

  // Die Karte zeigt, was der Eingang annimmt, und nur das: keine zweite Regelsammlung.
  it('offers exactly the ingredients that resolveOrderLines accepts', async () => {
    const menu = await menuOf(a.tenantId);
    const offered = new Set(itemOf(menu, a.itemId)?.ingredients.map((i) => i.id));
    const all = [
      a.sauce,
      a.mushrooms,
      a.archived,
      a.unnamed,
      a.archivedItemIngredient,
      b.mushrooms,
    ];
    const variantId = itemOf(menu, a.itemId)?.variants[0]?.id ?? '';
    for (const ingredient of all) {
      const resolved = await withTenant(a.tenantId, (tx) =>
        resolveOrderLines(
          tx,
          [
            {
              item_id: a.itemId,
              variant_id: variantId,
              quantity: 1,
              removed_ingredient_ids: [ingredient],
            },
          ],
          NO_OFFERS,
        ),
      );
      expect(resolved.ok, ingredient).toBe(offered.has(ingredient));
    }
  });

  it('answers in the form of the read schema', async () => {
    expect(OrderingMenuSchema.safeParse(await menuOf(a.tenantId)).success).toBe(true);
  });

  it('shows tenant A only its own ingredients, even under the same names', async () => {
    const text = JSON.stringify(await menuOf(a.tenantId));
    expect(text).not.toContain(b.mushrooms);
    expect(text).not.toContain(b.sauce);
    expect(text).toContain(a.mushrooms);
  });
});
