import { advanceOrder, cancelOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// K3-T19 (Zwei-Tenant): Tenant B darf einen Uebergang/Storno an einer Bestellung von A NICHT
// ausloesen. Da B unter seinem Kontext laeuft, sieht RLS A's Zeile nicht → `not_found`;
// A bleibt unveraendert und bei A landet KEIN zusaetzliches Ereignis.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000003a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000003b';

describe('advanceOrder/cancelOrder honour tenant isolation (B cannot touch A)', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    const tree = await seedMenuTree(migrator, tenantA.id);
    const item = await seedOrderableItem(migrator, tenantA.id, tree.categoryId);
    const created = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF_A,
          idempotency_key: `iso-${randomUUID()}`,
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    orderA = created.order_id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function statusOfA(): Promise<string> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderA],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  async function eventCountOfA(): Promise<number> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1`,
        [orderA],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function endReasonNoteRowsOfA(): Promise<number> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_customer_details
          where order_id = $1 and end_reason_note is not null`,
        [orderA],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it("B's advanceOrder on A's order returns not_found", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderA, role: 'annahme', actor: STAFF_B, to: 'delivered' },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it("B's cancelOrder on A's order returns not_found", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderA,
          role: 'owner',
          actor: STAFF_B,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it("B's advanceOrder with sonstiges + free text on A's order returns not_found and writes no note at A", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderA,
          role: 'annahme',
          actor: STAFF_B,
          to: 'ended_unpaid',
          reason: 'sonstiges',
          note: 'Fremdzugriff (erfunden)',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await endReasonNoteRowsOfA()).toBe(0);
  });

  it("B's cancelOrder with sonstiges + free text on A's order returns not_found and writes no note at A", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderA,
          role: 'owner',
          actor: STAFF_B,
          reason: 'sonstiges',
          note: 'Fremdzugriff (erfunden)',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await endReasonNoteRowsOfA()).toBe(0);
  });

  it("A's order is unchanged and A has only its order.created event", async () => {
    expect(await statusOfA()).toBe('received');
    expect(await eventCountOfA()).toBe(1);
  });
});
