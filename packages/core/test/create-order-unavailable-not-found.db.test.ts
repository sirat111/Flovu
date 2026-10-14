import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Typisierte Ergebnisse statt Werfen (typescript.md, Plan architect-Entscheidung 3):
//  - Artikel `available=false` → `item_unavailable` (FA-01-T13 / FA-05-T8),
//  - archivierter Artikel, unbekannte/fremde item_id/variant_id, Variante nicht zum Artikel →
//    `not_found`.
// In jedem Fehlerfall wird NICHTS geschrieben (keine Bestellung, kein Ereignis). Rot aus dem
// richtigen Grund, solange `createOrder`/die Bestell-Tabellen fehlen (Phase 3).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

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
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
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
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    foreign = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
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
      { name: 'Archiviert (erfunden)', archivedAt: FIXED_NOW.toISOString() },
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
    if (migrator) await migrator.end().catch(() => {});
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
