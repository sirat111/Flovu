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

// Mandantentrennung ueber den Kern-Befehl mit Extras (Pflicht, Skill fluvo-multi-tenant): Eine
// `option_id` eines FREMDEN Tenants ist wie unbekannt (RLS) → `not_found`, und es wird NICHTS
// geschrieben — weder bei A noch bei B. Zwei Tenants, je eigene Karte/Extras.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

interface Side {
  readonly itemId: string;
  readonly variantId: string;
  readonly optionId: string;
}

describe("createOrder — option tenant isolation (A cannot use B's option)", () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let sideA: Side;
  let sideB: Side;

  async function seedSide(tenantId: string): Promise<Side> {
    const menuId = await seedMenu(migrator, tenantId);
    const categoryId = await seedCategory(migrator, tenantId, menuId);
    const itemId = await seedItem(migrator, tenantId, categoryId, { name: 'Pizza (erfunden)' });
    const variantId = await seedVariant(migrator, tenantId, itemId, {
      name: 'klein',
      priceCents: 795,
    });
    const optionId = await seedOption(migrator, tenantId, itemId, {
      name: 'extra Zwiebeln (erfunden)',
    });
    await seedOptionVariantPrice(migrator, tenantId, {
      itemId,
      optionId,
      variantId,
      surchargeCents: 100,
    });
    return { itemId, variantId, optionId };
  }

  async function countOrders(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    sideA = await seedSide(tenantA.id);
    sideB = await seedSide(tenantB.id);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it("A ordering its item with B's option_id yields not_found and writes nothing for either tenant", async () => {
    const beforeA = await countOrders(tenantA.id);
    const beforeB = await countOrders(tenantB.id);
    const items = [
      {
        item_id: sideA.itemId,
        variant_id: sideA.variantId,
        quantity: 1,
        option_ids: [sideB.optionId],
      },
    ];
    const result = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `cross-opt-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countOrders(tenantA.id)).toBe(beforeA);
    expect(await countOrders(tenantB.id)).toBe(beforeB);
  });

  it('A ordering its item with ITS OWN option_id succeeds (control)', async () => {
    const items = [
      {
        item_id: sideA.itemId,
        variant_id: sideA.variantId,
        quantity: 1,
        option_ids: [sideA.optionId],
      },
    ];
    const result = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `own-opt-${randomUUID()}`,
          items,
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
  });
});
