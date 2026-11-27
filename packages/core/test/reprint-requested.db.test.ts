import { changeOrderNote, createOrder, isReprintRequested, requestReprint } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// `isReprintRequested`: Ist fuer diese Bestellung schon ein Nachdruck mit diesem Schluessel protokolliert? Eine Route
// erkennt daran eine Wiederholung, bevor sie Drucker und offene Auftraege prueft. Nur dieselbe Bestellung, nur
// `order.reprinted`, nur im Restaurant der Transaktion. Gelesen als `fluvo_app` unter `withTenant` (RLS greift).
// Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-0000000008c1';

describe('isReprintRequested', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedShop(name: string): Promise<{
    readonly tenant: SeededTenant;
    readonly order: () => Promise<string>;
  }> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${name} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1600,
    });
    const order = async (): Promise<string> => {
      const created = await withTenant(tenant.id, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'takeaway',
            channel: 'manual',
            actor: STAFF,
            acknowledged: true,
            idempotency_key: `reprint-asked-setup-${randomUUID()}`,
            items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
          },
          deps,
        ),
      );
      if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
      return created.order_id;
    };
    return { tenant, order };
  }

  function asked(tenantId: string, orderId: string, idempotencyKey: string): Promise<boolean> {
    return withTenant(tenantId, (tx) => isReprintRequested(tx, { orderId, idempotencyKey }));
  }

  async function reprint(tenantId: string, orderId: string, key: string): Promise<void> {
    const result = await withTenant(tenantId, (tx) =>
      requestReprint(
        tx,
        { order_id: orderId, actor: STAFF, copy_label: 'single', idempotency_key: key },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`requestReprint failed: ${result.error}`);
  }

  it('is false for a fresh key and true once the reprint is recorded, also for an upper-case id', async () => {
    const shop = await seedShop('Nachdruck gefragt');
    const orderId = await shop.order();
    const key = `asked-${randomUUID()}`;
    expect(await asked(shop.tenant.id, orderId, key)).toBe(false);

    await reprint(shop.tenant.id, orderId, key);

    expect(await asked(shop.tenant.id, orderId, key)).toBe(true);
    expect(await asked(shop.tenant.id, orderId.toUpperCase(), key)).toBe(true);
  });

  it('is false for the same key on another order', async () => {
    const shop = await seedShop('Nachdruck andere Bestellung');
    const one = await shop.order();
    const two = await shop.order();
    const key = `asked-${randomUUID()}`;
    await reprint(shop.tenant.id, one, key);

    expect(await asked(shop.tenant.id, two, key)).toBe(false);
  });

  it('is false for a key of another command on the same order', async () => {
    const shop = await seedShop('Nachdruck anderer Befehl');
    const orderId = await shop.order();
    const key = `asked-${randomUUID()}`;
    const noted = await withTenant(shop.tenant.id, (tx) =>
      changeOrderNote(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: key,
          note: 'Hof (erfunden)',
        },
        deps,
      ),
    );
    if (!noted.ok) throw new Error(`setup changeOrderNote failed: ${noted.error}`);

    expect(await asked(shop.tenant.id, orderId, key)).toBe(false);
  });

  it('is false in another restaurant, even with the order and key of A', async () => {
    const a = await seedShop('Nachdruck A');
    const b = await seedShop('Nachdruck B');
    const orderA = await a.order();
    const key = `asked-${randomUUID()}`;
    await reprint(a.tenant.id, orderA, key);

    expect(await asked(b.tenant.id, orderA, key)).toBe(false);
    // Positivkontrolle: Bei A ist derselbe Tipp protokolliert.
    expect(await asked(a.tenant.id, orderA, key)).toBe(true);
  });
});
