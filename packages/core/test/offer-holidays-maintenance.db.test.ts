import {
  createOffer,
  updateOffer,
  type CreateOfferResult,
  type UpdateOfferResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOfferInput, UpdateOfferInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  OFFER_CHANGED_AT,
  OFFER_CREATED_AT,
  offerFootprint,
  offerOwner,
  pizzaDayInput,
  seedOfferShop,
  type OfferShop,
} from './helpers/offer-shop.js';

// Angebote mit Feiertags-Geltung anlegen und aendern (ADR 0065, Variante B) gegen echtes PostgreSQL als `fluvo_app`:
// Ein Angebot gilt an seinen Wochentagen oder zusaetzlich an eingetragenen Feiertagen. Ohne Wochentag nur mit
// Feiertagen; was keinen Tag hat, wird typisiert abgelehnt (`no_days`) und schreibt nichts. Die Ereignisse tragen den
// Wahrheitswert bzw. vorher und nachher, nie einen Namen (ADR 0052). Erfundene Daten.

type Days = { weekdays: number[]; holidays: boolean };
type StoredEvent = { type: string; payload: Record<string, unknown> };

describe('offers with holidays', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Feiertag A');
    b = await seedOfferShop(migrator, 'Feiertag B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function create(shop: OfferShop, input: CreateOfferInput): Promise<CreateOfferResult> {
    return withTenant(shop.tenantId, (tx) => createOffer(tx, input, fixedDeps(OFFER_CREATED_AT)));
  }

  async function created(shop: OfferShop, change: Partial<CreateOfferInput>): Promise<string> {
    const result = await create(shop, pizzaDayInput(shop, change));
    if (!result.ok) throw new Error(`test: offer not created (${result.error})`);
    return result.offerId;
  }

  type Patch = Omit<UpdateOfferInput, 'role' | 'actor' | 'offer_id' | 'idempotency_key'>;

  function update(
    shop: OfferShop,
    offerId: string,
    patch: Patch,
    key = `offer-update-${randomUUID()}`,
  ): Promise<UpdateOfferResult> {
    return withTenant(shop.tenantId, (tx) =>
      updateOffer(
        tx,
        { ...offerOwner, offer_id: offerId, ...patch, idempotency_key: key },
        fixedDeps(OFFER_CHANGED_AT),
      ),
    );
  }

  async function daysOf(shop: OfferShop, offerId: string): Promise<Days | undefined> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<Days>(`select weekdays, holidays from offers where id = $1`, [
        offerId,
      ]);
      return res.rows[0];
    });
  }

  async function eventsOf(shop: OfferShop, offerId: string): Promise<StoredEvent[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select type, payload from order_events
          where type like 'menu_offer.%' and payload->>'offer_id' = $1 order by occurred_at, id`,
        [offerId],
      );
      return res.rows;
    });
  }

  describe('create', () => {
    it('stores an offer for Sunday and holidays and records the flag in the event', async () => {
      const offerId = await created(a, { weekdays: [0], holidays: true });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [0], holidays: true });
      const [event] = await eventsOf(a, offerId);
      expect(event?.payload).toMatchObject({ weekdays: [0], holidays: true });
    });

    it('stores an offer for holidays only', async () => {
      const offerId = await created(a, {
        name: 'Nur Feiertag (erfunden)',
        weekdays: [],
        holidays: true,
      });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [], holidays: true });
    });

    it('stores an offer without the flag as not on holidays, and says so in the event', async () => {
      const offerId = await created(a, { weekdays: [1] });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [1], holidays: false });
      const [event] = await eventsOf(a, offerId);
      expect(event?.payload).toMatchObject({ holidays: false });
    });

    it('rejects an offer without weekdays and without holidays and writes nothing', async () => {
      const before = await offerFootprint(reader, a.tenantId);
      expect(await create(a, pizzaDayInput(a, { weekdays: [] }))).toEqual({
        ok: false,
        error: 'no_days',
      });
      expect(await create(a, pizzaDayInput(a, { weekdays: [], holidays: false }))).toEqual({
        ok: false,
        error: 'no_days',
      });
      expect(await offerFootprint(reader, a.tenantId)).toEqual(before);
    });

    it('answers a repeat with the first offer and the same key with other holidays as reused', async () => {
      const key = `offer-${randomUUID()}`;
      const input = pizzaDayInput(a, { weekdays: [0], holidays: true, idempotency_key: key });
      const first = await create(a, input);
      expect(first).toMatchObject({ ok: true });
      expect(await create(a, input)).toEqual(first);
      expect(await create(a, { ...input, holidays: false })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });
  });

  describe('update', () => {
    it('changes an offer to holidays only and back, with before and after in the events', async () => {
      const offerId = await created(a, { weekdays: [1] });
      expect(await update(a, offerId, { weekdays: [], holidays: true })).toEqual({
        ok: true,
        changed: true,
      });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [], holidays: true });
      expect(await update(a, offerId, { weekdays: [0], holidays: false })).toEqual({
        ok: true,
        changed: true,
      });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [0], holidays: false });

      const updates = (await eventsOf(a, offerId)).filter((e) => e.type === 'menu_offer.updated');
      expect(updates.map((e) => [e.payload.weekdays, e.payload.holidays])).toEqual([
        [
          { from: [1], to: [] },
          { from: false, to: true },
        ],
        [
          { from: [], to: [0] },
          { from: true, to: false },
        ],
      ]);
      expect(updates.map((e) => e.payload.requested)).toEqual([
        { name: false, weekdays: [], holidays: true },
        { name: false, weekdays: [0], holidays: false },
      ]);
    });

    it('switches holidays on alone and counts the same value again as no change', async () => {
      const offerId = await created(a, { weekdays: [1] });
      expect(await update(a, offerId, { holidays: true })).toEqual({ ok: true, changed: true });
      expect(await update(a, offerId, { holidays: true })).toEqual({ ok: true, changed: false });
      expect(
        (await eventsOf(a, offerId)).filter((e) => e.type === 'menu_offer.updated'),
      ).toHaveLength(1);
    });

    it('rejects a patch that leaves neither a weekday nor holidays and writes nothing', async () => {
      const weekdaysOnly = await created(a, { weekdays: [1] });
      const holidaysOnly = await created(a, { weekdays: [], holidays: true });
      const before = await offerFootprint(reader, a.tenantId);
      expect(await update(a, weekdaysOnly, { weekdays: [] })).toEqual({
        ok: false,
        error: 'no_days',
      });
      expect(await update(a, holidaysOnly, { holidays: false })).toEqual({
        ok: false,
        error: 'no_days',
      });
      expect(await offerFootprint(reader, a.tenantId)).toEqual(before);
    });

    it('answers a repeat with the same key and rejects the key with other holidays', async () => {
      const offerId = await created(a, { weekdays: [1] });
      const key = `offer-update-${randomUUID()}`;
      expect(await update(a, offerId, { holidays: true }, key)).toEqual({
        ok: true,
        changed: true,
      });
      expect(await update(a, offerId, { holidays: true }, key)).toEqual({
        ok: true,
        changed: true,
      });
      expect(await update(a, offerId, { holidays: false }, key)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(
        (await eventsOf(a, offerId)).filter((e) => e.type === 'menu_offer.updated'),
      ).toHaveLength(1);
    });

    it('rejects the key of a change without holidays when it comes back with holidays', async () => {
      const offerId = await created(a, { weekdays: [1] });
      const key = `offer-update-${randomUUID()}`;
      expect(await update(a, offerId, { price_cents: 650 }, key)).toEqual({
        ok: true,
        changed: true,
      });
      expect(await update(a, offerId, { price_cents: 650, holidays: true }, key)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await daysOf(a, offerId)).toEqual({ weekdays: [1], holidays: false });
    });

    it('recognises a repeat of a change recorded before holidays existed', async () => {
      const offerId = await created(a, { weekdays: [1] });
      const key = `offer-update-${randomUUID()}`;
      await seedOrderEvent(migrator, a.tenantId, {
        orderId: null,
        type: 'menu_offer.updated',
        actor: offerOwner.actor,
        idempotencyKey: key,
        payload: {
          offer_id: offerId,
          name_changed: false,
          price_cents: { from: 700, to: 650 },
          items_added: [],
          items_removed: [],
          requested: { name: false, price_cents: 650 },
        },
      });
      expect(await update(a, offerId, { price_cents: 650 }, key)).toEqual({
        ok: true,
        changed: true,
      });
      expect(await update(a, offerId, { price_cents: 650, holidays: true }, key)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
    });

    it('B cannot switch holidays on an offer of A', async () => {
      const offerId = await created(a, { weekdays: [1] });
      const before = await offerFootprint(reader, a.tenantId);
      expect(await update(b, offerId, { holidays: true })).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await offerFootprint(reader, a.tenantId)).toEqual(before);
    });
  });
});
