import {
  archiveOffer,
  readComboOffers,
  readOwnerLog,
  setOfferActive,
  updateComboOffer,
  updateOffer,
  type UpdateComboOfferResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedComboComponent,
  seedComboOffer,
  type DbClient,
} from '@fluvo/db/testing';
import type { UpdateComboOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  comboFootprint,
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
  createdOffer,
  MONDAY,
  OFFER_CHANGED_AT,
  OFFER_OWNER,
  offerDesk,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  storedEntryRows,
  storedOfferRow,
  type OfferShop,
} from './helpers/offer-shop.js';

// Aendern eines Kombi-Angebots (ADR 0065, Nachtrag 2026-11-19) gegen echtes PostgreSQL als `fluvo_app`: Name, Preis und
// Geltung als Patch, die Bestandteile nur als Ganzes. Neue Bestandteile archivieren die alten samt Auswahl und Belaegen
// (die Rechte erlauben nur `archived_at`), alles in einer Transaktion. Der Tagespreis-Befehl `updateOffer` aendert keine
// Kombi; An-/Ausschalten und Entfernen gelten bewusst fuer beide Arten. Erfundene Daten.

const CHANGED_ISO = OFFER_CHANGED_AT.toISOString();
const SHA256 = expect.stringMatching(/^[0-9a-f]{64}$/);

