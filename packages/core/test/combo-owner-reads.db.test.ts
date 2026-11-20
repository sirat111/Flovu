import {
  archiveMenuItem,
  archiveOffer,
  readOwnerCombos,
  readOwnerOffers,
  setOfferActive,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedOption,
  seedOptionVariantPrice,
  tenantBindingOf,
  tenantTableNames,
  type DbClient,
} from '@fluvo/db/testing';
import type { OwnerCombosResponse } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { createdCombo, oneDish, pizzaEveningInput, twoPizzas } from './helpers/combo-shop.js';
import {
  createdOffer,
  OFFER_CHANGED_AT,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Leseweg der Kombis fuer den Inhaber (ADR 0065, Nachtrag 2026-11-19) gegen echtes PostgreSQL als `fluvo_app`: alle
// nicht entfernten Kombis, auch ausgeschaltete, mit Bestandteilen und den Namen von Kategorie, Groesse und Gerichten,
// den Extras der gewaehlten Gerichte und den Warnungen der Pflege. Ein zweites Restaurant mit gleich benannter Kombi
// sieht nur seine. Erfundene Namen und Daten.

// Montag 2026-11-16, 12:00 Europe/Berlin: Der „Pizza-Abend“ gilt montags.
const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
const deps = fixedDeps(OFFER_CHANGED_AT);

describe('readOwnerCombos', () => {
  let migrator: DbClient;
  let tenantTables: ReadonlySet<string>;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const read = (shop: OfferShop, now: Date = MONDAY_NOON): Promise<OwnerCombosResponse> =>
    withTenant(shop.tenantId, (tx) => readOwnerCombos(tx, now));

  // Schinken und Pilze als Extras der Margherita, mit Aufpreis in 32 cm; Parmesan an der Penne.
  async function seedToppings(shop: OfferShop): Promise<{ pilze: string }> {
    const extra = async (itemId: string, variantId: string, name: string) => {
      const optionId = await seedOption(migrator, shop.tenantId, itemId, { name });
      await seedOptionVariantPrice(migrator, shop.tenantId, {
        itemId,
        optionId,
        variantId,
        surchargeCents: 150,
      });
      return optionId;
    };
    await extra(shop.margherita, shop.margherita32, 'Schinken');
    const pilze = await extra(shop.margherita, shop.margherita32, 'Pilze');
    await extra(shop.penne, shop.pennePlain, 'Parmesan');
    return { pilze };
  }

  it('lists a combo with its components, the names of what they select and the extras to choose from', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi lesen');
    await seedToppings(shop);
    const offerId = await createdCombo(shop, pizzaEveningInput(shop));
    expect(await read(shop)).toEqual({
      combos: [
        {
          id: offerId,
          name: 'Pizza-Abend (erfunden)',
          price_cents: 2800,
          weekdays: [1, 5],
          holidays: true,
          order_types: ['delivery', 'takeaway'],
          active: true,
          components: [
            {
              quantity: 2,
              included_topping_count: 2,
              selection: {
                mode: 'category',
                category: { id: shop.pizza, name: 'Pizza', archived: false },
                size: { id: shop.s32, name: '32 cm', archived: false },
              },
              entries: [
                {
                  item: {
                    id: shop.salami,
                    name: 'Pizza Salami (erfunden)',
                    item_number: null,
                    archived: false,
                  },
                  size: null,
                  role: 'exclude',
                },
              ],
              // Nur die Margherita gibt es in 32 cm.
              matched_item_count: 1,
              included_toppings: [
                { name: 'pilze', offered: true },
                { name: 'schinken', offered: true },
              ],
              available_toppings: [
                { key: 'pilze', name: 'Pilze' },
                { key: 'schinken', name: 'Schinken' },
              ],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              selection: { mode: 'items' },
              entries: [
                {
                  item: {
                    id: shop.penne,
                    name: 'Penne Testfall (erfunden)',
                    item_number: null,
                    archived: false,
                  },
                  size: null,
                  role: 'include',
                },
              ],
              matched_item_count: 1,
              included_toppings: [],
              available_toppings: [{ key: 'parmesan', name: 'Parmesan' }],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              selection: { mode: 'items' },
              entries: [
                {
                  item: {
                    id: shop.cola,
                    name: 'Cola (erfunden)',
                    item_number: null,
                    archived: false,
                  },
                  size: { id: shop.sDrink, name: '0,5 l', archived: false },
                  role: 'include',
                },
              ],
              matched_item_count: 1,
              included_toppings: [],
              available_toppings: [],
            },
          ],
          // 2 × 12,50 + 8,90 + 3,00.
          cheapest_list_price_sum_cents: 3690,
          applies_today: true,
          warnings: [],
        },
      ],
      unreadable: [],
    });
  });

  it('lists a switched-off combo, not a removed one, and no daily price', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi aus');
    const off = await createdCombo(shop, pizzaEveningInput(shop, { name: 'Aus (erfunden)' }));
    const gone = await createdCombo(shop, pizzaEveningInput(shop, { name: 'Weg (erfunden)' }));
    const daily = await createdOffer(shop, pizzaDayInput(shop));
    await withTenant(shop.tenantId, async (tx) => {
      await setOfferActive(tx, { ...offerOwner, offer_id: off, active: false }, deps);
      await archiveOffer(tx, { ...offerOwner, offer_id: gone }, deps);
    });
    const combos = (await read(shop)).combos;
    expect(combos.map((c) => [c.id, c.active])).toEqual([[off, false]]);
    expect(JSON.stringify(combos)).not.toContain(daily);
  });

  it('the daily-price list stays without combos', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi nicht im Tagespreis');
    const combo = await createdCombo(shop, pizzaEveningInput(shop));
    const daily = await withTenant(shop.tenantId, (tx) => readOwnerOffers(tx, MONDAY_NOON));
    expect(JSON.stringify(daily)).not.toContain(combo);
  });

  it('warns after the menu changed: a renamed extra, a removed dish', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi Kartenaenderung');
    const { pilze } = await seedToppings(shop);
    const offerId = await createdCombo(shop, pizzaEveningInput(shop));
    await runAsTenant(migrator, shop.tenantId, async () => {
      // Direkt per SQL statt ueber den Karten-Befehl: Es geht nur um den neuen Namen des Extras, nicht um den Weg
      // der Umbenennung; als Eigentuemer unter Tenant-Kontext, RLS bleibt aktiv.
      await migrator.query(`update menu_options set name = 'Champignons' where id = $1`, [pilze]);
    });
    await withTenant(shop.tenantId, (tx) =>
      archiveMenuItem(tx, { ...offerOwner, item_id: shop.penne }, deps),
    );
    const [combo] = (await read(shop)).combos;
    expect(combo?.id).toBe(offerId);
    expect(combo?.warnings).toEqual([
      { code: 'topping_not_offered', component_index: 0 },
      { code: 'item_archived', component_index: 1 },
    ]);
    expect(combo?.components[0]?.included_toppings).toEqual([
      { name: 'pilze', offered: false },
      { name: 'schinken', offered: true },
    ]);
    expect(combo?.components[1]?.entries[0]?.item.archived).toBe(true);
    expect(combo?.cheapest_list_price_sum_cents).toBeNull();
  });

  it('warns about too few topping names and about a price not below the menu', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi Warnungen');
    await seedToppings(shop);
    await createdCombo(
      shop,
      pizzaEveningInput(shop, {
        price_cents: 3690,
        components: [
          twoPizzas(shop, { included_topping_count: 4 }),
          oneDish(shop.penne),
          oneDish(shop.cola, shop.sDrink),
        ],
      }),
    );
    expect((await read(shop)).combos[0]?.warnings).toEqual([
      { code: 'not_cheaper', component_index: null },
      { code: 'toppings_fewer_than_included', component_index: 0 },
    ]);
  });

  it('says whether the combo applies on the business day of the restaurant', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi heute');
    await createdCombo(shop, pizzaEveningInput(shop, { holidays: false }));
    expect((await read(shop, MONDAY_NOON)).combos[0]?.applies_today).toBe(true);
    // Dienstag 12:00 in Berlin.
    expect((await read(shop, new Date('2026-11-17T11:00:00.000Z'))).combos[0]?.applies_today).toBe(
      false,
    );
  });

  describe('two restaurants', () => {
    it('each sees only its own combos, also with the same name, the same toppings and its own menu', async () => {
      const a = await seedOfferShop(migrator, 'Kombi Mandant A');
      const b = await seedOfferShop(migrator, 'Kombi Mandant B');
      await seedToppings(a);
      await seedToppings(b);
      // Nur B hat Trueffel auf der Margherita: A darf ihn weder als Extra noch sonst irgendwo sehen.
      const truffle = await seedOption(migrator, b.tenantId, b.margherita, {
        name: 'Trüffel (erfunden)',
      });
      await seedOptionVariantPrice(migrator, b.tenantId, {
        itemId: b.margherita,
        optionId: truffle,
        variantId: b.margherita32,
        surchargeCents: 400,
      });
      const offerA = await createdCombo(a, pizzaEveningInput(a));
      const offerB = await createdCombo(b, pizzaEveningInput(b));
      const asA = await read(a);
      const asB = await read(b);
      expect(asA.combos.map((c) => c.id)).toEqual([offerA]);
      expect(asB.combos.map((c) => c.id)).toEqual([offerB]);
      expect(asB.combos[0]?.components[0]?.available_toppings).toContainEqual({
        key: 'trüffel (erfunden)',
        name: 'Trüffel (erfunden)',
      });
      expect(asA.combos[0]?.components[0]?.available_toppings.map((t) => t.key)).toEqual([
        'pilze',
        'schinken',
      ]);
      const seenByA = JSON.stringify(asA);
      expect(seenByA.toLowerCase()).not.toContain('trüffel');
      for (const secret of [offerB, b.pizza, b.s32, b.salami, b.penne, b.cola, b.sDrink]) {
        expect(seenByA).not.toContain(secret);
      }
      const seenByB = JSON.stringify(asB);
      for (const secret of [offerA, a.pizza, a.s32, a.salami, a.penne, a.cola, a.sDrink]) {
        expect(seenByB).not.toContain(secret);
      }
    });
  });

  describe('the shape of the queries', () => {
    async function recorded(shop: OfferShop) {
      return withTenant(shop.tenantId, async (tx) => {
        const recording = recordStatements(tx);
        await readOwnerCombos(recording.tx, MONDAY_NOON);
        return recording.statements;
      });
    }

    it('the number of queries does not grow with the number of combos', async () => {
      const few = await seedOfferShop(migrator, 'Kombi wenige');
      await createdCombo(few, pizzaEveningInput(few));
      const many = await seedOfferShop(migrator, 'Kombi viele');
      for (let i = 0; i < 5; i += 1) {
        await createdCombo(many, pizzaEveningInput(many, { name: `Kombi ${i} (erfunden)` }));
      }
      const fewStatements = await recorded(few);
      const manyStatements = await recorded(many);
      expect((await read(many)).combos).toHaveLength(5);
      expect(manyStatements.length).toBe(fewStatements.length);
    });

    it('binds every tenant table it reads to the tenant in the text of the query', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi gebunden');
      await seedToppings(shop);
      await createdCombo(shop, pizzaEveningInput(shop));
      const statements = await recorded(shop);
      const bindings = statements.map((s) => tenantBindingOf(s, tenantTables));
      const reads = new Set(bindings.flatMap((b) => b.reads.map((r) => r.table)));
      expect([...reads].sort()).toEqual(
        expect.arrayContaining([
          'menu_categories',
          'menu_category_sizes',
          'menu_item_variants',
          'menu_items',
          'menu_option_variant_prices',
          'menu_options',
          'offer_combo_component_items',
          'offer_combo_components',
          'offer_combo_included_toppings',
          'offers',
        ]),
      );
      expect(bindings.flatMap((b) => b.unbound.map((r) => r.table))).toEqual([]);
    });
  });
});
