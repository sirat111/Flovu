import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  createOrder,
  type CreateOrderResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B4 (FA-11-T31/T26, K3-T25): `amendOrder` ist nur zulaessig, solange die Bestellung
// offen (`received`) UND keine Zahlung erfasst ist. Nach erfasster Zahlung und aus jedem Endzustand →
// typisiertes `not_amendable` (nie stumm), Status/Fassung unveraendert, kein `order.amended`.
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000024';
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000025';

describe('amendOrder — guard: only received + unpaid is amendable', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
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
          actor: ANNAHME,
          idempotency_key: `amend-guard-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function headOf(orderId: string): Promise<{ status: string; current_revision: number }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string; current_revision: number }>(
        `select status, current_revision from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { status: row.status, current_revision: Number(row.current_revision) };
    });
  }
  async function amendedCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.amended'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  function amend(orderId: string, paymentRecorded: boolean) {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-guard-op-${randomUUID()}`,
          payment_recorded: paymentRecorded,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
  }

  it('T31/K3-T25: amending a received order WITH recorded payment -> not_amendable, nothing changed', async () => {
    const orderId = await makeReceivedOrder();
    const result = await amend(orderId, true);
    expect(result).toEqual({ ok: false, error: 'not_amendable' });
    expect(await headOf(orderId)).toEqual({ status: 'received', current_revision: 1 });
    expect(await amendedCount(orderId)).toBe(0);
  });

  it('amending from each end state -> not_amendable (never silent)', async () => {
    // delivered
    const delivered = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: delivered, role: 'annahme', actor: ANNAHME, to: 'delivered' },
        deps,
      ),
    );
    // handed_over
    const handedOver = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: handedOver, role: 'annahme', actor: ANNAHME, to: 'handed_over' },
        deps,
      ),
    );
    // ended_unpaid
    const endedUnpaid = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: endedUnpaid,
          role: 'annahme',
          actor: ANNAHME,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    // cancelled
    const cancelled = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: cancelled,
          role: 'owner',
          actor: OWNER,
          reason: 'kunde_abgesagt',
          payment_recorded: false,
        },
        deps,
      ),
    );

    for (const orderId of [delivered, handedOver, endedUnpaid, cancelled]) {
      const result = await amend(orderId, false);
      expect(result).toEqual({ ok: false, error: 'not_amendable' });
      expect(await amendedCount(orderId)).toBe(0);
    }
  });
});
