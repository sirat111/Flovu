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
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Typisierte Ergebnisse statt Werfen (typescript.md):
//  - Artikel `available=false` → `item_unavailable` (FA-01-T13 / FA-05-T8),
//  - archivierter Artikel, unbekannte/fremde item_id/variant_id, Variante nicht zum Artikel →
//    `not_found`.
// In jedem Fehlerfall wird NICHTS geschrieben (keine Bestellung, kein Ereignis).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

function base(itemId: string, variantId: string) {
  return {
    order_type: 'pickup',
    channel: 'manual',
    actor: USER,
    items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
    contact_name: 'Testkunde',
  } as const;
}

describe('createOrder — item_unavailable and not_found', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let foreign: SeededTenant;
  let categoryId: string;
  let availableItem: string;
  let availableVariant: string;
  let unavailableItem: string;
  let unavailableVariant: string;
  let archivedItem: string;
  let archivedVariant: string;
  let otherItem: string;
  let otherVariant: string;
  let foreignItem: string;
  let foreignVariant: string;

  async function countOrders(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    foreign = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    await seedAlwaysOpen(migrator, foreign.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    categoryId = tree.categoryId;

    ({ itemId: availableItem, variantId: availableVariant } = await seedOrderableItem(
      migrator,
      tenant.id,
      categoryId,
      { name: 'Verfuegbar (erfunden)' },
    ));
    ({ itemId: unavailableItem, variantId: unavailableVariant } = await seedOrderableItem(
      migrator,
      tenant.id,
      categoryId,
      { name: 'Momentan aus (erfunden)', available: false },
    ));
    ({ itemId: archivedItem, variantId: archivedVariant } = await seedOrderableItem(
      migrator,
      tenant.id,
      categoryId,
      { name: 'Archiviert (erfunden)', archivedAt: TUESDAY_NOON_BERLIN.toISOString() },
    ));
    ({ itemId: otherItem, variantId: otherVariant } = await seedOrderableItem(
      migrator,
      tenant.id,
      categoryId,
      { name: 'Anderer Artikel (erfunden)' },
    ));

    const treeB = await seedMenuTree(migrator, foreign.id);
    ({ itemId: foreignItem, variantId: foreignVariant } = await seedOrderableItem(
      migrator,
      foreign.id,
      treeB.categoryId,
      { name: 'Fremd (erfunden)' },
    ));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('FA-01-T13 / FA-05-T8: an unavailable item yields item_unavailable and writes nothing', async () => {
    const before = await countOrders(tenant.id);
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          ...base(unavailableItem, unavailableVariant),
          idempotency_key: `unavail-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'item_unavailable' });
    expect(await countOrders(tenant.id)).toBe(before);
  });

  it('an archived item yields not_found', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        { ...base(archivedItem, archivedVariant), idempotency_key: `arch-${randomUUID()}` },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it('an unknown item_id yields not_found', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        { ...base(randomUUID(), availableVariant), idempotency_key: `unknown-${randomUUID()}` },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it("a foreign tenant's item is not_found (RLS: foreign == unknown)", async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        { ...base(foreignItem, foreignVariant), idempotency_key: `foreign-${randomUUID()}` },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it('a variant that does not belong to the item yields not_found', async () => {
    // availableItem mit der Variante von otherItem → Variante gehoert nicht zum Artikel.
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        { ...base(availableItem, otherVariant), idempotency_key: `mismatch-${randomUUID()}` },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });
});
