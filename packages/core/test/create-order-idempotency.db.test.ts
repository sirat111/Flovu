import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Idempotenz je Tenant ueber `idempotency_key` (FA-01-T31 / 13a, Plan architect-Entscheidung 2):
// derselbe Schluessel zweimal → EINE Bestellung, EIN order.created-Ereignis, EIN Bon. Der zweite
// Aufruf gibt dieselbe `order_id`/`order_number` zurueck. Auch bei ANDEREM Inhalt gilt „erster
// gewinnt" (Sirat 2026-10-06): die zweite Eingabe wird nicht angewandt. Rot aus dem richtigen Grund,
// solange `createOrder`/die Bestell-Tabellen fehlen (Phase 3).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

describe('createOrder — idempotency (same key → one order, one event)', () => {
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

  async function orderCount(): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }
  async function createdEventCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }
  async function quantityOf(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ quantity: string }>(
        `select quantity from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      return Number(res.rows[0]?.quantity ?? '-1');
    });
  }

  it('the same key twice returns the same order and writes exactly one order and one event', async () => {
    const key = `idem-${randomUUID()}`;
    const input = {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: key,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde',
    } as const;

    const before = await orderCount();
    const first = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input, deps),
    );
    const second = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input, deps),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.order_id).toBe(first.order_id);
    expect(second.order_number).toBe(first.order_number);
    expect(await orderCount()).toBe(before + 1);
    expect(await createdEventCount(first.order_id)).toBe(1);
  });

  it('the same key with different content keeps the first order (first wins)', async () => {
    const key = `idem-firstwins-${randomUUID()}`;
    const first = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: key,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    const before = await orderCount();
    // Zweiter Aufruf, GLEICHER Schluessel, aber andere Menge → darf nicht angewandt werden.
    const second = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: key,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 5 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.order_id).toBe(first.order_id);
    expect(await orderCount()).toBe(before);
    // Inhalt bleibt der des ersten Aufrufs (Menge 1, nicht 5).
    expect(await quantityOf(first.order_id)).toBe(1);
    expect(await createdEventCount(first.order_id)).toBe(1);
  });
});
