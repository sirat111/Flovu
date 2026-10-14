import { beginShift, createOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B2: Kern-Befehl `recordCollection(tx, input, deps)` — Kassieren am Tresen (FA-15-T1/T4/
// T5/T9/T13, K3-T2, ADR 0023 Punkt 1). Schreibt eine append-only `order_collections`-Zeile UND setzt die
// Bestellung `received → handed_over` mit genau einem `order.handed_over` (Betraege, `collected_late`,
// tatsaechliche/erfasste Zeit — personenfrei). Eine Kassierung je Bestellung (`already_collected`); ohne
// offene Schicht `no_active_shift`. Zwei-Tenant-Isolation Pflicht. Uhr hereingereicht.
//
// ROT AUS DEM RICHTIGEN GRUND: `recordCollection`/`beginShift` sind in Phase 2 Stubs (werfen), und die
// Tabellen `staff_shifts`/`order_collections` entstehen erst mit der AP-024-Migration (Phase 3).

const FIXED_NOW = new Date('2026-10-08T12:00:00.000Z');
const OUTAGE_ACTUAL = new Date('2026-10-08T11:30:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const M1 = 'user:0a11ce00-0000-4000-8000-000000000201';

interface Ctx {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
}
interface CollectionRow {
  readonly cash_cents: string | number;
  readonly voucher_cents: string | number;
  readonly collected_late: boolean;
}

describe('recordCollection — cashing at the counter, handed_over + append-only collection', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function freshContext(label: string): Promise<Ctx> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function makeReceived(ctx: Ctx): Promise<string> {
    const result = await withTenant<CreateOrderResult>(ctx.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: M1,
          idempotency_key: `coll-${randomUUID()}`,
          items: [{ item_id: ctx.itemId, variant_id: ctx.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function openShift(ctx: Ctx, userId: string): Promise<string> {
    const result = await withTenant<BeginShiftResult>(ctx.tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    if (!result.ok) throw new Error(`setup beginShift failed: ${result.error}`);
    return result.shift_id;
  }

  async function statusOf(tenantId: string, orderId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  async function collectionsOf(
    tenantId: string,
    orderId: string,
  ): Promise<readonly CollectionRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<CollectionRow>(
        `select cash_cents, voucher_cents, collected_late from order_collections where order_id = $1`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function handedOverEvent(tenantId: string, orderId: string): Promise<EventRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 and type = 'order.handed_over'`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('FA-15-T1: cash collection -> handed_over, collection row, order.handed_over with amount', async () => {
    const ctx = await freshContext('T1');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, status: 'handed_over', collected_late: false });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('handed_over');
    const collections = await collectionsOf(ctx.tenantId, orderId);
    expect(collections).toHaveLength(1);
    expect(Number(collections[0]?.cash_cents)).toBe(2200);
    const event = await handedOverEvent(ctx.tenantId, orderId);
    expect(event?.payload).toMatchObject({
      cash_cents: 2200,
      voucher_cents: 0,
      collected_late: false,
    });
  });

  it('FA-15-T4: full voucher (no cash) -> collection cash 0, voucher set', async () => {
    const ctx = await freshContext('T4');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 0,
          voucher_cents: 2000,
          actor: M1,
        },
        deps,
      ),
    );
    const collections = await collectionsOf(ctx.tenantId, orderId);
    expect(Number(collections[0]?.cash_cents)).toBe(0);
    expect(Number(collections[0]?.voucher_cents)).toBe(2000);
  });

  it('FA-15-T5: voucher + cash -> both amounts captured, only the cash counts for the Bar-Soll', async () => {
    const ctx = await freshContext('T5');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 1000,
          voucher_cents: 2000,
          actor: M1,
        },
        deps,
      ),
    );
    const collections = await collectionsOf(ctx.tenantId, orderId);
    expect(Number(collections[0]?.cash_cents)).toBe(1000);
    expect(Number(collections[0]?.voucher_cents)).toBe(2000);
  });

  it('FA-15-T13: a late nachtrag is marked collected_late, event carries actual + captured time', async () => {
    const ctx = await freshContext('T13');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
          collected_late: true,
          occurred_at: OUTAGE_ACTUAL.toISOString(),
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, collected_late: true });
    const collections = await collectionsOf(ctx.tenantId, orderId);
    expect(collections[0]?.collected_late).toBe(true);
    const event = await handedOverEvent(ctx.tenantId, orderId);
    expect(event?.payload).toMatchObject({ collected_late: true });
  });

  it('a second collection on the same order is rejected (already_collected, one per order)', async () => {
    const ctx = await freshContext('dup');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const first = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(first.ok).toBe(true);
    const second = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(second).toEqual({ ok: false, error: 'already_collected' });
  });

  it('a collection without an open shift is rejected (no_active_shift)', async () => {
    const ctx = await freshContext('noshift');
    const orderId = await makeReceived(ctx);
    const result = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: randomUUID(),
          collected_by: randomUUID(),
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'no_active_shift' });
  });

  it('FA-15-T9: tenant B cannot collect an order of tenant A (not_found under B)', async () => {
    const ctxA = await freshContext('T9a');
    const ctxB = await freshContext('T9b');
    const orderA = await makeReceived(ctxA);
    const userB = randomUUID();
    const shiftB = await openShift(ctxB, userB);
    const result = await withTenant(ctxB.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderA,
          shift_id: shiftB,
          collected_by: userB,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it('Review 9: collected_by that is not the shift person -> collector_mismatch', async () => {
    const ctx = await freshContext('mismatch');
    const orderId = await makeReceived(ctx);
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: randomUUID(), // NICHT die Person der Schicht
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'collector_mismatch' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('received');
  });

  it('Review 9: a delivery order cannot be collected at the counter -> not_counter_order', async () => {
    const ctx = await freshContext('delivery');
    // Lieferung direkt roh anlegen (received) — der Tresenpfad gilt nur fuer Abholung/Mitnehmen.
    const orderId = randomUUID();
    await runAsTenant(migrator, ctx.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', current_date, 'manual', 2200, 2200)`,
        [orderId, ctx.tenantId, orderId],
      );
    });
    const userId = randomUUID();
    const shiftId = await openShift(ctx, userId);
    const result = await withTenant(ctx.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shiftId,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_counter_order' });
    expect(await statusOf(ctx.tenantId, orderId)).toBe('received');
  });
});
