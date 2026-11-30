import { createOrder, requestReprint } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';
import type { RequestReprintInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei-Tenant-Test fuer den Nachdruck (Regel 6): Unter dem Kontext von B ist die Bestellung von A unsichtbar (RLS),
// der ganze Befehl antwortet `not_found` wie bei einer unbekannten Bestellung und schreibt bei A nichts. Ein
// Nachdruck von A bleibt fuer B unsichtbar, und ein Schluessel gilt je Restaurant. Gelesen wird als `fluvo_app`.
// Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-0000000008a1';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-0000000008b1';

describe('requestReprint honours tenant isolation', () => {
  let migrator: DbClient;
  let app: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let orderB: string;

  async function seedTakeawayOrder(tenant: SeededTenant, actor: string): Promise<string> {
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1800,
    });
    const created = await withTenant(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor,
          acknowledged: true,
          idempotency_key: `reprint-iso-setup-${randomUUID()}`,
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    return created.order_id;
  }

  async function reprintedCount(tenantId: string, orderId: string): Promise<number> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where order_id = $1 and type = 'order.reprinted'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Nachdruck A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Nachdruck B (erfunden)' });
    orderA = await seedTakeawayOrder(tenantA, STAFF_A);
    orderB = await seedTakeawayOrder(tenantB, STAFF_B);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function tapOn(orderId: string, actor: string, key: string): RequestReprintInput {
    return { order_id: orderId, actor, copy_label: 'single', idempotency_key: key };
  }

  it("B cannot reprint A's order: not_found, and A gets no event", async () => {
    const result = await withTenant(tenantB.id, (tx) =>
      requestReprint(tx, tapOn(orderA, STAFF_B, `reprint-iso-${randomUUID()}`), deps),
    );

    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await reprintedCount(tenantA.id, orderA)).toBe(0);
  });

  it("A's reprint stays invisible to B, and a key counts per restaurant", async () => {
    const key = `reprint-iso-${randomUUID()}`;
    const atA = await withTenant(tenantA.id, (tx) =>
      requestReprint(tx, tapOn(orderA, STAFF_A, key), deps),
    );
    expect(atA).toEqual({ ok: true, changed: true });
    expect(await reprintedCount(tenantA.id, orderA)).toBe(1);

    // B sieht weder das Ereignis von A noch dessen Schluessel.
    const seenByB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where order_id = $1 or idempotency_key = $2`,
        [orderA, key],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(seenByB).toBe(0);

    // Mit demselben Schluessel auf A's Bestellung bleibt es fuer B unbekannt, nicht „vergeben".
    const sameKeyOnA = await withTenant(tenantB.id, (tx) =>
      requestReprint(tx, tapOn(orderA, STAFF_B, key), deps),
    );
    expect(sameKeyOnA).toEqual({ ok: false, error: 'not_found' });

    // Fuer die eigene Bestellung von B ist der Schluessel frei.
    const atB = await withTenant(tenantB.id, (tx) =>
      requestReprint(tx, tapOn(orderB, STAFF_B, key), deps),
    );
    expect(atB).toEqual({ ok: true, changed: true });
    expect(await reprintedCount(tenantB.id, orderB)).toBe(1);
    expect(await reprintedCount(tenantA.id, orderA)).toBe(1);
  });
});
