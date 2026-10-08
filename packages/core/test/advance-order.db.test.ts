import { advanceOrder, cancelOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-022, Plan B4: Kern-Befehl `advanceOrder(tx, input, deps)` — Vorwaerts-Ende aus `received`
// (K3-T1/T2/T3/T7/T16/T17/T18). Jeder Uebergang entscheidet der Server, schreibt GENAU ein Ereignis
// mit `from`/`to` und `actor` in der Spalte, mit fortlaufender `seq`. Echte Bestellung aus
// `createOrder`, Uhr hereingereicht. Rot aus dem richtigen Grund, solange `@fluvo/core` die Funktion
// nicht exportiert (advanceOrder/cancelOrder sind undefined → TypeError beim Aufruf).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000010';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
}

describe('advanceOrder — forward ends out of received', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeReceivedOrder(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `adv-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function statusOf(orderId: string): Promise<string> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return row.status;
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, seq, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('T1: received -> delivered writes order.delivered with from/to, actor and next seq', async () => {
    const orderId = await makeReceivedOrder();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    expect(result).toEqual({ ok: true, status: 'delivered', changed: true });
    expect(await statusOf(orderId)).toBe('delivered');

    const events = await eventsOf(orderId);
    expect(events.map((e) => e.type)).toEqual(['order.created', 'order.delivered']);
    const transition = events[1];
    expect(Number(transition?.seq)).toBe(2);
    expect(transition?.actor).toBe(STAFF);
    expect(transition?.payload).toMatchObject({ from: 'received', to: 'delivered' });
  });

  it('T2: received -> handed_over writes order.handed_over', async () => {
    const orderId = await makeReceivedOrder();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'handed_over' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'handed_over', changed: true });
    expect(await statusOf(orderId)).toBe('handed_over');
    const events = await eventsOf(orderId);
    expect(events.map((e) => e.type)).toEqual(['order.created', 'order.handed_over']);
    expect(events[1]?.payload).toMatchObject({ from: 'received', to: 'handed_over' });
  });

  it('T3: received -> ended_unpaid writes order.ended_unpaid with reason_code, never order.cancelled', async () => {
    const orderId = await makeReceivedOrder();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'ended_unpaid', changed: true });
    const events = await eventsOf(orderId);
    expect(events.map((e) => e.type)).toEqual(['order.created', 'order.ended_unpaid']);
    expect(events.some((e) => e.type === 'order.cancelled')).toBe(false);
    expect(events[1]?.payload).toMatchObject({
      from: 'received',
      to: 'ended_unpaid',
      reason_code: 'nicht_abgeholt',
    });
  });

  it('T7: nicht_zustellbar (returned delivery) ends as ended_unpaid, not a cancellation', async () => {
    const orderId = await makeReceivedOrder();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'nicht_zustellbar',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'ended_unpaid', changed: true });
    expect(await statusOf(orderId)).toBe('ended_unpaid');
    const events = await eventsOf(orderId);
    expect(events.map((e) => e.type)).toEqual(['order.created', 'order.ended_unpaid']);
    expect(events[1]?.payload).toMatchObject({ reason_code: 'nicht_zustellbar' });
  });

  it('T16: a backwards/sideways transition is rejected as invalid_transition with from/to, no event', async () => {
    const orderId = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    const before = await eventsOf(orderId);
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'handed_over' },
        deps,
      ),
    );
    expect(result).toEqual({
      ok: false,
      error: 'invalid_transition',
      from: 'delivered',
      to: 'handed_over',
    });
    expect(await statusOf(orderId)).toBe('delivered');
    expect(await eventsOf(orderId)).toHaveLength(before.length);
  });

  it('T17: a double click to the same target is a no-op (changed:false, no second event)', async () => {
    const orderId = await makeReceivedOrder();
    const first = await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    expect(first).toEqual({ ok: true, status: 'delivered', changed: true });
    const second = await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    expect(second).toEqual({ ok: true, status: 'delivered', changed: false });
    const events = await eventsOf(orderId);
    expect(events.filter((e) => e.type === 'order.delivered')).toHaveLength(1);
  });

  it('T17: the same idempotency_key twice writes no second event', async () => {
    const orderId = await makeReceivedOrder();
    const key = `idem-${randomUUID()}`;
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered', idempotency_key: key },
        deps,
      ),
    );
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered', idempotency_key: key },
        deps,
      ),
    );
    const events = await eventsOf(orderId);
    expect(events.filter((e) => e.type === 'order.delivered')).toHaveLength(1);
  });

  it('T18: a late action on a cancelled order is rejected (invalid_transition), never silent', async () => {
    const orderId = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          reason: 'kunde_abgesagt',
          payment_recorded: false,
        },
        deps,
      ),
    );
    expect(await statusOf(orderId)).toBe('cancelled');
    const before = await eventsOf(orderId);
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    expect(result).toMatchObject({ ok: false, error: 'invalid_transition' });
    expect(await statusOf(orderId)).toBe('cancelled');
    expect(await eventsOf(orderId)).toHaveLength(before.length);
  });
});
