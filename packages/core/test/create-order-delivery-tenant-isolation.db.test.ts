import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
} from '../../db/test/helpers/seed-delivery.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Mandantentrennung des Liefer-Zweigs über den KERN-BEFEHL (AP-020, Skill fluvo-multi-tenant): Beide
// Tenants pflegen dieselbe PLZ 99901, aber JE EIGENE Zone. Eine Lieferbestellung bei A wird NIE der
// Zone von B zugeordnet (RLS: B-Zonen sind für A unsichtbar) und umgekehrt. Rot aus dem richtigen
// Grund, solange der Liefer-Zweig/Tabellen fehlen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Dienstag
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

describe('createOrder — delivery honours tenant isolation (same postal, each its own zone)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let itemA: string;
  let variantA: string;
  let itemB: string;
  let variantB: string;
  let zoneA: string;
  let zoneB: string;

  async function seedSide(tenant: SeededTenant): Promise<{
    itemId: string;
    variantId: string;
    zoneId: string;
  }> {
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1500,
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: '99901' });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
    return { itemId: item.itemId, variantId: item.variantId, zoneId };
  }

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    ({ itemId: itemA, variantId: variantA, zoneId: zoneA } = await seedSide(tenantA));
    ({ itemId: itemB, variantId: variantB, zoneId: zoneB } = await seedSide(tenantB));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function zoneOfOrder(tenantId: string, orderId: string): Promise<string | null> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ delivery_zone_id: string | null }>(
        `select delivery_zone_id from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.delivery_zone_id ?? null;
    });
  }
  async function visibleZoneIds(tenantId: string): Promise<readonly string[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(`select id from delivery_zones`);
      return res.rows.map((r) => r.id);
    });
  }

  it('assigns each tenant its own zone for the same postal code, never the other tenant’s', async () => {
    expect(zoneA).not.toBe(zoneB);

    const a = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: 'user:0a11ce00-0000-4000-8000-000000000001',
          idempotency_key: `a-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
          contact_name: 'Testkunde',
          delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
        },
        deps,
      ),
    );
    const b = await withTenant<CreateOrderResult>(tenantB.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: 'user:0a11ce00-0000-4000-8000-000000000002',
          idempotency_key: `b-${randomUUID()}`,
          items: [{ item_id: itemB, variant_id: variantB, quantity: 1 }],
          contact_name: 'Testkunde',
          delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
        },
        deps,
      ),
    );
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    expect(await zoneOfOrder(tenantA.id, a.order_id)).toBe(zoneA);
    expect(await zoneOfOrder(tenantB.id, b.order_id)).toBe(zoneB);

    // A sieht nur die eigene Zone, nie die von B (und umgekehrt).
    expect(await visibleZoneIds(tenantA.id)).toEqual([zoneA]);
    expect(await visibleZoneIds(tenantB.id)).toEqual([zoneB]);
  });
});
