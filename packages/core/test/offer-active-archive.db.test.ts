import {
  archiveOffer,
  readOwnerLog,
  setOfferActive,
  updateOffer,
  type ArchiveOfferResult,
  type SetOfferActiveResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import type { ArchiveOfferInput, SetOfferActiveInput, UserRole } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  createdOffer,
  favouritesInput,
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

// Ein- und Ausschalten und Entfernen eines Tagespreis-Angebots (ADR 0065 Punkt 2) gegen echtes PostgreSQL als
// `fluvo_app`, Uhr hereingereicht. Beides ist idempotent ueber den Zustand wie bei den Karten-Befehlen: derselbe Stand
// noch einmal ist `changed: false` ohne Ereignis. Entfernen heisst archivieren, die Eintraege bleiben stehen;
// wiederhergestellt wird nicht. Das Inhaber-Protokoll nennt das Angebot mit dem Namen aus `offers`, auch nach dem
// Entfernen, und nie ein Angebot eines anderen Restaurants. Erfundene Namen und Daten.

const CHANGED_AT_ISO = '2026-11-15T10:45:00.000Z';

describe('switching an offer on and off and removing it', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let offerB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Schalten A');
    b = await seedOfferShop(migrator, 'Schalten B');
    offerB = await createdOffer(b, pizzaDayInput(b));
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  type Session = { readonly role: UserRole; readonly actor: string };

  function switchTo(shop: OfferShop, offerId: string, active: boolean, role: Session = offerOwner) {
    const input: SetOfferActiveInput = { ...role, offer_id: offerId, active };
    return withTenant<SetOfferActiveResult>(shop.tenantId, (tx) =>
      setOfferActive(tx, input, fixedDeps(OFFER_CHANGED_AT)),
    );
  }

  function archive(
    shop: OfferShop,
    offerId: string,
    role: Session = offerOwner,
    at = OFFER_CHANGED_AT,
  ) {
    const input: ArchiveOfferInput = { ...role, offer_id: offerId };
    return withTenant<ArchiveOfferResult>(shop.tenantId, (tx) =>
      archiveOffer(tx, input, fixedDeps(at)),
    );
  }

  async function unchanged<T>(shop: OfferShop, run: () => Promise<T>): Promise<T> {
    const before = await offerFootprint(reader, shop.tenantId);
    const result = await run();
    expect(await offerFootprint(reader, shop.tenantId)).toEqual(before);
    return result;
  }

  const events = (shop: OfferShop) => offerChangeEvents(reader, shop.tenantId);

  describe('setOfferActive', () => {
    it('switches off and on again, each with an event of the id only', async () => {
      const shop = await seedOfferShop(migrator, 'An und aus');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await switchTo(shop, offerId, false)).toEqual({ ok: true, changed: true });
      expect((await storedOfferRow(reader, shop.tenantId, offerId))?.active).toBe(false);
      expect(await switchTo(shop, offerId, true)).toEqual({ ok: true, changed: true });
      expect((await storedOfferRow(reader, shop.tenantId, offerId))?.active).toBe(true);
      expect(await events(shop)).toEqual([
        {
          type: 'menu_offer.active_changed',
          order_id: null,
          actor: OFFER_OWNER,
          payload: { offer_id: offerId, active: false },
          idempotency_key: null,
        },
        {
          type: 'menu_offer.active_changed',
          order_id: null,
          actor: OFFER_OWNER,
          payload: { offer_id: offerId, active: true },
          idempotency_key: null,
        },
      ]);
      expect(JSON.stringify(await events(shop))).not.toContain('Pizzatag');
    });

    it('answers the same state again as unchanged, without an event', async () => {
      const shop = await seedOfferShop(migrator, 'Schon an');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await unchanged(shop, () => switchTo(shop, offerId, true))).toEqual({
        ok: true,
        changed: false,
      });
      expect(await switchTo(shop, offerId, false)).toMatchObject({ changed: true });
      expect(await unchanged(shop, () => switchTo(shop, offerId, false))).toEqual({
        ok: true,
        changed: false,
      });
      expect(await events(shop)).toHaveLength(1);
    });

    it('rejects the order desk, an unknown, a removed and a foreign offer, and invalid input', async () => {
      const shop = await seedOfferShop(migrator, 'Schalten abgelehnt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      const removed = await createdOffer(shop, pizzaDayInput(shop));
      expect(await archive(shop, removed)).toMatchObject({ ok: true });
      const beforeB = await offerFootprint(reader, b.tenantId);
      expect(await unchanged(shop, () => switchTo(shop, offerId, false, offerDesk))).toEqual({
        ok: false,
        error: 'forbidden',
      });
      for (const id of [randomUUID(), removed, offerB]) {
        expect(await unchanged(shop, () => switchTo(shop, id, false))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      expect(await offerFootprint(reader, b.tenantId)).toEqual(beforeB);
      expect((await storedOfferRow(reader, b.tenantId, offerB))?.active).toBe(true);
      expect(await unchanged(shop, () => switchTo(shop, 'kein-angebot', false))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });
  });

  describe('archiveOffer', () => {
    it('removes at the handed-in time, keeps the entries and writes an event of the id only', async () => {
      const shop = await seedOfferShop(migrator, 'Entfernen');
      const offerId = await createdOffer(shop, favouritesInput(shop));
      const entriesBefore = await storedEntryRows(reader, shop.tenantId, offerId);
      expect(await archive(shop, offerId)).toEqual({ ok: true, changed: true });
      expect(await storedOfferRow(reader, shop.tenantId, offerId)).toMatchObject({
        name: 'Lieblinge (erfunden)',
        active: true,
        archived_at: CHANGED_AT_ISO,
      });
      expect(await storedEntryRows(reader, shop.tenantId, offerId)).toEqual(entriesBefore);
      expect(await events(shop)).toEqual([
        {
          type: 'menu_offer.archived',
          order_id: null,
          actor: OFFER_OWNER,
          payload: { offer_id: offerId },
          idempotency_key: null,
        },
      ]);
    });

    it('answers a second removal as unchanged, keeps the first time and writes no second event', async () => {
      const shop = await seedOfferShop(migrator, 'Zweimal entfernen');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await archive(shop, offerId)).toEqual({ ok: true, changed: true });
      expect(
        await unchanged(shop, () =>
          archive(shop, offerId, offerOwner, new Date('2026-11-20T08:00:00.000Z')),
        ),
      ).toEqual({ ok: true, changed: false });
      expect((await storedOfferRow(reader, shop.tenantId, offerId))?.archived_at).toBe(
        CHANGED_AT_ISO,
      );
      expect(await events(shop)).toHaveLength(1);
    });

    it('lets a removed offer be neither changed nor switched', async () => {
      const shop = await seedOfferShop(migrator, 'Entfernt bleibt');
      const offerId = await createdOffer(shop, pizzaDayInput(shop));
      expect(await archive(shop, offerId)).toMatchObject({ ok: true });
      expect(
        await unchanged(shop, () =>
          withTenant(shop.tenantId, (tx) =>
            updateOffer(
              tx,
              {
                ...offerOwner,
                offer_id: offerId,
                price_cents: 650,
                idempotency_key: `offer-update-${randomUUID()}`,
              },
              fixedDeps(OFFER_CHANGED_AT),
            ),
          ),
        ),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(await unchanged(shop, () => switchTo(shop, offerId, false))).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect((await storedOfferRow(reader, shop.tenantId, offerId))?.archived_at).toBe(
        CHANGED_AT_ISO,
      );
    });

    it('rejects the order desk, an unknown and a foreign offer, and invalid input', async () => {
      const offerId = await createdOffer(a, pizzaDayInput(a));
      const beforeB = await offerFootprint(reader, b.tenantId);
      expect(await unchanged(a, () => archive(a, offerId, offerDesk))).toEqual({
        ok: false,
        error: 'forbidden',
      });
      for (const id of [randomUUID(), offerB]) {
        expect(await unchanged(a, () => archive(a, id))).toEqual({
          ok: false,
          error: 'not_found',
        });
      }
      expect(await offerFootprint(reader, b.tenantId)).toEqual(beforeB);
      expect((await storedOfferRow(reader, b.tenantId, offerB))?.archived_at).toBeNull();
      expect(await unchanged(a, () => archive(a, 'kein-angebot'))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });
  });

  describe('owner log', () => {
    it('names the offer for changing, switching and removing, also after it was removed', async () => {
      const shop = await seedOfferShop(migrator, 'Protokoll');
      const offerId = await createdOffer(
        shop,
        favouritesInput(shop, { name: 'Pizzatag (erfunden)' }),
      );
      const changed = await withTenant(shop.tenantId, (tx) =>
        updateOffer(
          tx,
          {
            ...offerOwner,
            offer_id: offerId,
            name: 'Montagspizza (erfunden)',
            price_cents: 650,
            weekdays: [5, 1],
            order_types: ['pickup'],
            add_items: [
              { item_id: shop.funghi, size_id: shop.s28 },
              { item_id: shop.salami, size_id: shop.s28 },
              { item_id: shop.penne, size_id: null },
            ],
            remove_items: [{ item_id: shop.cola, size_id: null }],
            idempotency_key: `offer-update-${randomUUID()}`,
          },
          fixedDeps(OFFER_CHANGED_AT),
        ),
      );
      expect(changed).toEqual({ ok: true, changed: true });
      expect(await switchTo(shop, offerId, false)).toMatchObject({ changed: true });
      expect(await archive(shop, offerId)).toMatchObject({ changed: true });

      const read = await withTenant(shop.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(read.brokenEventIds).toEqual([]);
      expect(read.page.entries.map((e) => [e.area, e.change])).toEqual([
        ['menu', { type: 'menu_offer.archived', offer: 'Montagspizza (erfunden)' }],
        [
          'menu',
          { type: 'menu_offer.active_changed', offer: 'Montagspizza (erfunden)', active: false },
        ],
        [
          'menu',
          {
            type: 'menu_offer.updated',
            offer: 'Montagspizza (erfunden)',
            name_changed: true,
            price: { from_cents: 800, to_cents: 650 },
            weekdays: { from: [1], to: [1, 5] },
            order_types: { from: ['delivery', 'pickup'], to: ['pickup'] },
            dishes_added: 3,
            dishes_removed: 1,
            dishes_resized: 0,
            exceptions_added: 0,
            exceptions_removed: 0,
          },
        ],
        [
          'menu',
          { type: 'menu_offer.created', offer: 'Montagspizza (erfunden)', price_cents: 800 },
        ],
      ]);
    });

    it('counts exceptions of a category offer and dishes in several sizes once', async () => {
      const shop = await seedOfferShop(migrator, 'Protokoll Ausnahmen');
      const pizzaDay = await createdOffer(shop, pizzaDayInput(shop));
      const favourites = await createdOffer(shop, favouritesInput(shop));
      const run = (offerId: string, patch: Record<string, unknown>) =>
        withTenant(shop.tenantId, (tx) =>
          updateOffer(
            tx,
            {
              ...offerOwner,
              offer_id: offerId,
              ...patch,
              idempotency_key: `offer-update-${randomUUID()}`,
            },
            fixedDeps(OFFER_CHANGED_AT),
          ),
        );
      expect(
        await run(pizzaDay, {
          add_excluded_item_ids: [shop.funghi, shop.margherita],
          remove_excluded_item_ids: [shop.salami],
        }),
      ).toMatchObject({ changed: true });
      expect(
        await run(favourites, {
          add_items: [
            { item_id: shop.funghi, size_id: shop.s28 },
            { item_id: shop.margherita, size_id: shop.s32 },
          ],
        }),
      ).toMatchObject({ changed: true });
      // Jede Groesse der Cola wird zu 0,5 l: dasselbe Gericht, nur andere Groessen.
      expect(
        await run(favourites, {
          remove_items: [{ item_id: shop.cola, size_id: null }],
          add_items: [
            { item_id: shop.cola, size_id: shop.sDrink },
            { item_id: shop.penne, size_id: null },
          ],
        }),
      ).toMatchObject({ changed: true });
      const read = await withTenant(shop.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      const updates = read.page.entries
        .map((e) => e.change)
        .filter((c) => c.type === 'menu_offer.updated');
      expect(updates).toEqual(
        expect.arrayContaining([
          {
            type: 'menu_offer.updated',
            offer: 'Pizzatag (erfunden)',
            name_changed: false,
            dishes_added: 0,
            dishes_removed: 0,
            dishes_resized: 0,
            exceptions_added: 2,
            exceptions_removed: 1,
          },
          {
            type: 'menu_offer.updated',
            offer: 'Lieblinge (erfunden)',
            name_changed: false,
            dishes_added: 2,
            dishes_removed: 0,
            dishes_resized: 0,
            exceptions_added: 0,
            exceptions_removed: 0,
          },
          {
            type: 'menu_offer.updated',
            offer: 'Lieblinge (erfunden)',
            name_changed: false,
            dishes_added: 1,
            dishes_removed: 0,
            dishes_resized: 1,
            exceptions_added: 0,
            exceptions_removed: 0,
          },
        ]),
      );
      expect(updates).toHaveLength(3);
    });
  });

  describe('owner log of two restaurants', () => {
    it('never names an offer of A in the log of B, even if events of B point to it', async () => {
      const sideA = await seedOfferShop(migrator, 'Protokoll A');
      const sideB = await seedOfferShop(migrator, 'Protokoll B');
      const offerA = await createdOffer(
        sideA,
        pizzaDayInput(sideA, { name: 'Geheimangebot A (erfunden)' }),
      );
      const pointing: [string, Record<string, unknown>][] = [
        [
          'menu_offer.updated',
          {
            offer_id: offerA,
            name_changed: false,
            items_added: [],
            items_removed: [],
            requested: { name: false },
          },
        ],
        ['menu_offer.active_changed', { offer_id: offerA, active: false }],
        ['menu_offer.archived', { offer_id: offerA }],
      ];
      for (const [type, payload] of pointing) {
        await seedOrderEvent(migrator, sideB.tenantId, {
          orderId: null,
          type,
          actor: OFFER_OWNER,
          payload,
        });
      }
      const asB = await withTenant(sideB.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(asB.brokenEventIds).toEqual([]);
      expect(asB.page.entries.map((e) => e.change)).toEqual(
        expect.arrayContaining([
          {
            type: 'menu_offer.updated',
            offer: null,
            name_changed: false,
            dishes_added: 0,
            dishes_removed: 0,
            dishes_resized: 0,
            exceptions_added: 0,
            exceptions_removed: 0,
          },
          { type: 'menu_offer.active_changed', offer: null, active: false },
          { type: 'menu_offer.archived', offer: null },
        ]),
      );
      expect(JSON.stringify(asB.page)).not.toContain('Geheimangebot');

      expect(await archive(sideA, offerA)).toMatchObject({ changed: true });
      const asA = await withTenant(sideA.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(asA.page.entries.map((e) => e.change)).toContainEqual({
        type: 'menu_offer.archived',
        offer: 'Geheimangebot A (erfunden)',
      });
    });
  });
});
