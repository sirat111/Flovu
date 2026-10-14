import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Mandantentrennung ueber den KERN-BEFEHL (FA-01-T20 / FA-05-T14, Skill fluvo-multi-tenant): A sieht
// nie Daten von B und kann mit einer ID von B nichts anlegen (RLS → fremd == unbekannt → not_found).
// Zusaetzlich: zwei Tenants duerfen DIESELBE Bestellnummer haben (je-Tenant-Zaehler, K5). Rot aus dem
// richtigen Grund, solange `createOrder`/die Bestell-Tabellen fehlen (Phase 3).

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

describe('createOrder honours tenant isolation (A cannot reach B)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let itemA: string;
  let variantA: string;
  let itemB: string;
  let variantB: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    const treeA = await seedMenuTree(migrator, tenantA.id);
    ({ itemId: itemA, variantId: variantA } = await seedOrderableItem(
      migrator,
      tenantA.id,
      treeA.categoryId,
    ));
    const treeB = await seedMenuTree(migrator, tenantB.id);
    ({ itemId: itemB, variantId: variantB } = await seedOrderableItem(
      migrator,
      tenantB.id,
      treeB.categoryId,
    ));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function orderCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }
  async function orderIdsVisibleTo(tenantId: string): Promise<readonly string[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(`select id from orders`);
      return res.rows.map((r) => r.id);
    });
  }

  it("A ordering B's item returns not_found and writes nothing for either tenant", async () => {
    const beforeA = await orderCount(tenantA.id);
    const beforeB = await orderCount(tenantB.id);
    const result = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `cross-${randomUUID()}`,
          items: [{ item_id: itemB, variant_id: variantB, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await orderCount(tenantA.id)).toBe(beforeA);
    expect(await orderCount(tenantB.id)).toBe(beforeB);
  });

  it("A does not see B's order, and two tenants may share the same order number", async () => {
    const a = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `a-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    const b = await withTenant<CreateOrderResult>(tenantB.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: `b-${randomUUID()}`,
          items: [{ item_id: itemB, variant_id: variantB, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    // A sieht die Bestellung von B nicht und umgekehrt.
    const visibleToA = await orderIdsVisibleTo(tenantA.id);
    const visibleToB = await orderIdsVisibleTo(tenantB.id);
    expect(visibleToA).toContain(a.order_id);
    expect(visibleToA).not.toContain(b.order_id);
    expect(visibleToB).toContain(b.order_id);
    expect(visibleToB).not.toContain(a.order_id);

    // Je-Tenant-Zaehler: die jeweils erste Bestellung beider Tenants traegt dieselbe Nummer.
    expect(a.order_number).toBe(b.order_number);
  });

  // GRUEN erwartet: Idempotenz ist je Tenant (unique (tenant_id, idempotency_key)); der Schluessel
  // eines Tenants darf den eines anderen nie treffen. Lueckenschluss, kein geaendertes Verhalten.
  it('the same idempotency key in two tenants yields two separate orders (no bleed-through)', async () => {
    const sharedKey = `shared-${randomUUID()}`;
    const a = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: sharedKey,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    const b = await withTenant<CreateOrderResult>(tenantB.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: USER,
          idempotency_key: sharedKey,
          items: [{ item_id: itemB, variant_id: variantB, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    // Trotz identischem Schluessel zwei getrennte Bestellungen — kein Durchgriff.
    expect(a.order_id).not.toBe(b.order_id);

    // Jeder Tenant sieht nur die eigene Bestellung (RLS).
    const visibleToA = await orderIdsVisibleTo(tenantA.id);
    const visibleToB = await orderIdsVisibleTo(tenantB.id);
    expect(visibleToA).toContain(a.order_id);
    expect(visibleToA).not.toContain(b.order_id);
    expect(visibleToB).toContain(b.order_id);
    expect(visibleToB).not.toContain(a.order_id);
  });
});
