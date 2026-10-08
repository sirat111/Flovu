import { advanceOrder, cancelOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-022, Plan B4 / Abnahmekriterium „Schwund und Storno getrennt zaehlbar": `ended_unpaid` und
// `cancelled` tragen je ein EIGENES Ereignis (`order.ended_unpaid` ≠ `order.cancelled`), damit eine
// Abfrage auf `order_events` beide getrennt je Typ zaehlt. Rot, solange advanceOrder/cancelOrder und
// die Ereignistypen fehlen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000040';

describe('ended_unpaid and cancelled are counted separately per event type', () => {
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
          idempotency_key: `count-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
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
            payment_recorded: false,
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
