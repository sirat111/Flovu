import {
  advanceOrder,
  amendOrder,
  changeOrderNote,
  createOrder,
  readOrderDetail,
  readOrderTimeOptions,
  rescheduleOrder,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedIngredient,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput, RescheduleOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Zeit einer offenen Bestellung umstellen (Muster `changeOrderNote`): ein Merkmal, keine Fassung, kein
// Statuswechsel und kein Betrag, ein gesetzter Gesamtpreis bleibt stehen. Nur offen, nur heute, nicht in die
// Vergangenheit. Das Ereignis ist personenfrei und traegt nur Minuten oder Zeiten.

const STAFF_A = 'user:0a11ce00-0000-4000-8000-000000000273';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-000000000274';

// Mittwoch 2026-11-04 in Europe/Berlin (UTC+1).
const CREATED_AT = new Date('2026-11-04T17:30:00.000Z'); // 18:30
const NOW = new Date('2026-11-04T17:40:00.000Z'); // 18:40
const NEXT_DAY = new Date('2026-11-05T17:40:00.000Z');

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('rescheduleOrder', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A');
    b = await seedFixture('B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Umstellen ${label} (erfunden)`,
    });
    for (const weekday of [3, 4]) {
      await seedOpeningHours(migrator, tenant.id, {
        weekday,
        openTime: '17:00',
        closeTime: '23:00',
      });
    }
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 2000,
    });
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function order(f: Fixture, extra: object = {}, now = CREATED_AT): Promise<string> {
    // Bestellart und Zeit bestimmt der einzelne Test.
    const raw: unknown = {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF_A,
      idempotency_key: `move-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      ...extra,
    };
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(tx, raw as CreateOrderInput, fixedDeps(now)),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    time: { confirmed_minutes: number } | { requested_clock: string },
    key = `move-${randomUUID()}`,
  ): RescheduleOrderInput {
    return { order_id: orderId, role: 'annahme', actor: STAFF_A, idempotency_key: key, ...time };
  }

  const move = (f: Fixture, input: RescheduleOrderInput, now = NOW) =>
    withTenant(f.tenantId, (tx) => rescheduleOrder(tx, input, fixedDeps(now)));

  async function stateOf(f: Fixture, id: string) {
    return runAsTenant(reader, f.tenantId, async () => {
      const head = await reader.query<{
        status: string;
        confirmed_minutes: number | null;
        requested_time: Date | null;
        current_revision: number;
        total_cents: number;
        manual_total_cents: number | null;
        business_date: string;
      }>(
        `select status, confirmed_minutes, requested_time, current_revision, total_cents,
                manual_total_cents, business_date::text as business_date
           from orders where id = $1`,
        [id],
      );
      const events = await reader.query<{ type: string; payload: Record<string, unknown> }>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [id],
      );
      return { head: head.rows[0], events: events.rows };
    });
  }

  describe('a duration', () => {
    it('changes only the time and writes one event with minutes', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await move(a, command(id, { confirmed_minutes: 40 }))).toEqual({
        ok: true,
        changed: true,
      });
      const state = await stateOf(a, id);
      expect(state.head).toMatchObject({
        status: 'received',
        confirmed_minutes: 40,
        current_revision: 1,
        total_cents: 2000,
      });
      expect(state.events.map((e) => e.type)).toEqual(['order.created', 'order.time_changed']);
      expect(state.events[1]?.payload).toEqual({ from_minutes: 20, to_minutes: 40 });
    });

    it('moves the due time the read paths deliver', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      await move(a, command(id, { confirmed_minutes: 40 }));
      const detail = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, id));
      expect(detail).toMatchObject({
        detail: { due_at: '2026-11-04T18:10:00.000Z', confirmed_minutes: 40 },
      });
    });

    it('keeps a manual total, no revision is written', async () => {
      const id = await order(a, { confirmed_minutes: 20, manual_total_cents: 1500 });
      await move(a, command(id, { confirmed_minutes: 40 }));
      const state = await stateOf(a, id);
      expect(state.head).toMatchObject({
        manual_total_cents: 1500,
        total_cents: 1500,
        current_revision: 1,
      });
      const revisions = await runAsTenant(reader, a.tenantId, () =>
        reader.query(`select 1 from order_revisions where order_id = $1`, [id]),
      );
      expect(revisions.rows).toHaveLength(1);
    });

    it('leaves the revision of a later amendment alone: expected_revision still fits', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      await move(a, command(id, { confirmed_minutes: 40 }));
      const amended = await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_A,
            idempotency_key: `move-amend-${randomUUID()}`,
            expected_revision: 1,
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 2 }],
          },
          fixedDeps(NOW),
        ),
      );
      expect(amended).toMatchObject({ ok: true, revision: 2 });
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 40 });
    });

    it('keeps the time through an amendment with a left-out ingredient, and the removal through a change of time', async () => {
      const onion = await seedIngredient(migrator, a.tenantId, a.itemId, {
        name: 'Zwiebeln (erfunden)',
        creditCents: 0,
      });
      const position = { item_id: a.itemId, variant_id: a.variantId, quantity: 1 };
      const id = await order(a, {
        confirmed_minutes: 20,
        items: [{ ...position, removed_ingredient_ids: [onion] }],
      });
      await move(a, command(id, { confirmed_minutes: 40 }));
      const removalsAt = async (revision: number) =>
        runAsTenant(reader, a.tenantId, async () => {
          const res = await reader.query<{ removals_snapshot: unknown }>(
            `select removals_snapshot from order_items where order_id = $1 and revision = $2`,
            [id, revision],
          );
          return res.rows[0]?.removals_snapshot;
        });
      expect(await removalsAt(1)).toEqual([{ name: 'Zwiebeln (erfunden)', credit_cents: 0 }]);

      const amended = await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_A,
            idempotency_key: `move-amend-${randomUUID()}`,
            expected_revision: 1,
            items: [{ ...position, quantity: 2, removed_ingredient_ids: [onion] }],
          },
          fixedDeps(NOW),
        ),
      );
      expect(amended).toMatchObject({ ok: true, revision: 2 });
      expect(await removalsAt(2)).toEqual([{ name: 'Zwiebeln (erfunden)', credit_cents: 0 }]);
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 40 });
    });

    it('sets a first time on an order without one', async () => {
      const id = await order(a);
      expect(await move(a, command(id, { confirmed_minutes: 30 }))).toEqual({
        ok: true,
        changed: true,
      });
      expect((await stateOf(a, id)).events[1]?.payload).toEqual({
        from_minutes: null,
        to_minutes: 30,
      });
    });

    it('checks against the raster of the order type', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await move(a, command(id, { confirmed_minutes: 45 }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 20 });
    });

    it('does not lie in the past: created plus the minutes must be ahead of now', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      // 18:30 + 10 Min = 18:40, genau jetzt.
      expect(await move(a, command(id, { confirmed_minutes: 10 }))).toEqual({
        ok: false,
        error: 'time_past',
      });
    });

    it('the same value is no event', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await move(a, command(id, { confirmed_minutes: 20 }))).toEqual({
        ok: true,
        changed: false,
      });
      expect((await stateOf(a, id)).events).toHaveLength(1);
    });

    it('a pre-order takes no duration', async () => {
      const id = await order(a, { requested_time: { date: '2026-11-04', time: '20:00' } });
      expect(await move(a, command(id, { confirmed_minutes: 30 }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });
  });

  describe('a requested time', () => {
    const preorder = (date: string, time: string) => ({ requested_time: { date, time } });

    it('moves within today and writes one event with both times', async () => {
      const id = await order(a, preorder('2026-11-04', '20:00'));
      expect(await move(a, command(id, { requested_clock: '21:00' }))).toEqual({
        ok: true,
        changed: true,
      });
      const state = await stateOf(a, id);
      expect(state.head).toMatchObject({
        requested_time: new Date('2026-11-04T20:00:00.000Z'),
        business_date: '2026-11-04',
      });
      expect(state.events[1]).toEqual({
        type: 'order.time_changed',
        payload: {
          from_requested_time: '2026-11-04T19:00:00.000Z',
          to_requested_time: '2026-11-04T20:00:00.000Z',
        },
      });
    });

    it('is rejected when the restaurant is closed at the new time', async () => {
      const id = await order(a, preorder('2026-11-04', '20:00'));
      expect(await move(a, command(id, { requested_clock: '23:30' }))).toEqual({
        ok: false,
        error: 'closed',
      });
      expect((await stateOf(a, id)).events).toHaveLength(1);
    });

    it('is rejected in the past', async () => {
      const id = await order(a, preorder('2026-11-04', '20:00'));
      expect(await move(a, command(id, { requested_clock: '18:00' }))).toEqual({
        ok: false,
        error: 'time_past',
      });
    });

    it('is rejected for a pre-order of another day', async () => {
      const id = await order(a, preorder('2026-11-05', '20:00'));
      expect(await move(a, command(id, { requested_clock: '21:00' }))).toEqual({
        ok: false,
        error: 'not_today',
      });
    });

    it('an immediate order takes no requested time', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await move(a, command(id, { requested_clock: '21:00' }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('the same clock is no event', async () => {
      const id = await order(a, preorder('2026-11-04', '20:00'));
      expect(await move(a, command(id, { requested_clock: '20:00' }))).toEqual({
        ok: true,
        changed: false,
      });
    });
  });

  it('only today: an order of an earlier business day is rejected', async () => {
    const id = await order(a, { confirmed_minutes: 20 });
    expect(await move(a, command(id, { confirmed_minutes: 40 }), NEXT_DAY)).toEqual({
      ok: false,
      error: 'not_today',
    });
  });

  it('only open: an ended order is rejected, and the event log stays', async () => {
    const id = await order(a, { confirmed_minutes: 20 });
    await withTenant(a.tenantId, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: id,
          role: 'annahme',
          actor: STAFF_A,
          to: 'handed_over',
          idempotency_key: `move-end-${randomUUID()}`,
        },
        fixedDeps(NOW),
      ),
    );
    expect(await move(a, command(id, { confirmed_minutes: 40 }))).toEqual({
      ok: false,
      error: 'not_open',
    });
  });

  describe('a repetition', () => {
    it('with the same key and value answers changed:false, one event', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const key = `move-${randomUUID()}`;
      await move(a, command(id, { confirmed_minutes: 40 }, key));
      expect(await move(a, command(id, { confirmed_minutes: 40 }, key))).toEqual({
        ok: true,
        changed: false,
      });
      expect((await stateOf(a, id)).events).toHaveLength(2);
    });

    it('with the same key on an order ended in between still answers changed:false', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const key = `move-${randomUUID()}`;
      await move(a, command(id, { confirmed_minutes: 40 }, key));
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_A,
            to: 'handed_over',
            idempotency_key: `move-end-${randomUUID()}`,
          },
          fixedDeps(NOW),
        ),
      );
      expect(await move(a, command(id, { confirmed_minutes: 40 }, key))).toEqual({
        ok: true,
        changed: false,
      });
    });

    it('with the same key and another value is a mismatch, never a success', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const key = `move-${randomUUID()}`;
      await move(a, command(id, { confirmed_minutes: 40 }, key));
      expect(await move(a, command(id, { confirmed_minutes: 60 }, key))).toEqual({
        ok: false,
        error: 'replay_mismatch',
      });
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 40 });
    });

    it('a key already used on another order is rejected as reused and changes nothing', async () => {
      const first = await order(a, { confirmed_minutes: 20 });
      const second = await order(a, { confirmed_minutes: 20 });
      const key = `move-cross-${randomUUID()}`;
      await move(a, command(first, { confirmed_minutes: 40 }, key));

      expect(await move(a, command(second, { confirmed_minutes: 40 }, key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      const state = await stateOf(a, second);
      expect(state.head).toMatchObject({ confirmed_minutes: 20 });
      expect(state.events).toHaveLength(1);
    });

    it('a key already used for another kind of event is rejected as reused', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const key = `move-ack-${randomUUID()}`;
      await withTenant(a.tenantId, (tx) =>
        changeOrderNote(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF_A,
            idempotency_key: key,
            note: 'Zweiter Hof (erfunden)',
          },
          fixedDeps(NOW),
        ),
      );

      expect(await move(a, command(id, { confirmed_minutes: 40 }, key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 20 });
    });
  });

  describe('between two restaurants', () => {
    it("B on A's order gets not_found, identical to an unknown id, A stays", async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const foreign = await move(b, { ...command(id, { confirmed_minutes: 40 }), actor: STAFF_B });
      const unknown = await move(b, {
        ...command(randomUUID(), { confirmed_minutes: 40 }),
        actor: STAFF_B,
      });
      expect(foreign).toEqual({ ok: false, error: 'not_found' });
      expect(foreign).toEqual(unknown);
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 20 });
    });

    it('the runtime role under B can neither see nor change the time of A', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      const direct = await runAsTenant(reader, b.tenantId, async () => {
        const seen = await reader.query(`select confirmed_minutes from orders where id = $1`, [id]);
        const written = await reader.query(
          `update orders set confirmed_minutes = 60 where id = $1`,
          [id],
        );
        return { seen: seen.rows.length, written: written.rowCount };
      });
      expect(direct).toEqual({ seen: 0, written: 0 });
      expect((await stateOf(a, id)).head).toMatchObject({ confirmed_minutes: 20 });
    });

    it('the same key in both restaurants is two actions', async () => {
      const inA = await order(a, { confirmed_minutes: 20 });
      const inB = await order(b, { confirmed_minutes: 20 });
      const key = `move-${randomUUID()}`;
      expect(await move(a, command(inA, { confirmed_minutes: 40 }, key))).toEqual({
        ok: true,
        changed: true,
      });
      expect(await move(b, command(inB, { confirmed_minutes: 50 }, key))).toEqual({
        ok: true,
        changed: true,
      });
    });
  });

  describe('what the sheet offers', () => {
    const read = (f: Fixture, id: string, now = NOW) =>
      withTenant(f.tenantId, (tx) => readOrderTimeOptions(tx, id, now));

    it('lists the raster with the due time of the server, none in the past', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await read(a, id)).toEqual({
        ok: true,
        options: {
          kind: 'minutes',
          confirmed_minutes: 20,
          due_at: '2026-11-04T17:50:00.000Z',
          options: [
            { minutes: 20, due_at: '2026-11-04T17:50:00.000Z' },
            { minutes: 30, due_at: '2026-11-04T18:00:00.000Z' },
            { minutes: 40, due_at: '2026-11-04T18:10:00.000Z' },
            { minutes: 50, due_at: '2026-11-04T18:20:00.000Z' },
            { minutes: 60, due_at: '2026-11-04T18:30:00.000Z' },
          ],
        },
      });
    });

    it('names the clock of a pre-order', async () => {
      const id = await order(a, { requested_time: { date: '2026-11-04', time: '20:00' } });
      expect(await read(a, id)).toEqual({
        ok: true,
        options: {
          kind: 'requested',
          due_at: '2026-11-04T19:00:00.000Z',
          clock: '20:00',
        },
      });
    });

    it('answers not_today and not_open like the command', async () => {
      const later = await order(a, { requested_time: { date: '2026-11-05', time: '20:00' } });
      expect(await read(a, later)).toEqual({ ok: false, reason: 'not_today' });
      const ended = await order(a, { confirmed_minutes: 20 });
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: ended,
            role: 'annahme',
            actor: STAFF_A,
            to: 'handed_over',
            idempotency_key: `move-end-${randomUUID()}`,
          },
          fixedDeps(NOW),
        ),
      );
      expect(await read(a, ended)).toEqual({ ok: false, reason: 'not_open' });
    });

    it('a foreign and an unknown id answer the same', async () => {
      const id = await order(a, { confirmed_minutes: 20 });
      expect(await read(b, id)).toEqual({ ok: false, reason: 'not_found' });
      expect(await read(b, randomUUID())).toEqual({ ok: false, reason: 'not_found' });
      expect(await read(b, 'keine-id')).toEqual({ ok: false, reason: 'not_found' });
    });
  });
});
