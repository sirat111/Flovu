import { amendOrder, createOrder, previewAmendment } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  type OrderableItem,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Mandantentrennung beim Uebernehmen (ADR 0022): Ein Verweis meint immer eine Position der eigenen Bestellung.
// Restaurant A erreicht ueber ihn nie eine Zeile von Restaurant B, weder ueber dessen Bestellung noch ueber eine
// Positionsnummer, die es nur dort gibt. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000013a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000013b';

describe('carried positions honour tenant isolation', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let dishA: OrderableItem;
  let dishB: OrderableItem;
  let orderA: string;
  let orderB: string;

  async function seedRestaurant(name: string): Promise<[SeededTenant, OrderableItem]> {
    const tenant = await seedTenant(migrator, { name });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const dish = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Pizza Trennung (erfunden)',
      priceCents: 900,
    });
    return [tenant, dish];
  }

  async function order(tenantId: string, actor: string, dish: OrderableItem, positions: number) {
    const created = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor,
          idempotency_key: `carry-iso-${randomUUID()}`,
          // Je Position eine andere Menge: Sie bleiben getrennte Zeilen.
          items: Array.from({ length: positions }, (_, index) => ({
            item_id: dish.itemId,
            variant_id: dish.variantId,
            quantity: index + 1,
          })),
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);
    return created.order_id;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    // Gleicher Gerichtsname in beiden Restaurants: Verwechslung waere moeglich, darf aber nie passieren.
    [tenantA, dishA] = await seedRestaurant('Test-Pizzeria A (erfunden)');
    [tenantB, dishB] = await seedRestaurant('Test-Pizzeria B (erfunden)');
    orderA = await order(tenantA.id, STAFF_A, dishA, 1);
    orderB = await order(tenantB.id, STAFF_B, dishB, 2);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function stateOf(tenantId: string, orderId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ revision: number; items: string; events: string }>(
        `select o.current_revision as revision,
                (select count(*) from order_items i where i.order_id = o.id)::text as items,
                (select count(*) from order_events e where e.order_id = o.id)::text as events
           from orders o where o.id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return { revision: row.revision, items: Number(row.items), events: Number(row.events) };
    });
  }

  it("A cannot carry a position out of B's order: the order is unknown to A", async () => {
    const before = await stateOf(tenantB.id, orderB);

    const result = await withTenant(tenantA.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderB,
          role: 'annahme',
          actor: STAFF_A,
          idempotency_key: `carry-iso-op-${randomUUID()}`,
          expected_revision: 1,
          items: [{ from_position_no: 1, quantity: 1 }],
        },
        deps,
      ),
    );

    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await stateOf(tenantB.id, orderB)).toEqual(before);
  });

  it("A cannot reach a position number that exists only in B's order", async () => {
    const beforeA = await stateOf(tenantA.id, orderA);
    const beforeB = await stateOf(tenantB.id, orderB);

    const result = await withTenant(tenantA.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderA,
          role: 'annahme',
          actor: STAFF_A,
          idempotency_key: `carry-iso-op-${randomUUID()}`,
          expected_revision: 1,
          items: [{ from_position_no: 2, quantity: 1 }],
        },
        deps,
      ),
    );

    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await stateOf(tenantA.id, orderA)).toEqual(beforeA);
    expect(await stateOf(tenantB.id, orderB)).toEqual(beforeB);
  });

  it("the preview of A does not read B's order either", async () => {
    const result = await withTenant(tenantA.id, (tx) =>
      previewAmendment(
        tx,
        {
          order_type: 'pickup',
          items: [{ item_id: dishA.itemId, variant_id: dishA.variantId, quantity: 1 }],
        },
        {
          order_id: orderB,
          expected_revision: 1,
          carried: [{ item_index: 0, from_position_no: 1 }],
        },
        TUESDAY_NOON_BERLIN,
      ),
    );

    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it('B carries its own position: the counter-check', async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderB,
          role: 'annahme',
          actor: STAFF_B,
          idempotency_key: `carry-iso-op-${randomUUID()}`,
          expected_revision: 1,
          items: [{ from_position_no: 2, quantity: 2 }],
        },
        deps,
      ),
    );

    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });
  });
});
