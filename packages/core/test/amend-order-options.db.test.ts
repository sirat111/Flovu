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
  seedAlwaysOpen,
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Eine neue Fassung friert die Extras genauso ein wie das Anlegen: `createOrder` und `amendOrder`
// muessen dieselbe Form in `order_items.options_snapshot` schreiben, sonst liest die Rechnung je nach
// Fassung etwas anderes.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000049';
const ONION = { name: 'extra Zwiebeln (erfunden)', surcharge_cents: 100 };

interface LineRow {
  readonly revision: number;
  readonly position_no: number;
  readonly quantity: number;
  readonly options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
}

describe('amendOrder — options snapshot of a new revision', () => {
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
    itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza (erfunden)',
      taxRate: 'standard',
    });
    variantId = await seedVariant(migrator, tenant.id, itemId, { name: 'klein', priceCents: 795 });
    optionId = await seedOption(migrator, tenant.id, itemId, { name: ONION.name });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId,
      surchargeCents: ONION.surcharge_cents,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function makeOrder(optionIds: readonly string[]): Promise<string> {
    const items = [
      { item_id: itemId, variant_id: variantId, quantity: 1, option_ids: [...optionIds] },
    ];
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amend-opt-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function linesOf(orderId: string): Promise<readonly LineRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<LineRow>(
        `select revision, position_no, quantity, options_snapshot from order_items
          where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows.map((r) => ({
        revision: Number(r.revision),
        position_no: Number(r.position_no),
        quantity: Number(r.quantity),
        options_snapshot: r.options_snapshot,
      }));
    });
  }

  it('freezes the chosen options in the new revision, in the same shape as createOrder', async () => {
    const orderId = await makeOrder([optionId]);
    const items = [{ item_id: itemId, variant_id: variantId, quantity: 2, option_ids: [optionId] }];

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-opt-op-${randomUUID()}`,
          items,
        },
        deps,
      ),
    );

    expect(result.ok).toBe(true);
    const lines = await linesOf(orderId);
    expect(lines).toEqual([
      { revision: 1, position_no: 1, quantity: 1, options_snapshot: [ONION] },
      { revision: 2, position_no: 1, quantity: 2, options_snapshot: [ONION] },
    ]);
  });

  it('writes an empty list, never null, when a new revision drops the options', async () => {
    const orderId = await makeOrder([optionId]);
    const items = [{ item_id: itemId, variant_id: variantId, quantity: 1 }];

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-opt-op-${randomUUID()}`,
          items,
        },
        deps,
      ),
    );

    expect(result.ok).toBe(true);
    const newRevision = (await linesOf(orderId)).filter((line) => line.revision === 2);
    expect(newRevision).toEqual([
      { revision: 2, position_no: 1, quantity: 1, options_snapshot: [] },
    ]);
  });

  it('copies the options unchanged when only the order type switches', async () => {
    const orderId = await makeOrder([optionId]);

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-opt-op-${randomUUID()}`,
          order_type: 'takeaway',
        },
        deps,
      ),
    );

    expect(result.ok).toBe(true);
    expect(await linesOf(orderId)).toEqual([
      { revision: 1, position_no: 1, quantity: 1, options_snapshot: [ONION] },
      { revision: 2, position_no: 1, quantity: 1, options_snapshot: [ONION] },
    ]);
  });
});