describe('updateComboOffer', () => {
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

  function update(shop: OfferShop, input: UpdateComboOfferInput): Promise<UpdateComboOfferResult> {
    return withTenant(shop.tenantId, (tx) =>
      updateComboOffer(tx, input, fixedDeps(OFFER_CHANGED_AT)),
    );
  }

  async function rejected(
    shop: OfferShop,
    input: UpdateComboOfferInput,
  ): Promise<UpdateComboOfferResult> {
    const before = await comboFootprint(reader, shop.tenantId);
    const result = await update(shop, input);
    expect(await comboFootprint(reader, shop.tenantId)).toEqual(before);
    return result;
  }

  async function shopWithCombo(label: string): Promise<{ shop: OfferShop; offerId: string }> {
    const shop = await seedOfferShop(migrator, label);
    return { shop, offerId: await createdCombo(shop, pizzaEveningInput(shop)) };
  }

  const change = (
    offerId: string,
    fields: Partial<UpdateComboOfferInput>,
  ): UpdateComboOfferInput => ({
    ...offerOwner,
    offer_id: offerId,
    idempotency_key: `combo-change-${randomUUID()}`,
    ...fields,
  });

  describe('changes', () => {
    it('name, price and validity, keeping the components', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Felder');
      const componentsBefore = await storedComponents(reader, shop.tenantId, offerId);
      const key = `combo-change-${randomUUID()}`;
      expect(
        await update(
          shop,
          change(offerId, {
            name: ' Familienabend (erfunden) ',
            price_cents: 2600,
            weekdays: [FRIDAY],
            holidays: false,
            idempotency_key: key,
          }),
        ),
      ).toEqual({ ok: true, changed: true });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        name: 'Familienabend (erfunden)',
        price_cents: 2600,
        weekdays: [FRIDAY],
        order_types: ['delivery', 'takeaway'],
      });
      expect(await storedComponents(reader, shop.tenantId, offerId)).toEqual(componentsBefore);
      const events = await offerEvents(reader, shop.tenantId);
      expect(events.at(-1)).toEqual({
        type: 'menu_offer.updated',
        order_id: null,
        actor: OFFER_OWNER,
        payload: {
          offer_id: offerId,
          kind: 'combo',
          name_changed: true,
          price_cents: { from: 2800, to: 2600 },
          weekdays: { from: [MONDAY, FRIDAY], to: [FRIDAY] },
          holidays: { from: true, to: false },
          components_replaced: false,
          requested: { name: true, price_cents: 2600, weekdays: [FRIDAY], holidays: false },
        },
        idempotency_key: key,
      });
      expect(JSON.stringify(events)).not.toContain('Familienabend');
    });

    it('the components as a whole: the old ones with their dishes and toppings are archived', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Teile');
      const [oldPizzas, oldPenne, oldCola] = await storedComponents(reader, shop.tenantId, offerId);
      if (oldPizzas === undefined || oldPenne === undefined || oldCola === undefined) {
        throw new Error('test: components missing');
      }
      // Umsortiert und geaendert: erst die Cola, dann eine Pizza mit einem anderen Belag.
      expect(
        await update(
          shop,
          change(offerId, {
            components: [
              oneDish(shop.cola, shop.sDrink),
              twoPizzas(shop, {
                quantity: 1,
                included_topping_count: 1,
                included_toppings: ['Oliven'],
              }),
            ],
          }),
        ),
      ).toEqual({ ok: true, changed: true });

      const rows = await storedComponents(reader, shop.tenantId, offerId);
      const active = rows.filter((r) => r.archived_at === null);
      const archived = rows.filter((r) => r.archived_at !== null);
      expect(active.map(({ id: _id, ...rest }) => rest)).toEqual([
        {
          sort_order: 0,
          quantity: 1,
          included_topping_count: 0,
          category_id: null,
          size_id: null,
          archived_at: null,
        },
        {
          sort_order: 1,
          quantity: 1,
          included_topping_count: 1,
          category_id: shop.pizza,
          size_id: shop.s32,
          archived_at: null,
        },
      ]);
      expect(archived.map((r) => [r.id, r.archived_at]).sort()).toEqual(
        [
          [oldPizzas.id, CHANGED_ISO],
          [oldPenne.id, CHANGED_ISO],
          [oldCola.id, CHANGED_ISO],
        ].sort(),
      );
      expect(await storedComponentItems(reader, shop.tenantId, oldPizzas.id)).toEqual([
        { item_id: shop.salami, size_id: null, role: 'exclude', archived_at: CHANGED_ISO },
      ]);
      expect(await storedToppings(reader, shop.tenantId, oldPizzas.id)).toEqual([
        { name: 'pilze', archived_at: CHANGED_ISO },
        { name: 'schinken', archived_at: CHANGED_ISO },
      ]);
      const newPizzas = active[1];
      if (newPizzas === undefined) throw new Error('test: new component missing');
      expect(await storedToppings(reader, shop.tenantId, newPizzas.id)).toEqual([
        { name: 'oliven', archived_at: null },
      ]);

      const [combo] = await withTenant(shop.tenantId, (tx) => readComboOffers(tx));
      expect(combo?.parts.map((p) => [p.quantity, p.category_id, p.included_toppings])).toEqual([
        [1, null, []],
        [1, shop.pizza, ['oliven']],
      ]);
      expect((await offerEvents(reader, shop.tenantId)).at(-1)?.payload).toEqual({
        offer_id: offerId,
        kind: 'combo',
        name_changed: false,
        components_replaced: true,
        requested: {
          name: false,
          components: [
            {
              quantity: 1,
              included_topping_count: 0,
              included_topping_name_count: 0,
              included_toppings_sha256: SHA256,
              category_id: null,
              size_id: null,
              items: [{ item_id: shop.cola, size_id: shop.sDrink, role: 'include' }],
            },
            {
              quantity: 1,
              included_topping_count: 1,
              included_topping_name_count: 1,
              included_toppings_sha256: SHA256,
              category_id: shop.pizza,
              size_id: shop.s32,
              items: [{ item_id: shop.salami, size_id: null, role: 'exclude' }],
            },
          ],
        },
      });
    });

    it('nothing when the request names what is stored', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Gleich');
      const before = await comboFootprint(reader, shop.tenantId);
      expect(
        await update(
          shop,
          change(offerId, {
            price_cents: 2800,
            components: [
              twoPizzas(shop, { included_toppings: ['schinken', 'Pilze '] }),
              oneDish(shop.penne),
              oneDish(shop.cola, shop.sDrink),
            ],
          }),
        ),
      ).toEqual({ ok: true, changed: false });
      expect(await comboFootprint(reader, shop.tenantId)).toEqual(before);
    });

    it('a switched-off combo', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Aus');
      await withTenant(shop.tenantId, (tx) =>
        setOfferActive(
          tx,
          { ...offerOwner, offer_id: offerId, active: false },
          fixedDeps(OFFER_CHANGED_AT),
        ),
      );
      expect(await update(shop, change(offerId, { price_cents: 2500 }))).toEqual({
        ok: true,
        changed: true,
      });
    });
  });

  describe('rejects with a reason and writes nothing', () => {
    it('the desk', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Annahme');
      expect(
        await rejected(shop, { ...change(offerId, { price_cents: 2500 }), ...offerDesk }),
      ).toEqual({ ok: false, error: 'forbidden' });
    });

    it('a request without a value', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Leer');
      expect(await rejected(shop, change(offerId, {}))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('no day left', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Tage');
      expect(await rejected(shop, change(offerId, { weekdays: [], holidays: false }))).toEqual({
        ok: false,
        error: 'no_days',
      });
    });

    it('no component or too many pieces', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Teile falsch');
      expect(await rejected(shop, change(offerId, { components: [] }))).toEqual({
        ok: false,
        error: 'no_components',
      });
      expect(
        await rejected(
          shop,
          change(offerId, {
            components: [twoPizzas(shop, { quantity: 20 }), oneDish(shop.cola)],
          }),
        ),
      ).toEqual({ ok: false, error: 'too_many_pieces' });
    });

    it('included toppings without a single name', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Belagnamen');
      expect(
        await rejected(
          shop,
          change(offerId, {
            components: [twoPizzas(shop, { included_topping_count: 1, included_toppings: [] })],
          }),
        ),
      ).toEqual({ ok: false, error: 'toppings_missing', component_index: 0 });
    });

    it('a component against the menu, naming it', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Karte');
      expect(
        await rejected(
          shop,
          change(offerId, { components: [oneDish(shop.cola), oneDish(shop.funghi, shop.s32)] }),
        ),
      ).toEqual({
        ok: false,
        error: 'size_not_priced',
        component_index: 1,
        item_ids: [shop.funghi],
      });
    });

    it('a daily price, a removed combo and an unknown offer are not found', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Art');
      const dailyId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await rejected(shop, change(dailyId, { price_cents: 650 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await rejected(shop, change(randomUUID(), { price_cents: 650 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      await withTenant(shop.tenantId, (tx) =>
        archiveOffer(tx, { ...offerOwner, offer_id: offerId }, fixedDeps(OFFER_CHANGED_AT)),
      );
      expect(await rejected(shop, change(offerId, { price_cents: 2500 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
    });
  });

  describe('keeps restaurants apart', () => {
    it('the combo of another restaurant is not found and stays untouched', async () => {
      const { shop: left, offerId: leftId } = await shopWithCombo('Kombi Ändern Links');
      const right = await seedOfferShop(migrator, 'Kombi Ändern Rechts');
      const leftBefore = await comboFootprint(reader, left.tenantId);
      expect(await rejected(right, change(leftId, { price_cents: 100 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await comboFootprint(reader, left.tenantId)).toEqual(leftBefore);
    });

    it('the combo of another restaurant with valid own components is not found; both stay untouched', async () => {
      const { shop: left, offerId: leftId } = await shopWithCombo('Kombi Ändern Fremd Teile L');
      const right = await seedOfferShop(migrator, 'Kombi Ändern Fremd Teile R');
      await createdCombo(right, pizzaEveningInput(right));
      const leftBefore = await comboFootprint(reader, left.tenantId);
      expect(
        await rejected(
          right,
          change(leftId, { components: [oneDish(right.cola), twoPizzas(right)] }),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await comboFootprint(reader, left.tenantId)).toEqual(leftBefore);
    });

    it.each<[string, (own: OfferShop, other: OfferShop) => UpdateComboOfferInput['components']]>([
      [
        'a category',
        (_own, o) => [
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
        (own, o) => [
          twoPizzas(own, {
            selection: {
              mode: 'category',
              category_id: own.pizza,
              size_id: o.s32,
              excluded_item_ids: [],
            },
          }),
        ],
      ],
      [
        'an exception',
        (own, o) => [
          twoPizzas(own, {
            selection: {
              mode: 'category',
              category_id: own.pizza,
              size_id: null,
              excluded_item_ids: [o.salami],
            },
          }),
        ],
      ],
      ['a size for an own dish', (own, o) => [oneDish(own.margherita, o.s28)]],
    ])('what belongs to the other restaurant is not found: %s', async (_case, components) => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Fremdes');
      const other = await seedOfferShop(migrator, 'Kombi Ändern Fremdes B');
      const otherBefore = await comboFootprint(reader, other.tenantId);
      expect(
        await rejected(shop, change(offerId, { components: components(shop, other) })),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await comboFootprint(reader, other.tenantId)).toEqual(otherBefore);
    });

    it('the same key in two restaurants changes each own combo', async () => {
      const { shop: left, offerId: leftId } = await shopWithCombo('Kombi Ändern Schlüssel L');
      const { shop: right, offerId: rightId } = await shopWithCombo('Kombi Ändern Schlüssel R');
      const key = `combo-change-${randomUUID()}`;
      expect(
        await update(left, change(leftId, { price_cents: 2500, idempotency_key: key })),
      ).toEqual({ ok: true, changed: true });
      const leftAfter = await comboFootprint(reader, left.tenantId);
      expect(
        await update(right, change(rightId, { price_cents: 2400, idempotency_key: key })),
      ).toEqual({ ok: true, changed: true });
      expect((await storedOfferRow(reader, right.tenantId, rightId))?.price_cents).toBe(2400);
      expect(await comboFootprint(reader, left.tenantId)).toEqual(leftAfter);
    });

    it('dishes of another restaurant are not found', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Fremd');
      const other = await seedOfferShop(migrator, 'Kombi Ändern Fremd B');
      expect(await rejected(shop, change(offerId, { components: [oneDish(other.cola)] }))).toEqual({
        ok: false,
        error: 'not_found',
      });
    });
  });

  describe('is idempotent over the key', () => {
    it('the same change twice is one change, one event', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Wiederholung');
      const input = change(offerId, { price_cents: 2500, components: [oneDish(shop.cola)] });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      const after = await comboFootprint(reader, shop.tenantId);
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      expect(await comboFootprint(reader, shop.tenantId)).toEqual(after);
    });

    it('a repetition after the menu changed or the combo was removed gets the first answer', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Wiederholung Karte');
      const input = change(offerId, { components: [oneDish(shop.cola, shop.sDrink)] });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update menu_items set archived_at = now() where id = $1`, [shop.cola]),
      );
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      await withTenant(shop.tenantId, (tx) =>
        archiveOffer(tx, { ...offerOwner, offer_id: offerId }, fixedDeps(OFFER_CHANGED_AT)),
      );
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
    });

    it('a key that belongs to another offer command is refused', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Fremder Schlüssel');
      const dailyKey = `offer-${randomUUID()}`;
      const dailyId = await createdOffer(shop, pizzaDayInput(shop, { idempotency_key: dailyKey }));
      const dailyUpdateKey = `offer-update-${randomUUID()}`;
      expect(
        await withTenant(shop.tenantId, (tx) =>
          updateOffer(
            tx,
            { ...offerOwner, offer_id: dailyId, price_cents: 650, idempotency_key: dailyUpdateKey },
            fixedDeps(OFFER_CHANGED_AT),
          ),
        ),
      ).toEqual({ ok: true, changed: true });
      const comboKey = `combo-${randomUUID()}`;
      await createdCombo(shop, pizzaEveningInput(shop, { idempotency_key: comboKey }));
      for (const key of [dailyKey, dailyUpdateKey, comboKey]) {
        expect(
          await rejected(shop, change(offerId, { price_cents: 650, idempotency_key: key })),
        ).toEqual({ ok: false, error: 'idempotency_key_reused' });
      }
    });

    it('the key with other topping names is refused', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Schlüssel Beläge');
      const input = change(offerId, {
        components: [twoPizzas(shop, { included_toppings: ['Oliven', 'Pilze'] })],
      });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      expect(
        await rejected(shop, {
          ...input,
          components: [twoPizzas(shop, { included_toppings: ['Salami', 'Pilze'] })],
        }),
      ).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('the same topping names written differently are a repetition: first answer, nothing written again', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Schlüssel Schreibweise');
      const input = change(offerId, {
        components: [twoPizzas(shop, { included_toppings: ['Oliven', 'Pilze'] })],
      });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      const after = await comboFootprint(reader, shop.tenantId);
      expect(
        await update(shop, {
          ...input,
          components: [twoPizzas(shop, { included_toppings: ['  pilze', 'OLIVEN '] })],
        }),
      ).toEqual({ ok: true, changed: true });
      expect(await comboFootprint(reader, shop.tenantId)).toEqual(after);
    });

    it('the key with another content is refused', async () => {
      const { shop, offerId } = await shopWithCombo('Kombi Ändern Schlüssel');
      const input = change(offerId, { price_cents: 2500 });
      await update(shop, input);
      expect(await rejected(shop, { ...input, price_cents: 2400 })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });
  });
});

describe('a combo and the daily price commands', () => {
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

  // Eine Kombi direkt in der Datenbank, unabhaengig vom Kombi-Befehl: ein Bestandteil, zwei Pizzen.
  async function seededCombo(shop: OfferShop): Promise<string> {
    const offerId = await seedComboOffer(migrator, shop.tenantId, { priceCents: 1800 });
    await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      categoryId: shop.pizza,
      quantity: 2,
    });
    return offerId;
  }

  it('updateOffer does not change a combo', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi Tagespreis-Befehl');
    const offerId = await seededCombo(shop);
    const before = await comboFootprint(reader, shop.tenantId);
    const entriesBefore = await storedEntryRows(reader, shop.tenantId, offerId);
    const deps = fixedDeps(OFFER_CHANGED_AT);
    expect(
      await withTenant(shop.tenantId, (tx) =>
        updateOffer(
          tx,
          { ...offerOwner, offer_id: offerId, add_items: [{ item_id: shop.cola, size_id: null }] },
          deps,
        ),
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(
      await withTenant(shop.tenantId, (tx) =>
        updateOffer(tx, { ...offerOwner, offer_id: offerId, price_cents: 100 }, deps),
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(await comboFootprint(reader, shop.tenantId)).toEqual(before);
    expect(await storedEntryRows(reader, shop.tenantId, offerId)).toEqual(entriesBefore);
  });

  it('switching off, on and removing work for a combo too', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi An Aus');
    const offerId = await seededCombo(shop);
    const deps = fixedDeps(OFFER_CHANGED_AT);
    const stored = () => storedOfferRow(reader, shop.tenantId, offerId);

    expect(
      await withTenant(shop.tenantId, (tx) =>
        setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: false }, deps),
      ),
    ).toEqual({ ok: true, changed: true });
    expect((await stored())?.active).toBe(false);

    expect(
      await withTenant(shop.tenantId, (tx) =>
        setOfferActive(tx, { ...offerOwner, offer_id: offerId, active: true }, deps),
      ),
    ).toEqual({ ok: true, changed: true });
    expect((await stored())?.active).toBe(true);

    expect(
      await withTenant(shop.tenantId, (tx) =>
        archiveOffer(tx, { ...offerOwner, offer_id: offerId }, deps),
      ),
    ).toEqual({ ok: true, changed: true });
    expect((await stored())?.archived_at).toBe(CHANGED_ISO);
    expect((await offerEvents(reader, shop.tenantId)).map((e) => [e.type, e.payload])).toEqual([
      ['menu_offer.active_changed', { offer_id: offerId, active: false }],
      ['menu_offer.active_changed', { offer_id: offerId, active: true }],
      ['menu_offer.archived', { offer_id: offerId }],
    ]);
  });

  it('the owner log reads the creation and the change of a combo', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi Protokoll');
    const offerId = await createdCombo(shop, pizzaEveningInput(shop));
    await withTenant(shop.tenantId, (tx) =>
      updateComboOffer(
        tx,
        { ...offerOwner, offer_id: offerId, price_cents: 2500, components: [oneDish(shop.cola)] },
        fixedDeps(OFFER_CHANGED_AT),
      ),
    );
    const log = await withTenant(shop.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'menu', limit: 50 }),
    );
    expect(log.brokenEventIds).toEqual([]);
    expect(log.page.entries.map((e) => e.change)).toEqual([
      {
        type: 'menu_offer.updated',
        offer: 'Pizza-Abend (erfunden)',
        name_changed: false,
        price: { from_cents: 2800, to_cents: 2500 },
        dishes_added: 0,
        dishes_removed: 0,
        dishes_resized: 0,
        exceptions_added: 0,
        exceptions_removed: 0,
        components_changed: true,
      },
      { type: 'menu_offer.created', offer: 'Pizza-Abend (erfunden)', price_cents: 2800 },
    ]);
  });
});

describe('readComboOffers', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('only active combos with their active components; daily prices and broken combos stay out', async () => {
    const shop = await seedOfferShop(migrator, 'Kombi Lesen Filter');
    const t = shop.tenantId;
    const good = await createdCombo(shop, pizzaEveningInput(shop));
    await createdOffer(shop, pizzaDayInput(shop));
    await seedComboOffer(migrator, t, { name: 'Aus (erfunden)', active: false });
    await seedComboOffer(migrator, t, {
      name: 'Entfernt (erfunden)',
      archivedAt: '2026-11-10T10:00:00.000Z',
    });
    // Ohne aktiven Bestandteil wirkt eine Kombi nicht.
    const empty = await seedComboOffer(migrator, t, { name: 'Leer (erfunden)' });
    await seedComboComponent(migrator, t, {
      offerId: empty,
      categoryId: shop.pizza,
      archivedAt: '2026-11-10T10:00:00.000Z',
    });
    // Zwanzig Stueck in einem Bestandteil und eines im zweiten: ueber der Grenze, wirkt nicht.
    const tooBig = await seedComboOffer(migrator, t, { name: 'Zu groß (erfunden)' });
    await seedComboComponent(migrator, t, {
      offerId: tooBig,
      categoryId: shop.pizza,
      quantity: 20,
    });
    await seedComboComponent(migrator, t, {
      offerId: tooBig,
      categoryId: shop.pasta,
      sortOrder: 1,
    });

    const combos = await withTenant(t, (tx) => readComboOffers(tx));
    expect(combos.map((c) => c.id)).toEqual([good]);
  });

  it('a restaurant reads only its own combos', async () => {
    const left = await seedOfferShop(migrator, 'Kombi Lesen Links');
    const right = await seedOfferShop(migrator, 'Kombi Lesen Rechts');
    const leftId = await createdCombo(left, pizzaEveningInput(left));
    // Rechts eine eigene Kombi mit einem Bestandteil.
    const rightId = await seedComboOffer(migrator, right.tenantId, { name: 'Rechts (erfunden)' });
    await seedComboComponent(migrator, right.tenantId, {
      offerId: rightId,
      categoryId: right.pizza,
      quantity: 3,
    });
    const asLeft = await withTenant(left.tenantId, (tx) => readComboOffers(tx));
    const asRight = await withTenant(right.tenantId, (tx) => readComboOffers(tx));
    expect(asLeft.map((c) => [c.id, c.parts.length])).toEqual([[leftId, 3]]);
    expect(asRight.map((c) => [c.id, c.parts.map((p) => p.quantity)])).toEqual([[rightId, [3]]]);
    await runAsTenant(migrator, left.tenantId, async () => {
      // Gegenprobe: Die Kombi von links hat Bestandteile, die rechts nicht sieht.
      const res = await migrator.query(
        `select count(*)::int as n from offer_combo_components where offer_id = $1`,
        [leftId],
      );
      expect(res.rows[0]).toEqual({ n: 3 });
    });
  });
});
