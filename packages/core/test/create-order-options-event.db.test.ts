import { createOrder } from '@fluvo/core';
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
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Ereignis bleibt schlank ([FEST 7/8]): `order.created` traegt NUR IDs und
// betriebliche Summen — die EXTRAS stehen ausschliesslich in `order_items.options_snapshot`, nie im
// Ereignis (kein Extra-Name, kein Aufpreis als eigenes Feld). Genau EIN `order.created` mit `seq = 1`.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);

const OPTION_NAME = 'extra Zwiebeln (erfunden)';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly payload: Record<string, unknown> | null;
}

describe('createOrder — order.created stays lean, extras only in order_items', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let optionId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza (erfunden)' });
    variantId = await seedVariant(migrator, tenant.id, itemId, { name: 'klein', priceCents: 795 });
    optionId = await seedOption(migrator, tenant.id, itemId, { name: OPTION_NAME });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId,
      surchargeCents: 100,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, seq, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }
  async function snapshotOf(
    orderId: string,
  ): Promise<ReadonlyArray<{ name: string; surcharge_cents: number }>> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{
        options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
      }>(
        `select options_snapshot from order_items where order_id = $1 order by position_no limit 1`,
        [orderId],
      );
      return res.rows[0]?.options_snapshot ?? [];
    });
  }

  it('writes a single lean order.created and keeps the extra only in order_items', async () => {
    const items = [{ item_id: itemId, variant_id: variantId, quantity: 1, option_ids: [optionId] }];
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `opt-event-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const events = await eventsOf(result.order_id);
    expect(events).toHaveLength(1);
    const ev = events[0];
    expect(ev?.type).toBe('order.created');
    expect(Number(ev?.seq)).toBe(1);

    const payload = ev?.payload ?? {};
    // Keine Extra-Felder im Ereignis, auch nicht als Teilstring (Name/Aufpreis).
    expect(payload).not.toHaveProperty('options');
    expect(payload).not.toHaveProperty('options_snapshot');
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(OPTION_NAME);

    // Das Extra steht in der Position.
    expect(await snapshotOf(result.order_id)).toEqual([
      { name: OPTION_NAME, surcharge_cents: 100 },
    ]);
  });
});
