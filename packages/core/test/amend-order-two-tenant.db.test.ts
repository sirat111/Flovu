import { amendOrder, createOrder } from '@fluvo/core';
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

// FA-11-T21 (Mandantentrennung): Tenant B darf eine Bestellung von A NICHT aendern.
// Unter B's Kontext sieht RLS A's Zeile nicht → `not_found`; A bleibt unveraendert (Fassung 1,
// `received`) und bekommt KEIN zusaetzliches Ereignis/keine zweite Fassung.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000002a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000002b';

describe('amendOrder honours tenant isolation (B cannot amend A)', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let itemA: string;
  let variantA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    const tree = await seedMenuTree(migrator, tenantA.id);
    ({ itemId: itemA, variantId: variantA } = await seedOrderableItem(
      migrator,
      tenantA.id,
      tree.categoryId,
      { priceCents: 795 },
    ));
    const created = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF_A,
          idempotency_key: `amend-iso-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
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

  async function headOfA(): Promise<{ status: string; current_revision: number }> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ status: string; current_revision: number }>(
        `select status, current_revision from orders where id = $1`,
        [orderA],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { status: row.status, current_revision: Number(row.current_revision) };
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

  it("B's amendOrder on A's order returns not_found", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderA,
          role: 'annahme',
          actor: STAFF_B,
          idempotency_key: `amend-iso-op-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 5 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it("A's order is unchanged (still received, revision 1, only its order.created event)", async () => {
    expect(await headOfA()).toEqual({ status: 'received', current_revision: 1 });
    expect(await eventCountOfA()).toBe(1);
  });
});
