import { advanceOrder, cancelOrder } from '@fluvo/core';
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

// Abnahmekriterium „Schwund und Storno getrennt zaehlbar": `ended_unpaid` und `cancelled` tragen je
// ein EIGENES Ereignis (`order.ended_unpaid` ≠ `order.cancelled`), damit eine Abfrage auf
// `order_events` beide getrennt je Typ zaehlt.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000040';

describe('ended_unpaid and cancelled are counted separately per event type', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function makeReceivedOrder(): Promise<string> {
    return createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId: itemId,
        variantId: variantId,
        actor: STAFF,
        keyPrefix: 'count',
      },
      deps,
    );
  }

  async function countByType(): Promise<Record<string, number>> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ type: string; n: string }>(
        `select type, count(*)::text as n from order_events group by type`,
      );
      return Object.fromEntries(res.rows.map((r) => [r.type, Number(r.n)]));
    });
  }

  it('one ended_unpaid and two cancelled produce separable per-type counts', async () => {
    const ended = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: ended,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );

    for (let i = 0; i < 2; i += 1) {
      const cancelled = await makeReceivedOrder();
      await withTenant(tenant.id, (tx) =>
        cancelOrder(
          tx,
          {
            order_id: cancelled,
            role: 'annahme',
            actor: STAFF,
            reason: 'kunde_abgesagt',
          },
          deps,
        ),
      );
    }

    const counts = await countByType();
    expect(counts['order.ended_unpaid']).toBe(1);
    expect(counts['order.cancelled']).toBe(2);
  });
});
