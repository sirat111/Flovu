import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
} from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Ereignis bleibt schlank ([FEST 7/8], AP-021 Plan): `order.created` traegt wie bisher NUR IDs und
// betriebliche Summen — die EXTRAS stehen ausschliesslich in `order_items.options_snapshot`, nie im
// Ereignis (kein Extra-Name, kein Aufpreis als eigenes Feld). Genau EIN `order.created` mit `seq = 1`.
// ROT aus dem richtigen Grund, solange Schema/Tabellen/Options-Logik fehlen (Phase 3).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

const OPTION_NAME = 'extra Zwiebeln (erfunden)';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly payload: Record<string, unknown> | null;
}

describe('createOrder — order.created stays lean, extras only in order_items', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;
  let optionId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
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
    if (migrator) await migrator.end().catch(() => {});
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
