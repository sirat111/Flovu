import { acknowledgeOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReceivedOrder } from './helpers/received-order.js';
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

// K3-T19 (Zwei-Tenant) auf Befehlsebene: Tenant B quittiert eine Bestellung von A. Unter B's Kontext
// sieht RLS A's Zeile nicht → `not_found`, genau wie eine unbekannte ID. A's Merkmal bleibt `false`,
// bei A landet kein Ereignis. Die Positivkontrolle zeigt, dass A die eigene Bestellung quittieren kann.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000068a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000068b';

describe('acknowledgeOrder honours tenant isolation (B cannot acknowledge A)', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let itemA: { itemId: string; variantId: string };

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    const tree = await seedMenuTree(migrator, tenantA.id);
    itemA = await seedOrderableItem(migrator, tenantA.id, tree.categoryId);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function makeOrderOfA(): Promise<string> {
    return createReceivedOrder(
      { tenantId: tenantA.id, ...itemA, actor: STAFF_A, keyPrefix: 'ack-iso' },
      deps,
    );
  }

  async function stateOfA(orderId: string): Promise<{ acknowledged: boolean; events: string[] }> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const head = await migrator.query<{ acknowledged: boolean }>(
        `select acknowledged from orders where id = $1`,
        [orderId],
      );
      const events = await migrator.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      const row = head.rows[0];
      if (row === undefined) throw new Error('order of A missing');
      return { acknowledged: row.acknowledged, events: events.rows.map((e) => e.type) };
    });
  }

  it("B's acknowledgeOrder on A's order returns not_found and leaves A untouched", async () => {
    const orderA = await makeOrderOfA();
    const result = await withTenant(tenantB.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderA, role: 'owner', actor: STAFF_B }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await stateOfA(orderA)).toEqual({ acknowledged: false, events: ['order.created'] });

    // Positivkontrolle: A quittiert die eigene Bestellung.
    const own = await withTenant(tenantA.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderA, role: 'annahme', actor: STAFF_A }, deps),
    );
    expect(own).toEqual({ ok: true, acknowledged: true, changed: true });
    expect(await stateOfA(orderA)).toEqual({
      acknowledged: true,
      events: ['order.created', 'order.acknowledged'],
    });
  });

  it("B's not_found for A's order is indistinguishable from an unknown id", async () => {
    const orderA = await makeOrderOfA();
    const foreign = await withTenant(tenantB.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderA, role: 'annahme', actor: STAFF_B }, deps),
    );
    const unknown = await withTenant(tenantB.id, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: '77777777-7777-4777-8777-777777777777', role: 'annahme', actor: STAFF_B },
        deps,
      ),
    );
    expect(foreign).toEqual(unknown);
    expect(foreign).toEqual({ ok: false, error: 'not_found' });
  });
});
