import {
  archiveMenuItem,
  archiveOffer,
  changeMenuItemDetails,
  readOwnerOffers,
  removeCategorySize,
  removeMenuCategory,
  removeMenuItemSizePrice,
  setOfferActive,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedCategory,
  seedCategorySize,
  seedItem,
  seedVariant,
  tenantBindingOf,
  tenantTableNames,
  type DbClient,
} from '@fluvo/db/testing';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDailyPriceOffers } from '../src/offer-reads.js';
import { dailyPriceFor, type OfferTarget } from '../src/offer-pricing.js';
import { fixedDeps } from './helpers/clock.js';
import {
  createdOffer,
  favouritesInput,
  OFFER_CHANGED_AT,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Leseweg der Inhaber-Seite „Angebote“ (ADR 0065 Punkt 2) gegen echtes PostgreSQL als `fluvo_app`: alle nicht
// entfernten Angebote, auch ausgeschaltete, mit Kategorie, Groesse und Eintraegen, wie sie heute auf der Karte stehen,
// den Hinweisen der Rechnung und dem, was nicht mehr stimmt. Die Karte wird ueber ihre eigenen Befehle veraendert.
// Erfundene Namen und Daten.

const deps = fixedDeps(OFFER_CHANGED_AT);

describe('readOwnerOffers', () => {
  let migrator: DbClient;
  let tenantTables: ReadonlySet<string>;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Ohne Angabe ein Sonntag (2026-11-15): Die Angebote der Liste gelten montags.
  const read = (shop: OfferShop, now: Date = OFFER_CHANGED_AT): Promise<OwnerOffersResponse> =>
    withTenant(shop.tenantId, (tx) => readOwnerOffers(tx, now));

  async function onMenu<T>(shop: OfferShop, command: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(shop.tenantId, command);
  }

  describe('the list', () => {
    it('lists both kinds with what they point to, sorted by name', async () => {
      const shop = await seedOfferShop(migrator, 'Liste');
      const pizzaDay = await createdOffer(shop, pizzaDayInput(shop));
      const favourites = await createdOffer(shop, favouritesInput(shop));
      expect(await read(shop)).toEqual({
        offers: [
          {
            id: favourites,
            name: 'Lieblinge (erfunden)',
            price_cents: 800,
            weekdays: [1],
            holidays: false,
            order_types: ['delivery', 'pickup'],
            active: true,
            selection: { mode: 'items' },
            entries: [
              {
                item: {
                  id: shop.cola,
                  name: 'Cola (erfunden)',
                  item_number: null,
                  archived: false,
                },
                size: null,
                role: 'include',
              },
              {
                item: {
                  id: shop.margherita,
                  name: 'Pizza Margherita (erfunden)',
                  item_number: null,
                  archived: false,
                },
                size: { id: shop.s28, name: '28 cm', archived: false },
                role: 'include',
              },
            ],
            matched_item_count: 2,
            // Die Cola kostet 3,00 €: Dort wirkt ein Preis von 8,00 € nicht.
            not_cheaper_items: [{ id: shop.cola, item_number: null, name: 'Cola (erfunden)' }],
            applies_today: false,
          },
          {
            id: pizzaDay,
            name: 'Pizzatag (erfunden)',
            price_cents: 700,
            weekdays: [1],
            holidays: false,
            order_types: ['delivery', 'pickup'],
            active: true,
            selection: {
              mode: 'category',
              category: { id: shop.pizza, name: 'Pizza', archived: false },
              size: { id: shop.s28, name: '28 cm', archived: false },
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
            // Margherita und Funghi in 28 cm; die Salami ist ausgenommen, die alte Pizza von der Karte genommen.
            matched_item_count: 2,
            not_cheaper_items: [],
            applies_today: false,
          },
        ],
        upcoming_holidays: [],
        incomplete: [],
      });
    });

    it('shows a switched-off offer, leaves out a removed one and names the item number', async () => {
      const shop = await seedOfferShop(migrator, 'Aus und entfernt');
      const calzone = await seedItem(migrator, shop.tenantId, shop.pizza, {
        name: 'Calzone (erfunden)',
        itemNumber: '23',
      });
      await seedVariant(migrator, shop.tenantId, calzone, { name: '28 cm', priceCents: 1150 });
      const off = await createdOffer(
        shop,
        favouritesInput(shop, {
          name: 'Ausgeschaltet (erfunden)',
          price_cents: 600,
          selection: { mode: 'items', items: [{ item_id: calzone, size_id: null }] },
        }),
      );
      const removed = await createdOffer(
        shop,
        pizzaDayInput(shop, { name: 'Entfernt (erfunden)' }),
      );
      expect(
        await onMenu(shop, (tx) =>
          setOfferActive(tx, { ...offerOwner, offer_id: off, active: false }, deps),
        ),
      ).toMatchObject({ ok: true });
      expect(
        await onMenu(shop, (tx) => archiveOffer(tx, { ...offerOwner, offer_id: removed }, deps)),
      ).toMatchObject({ ok: true });

      const result = await read(shop);
      expect(result.offers.map((o) => o.id)).toEqual([off]);
      expect(result.offers[0]).toMatchObject({
        active: false,
        entries: [
          {
            item: { id: calzone, name: 'Calzone (erfunden)', item_number: '23', archived: false },
            size: null,
            role: 'include',
          },
        ],
        matched_item_count: 1,
        not_cheaper_items: [],
      });
      expect(result.incomplete).toEqual([]);
    });

    it('names a dish of the category outside the entries where the offer does not work, with its number', async () => {
      const shop = await seedOfferShop(migrator, 'Nicht guenstiger mit Nummer');
      const calzone = await seedItem(migrator, shop.tenantId, shop.pizza, {
        name: 'Calzone (erfunden)',
        itemNumber: '23',
      });
      await seedVariant(migrator, shop.tenantId, calzone, { name: '28 cm', priceCents: 650 });
      await createdOffer(shop, pizzaDayInput(shop));
      const result = await read(shop);
      // 6,50 € liegt unter dem Angebotspreis von 7,00 €; Margherita und Funghi in 28 cm kosten mehr.
      expect(result.offers[0]).toMatchObject({
        matched_item_count: 3,
        not_cheaper_items: [{ id: calzone, item_number: '23', name: 'Calzone (erfunden)' }],
      });
      expect(result.incomplete).toEqual([]);
    });
  });

  describe('what no longer fits, each case on its own', () => {
    it('a removed category', async () => {
      const shop = await seedOfferShop(migrator, 'Kategorie entfernt');
      const desserts = await seedCategory(migrator, shop.tenantId, shop.menuId, {
        name: 'Desserts',
        sortOrder: 3,
      });
      const offerId = await createdOffer(
        shop,
        pizzaDayInput(shop, {
          selection: {
            mode: 'category',
            category_id: desserts,
            size_id: null,
            excluded_item_ids: [],
          },
        }),
      );
      expect(
        await onMenu(shop, (tx) =>
          removeMenuCategory(tx, { ...offerOwner, category_id: desserts }, deps),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      expect(result.offers[0]?.selection).toEqual({
        mode: 'category',
        category: { id: desserts, name: 'Desserts', archived: true },
        size: null,
      });
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'category_archived' }]);
    });

    it('a removed size of the offer', async () => {
      const shop = await seedOfferShop(migrator, 'Groesse entfernt');
      const offerId = await createdOffer(
        shop,
        pizzaDayInput(shop, {
          price_cents: 1000,
          selection: {
            mode: 'category',
            category_id: shop.pizza,
            size_id: shop.s32,
            excluded_item_ids: [],
          },
        }),
      );
      expect((await read(shop)).offers[0]?.matched_item_count).toBe(1);
      expect(
        await onMenu(shop, (tx) =>
          removeCategorySize(tx, { ...offerOwner, size_id: shop.s32 }, deps),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      expect(result.offers[0]).toMatchObject({
        selection: { mode: 'category', size: { id: shop.s32, name: '32 cm', archived: true } },
        matched_item_count: 0,
      });
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'size_archived' }]);
    });

    it('a removed size of an entry', async () => {
      const shop = await seedOfferShop(migrator, 'Eintragsgroesse entfernt');
      const offerId = await createdOffer(
        shop,
        favouritesInput(shop, {
          price_cents: 250,
          selection: {
            mode: 'items',
            items: [
              { item_id: shop.margherita, size_id: shop.s32 },
              { item_id: shop.cola, size_id: null },
            ],
          },
        }),
      );
      expect(
        await onMenu(shop, (tx) =>
          removeCategorySize(tx, { ...offerOwner, size_id: shop.s32 }, deps),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      expect(result.offers[0]?.entries).toContainEqual({
        item: {
          id: shop.margherita,
          name: 'Pizza Margherita (erfunden)',
          item_number: null,
          archived: false,
        },
        size: { id: shop.s32, name: '32 cm', archived: true },
        role: 'include',
      });
      expect(result.offers[0]?.matched_item_count).toBe(1);
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'size_archived' }]);
    });

    it('an entry whose dish was taken off the menu', async () => {
      const shop = await seedOfferShop(migrator, 'Gericht entfernt');
      const offerId = await createdOffer(shop, favouritesInput(shop, { price_cents: 250 }));
      expect(
        await onMenu(shop, (tx) =>
          archiveMenuItem(tx, { ...offerOwner, item_id: shop.margherita }, deps),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      expect(result.offers[0]?.entries.find((e) => e.item.id === shop.margherita)?.item).toEqual({
        id: shop.margherita,
        name: 'Pizza Margherita (erfunden)',
        item_number: null,
        archived: true,
      });
      expect(result.offers[0]?.matched_item_count).toBe(1);
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'item_archived' }]);
    });

    it('an entry whose size no longer belongs to the category of its moved dish', async () => {
      const shop = await seedOfferShop(migrator, 'Gericht umgehaengt');
      const newPizza = await seedCategory(migrator, shop.tenantId, shop.menuId, {
        name: 'Pizza Neu',
        sortOrder: 3,
      });
      await seedCategorySize(migrator, shop.tenantId, newPizza, { name: '28 cm', sortOrder: 0 });
      await seedCategorySize(migrator, shop.tenantId, newPizza, { name: '32 cm', sortOrder: 1 });
      const offerId = await createdOffer(shop, favouritesInput(shop, { price_cents: 250 }));
      expect(
        await onMenu(shop, (tx) =>
          changeMenuItemDetails(
            tx,
            { ...offerOwner, item_id: shop.margherita, category_id: newPizza },
            deps,
          ),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      // Die Margherita hat ihren Preis in „28 cm“ der neuen Kategorie; der Eintrag nennt die alte Groesse.
      expect(result.offers[0]?.matched_item_count).toBe(1);
      expect(result.incomplete).toEqual([
        { offer_id: offerId, problem: 'size_not_in_item_category' },
      ]);
    });

    it('a list that no longer selects any dish', async () => {
      const shop = await seedOfferShop(migrator, 'Liste leer');
      const offerId = await createdOffer(
        shop,
        favouritesInput(shop, {
          price_cents: 250,
          selection: { mode: 'items', items: [{ item_id: shop.margherita, size_id: shop.s28 }] },
        }),
      );
      expect(
        await onMenu(shop, (tx) =>
          removeMenuItemSizePrice(
            tx,
            { ...offerOwner, item_id: shop.margherita, size_id: shop.s28 },
            deps,
          ),
        ),
      ).toMatchObject({ ok: true });
      const result = await read(shop);
      expect(result.offers[0]).toMatchObject({ matched_item_count: 0, not_cheaper_items: [] });
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'no_effective_item' }]);
    });

    it('a category offer that matches no dish today, whether the category is empty or every dish excluded', async () => {
      const shop = await seedOfferShop(migrator, 'Kategorie ohne Treffer');
      const desserts = await seedCategory(migrator, shop.tenantId, shop.menuId, {
        name: 'Desserts',
        sortOrder: 3,
      });
      const empty = await createdOffer(
        shop,
        pizzaDayInput(shop, {
          name: 'Leere Kategorie (erfunden)',
          selection: {
            mode: 'category',
            category_id: desserts,
            size_id: null,
            excluded_item_ids: [],
          },
        }),
      );
      const allExcluded = await createdOffer(
        shop,
        pizzaDayInput(shop, {
          name: 'Alle ausgenommen (erfunden)',
          selection: {
            mode: 'category',
            category_id: shop.pizza,
            size_id: shop.s28,
            excluded_item_ids: [shop.margherita, shop.salami, shop.funghi],
          },
        }),
      );
      const result = await read(shop);
      expect(result.offers.map((o) => o.matched_item_count)).toEqual([0, 0]);
      expect(result.incomplete).toEqual([
        { offer_id: allExcluded, problem: 'no_effective_item' },
        { offer_id: empty, problem: 'no_effective_item' },
      ]);
    });

    it('an excluded dish taken off the menu is no reason to repair the offer', async () => {
      const shop = await seedOfferShop(migrator, 'Ausnahme entfernt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await onMenu(shop, (tx) =>
          archiveMenuItem(tx, { ...offerOwner, item_id: shop.salami }, deps),
        ),
      ).toMatchObject({ ok: true, changed: true });
      const result = await read(shop);
      expect(result.offers[0]?.entries).toEqual([
        {
          item: {
            id: shop.salami,
            name: 'Pizza Salami (erfunden)',
            item_number: null,
            archived: true,
          },
          size: null,
          role: 'exclude',
        },
      ]);
      expect(result.offers[0]?.id).toBe(offerId);
      expect(result.incomplete).toEqual([]);
    });

    it('an offer that is cheaper for none of its dishes', async () => {
      const shop = await seedOfferShop(migrator, 'Nie guenstiger');
      const offerId = await createdOffer(shop, favouritesInput(shop, { price_cents: 950 }));
      const result = await read(shop);
      expect(result.offers[0]).toMatchObject({
        matched_item_count: 2,
        // Beide ohne Nummer: nach Namen.
        not_cheaper_items: [
          { id: shop.cola, item_number: null, name: 'Cola (erfunden)' },
          { id: shop.margherita, item_number: null, name: 'Pizza Margherita (erfunden)' },
        ],
      });
      expect(result.incomplete).toEqual([{ offer_id: offerId, problem: 'never_cheaper' }]);
    });
  });

  describe('the hint agrees with the bill', () => {
    it('for every variant: listed as not cheaper exactly where the bill does not apply the offer', async () => {
      const shop = await seedOfferShop(migrator, 'Deckungsgleich');
      // 9,50 € ist genau der Preis der Margherita in 28 cm: gleich ist nicht guenstiger.
      await createdOffer(
        shop,
        favouritesInput(shop, {
          price_cents: 950,
          selection: {
            mode: 'items',
            items: [
              { item_id: shop.margherita, size_id: null },
              { item_id: shop.cola, size_id: null },
            ],
          },
        }),
      );
      // 10,20 € liegt zwischen den Pizzen: unter der Salami (ausgenommen), ueber Margherita und Funghi.
      await createdOffer(shop, pizzaDayInput(shop, { price_cents: 1020 }));
      // Die Varianten, wie sie auf der Karte stehen: jede nicht entfernte eines nicht entfernten Gerichts, mit Kategorie,
      // Groesse und Preis — gelesen, nicht abgeschrieben.
      const { owner, bill, targets } = await withTenant(shop.tenantId, async (tx) => ({
        owner: await readOwnerOffers(tx, OFFER_CHANGED_AT),
        bill: (await readDailyPriceOffers(tx, '2026-11-16')).offers,
        targets: (
          await tx.execute<OfferTarget>(sql`
            select v.item_id, i.category_id, v.size_id, v.price_cents::int as price_cents
              from menu_item_variants v
              join menu_items i on i.id = v.item_id
             where v.archived_at is null and i.archived_at is null
          `)
        ).rows,
      }));
      expect(new Set(targets.map((t) => t.item_id))).toEqual(
        new Set([shop.margherita, shop.salami, shop.funghi, shop.penne, shop.cola]),
      );
      expect(targets).toHaveLength(6);
      const monday = { business_date: '2026-11-16', order_type: 'pickup' } as const;
      for (const offer of owner.offers) {
        const rule = bill.find((o) => o.id === offer.id);
        if (rule === undefined) throw new Error('test: offer missing in the bill');
        const cheapRule = { ...rule, price_cents: 1 };
        for (const item of new Set(targets.map((t) => t.item_id))) {
          const variants = targets.filter((t) => t.item_id === item);
          const selected = variants.filter(
            (t) =>
              dailyPriceFor(t, { offers: [cheapRule], on: monday, is_holiday: false }).kind ===
              'offer',
          );
          const failing = selected.filter(
            (t) =>
              dailyPriceFor(t, { offers: [rule], on: monday, is_holiday: false }).kind === 'none',
          );
          expect(offer.not_cheaper_items.some((dish) => dish.id === item)).toBe(failing.length > 0);
        }
        const matched = new Set(
          targets
            .filter(
              (t) =>
                dailyPriceFor(t, { offers: [cheapRule], on: monday, is_holiday: false }).kind ===
                'offer',
            )
            .map((t) => t.item_id),
        );
        expect(offer.matched_item_count).toBe(matched.size);
      }
      expect(owner.offers).toHaveLength(2);
    });
  });

  // „Gilt heute nicht“: Der Tag ist der Geschaeftstag des Restaurants zu der hereingereichten Uhr (ADR 0065 Punkt 5),
  // mit seiner Zeitzone und Tagesgrenze. November in Europe/Berlin ist UTC+1; die Angebote der Liste gelten montags.
  describe('applies today', () => {
    const MONDAY_NOON = new Date('2026-11-16T11:00:00.000Z');
    const WEDNESDAY_NOON = new Date('2026-11-18T11:00:00.000Z');
    // Dienstag 00:30 und 04:30 in Berlin; die Tagesgrenze liegt per Vorgabe um 04:00.
    const TUESDAY_0030 = new Date('2026-11-16T23:30:00.000Z');
    const TUESDAY_0430 = new Date('2026-11-17T03:30:00.000Z');

    async function appliesAt(shop: OfferShop, now: Date): Promise<readonly boolean[]> {
      return (await read(shop, now)).offers.map((offer) => offer.applies_today);
    }

    it('a Monday offer applies on a Monday and not on a Wednesday', async () => {
      const shop = await seedOfferShop(migrator, 'Heute Montag');
      await createdOffer(shop, pizzaDayInput(shop));
      expect(await appliesAt(shop, MONDAY_NOON)).toEqual([true]);
      expect(await appliesAt(shop, WEDNESDAY_NOON)).toEqual([false]);
    });

    it('after midnight and before the day boundary the day before counts', async () => {
      const shop = await seedOfferShop(migrator, 'Heute nach Mitternacht');
      await createdOffer(shop, pizzaDayInput(shop));
      expect(await appliesAt(shop, TUESDAY_0030)).toEqual([true]);
      expect(await appliesAt(shop, TUESDAY_0430)).toEqual([false]);
    });

    it('counts the weekday only, not whether the offer is switched on', async () => {
      const shop = await seedOfferShop(migrator, 'Heute ausgeschaltet');
      const off = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await onMenu(shop, (tx) =>
          setOfferActive(tx, { ...offerOwner, offer_id: off, active: false }, deps),
        ),
      ).toMatchObject({ ok: true });
      expect(await appliesAt(shop, MONDAY_NOON)).toEqual([true]);
    });

    it('two restaurants: each counts its own day boundary', async () => {
      const a = await seedOfferShop(migrator, 'Heute Mandant A');
      const b = await seedOfferShop(migrator, 'Heute Mandant B');
      await createdOffer(a, pizzaDayInput(a));
      await createdOffer(b, pizzaDayInput(b));
      await runAsTenant(migrator, b.tenantId, async () => {
        await migrator.query(`update tenants set business_day_cutoff = '00:00' where id = $1`, [
          b.tenantId,
        ]);
      });
      // Dienstag 00:30: Bei A ist noch Montag, bei B schon Dienstag.
      expect(await appliesAt(a, TUESDAY_0030)).toEqual([true]);
      expect(await appliesAt(b, TUESDAY_0030)).toEqual([false]);
    });
  });

  describe('two restaurants', () => {
    it('B sees nothing of A, not even in what no longer fits', async () => {
      const a = await seedOfferShop(migrator, 'Mandant A');
      const b = await seedOfferShop(migrator, 'Mandant B');
      const offerA = await createdOffer(
        a,
        favouritesInput(a, { name: 'Geheimangebot A (erfunden)', price_cents: 2000 }),
      );
      const offerB = await createdOffer(b, pizzaDayInput(b));
      const asA = await read(a);
      const asB = await read(b);
      expect(asA.offers.map((o) => o.id)).toEqual([offerA]);
      expect(asA.incomplete).toEqual([{ offer_id: offerA, problem: 'never_cheaper' }]);
      expect(asB.offers.map((o) => o.id)).toEqual([offerB]);
      expect(asB.incomplete).toEqual([]);
      const seenByB = JSON.stringify(asB);
      for (const secret of [offerA, 'Geheimangebot', a.margherita, a.cola, a.pizza]) {
        expect(seenByB).not.toContain(secret);
      }
    });
  });

  describe('the shape of the queries', () => {
    async function recorded(shop: OfferShop) {
      return withTenant(shop.tenantId, async (tx) => {
        const recording = recordStatements(tx);
        await readOwnerOffers(recording.tx, OFFER_CHANGED_AT);
        return recording.statements;
      });
    }

    it('the number of queries does not grow with the number of offers', async () => {
      const few = await seedOfferShop(migrator, 'Wenige');
      await createdOffer(few, pizzaDayInput(few));
      const many = await seedOfferShop(migrator, 'Viele');
      for (let i = 0; i < 6; i += 1) {
        await createdOffer(many, favouritesInput(many, { name: `Angebot ${i} (erfunden)` }));
      }
      const fewStatements = await recorded(few);
      const manyStatements = await recorded(many);
      expect(
        (await withTenant(many.tenantId, (tx) => readOwnerOffers(tx, OFFER_CHANGED_AT))).offers,
      ).toHaveLength(6);
      expect(manyStatements.length).toBe(fewStatements.length);
      expect(manyStatements.length).toBeLessThanOrEqual(4);
    });

    it('binds every tenant table it reads to the tenant in the text of the query', async () => {
      const shop = await seedOfferShop(migrator, 'Gebunden');
      await createdOffer(shop, pizzaDayInput(shop));
      await createdOffer(shop, favouritesInput(shop));
      const statements = await recorded(shop);
      const bindings = statements.map((s) => tenantBindingOf(s, tenantTables));
      const reads = new Set(bindings.flatMap((b) => b.reads.map((r) => r.table)));
      expect([...reads].sort()).toEqual(
        expect.arrayContaining([
          'menu_categories',
          'menu_category_sizes',
          'menu_item_variants',
          'menu_items',
          'offer_items',
          'offers',
        ]),
      );
      expect(bindings.flatMap((b) => b.unbound.map((r) => r.table))).toEqual([]);
    });
  });
});
