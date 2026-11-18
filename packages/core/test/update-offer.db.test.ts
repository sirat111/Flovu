import { createMenuCategory, updateOffer, type UpdateOfferResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import type { UpdateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  createdOffer,
  favouritesInput,
  MONDAY,
  OFFER_CHANGED_AT,
  OFFER_OWNER,
  offerChangeEvents,
  offerDesk,
  offerFootprint,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  storedEntryRows,
  storedOfferRow,
  type OfferShop,
} from './helpers/offer-shop.js';

// Aendern eines Tagespreis-Angebots (ADR 0065 Punkt 2) gegen echtes PostgreSQL als `fluvo_app`, Uhr und IDs
// hereingereicht: Name, Preis, Wochentage und Bestellarten als Patch, Gerichte nur als Zugaenge und Abgaenge. Ein
// Abgang archiviert den Eintrag, ein Zugang legt eine neue Zeile an; nichts wird wiederbelebt. Geprueft wird gegen den
// gespeicherten Bestand plus Patch. Jede Ablehnung ist typisiert und schreibt nichts. Das Ereignis traegt nur IDs und
// Zahlen (ADR 0052). Fremdes ist `not_found` und bleibt unberuehrt. Erfundene Namen und Daten.

const CHANGED_AT_ISO = '2026-11-15T10:45:00.000Z';

describe('updateOffer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let pizzaDayA: string;
  let favouritesA: string;
  let pizzaDayB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'A');
    b = await seedOfferShop(migrator, 'B');
    pizzaDayA = await createdOffer(a, pizzaDayInput(a));
    favouritesA = await createdOffer(a, favouritesInput(a));
    pizzaDayB = await createdOffer(b, pizzaDayInput(b));
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  type Patch = Omit<UpdateOfferInput, 'role' | 'actor' | 'offer_id' | 'idempotency_key'>;

  function change(offerId: string, patch: Patch, key?: string): UpdateOfferInput {
    return {
      ...offerOwner,
      offer_id: offerId,
      ...patch,
      idempotency_key: key ?? `offer-update-${randomUUID()}`,
    };
  }

  function update(shop: OfferShop, input: UpdateOfferInput): Promise<UpdateOfferResult> {
    return withTenant(shop.tenantId, (tx) => updateOffer(tx, input, fixedDeps(OFFER_CHANGED_AT)));
  }

  async function rejected(shop: OfferShop, input: UpdateOfferInput): Promise<UpdateOfferResult> {
    const before = await offerFootprint(reader, shop.tenantId);
    const result = await update(shop, input);
    expect(await offerFootprint(reader, shop.tenantId)).toEqual(before);
    return result;
  }

  const entries = (shop: OfferShop, offerId: string) =>
    storedEntryRows(reader, shop.tenantId, offerId).then((rows) =>
      rows.map(({ id: _id, ...row }) => row),
    );
  const events = (shop: OfferShop) => offerChangeEvents(reader, shop.tenantId);

  // Nach Gericht, „jede Groesse“ zuerst, dann nach Groesse — wie Befehl und Ereignis sortieren.
  const sortedEntries = <T extends { item_id: string; size_id: string | null }>(rows: T[]): T[] =>
    [...rows].sort((x, y) => {
      if (x.item_id !== y.item_id) return x.item_id < y.item_id ? -1 : 1;
      if (x.size_id === y.size_id) return 0;
      if (x.size_id === null) return -1;
      if (y.size_id === null) return 1;
      return x.size_id < y.size_id ? -1 : 1;
    });

  describe('stores', () => {
    it('a new price, with an event of ids and numbers only', async () => {
      const shop = await seedOfferShop(migrator, 'Preis');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      expect(await update(shop, change(offerId, { price_cents: 650 }, key))).toEqual({
        ok: true,
        changed: true,
      });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toEqual({
        name: 'Pizzatag (erfunden)',
        price_cents: 650,
        weekdays: [MONDAY],
        order_types: ['delivery', 'pickup'],
        active: true,
        category_id: shop.pizza,
        size_id: shop.s28,
        archived_at: null,
      });
      expect(await events(shop)).toEqual([
        {
          type: 'menu_offer.updated',
          order_id: null,
          actor: OFFER_OWNER,
          payload: {
            offer_id: offerId,
            name_changed: false,
            price_cents: { from: 700, to: 650 },
            items_added: [],
            items_removed: [],
            requested: { name: false, price_cents: 650 },
          },
          idempotency_key: key,
        },
      ]);
    });

    it('a new name, trimmed, and keeps it out of the event', async () => {
      const shop = await seedOfferShop(migrator, 'Name');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await update(shop, change(offerId, { name: '  Montagspizza   (erfunden) ' }))).toEqual(
        { ok: true, changed: true },
      );
      expect((await storedOfferRow(reader, shop.tenantId, offerId))?.name).toBe(
        'Montagspizza (erfunden)',
      );
      const stored = await events(shop);
      expect(stored.map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: true,
          items_added: [],
          items_removed: [],
          requested: { name: true },
        },
      ]);
      expect(JSON.stringify(stored)).not.toContain('Montagspizza');
      expect(JSON.stringify(stored)).not.toContain('Pizzatag');
    });

    it('new weekdays and order types, sorted', async () => {
      const shop = await seedOfferShop(migrator, 'Geltung');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await update(
          shop,
          change(offerId, { weekdays: [5, MONDAY, 3], order_types: ['takeaway', 'pickup'] }),
        ),
      ).toEqual({ ok: true, changed: true });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        weekdays: [1, 3, 5],
        order_types: ['pickup', 'takeaway'],
      });
      expect((await events(shop)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: false,
          weekdays: { from: [1], to: [1, 3, 5] },
          order_types: { from: ['delivery', 'pickup'], to: ['pickup', 'takeaway'] },
          items_added: [],
          items_removed: [],
          requested: { name: false, weekdays: [1, 3, 5], order_types: ['pickup', 'takeaway'] },
        },
      ]);
    });

    it('an exception added, as a new row in small letters', async () => {
      const shop = await seedOfferShop(migrator, 'Ausnahme dazu');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await update(shop, change(offerId, { add_excluded_item_ids: [shop.funghi.toUpperCase()] })),
      ).toEqual({ ok: true, changed: true });
      expect(await entries(shop, offerId)).toEqual(
        sortedEntries([
          { item_id: shop.salami, size_id: null, role: 'exclude', archived_at: null },
          { item_id: shop.funghi, size_id: null, role: 'exclude', archived_at: null },
        ]),
      );
      expect((await events(shop)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: false,
          items_added: [{ item_id: shop.funghi, size_id: null, role: 'exclude' }],
          items_removed: [],
          requested: { name: false },
        },
      ]);
    });

    it('an exception taken back: the row stays, archived at the handed-in time', async () => {
      const shop = await seedOfferShop(migrator, 'Ausnahme weg');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await update(shop, change(offerId, { remove_excluded_item_ids: [shop.salami] })),
      ).toEqual({ ok: true, changed: true });
      expect(await entries(shop, offerId)).toEqual([
        { item_id: shop.salami, size_id: null, role: 'exclude', archived_at: CHANGED_AT_ISO },
      ]);
      expect((await events(shop)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: false,
          items_added: [],
          items_removed: [{ item_id: shop.salami, size_id: null, role: 'exclude' }],
          requested: { name: false },
        },
      ]);
    });

    it('a list with a dish added in a size and another removed', async () => {
      const shop = await seedOfferShop(migrator, 'Liste');
      const offerId = await createdOffer(shop, favouritesInput(shop));
      expect(
        await update(
          shop,
          change(offerId, {
            add_items: [{ item_id: shop.margherita, size_id: shop.s32 }],
            remove_items: [{ item_id: shop.cola, size_id: null }],
          }),
        ),
      ).toEqual({ ok: true, changed: true });
      expect(await entries(shop, offerId)).toEqual(
        sortedEntries([
          { item_id: shop.margherita, size_id: shop.s28, role: 'include', archived_at: null },
          { item_id: shop.margherita, size_id: shop.s32, role: 'include', archived_at: null },
          { item_id: shop.cola, size_id: null, role: 'include', archived_at: CHANGED_AT_ISO },
        ]),
      );
      expect((await events(shop)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: false,
          items_added: [{ item_id: shop.margherita, size_id: shop.s32, role: 'include' }],
          items_removed: [{ item_id: shop.cola, size_id: null, role: 'include' }],
          requested: { name: false },
        },
      ]);
    });

    it('every part at once, in one event', async () => {
      const shop = await seedOfferShop(migrator, 'Alles');
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const added = sortedEntries([
        { item_id: shop.salami, size_id: shop.s28, role: 'include' },
        { item_id: shop.penne, size_id: null, role: 'include' },
      ]);
      expect(
        await update(
          shop,
          change(offerId, {
            name: 'Wochenmitte (erfunden)',
            price_cents: 750,
            weekdays: [3],
            order_types: ['delivery'],
            add_items: [
              { item_id: shop.penne, size_id: null },
              { item_id: shop.salami, size_id: shop.s28 },
            ],
            remove_items: [{ item_id: shop.margherita, size_id: shop.s28 }],
          }),
        ),
      ).toEqual({ ok: true, changed: true });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        name: 'Wochenmitte (erfunden)',
        price_cents: 750,
        weekdays: [3],
        order_types: ['delivery'],
      });
      expect(
        (await entries(shop, offerId))
          .filter((e) => e.archived_at === null)
          .map(({ archived_at: _active, ...entry }) => entry),
      ).toEqual(sortedEntries([...added, { item_id: shop.cola, size_id: null, role: 'include' }]));
      const stored = await events(shop);
      expect(stored.map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: true,
          price_cents: { from: 800, to: 750 },
          weekdays: { from: [1], to: [3] },
          order_types: { from: ['delivery', 'pickup'], to: ['delivery'] },
          items_added: added,
          items_removed: [{ item_id: shop.margherita, size_id: shop.s28, role: 'include' }],
          requested: {
            name: true,
            price_cents: 750,
            weekdays: [3],
            order_types: ['delivery'],
          },
        },
      ]);
      expect(JSON.stringify(stored)).not.toContain('Wochenmitte');
    });

    it('a dish taken back and added again as a new row; the archived one stays archived', async () => {
      const shop = await seedOfferShop(migrator, 'Wieder dazu');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const [first] = await storedEntryRows(reader, shop.tenantId, offerId);
      expect(
        await update(shop, change(offerId, { remove_excluded_item_ids: [shop.salami] })),
      ).toMatchObject({ ok: true });
      expect(await update(shop, change(offerId, { add_excluded_item_ids: [shop.salami] }))).toEqual(
        { ok: true, changed: true },
      );
      const rows = await storedEntryRows(reader, shop.tenantId, offerId);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual({ ...first, archived_at: CHANGED_AT_ISO });
      expect(rows[1]).toMatchObject({ item_id: shop.salami, role: 'exclude', archived_at: null });
      expect(rows[1]?.id).not.toBe(first?.id);
    });

    it('every size of a dish replaced by one size in one patch', async () => {
      const shop = await seedOfferShop(migrator, 'Ersetzen');
      const offerId = await createdOffer(shop, favouritesInput(shop));
      expect(
        await update(
          shop,
          change(offerId, {
            remove_items: [{ item_id: shop.cola, size_id: null }],
            add_items: [{ item_id: shop.cola, size_id: shop.sDrink }],
          }),
        ),
      ).toEqual({ ok: true, changed: true });
      expect((await entries(shop, offerId)).filter((e) => e.item_id === shop.cola)).toEqual([
        { item_id: shop.cola, size_id: null, role: 'include', archived_at: CHANGED_AT_ISO },
        { item_id: shop.cola, size_id: shop.sDrink, role: 'include', archived_at: null },
      ]);
    });

    it('a change of an offer that is off', async () => {
      const shop = await seedOfferShop(migrator, 'Aus');
      const offerId = await createdOffer(shop, pizzaDayInput(shop, { active: false }));
      expect(await update(shop, change(offerId, { price_cents: 600 }))).toEqual({
        ok: true,
        changed: true,
      });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        price_cents: 600,
        active: false,
      });
    });
  });

  describe('without an effective change', () => {
    it('answers stored days and order types in another order as unchanged, without an event', async () => {
      const shop = await seedOfferShop(migrator, 'Andere Reihenfolge');
      const offerId = await createdOffer(
        shop,
        pizzaDayInput(shop, { weekdays: [1, 5], order_types: ['delivery', 'pickup', 'takeaway'] }),
      );
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        weekdays: [1, 5],
        order_types: ['delivery', 'pickup', 'takeaway'],
      });
      const before = await offerFootprint(reader, shop.tenantId);
      expect(
        await update(
          shop,
          change(offerId, { weekdays: [5, 1], order_types: ['takeaway', 'pickup', 'delivery'] }),
        ),
      ).toEqual({ ok: true, changed: false });
      expect(await offerFootprint(reader, shop.tenantId)).toEqual(before);
      expect(await events(shop)).toEqual([]);
    });

    it('answers unchanged and writes no event', async () => {
      const shop = await seedOfferShop(migrator, 'Unverändert');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const before = await offerFootprint(reader, shop.tenantId);
      expect(
        await update(
          shop,
          change(offerId, {
            name: ' Pizzatag   (erfunden)',
            price_cents: 700,
            weekdays: [MONDAY],
            order_types: ['delivery', 'pickup'],
            add_excluded_item_ids: [],
            remove_excluded_item_ids: [],
          }),
        ),
      ).toEqual({ ok: true, changed: false });
      expect(await offerFootprint(reader, shop.tenantId)).toEqual(before);
      expect(await events(shop)).toEqual([]);
    });
  });

  describe('rejects and writes nothing', () => {
    it('the order desk', async () => {
      expect(
        await rejected(a, { ...change(pizzaDayA, { price_cents: 650 }), ...offerDesk }),
      ).toEqual({ ok: false, error: 'forbidden' });
    });

    it('input outside the schema, a fixed field and a patch for the other kind of selection', async () => {
      const outside: unknown[] = [
        { ...change(pizzaDayA, { price_cents: 650 }), name: '   ' },
        { ...change(pizzaDayA, { price_cents: 650 }), category_id: a.pasta },
        { ...change(pizzaDayA, { price_cents: 650 }), size_id: a.s32 },
        { ...change(pizzaDayA, { price_cents: 650 }), selection: { mode: 'items', items: [] } },
        { ...offerOwner, offer_id: pizzaDayA },
      ];
      for (const input of outside) {
        // Die Grenze prueft der Befehl selbst; der Test reicht bewusst Ungeprueftes herein.
        expect(await rejected(a, input as UpdateOfferInput)).toEqual({
          ok: false,
          error: 'invalid_input',
        });
      }
      expect(
        await rejected(a, change(pizzaDayA, { add_items: [{ item_id: a.funghi, size_id: null }] })),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(await rejected(a, change(favouritesA, { add_excluded_item_ids: [a.funghi] }))).toEqual(
        { ok: false, error: 'invalid_input' },
      );
    });

    it('the same entry added and taken back in one patch', async () => {
      expect(
        await rejected(
          a,
          change(pizzaDayA, {
            add_excluded_item_ids: [a.salami],
            remove_excluded_item_ids: [a.salami.toUpperCase()],
          }),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
      expect(
        await rejected(
          a,
          change(favouritesA, {
            add_items: [{ item_id: a.cola, size_id: null }],
            remove_items: [{ item_id: a.cola, size_id: null }],
          }),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('an unknown or removed offer', async () => {
      const shop = await seedOfferShop(migrator, 'Entfernt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update offers set archived_at = now() where id = $1`, [offerId]),
      );
      expect(await rejected(shop, change(offerId, { price_cents: 650 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await rejected(shop, change(randomUUID(), { price_cents: 650 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('an unknown or removed dish or size as addition', async () => {
      const additions: Patch[] = [
        { add_items: [{ item_id: randomUUID(), size_id: null }] },
        { add_items: [{ item_id: a.funghiGone, size_id: null }] },
        { add_items: [{ item_id: a.funghi, size_id: randomUUID() }] },
        { add_items: [{ item_id: a.funghi, size_id: a.sGone }] },
      ];
      for (const patch of additions) {
        expect(await rejected(a, change(favouritesA, patch))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      for (const id of [randomUUID(), a.funghiGone]) {
        expect(await rejected(a, change(pizzaDayA, { add_excluded_item_ids: [id] }))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
    });

    it('taking back an entry that is not there', async () => {
      expect(
        await rejected(a, change(pizzaDayA, { remove_excluded_item_ids: [a.funghi] })),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(
        await rejected(
          a,
          change(favouritesA, { remove_items: [{ item_id: a.margherita, size_id: null }] }),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(
        await rejected(
          a,
          change(favouritesA, { remove_items: [{ item_id: a.margherita, size_id: a.s32 }] }),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('taking back an entry that was taken back already', async () => {
      const shop = await seedOfferShop(migrator, 'Doppelt weg');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(
        await update(shop, change(offerId, { remove_excluded_item_ids: [shop.salami] })),
      ).toMatchObject({ ok: true });
      expect(
        await rejected(shop, change(offerId, { remove_excluded_item_ids: [shop.salami] })),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('a size of another category or at a dish of a category without sizes', async () => {
      expect(
        await rejected(
          a,
          change(favouritesA, {
            add_items: [
              { item_id: a.funghi, size_id: a.sDrink },
              { item_id: a.penne, size_id: a.s28 },
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'size_not_in_category', item_ids: [a.funghi, a.penne].sort() });
    });

    it('a size the dish has no price for', async () => {
      expect(
        await rejected(
          a,
          change(favouritesA, { add_items: [{ item_id: a.salami, size_id: a.s32 }] }),
        ),
      ).toEqual({ ok: false, error: 'size_not_priced', item_ids: [a.salami] });
    });

    it('an exception outside the category', async () => {
      expect(
        await rejected(a, change(pizzaDayA, { add_excluded_item_ids: [a.penne, a.funghi] })),
      ).toEqual({ ok: false, error: 'exclude_outside_category', item_ids: [a.penne] });
    });

    it('every size of a dish next to a stored size of it, and the other way round', async () => {
      expect(
        await rejected(
          a,
          change(favouritesA, { add_items: [{ item_id: a.margherita, size_id: null }] }),
        ),
      ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [a.margherita] });
      expect(
        await rejected(
          a,
          change(favouritesA, { add_items: [{ item_id: a.cola, size_id: a.sDrink }] }),
        ),
      ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [a.cola] });
      expect(
        await rejected(
          a,
          change(favouritesA, {
            add_items: [
              { item_id: a.funghi, size_id: null },
              { item_id: a.funghi, size_id: a.s28 },
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'overlapping_sizes', item_ids: [a.funghi] });
    });

    it('an addition that is there already, and the same addition twice', async () => {
      expect(
        await rejected(
          a,
          change(favouritesA, { add_items: [{ item_id: a.margherita, size_id: a.s28 }] }),
        ),
      ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [a.margherita] });
      expect(
        await rejected(a, change(pizzaDayA, { add_excluded_item_ids: [a.salami.toUpperCase()] })),
      ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [a.salami] });
      expect(
        await rejected(a, change(pizzaDayA, { add_excluded_item_ids: [a.funghi, a.funghi] })),
      ).toEqual({ ok: false, error: 'item_duplicate', item_ids: [a.funghi] });
    });

    it('a list left without a dish', async () => {
      expect(
        await rejected(
          a,
          change(favouritesA, {
            remove_items: [
              { item_id: a.margherita, size_id: a.s28 },
              { item_id: a.cola, size_id: null },
            ],
          }),
        ),
      ).toEqual({ ok: false, error: 'no_items' });
    });
  });

  describe('idempotency', () => {
    it('answers a repeat with the same key and input as before, without a second change or event, even if the addition stands now', async () => {
      const shop = await seedOfferShop(migrator, 'Wiederholung');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const input = change(offerId, { price_cents: 650, add_excluded_item_ids: [shop.funghi] });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      const before = await offerFootprint(reader, shop.tenantId);
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      expect(await offerFootprint(reader, shop.tenantId)).toEqual(before);
      expect(await events(shop)).toHaveLength(1);
      // Reihenfolge und Schreibweise der IDs machen keinen anderen Vorgang.
      expect(
        await rejected(shop, {
          ...input,
          add_excluded_item_ids: [shop.funghi.toUpperCase()],
        }),
      ).toEqual({ ok: true, changed: true });
    });

    it('answers a repeat after the offer was removed as before', async () => {
      const shop = await seedOfferShop(migrator, 'Später entfernt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const input = change(offerId, { price_cents: 650 });
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update offers set archived_at = now() where id = $1`, [offerId]),
      );
      expect(await rejected(shop, input)).toEqual({ ok: true, changed: true });
    });

    it('rejects the same key with another change', async () => {
      const shop = await seedOfferShop(migrator, 'Anderer Inhalt');
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const key = `offer-update-${randomUUID()}`;
      const input = change(
        offerId,
        { price_cents: 650, add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] },
        key,
      );
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      const others: UpdateOfferInput[] = [
        { ...input, price_cents: 600 },
        { ...input, add_items: [{ item_id: shop.funghi, size_id: null }] },
        { ...input, add_items: [] },
        { ...input, remove_items: [{ item_id: shop.cola, size_id: null }] },
        change(offerId, { add_items: [{ item_id: shop.funghi, size_id: shop.s28 }] }, key),
      ];
      for (const other of others) {
        expect(await rejected(shop, other)).toEqual({
          ok: false,
          error: 'idempotency_key_reused',
        });
      }
      // Angefragte Tage, die die erste Anfrage nicht nannte, machen einen anderen Vorgang.
      expect(await rejected(shop, { ...input, weekdays: [2] })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      // Der Name steht bewusst nicht im Ereignis (ADR 0052), nur ob einer angefragt war.
      expect(await rejected(shop, { ...input, name: 'Neuer Name (erfunden)' })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('compares the requested values, also those that changed nothing; only the name itself stays unseen', async () => {
      const shop = await seedOfferShop(migrator, 'Angefragt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      // Preis, Tage und Bestellarten wie gespeichert, nur der Name neu.
      const input = change(
        offerId,
        {
          name: 'Montagspizza (erfunden)',
          price_cents: 700,
          weekdays: [MONDAY],
          order_types: ['pickup', 'delivery'],
        },
        key,
      );
      expect(await update(shop, input)).toEqual({ ok: true, changed: true });
      expect((await events(shop)).map((e) => e.payload)).toEqual([
        {
          offer_id: offerId,
          name_changed: true,
          items_added: [],
          items_removed: [],
          requested: {
            name: true,
            price_cents: 700,
            weekdays: [1],
            order_types: ['delivery', 'pickup'],
          },
        },
      ]);
      const others: UpdateOfferInput[] = [
        { ...input, price_cents: 1000 },
        { ...input, weekdays: [MONDAY, 2] },
        { ...input, order_types: ['pickup'] },
        change(offerId, { name: 'Montagspizza (erfunden)' }, key),
      ];
      for (const other of others) {
        expect(await rejected(shop, other)).toEqual({
          ok: false,
          error: 'idempotency_key_reused',
        });
      }
      expect(
        await rejected(shop, { ...input, weekdays: [MONDAY], order_types: ['delivery', 'pickup'] }),
      ).toEqual({ ok: true, changed: true });
      expect(await rejected(shop, { ...input, name: 'Anderer Name (erfunden)' })).toEqual({
        ok: true,
        changed: true,
      });
    });

    it('rejects the key of another offer or another command', async () => {
      const shop = await seedOfferShop(migrator, 'Fremder Schlüssel');
      const first = await createdOffer(shop, pizzaDayInput(shop));
      const second = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      expect(await update(shop, change(first, { price_cents: 650 }, key))).toMatchObject({
        ok: true,
      });
      expect(await rejected(shop, change(second, { price_cents: 650 }, key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });

      const categoryKey = `offer-update-${randomUUID()}`;
      const category = await withTenant(shop.tenantId, (tx) =>
        createMenuCategory(
          tx,
          { ...offerOwner, name: `Aktion ${categoryKey.slice(-6)}`, idempotency_key: categoryKey },
          fixedDeps(OFFER_CHANGED_AT),
        ),
      );
      expect(category.ok).toBe(true);
      expect(await rejected(shop, change(first, { price_cents: 600 }, categoryKey))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('treats a stored change event of another form under the key as another command, without throwing', async () => {
      const shop = await seedOfferShop(migrator, 'Andere Form');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const key = `offer-update-${randomUUID()}`;
      await seedOrderEvent(migrator, shop.tenantId, {
        orderId: null,
        type: 'menu_offer.updated',
        actor: OFFER_OWNER,
        idempotencyKey: key,
        payload: { offer_id: offerId, price: 'sechs Euro fünfzig' },
      });
      expect(await rejected(shop, change(offerId, { price_cents: 650 }, key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('rejects the same addition under another key as there already', async () => {
      const shop = await seedOfferShop(migrator, 'Neuer Schlüssel');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const patch: Patch = { add_excluded_item_ids: [shop.funghi] };
      expect(await update(shop, change(offerId, patch))).toMatchObject({ ok: true });
      expect(await rejected(shop, change(offerId, patch))).toEqual({
        ok: false,
        error: 'item_duplicate',
        item_ids: [shop.funghi],
      });
    });
  });

  describe('two restaurants', () => {
    it('treats an offer of another restaurant as unknown and leaves it untouched', async () => {
      const beforeB = await offerFootprint(reader, b.tenantId);
      expect(await rejected(a, change(pizzaDayB, { price_cents: 100 }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await rejected(a, change(pizzaDayB, { remove_excluded_item_ids: [b.salami] })),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await offerFootprint(reader, b.tenantId)).toEqual(beforeB);
      expect(await storedOfferRow(reader, b.tenantId, pizzaDayB)).toMatchObject({
        price_cents: 700,
      });
    });

    it('treats a dish or size of another restaurant as unknown, also next to an own one', async () => {
      const beforeB = await offerFootprint(reader, b.tenantId);
      const patches: [string, Patch][] = [
        [favouritesA, { add_items: [{ item_id: b.funghi, size_id: null }] }],
        [favouritesA, { add_items: [{ item_id: a.funghi, size_id: b.s28 }] }],
        [
          favouritesA,
          {
            add_items: [
              { item_id: a.funghi, size_id: a.s28 },
              { item_id: b.salami, size_id: null },
            ],
          },
        ],
        [pizzaDayA, { add_excluded_item_ids: [b.funghi] }],
        [pizzaDayA, { remove_excluded_item_ids: [b.salami] }],
      ];
      for (const [offerId, patch] of patches) {
        expect(await rejected(a, change(offerId, patch))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      expect(await offerFootprint(reader, b.tenantId)).toEqual(beforeB);
    });

    it('does not let A add an own dish or exception to an offer of B', async () => {
      const favouritesB = await createdOffer(b, favouritesInput(b));
      const beforeB = await offerFootprint(reader, b.tenantId);
      expect(
        await rejected(
          a,
          change(favouritesB, { add_items: [{ item_id: a.funghi, size_id: a.s28 }] }),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await rejected(a, change(pizzaDayB, { add_excluded_item_ids: [a.funghi] }))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await offerFootprint(reader, b.tenantId)).toEqual(beforeB);
    });

    it('lets each restaurant use the same key for its own change', async () => {
      const key = `offer-update-${randomUUID()}`;
      expect(await update(a, change(pizzaDayA, { price_cents: 690 }, key))).toEqual({
        ok: true,
        changed: true,
      });
      expect(await update(b, change(pizzaDayB, { price_cents: 680 }, key))).toEqual({
        ok: true,
        changed: true,
      });
      expect((await storedOfferRow(reader, a.tenantId, pizzaDayA))?.price_cents).toBe(690);
      expect((await storedOfferRow(reader, b.tenantId, pizzaDayB))?.price_cents).toBe(680);
    });
  });
});
