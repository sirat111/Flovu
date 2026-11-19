import { readComboOffers, type CreateComboOfferResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import { MAX_ORDER_TOTAL_CENTS, type CreateComboOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comboFootprint,
  createCombo,
  createdCombo,
  FRIDAY,
  offerEvents,
  oneDish,
  pizzaEveningInput,
  storedComponentItems,
  storedComponents,
  storedToppings,
  twoPizzas,
} from './helpers/combo-shop.js';
import {
  MONDAY,
  OFFER_OWNER,
  offerDesk,
  seedOfferShop,
  storedOfferRow,
  type OfferShop,
} from './helpers/offer-shop.js';

// Anlegen eines Kombi-Angebots (ADR 0065, Nachtrag 2026-11-19) gegen echtes PostgreSQL als `fluvo_app`, Uhr und IDs
// hereingereicht: Nur der Inhaber legt an. Gespeichert wird die Kombi als Angebot der Art `combo`, je Bestandteil
// Stueckzahl, inklusive Belaege (normalisiert) und die Auswahl in der Form des Tagespreises. Jede Ablehnung ist
// typisiert und schreibt nichts. Das Ereignis traegt nur IDs und Zahlen. Fremdes ist `not_found`. Erfundene Daten.

// Die Belag-Namen stehen nur als Pruefsumme im Ereignis, nie selbst.
const SHA256 = expect.stringMatching(/^[0-9a-f]{64}$/);

describe('createComboOffer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Kombi A');
    b = await seedOfferShop(migrator, 'Kombi B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function rejected(
    shop: OfferShop,
    input: CreateComboOfferInput,
  ): Promise<CreateComboOfferResult> {
    const before = await comboFootprint(reader, shop.tenantId);
    const result = await createCombo(shop, input);
    expect(await comboFootprint(reader, shop.tenantId)).toEqual(before);
    return result;
  }

  describe('stores', () => {
    it('the combo, its components in order, their dishes and the normalised toppings', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Anlage');
      const key = `combo-${randomUUID()}`;
      const offerId = await createdCombo(shop, pizzaEveningInput(shop, { idempotency_key: key }));

      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toEqual({
        name: 'Pizza-Abend (erfunden)',
        price_cents: 2800,
        weekdays: [MONDAY, FRIDAY],
        order_types: ['delivery', 'takeaway'],
        active: true,
        category_id: null,
        size_id: null,
        archived_at: null,
      });
      const components = await storedComponents(reader, shop.tenantId, offerId);
      expect(components.map(({ id: _id, ...rest }) => rest)).toEqual([
        {
          sort_order: 0,
          quantity: 2,
          included_topping_count: 2,
          category_id: shop.pizza,
          size_id: shop.s32,
          archived_at: null,
        },
        {
          sort_order: 1,
          quantity: 1,
          included_topping_count: 0,
          category_id: null,
          size_id: null,
          archived_at: null,
        },
        {
          sort_order: 2,
          quantity: 1,
          included_topping_count: 0,
          category_id: null,
          size_id: null,
          archived_at: null,
        },
      ]);
      const [pizzas, penne, cola] = components;
      if (pizzas === undefined || penne === undefined || cola === undefined) {
        throw new Error('test: components missing');
      }
      expect(await storedComponentItems(reader, shop.tenantId, pizzas.id)).toEqual([
        { item_id: shop.salami, size_id: null, role: 'exclude', archived_at: null },
      ]);
      expect(await storedComponentItems(reader, shop.tenantId, penne.id)).toEqual([
        { item_id: shop.penne, size_id: null, role: 'include', archived_at: null },
      ]);
      expect(await storedComponentItems(reader, shop.tenantId, cola.id)).toEqual([
        { item_id: shop.cola, size_id: shop.sDrink, role: 'include', archived_at: null },
      ]);
      expect(await storedToppings(reader, shop.tenantId, pizzas.id)).toEqual([
        { name: 'pilze', archived_at: null },
        { name: 'schinken', archived_at: null },
      ]);
      expect(await storedToppings(reader, shop.tenantId, penne.id)).toEqual([]);

      const events = await offerEvents(reader, shop.tenantId);
      expect(events).toEqual([
        {
          type: 'menu_offer.created',
          order_id: null,
          actor: OFFER_OWNER,
          payload: {
            offer_id: offerId,
            kind: 'combo',
            price_cents: 2800,
            weekdays: [MONDAY, FRIDAY],
            holidays: true,
            order_types: ['delivery', 'takeaway'],
            active: true,
            components: [
              {
                quantity: 2,
                included_topping_count: 2,
                included_topping_name_count: 2,
                included_toppings_sha256: SHA256,
                category_id: shop.pizza,
                size_id: shop.s32,
                items: [{ item_id: shop.salami, size_id: null, role: 'exclude' }],
              },
              {
                quantity: 1,
                included_topping_count: 0,
                included_topping_name_count: 0,
                included_toppings_sha256: SHA256,
                category_id: null,
                size_id: null,
                items: [{ item_id: shop.penne, size_id: null, role: 'include' }],
              },
              {
                quantity: 1,
                included_topping_count: 0,
                included_topping_name_count: 0,
                included_toppings_sha256: SHA256,
                category_id: null,
                size_id: null,
                items: [{ item_id: shop.cola, size_id: shop.sDrink, role: 'include' }],
              },
            ],
          },
          idempotency_key: key,
        },
      ]);
      // Nur IDs und Zahlen: weder der Name der Kombi noch die Namen der Belaege.
      const text = JSON.stringify(events);
      expect(text).not.toContain('Pizza-Abend');
      expect(text.toLowerCase()).not.toContain('schinken');
    });

    it('and reads it back in the form the calculation uses', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Lesen');
      const offerId = await createdCombo(shop, pizzaEveningInput(shop));
      const combos = await withTenant(shop.tenantId, (tx) => readComboOffers(tx));
      expect(combos).toEqual([
        {
          id: offerId,
          name: 'Pizza-Abend (erfunden)',
          price_cents: 2800,
          weekdays: [MONDAY, FRIDAY],
          holidays: true,
          order_types: ['delivery', 'takeaway'],
          active: true,
          archived_at: null,
          parts: [
            {
              quantity: 2,
              included_topping_count: 2,
              category_id: shop.pizza,
              size_id: shop.s32,
              items: [{ item_id: shop.salami, size_id: null, role: 'exclude', archived_at: null }],
              included_toppings: ['pilze', 'schinken'],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              category_id: null,
              size_id: null,
              items: [{ item_id: shop.penne, size_id: null, role: 'include', archived_at: null }],
              included_toppings: [],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              category_id: null,
              size_id: null,
              items: [
                { item_id: shop.cola, size_id: shop.sDrink, role: 'include', archived_at: null },
              ],
              included_toppings: [],
            },
          ],
        },
      ]);
    });

    it('ids in capital letters in small letters, without holidays when not named', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Groß');
      const { holidays: _named, ...withoutHolidays } = pizzaEveningInput(shop);
      const offerId = await createdCombo(shop, {
        ...withoutHolidays,
        components: [
          twoPizzas(shop, {
            selection: {
              mode: 'category',
              category_id: shop.pizza.toUpperCase(),
              size_id: shop.s32.toUpperCase(),
              excluded_item_ids: [shop.salami.toUpperCase()],
            },
          }),
          oneDish(shop.cola.toUpperCase(), shop.sDrink.toUpperCase()),
        ],
      });
      const [combo] = await withTenant(shop.tenantId, (tx) => readComboOffers(tx));
      expect(combo?.id).toBe(offerId);
      expect(combo?.holidays).toBe(false);
      expect(combo?.parts.map((p) => [p.category_id, p.size_id, p.items])).toEqual([
        [
          shop.pizza,
          shop.s32,
          [{ item_id: shop.salami, size_id: null, role: 'exclude', archived_at: null }],
        ],
        [
          null,
          null,
          [{ item_id: shop.cola, size_id: shop.sDrink, role: 'include', archived_at: null }],
        ],
      ]);
    });

    it('more topping names than included toppings', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Mehr Namen');
      const offerId = await createdCombo(
        shop,
        pizzaEveningInput(shop, {
          components: [
            twoPizzas(shop, {
              included_topping_count: 1,
              included_toppings: ['Schinken', 'Pilze', 'Oliven'],
            }),
          ],
        }),
      );
      const [combo] = await withTenant(shop.tenantId, (tx) => readComboOffers(tx));
      expect(combo?.id).toBe(offerId);
      expect(combo?.parts[0]?.included_toppings).toEqual(['oliven', 'pilze', 'schinken']);
    });

    it('a combo of twenty pieces, the limit', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Grenze');
      const result = await createCombo(
        shop,
        pizzaEveningInput(shop, {
          components: [
            twoPizzas(shop, { quantity: 10 }),
            oneDish(shop.cola, null, { quantity: 10 }),
          ],
        }),
      );
      expect(result.ok).toBe(true);
    });
  });

  describe('rejects with a reason and writes nothing', () => {
    it('the desk: only the owner maintains combos', async () => {
      expect(await rejected(a, pizzaEveningInput(a, { ...offerDesk }))).toEqual({
        ok: false,
        error: 'forbidden',
      });
    });

    it.each<[string, (shop: OfferShop) => Partial<CreateComboOfferInput>]>([
      ['a price of zero', () => ({ price_cents: 0 })],
      ['a price above the order limit', () => ({ price_cents: MAX_ORDER_TOTAL_CENTS + 1 })],
      ['a blank name', () => ({ name: '   ' })],
      ['a component of zero pieces', (s) => ({ components: [twoPizzas(s, { quantity: 0 })] })],
      [
        'a negative number of included toppings',
        (s) => ({ components: [twoPizzas(s, { included_topping_count: -1 })] }),
      ],
      [
        'a topping that is blank after trimming',
        (s) => ({ components: [twoPizzas(s, { included_toppings: ['  '] })] }),
      ],
      [
        'a topping name longer than an extra',
        (s) => ({ components: [twoPizzas(s, { included_toppings: ['x'.repeat(101)] })] }),
      ],
      [
        'a topping name with a line break',
        (s) => ({ components: [twoPizzas(s, { included_toppings: ['Schin\nken'] })] }),
      ],
    ])('invalid input: %s', async (_case, change) => {
      expect(await rejected(a, pizzaEveningInput(a, change(a)))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('no component', async () => {
      expect(await rejected(a, pizzaEveningInput(a, { components: [] }))).toEqual({
        ok: false,
        error: 'no_components',
      });
    });

    it('more pieces than a combo may have', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              twoPizzas(a, { quantity: 10 }),
              oneDish(a.cola, null, { quantity: 10 }),
              oneDish(a.penne),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'too_many_pieces' });
    });

    it('included toppings without a single name, naming the component', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              oneDish(a.cola),
              twoPizzas(a, { included_topping_count: 2, included_toppings: [] }),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'toppings_missing', component_index: 1 });
    });

    it('more components than a combo may have pieces, as an input that is too large', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, { components: Array.from({ length: 21 }, () => oneDish(a.cola)) }),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              ...Array.from({ length: 19 }, () => oneDish(a.cola)),
              oneDish(a.penne, null, { quantity: 2 }),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'too_many_pieces' });
    });

    it('neither a weekday nor holidays', async () => {
      expect(await rejected(a, pizzaEveningInput(a, { weekdays: [], holidays: false }))).toEqual({
        ok: false,
        error: 'no_days',
      });
    });

    it('a list without a dish, naming the component', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              twoPizzas(a),
              { ...oneDish(a.cola), selection: { mode: 'items', items: [] } },
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'no_items', component_index: 1 });
    });

    it('the same topping twice after normalising', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              oneDish(a.cola),
              twoPizzas(a, { included_toppings: ['Schinken', ' SCHINKEN'] }),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'topping_duplicate', component_index: 1 });
    });

    it('the same dish twice in one list', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              {
                ...oneDish(a.cola),
                selection: {
                  mode: 'items',
                  items: [
                    { item_id: a.cola, size_id: null },
                    { item_id: a.cola, size_id: null },
                  ],
                },
              },
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'item_duplicate', component_index: 0, item_ids: [a.cola] });
    });

    it('a dish with every size and one size at once', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              oneDish(a.penne),
              {
                ...oneDish(a.margherita),
                selection: {
                  mode: 'items',
                  items: [
                    { item_id: a.margherita, size_id: null },
                    { item_id: a.margherita, size_id: a.s28 },
                  ],
                },
              },
            ],
          }),
        ),
      ).toEqual({
        ok: false,
        error: 'overlapping_sizes',
        component_index: 1,
        item_ids: [a.margherita],
      });
    });

    it('a size of another category', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              twoPizzas(a, {
                selection: {
                  mode: 'category',
                  category_id: a.pizza,
                  size_id: a.sDrink,
                  excluded_item_ids: [],
                },
              }),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', component_index: 0, item_ids: [] });
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, { components: [oneDish(a.penne), oneDish(a.margherita, a.sDrink)] }),
        ),
      ).toEqual({
        ok: false,
        error: 'size_not_in_category',
        component_index: 1,
        item_ids: [a.margherita],
      });
    });

    it('a size the dish has no price for', async () => {
      expect(
        await rejected(a, pizzaEveningInput(a, { components: [oneDish(a.funghi, a.s32)] })),
      ).toEqual({
        ok: false,
        error: 'size_not_priced',
        component_index: 0,
        item_ids: [a.funghi],
      });
    });

    it('an exception outside the category', async () => {
      expect(
        await rejected(
          a,
          pizzaEveningInput(a, {
            components: [
              oneDish(a.cola),
              twoPizzas(a, {
                selection: {
                  mode: 'category',
                  category_id: a.pizza,
                  size_id: null,
                  excluded_item_ids: [a.penne],
                },
              }),
            ],
          }),
        ),
      ).toEqual({
        ok: false,
        error: 'exclude_outside_category',
        component_index: 1,
        item_ids: [a.penne],
      });
    });

    it.each<[string, (shop: OfferShop) => CreateComboOfferInput['components']]>([
      ['an unknown dish', (s) => [oneDish(randomUUID()), oneDish(s.cola)]],
      ['a removed dish', (s) => [oneDish(s.funghiGone)]],
      ['a removed size', (s) => [oneDish(s.margherita, s.sGone)]],
      [
        'an unknown category',
        (s) => [
          twoPizzas(s, {
            selection: {
              mode: 'category',
              category_id: randomUUID(),
              size_id: null,
              excluded_item_ids: [],
            },
          }),
        ],
      ],
    ])('not found: %s', async (_case, components) => {
      expect(await rejected(a, pizzaEveningInput(a, { components: components(a) }))).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('a removed category', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Alte Karte');
      const old = await seedCategory(migrator, shop.tenantId, shop.menuId, {
        name: 'Alte Karte',
        sortOrder: 9,
      });
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update menu_categories set archived_at = now() where id = $1`, [old]),
      );
      expect(
        await rejected(
          shop,
          pizzaEveningInput(shop, {
            components: [
              twoPizzas(shop, {
                selection: {
                  mode: 'category',
                  category_id: old,
                  size_id: null,
                  excluded_item_ids: [],
                },
              }),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('keeps restaurants apart', () => {
    it.each<[string, (other: OfferShop) => CreateComboOfferInput['components']]>([
      ['a dish', (o) => [oneDish(o.cola)]],
      ['a dish with its size', (o) => [oneDish(o.margherita, o.s28)]],
      ['a size for an own dish', (o) => [oneDish(a.margherita, o.s28)]],
      [
        'a category',
        (o) => [
          twoPizzas(o, {
            selection: {
              mode: 'category',
              category_id: o.pizza,
              size_id: null,
              excluded_item_ids: [],
            },
          }),
        ],
      ],
      [
        'a size in the own category',
        (o) => [
          twoPizzas(a, {
            selection: {
              mode: 'category',
              category_id: a.pizza,
              size_id: o.s32,
              excluded_item_ids: [],
            },
          }),
        ],
      ],
      [
        'an exception',
        (o) => [
          twoPizzas(a, {
            selection: {
              mode: 'category',
              category_id: a.pizza,
              size_id: null,
              excluded_item_ids: [o.salami],
            },
          }),
        ],
      ],
    ])('what belongs to the other restaurant is not found: %s', async (_case, components) => {
      const before = await comboFootprint(reader, b.tenantId);
      expect(await rejected(a, pizzaEveningInput(a, { components: components(b) }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await comboFootprint(reader, b.tenantId)).toEqual(before);
    });

    it('the same key in two restaurants makes two combos', async () => {
      const left = await seedOfferShop(migrator, 'Kombi Schlüssel Links');
      const right = await seedOfferShop(migrator, 'Kombi Schlüssel Rechts');
      const key = `combo-${randomUUID()}`;
      const leftId = await createdCombo(left, pizzaEveningInput(left, { idempotency_key: key }));
      const rightResult = await createCombo(
        right,
        pizzaEveningInput(right, { idempotency_key: key }),
      );
      if (!rightResult.ok) throw new Error(`test: combo not created (${rightResult.error})`);
      expect(rightResult.offerId).not.toBe(leftId);
      expect(
        (await withTenant(right.tenantId, (tx) => readComboOffers(tx))).map((c) => c.id),
      ).toEqual([rightResult.offerId]);
      expect(
        (await withTenant(left.tenantId, (tx) => readComboOffers(tx))).map((c) => c.id),
      ).toEqual([leftId]);
    });

    it('a combo of one restaurant is invisible to the other', async () => {
      const left = await seedOfferShop(migrator, 'Kombi Links');
      const right = await seedOfferShop(migrator, 'Kombi Rechts');
      const leftId = await createdCombo(left, pizzaEveningInput(left));
      const rightId = await createdCombo(
        right,
        pizzaEveningInput(right, { name: 'Rechts-Kombi (erfunden)', price_cents: 2500 }),
      );
      const asLeft = await withTenant(left.tenantId, (tx) => readComboOffers(tx));
      const asRight = await withTenant(right.tenantId, (tx) => readComboOffers(tx));
      expect(asLeft.map((c) => c.id)).toEqual([leftId]);
      expect(asRight.map((c) => c.id)).toEqual([rightId]);
      expect(JSON.stringify(asRight)).not.toContain(left.pizza);
      expect(await storedComponents(reader, right.tenantId, leftId)).toEqual([]);
    });
  });

  describe('is idempotent over the key', () => {
    it('the same request twice is one combo, one event', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Wiederholung');
      const input = pizzaEveningInput(shop);
      const first = await createCombo(shop, input);
      const second = await createCombo(shop, input);
      expect(first.ok).toBe(true);
      expect(second).toEqual(first);
      expect(await withTenant(shop.tenantId, (tx) => readComboOffers(tx))).toHaveLength(1);
      expect(await offerEvents(reader, shop.tenantId)).toHaveLength(1);
    });

    it('a repetition after the menu changed still gets the first answer', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Wiederholung Karte');
      const input = pizzaEveningInput(shop);
      const first = await createCombo(shop, input);
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update menu_items set archived_at = now() where id = $1`, [shop.cola]),
      );
      expect(await createCombo(shop, input)).toEqual(first);
    });

    it('the key with another content is refused', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Schlüssel');
      const key = `combo-${randomUUID()}`;
      await createdCombo(shop, pizzaEveningInput(shop, { idempotency_key: key }));
      expect(
        await rejected(shop, pizzaEveningInput(shop, { idempotency_key: key, price_cents: 2700 })),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(
        await rejected(
          shop,
          pizzaEveningInput(shop, {
            idempotency_key: key,
            components: [twoPizzas(shop, { quantity: 3 })],
          }),
        ),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('the key with other topping names is refused; the same names written differently are a repetition', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Schlüssel Beläge');
      const key = `combo-${randomUUID()}`;
      const first = await createCombo(shop, pizzaEveningInput(shop, { idempotency_key: key }));
      expect(
        await createCombo(
          shop,
          pizzaEveningInput(shop, {
            idempotency_key: key,
            components: [
              twoPizzas(shop, { included_toppings: ['schinken ', ' Pilze'] }),
              oneDish(shop.penne),
              oneDish(shop.cola, shop.sDrink),
            ],
          }),
        ),
      ).toEqual(first);
      expect(
        await rejected(
          shop,
          pizzaEveningInput(shop, {
            idempotency_key: key,
            components: [
              twoPizzas(shop, { included_toppings: ['Salami', 'Pilze'] }),
              oneDish(shop.penne),
              oneDish(shop.cola, shop.sDrink),
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('a key of another command is refused', async () => {
      const shop = await seedOfferShop(migrator, 'Kombi Fremder Schlüssel');
      const key = `combo-${randomUUID()}`;
      await seedOrderEvent(migrator, shop.tenantId, {
        orderId: null,
        type: 'menu_item.created',
        actor: OFFER_OWNER,
        idempotencyKey: key,
      });
      expect(await rejected(shop, pizzaEveningInput(shop, { idempotency_key: key }))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });
  });
});
