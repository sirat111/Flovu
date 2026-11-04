import { createOrder, previewOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedClosure, type DbClient } from '@fluvo/db/testing';
import type { OrderQuoteDraft } from '@fluvo/schemas';
import { OrderPreviewResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Die Oeffnungszeit gilt fuer alle Bestellarten, ueber dieselbe Rechnung und dasselbe Urteil (Regel 3;
// ADR 0040, Nachtrag 2026-11-03). Ist geschlossen, legt `createOrder` nichts an und schreibt kein
// Ereignis; die Vorschau nennt dasselbe Urteil, wann wieder geoeffnet wird und alle Betraege, die ohne
// Zone gehen. Geschlossen steht in der Reihenfolge ganz oben.

// Die Vorlage oeffnet dienstags 11:00–22:00 Ortszeit (2026-10-06 ist ein Dienstag, UTC+2).
const REOPENS_AT = '2026-10-06T09:00:00.000Z';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000084';

describe('createOrder and the preview while closed', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Geschlossen');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const pizza = () => ({ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 });
  const soldOut = () => ({
    item_id: f.soldOut.itemId,
    variant_id: f.soldOut.variantId,
    quantity: 1,
  });
  const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' };

  type Position = { item_id: string; variant_id: string; quantity: number };
  type Body = { idempotency_key?: string; items: Position[] } & (
    | { order_type: 'pickup' | 'takeaway' }
    | { order_type: 'delivery'; delivery_address: typeof ADDRESS }
  );

  function create(input: Body, now = TUESDAY_BEFORE_OPEN_BERLIN) {
    return withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          channel: 'manual',
          actor: ACTOR,
          idempotency_key: `closed-${randomUUID()}`,
          ...input,
        },
        fixedDeps(now),
      ),
    );
  }

  function preview(draft: OrderQuoteDraft, now = TUESDAY_BEFORE_OPEN_BERLIN) {
    return withTenant(f.tenantId, (tx) => previewOrder(tx, draft, now));
  }

  describe.each([['pickup'], ['takeaway']] as const)('%s', (orderType) => {
    it('createOrder rejects with closed and writes nothing', async () => {
      const before = await orderTableCounts(migrator, f.tenantId);
      const result = await create({ order_type: orderType, items: [pizza()] });
      expect(result).toEqual({ ok: false, error: 'closed' });
      expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
    });

    it('createOrder still accepts inside the opening hours', async () => {
      const result = await create({ order_type: orderType, items: [pizza()] }, TUESDAY_NOON_BERLIN);
      expect(result).toMatchObject({ ok: true });
    });

    it('the preview keeps the total, says closed and names the opening', async () => {
      const answer = await preview({ order_type: orderType, items: [pizza()] });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toMatchObject({
        open: false,
        reopens_at: REOPENS_AT,
        order_type: orderType,
        goods: { ok: true, subtotal_cents: 1200 },
        charge: { kind: 'collect', computed_total_cents: 1200, exceeds_limits: false },
      });
      expect(answer.manual_total).toBeNull();
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('a manual total does not lift closed and is not named', async () => {
      const answer = await preview({
        order_type: orderType,
        items: [pizza()],
        manual_total_cents: 900,
      });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.manual_total).toBeNull();
      expect(answer.quote).toMatchObject({ charge: { computed_total_cents: 1200 } });
    });

    it('closed comes before a rejected position, which stays visible without a total', async () => {
      const items = [pizza(), soldOut()];
      expect(await create({ order_type: orderType, items })).toEqual({
        ok: false,
        error: 'closed',
      });
      const answer = await preview({ order_type: orderType, items });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toEqual({
        open: false,
        reopens_at: REOPENS_AT,
        order_type: orderType,
        goods: { ok: false, error: 'item_unavailable', item_index: 1 },
        charge: null,
      });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('closed comes before exceeded limits', async () => {
      const items = [{ item_id: f.overUnit.itemId, variant_id: f.overUnit.variantId, quantity: 1 }];
      expect(await create({ order_type: orderType, items })).toEqual({
        ok: false,
        error: 'closed',
      });
      const answer = await preview({ order_type: orderType, items });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toMatchObject({ charge: { exceeds_limits: true } });
    });
  });

  describe('delivery', () => {
    it('createOrder rejects with closed and writes nothing', async () => {
      const before = await orderTableCounts(migrator, f.tenantId);
      const result = await create({
        order_type: 'delivery',
        items: [pizza()],
        delivery_address: ADDRESS,
      });
      expect(result).toEqual({ ok: false, error: 'closed' });
      expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
    });

    it('the preview keeps the goods value but names neither a zone nor a total', async () => {
      const answer = await preview({
        order_type: 'delivery',
        items: [pizza()],
        delivery_address: { postal_code: POSTAL.centre },
      });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toMatchObject({
        open: false,
        reopens_at: REOPENS_AT,
        order_type: 'delivery',
        goods: { ok: true, subtotal_cents: 1200 },
        charge: null,
      });
      expect(answer.quote).not.toHaveProperty('delivery');
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('closed comes before a place outside the area: the zone is never determined', async () => {
      const outside = { ...ADDRESS, postal_code: POSTAL.outside };
      expect(
        await create({ order_type: 'delivery', items: [pizza()], delivery_address: outside }),
      ).toEqual({ ok: false, error: 'closed' });
      const answer = await preview({
        order_type: 'delivery',
        items: [pizza()],
        delivery_address: { postal_code: POSTAL.outside },
      });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).not.toHaveProperty('delivery');
    });

    it('closed comes before incomplete: without a place the goods value stands, closed is said', async () => {
      const answer = await preview({ order_type: 'delivery', items: [pizza()] });
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toMatchObject({
        open: false,
        reopens_at: REOPENS_AT,
        goods: { ok: true, subtotal_cents: 1200 },
        charge: null,
      });
      expect(answer.quote).not.toHaveProperty('delivery');
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('closed with a rejected position, with and without a place', async () => {
      for (const draft of [
        { order_type: 'delivery', items: [soldOut()] },
        {
          order_type: 'delivery',
          items: [soldOut()],
          delivery_address: { postal_code: POSTAL.centre },
        },
      ] as const) {
        const answer = await preview(draft);
        expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
        expect(answer.quote).toEqual({
          open: false,
          reopens_at: REOPENS_AT,
          order_type: 'delivery',
          goods: { ok: false, error: 'item_unavailable', item_index: 0 },
          charge: null,
        });
      }
    });
  });

  it('says the same for every channel: an order by voice while closed is rejected', async () => {
    const before = await orderTableCounts(migrator, f.tenantId);
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `closed-${randomUUID()}`,
          items: [pizza()],
        },
        fixedDeps(TUESDAY_BEFORE_OPEN_BERLIN),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'closed' });
    expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
  });

  describe('the opening named by the preview', () => {
    it('is null when nothing lies ahead', async () => {
      const empty = await seedQuoteFixture(migrator, 'Ohne-Oeffnung');
      await seedClosure(migrator, empty.tenantId, {
        kind: 'urlaub',
        dateFrom: '2026-10-06',
        dateTo: '2026-12-31',
      });
      const answer = await withTenant(empty.tenantId, (tx) =>
        previewOrder(
          tx,
          {
            order_type: 'pickup',
            items: [
              { item_id: empty.pizza.itemId, variant_id: empty.pizza.variantId, quantity: 1 },
            ],
          },
          TUESDAY_NOON_BERLIN,
        ),
      );
      expect(answer.verdict).toEqual({ ok: false, error: 'closed' });
      expect(answer.quote).toMatchObject({ open: false, reopens_at: null });
      expect(OrderPreviewResponseSchema.safeParse(answer).success).toBe(true);
    });

    it('takes a closure far ahead of today into account', async () => {
      // Am naechsten Dienstag waere regulaer offen; die Sperre davon wird mitgelesen.
      const weekly = await seedQuoteFixture(migrator, 'Woche');
      await seedClosure(migrator, weekly.tenantId, {
        kind: 'ruhetag',
        dateFrom: '2026-10-13',
        dateTo: '2026-10-13',
      });
      const afterClose = new Date('2026-10-06T21:00:00.000Z');
      const answer = await withTenant(weekly.tenantId, (tx) =>
        previewOrder(
          tx,
          {
            order_type: 'pickup',
            items: [
              { item_id: weekly.pizza.itemId, variant_id: weekly.pizza.variantId, quantity: 1 },
            ],
          },
          afterClose,
        ),
      );
      expect(answer.quote).toMatchObject({ open: false, reopens_at: '2026-10-20T09:00:00.000Z' });
    });
  });

  describe('idempotency', () => {
    it('the same key while closed creates nothing, and later still creates exactly one order', async () => {
      const key = `closed-${randomUUID()}`;
      const input: Body = { order_type: 'pickup', items: [pizza()], idempotency_key: key };
      const before = await orderTableCounts(migrator, f.tenantId);

      expect(await create(input)).toEqual({ ok: false, error: 'closed' });
      expect(await create(input)).toEqual({ ok: false, error: 'closed' });
      expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);

      const first = await create(input, TUESDAY_NOON_BERLIN);
      const replay = await create(input, TUESDAY_NOON_BERLIN);
      expect(first).toMatchObject({ ok: true });
      if (!first.ok) throw new Error('test: expected a created order');
      expect(replay).toMatchObject({ ok: true, order_id: first.order_id });

      const after = await orderTableCounts(migrator, f.tenantId);
      expect(after.orders).toBe(before.orders + 1);
      expect(after.order_events).toBe(before.order_events + 1);
    });

    it('a replay of an order created while open still answers after closing time', async () => {
      const key = `closed-${randomUUID()}`;
      const input: Body = { order_type: 'pickup', items: [pizza()], idempotency_key: key };
      const first = await create(input, TUESDAY_NOON_BERLIN);
      if (!first.ok) throw new Error('test: expected a created order');

      const replay = await create(input, TUESDAY_BEFORE_OPEN_BERLIN);
      expect(replay).toMatchObject({ ok: true, order_id: first.order_id });
    });
  });
});
