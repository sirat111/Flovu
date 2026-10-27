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
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  setRequireNameTakeaway,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Der Name ist bei keiner Bestellart eine Sperre (Q62): Lieferung, Abholung und Mitnehmen werden auch
// ohne `contact_name` angelegt, unabhaengig von `tenants.require_name_takeaway`. Ob ein Name erwartet
// wird, meldet nur die Vorschau als Hinweis. Ohne jede Personenangabe entsteht weiterhin KEINE Zeile in
// `order_customer_details` (ADR 0016, FA-05-T5/T15). Die Lieferadresse bleibt Pflicht.

const USER = 'user:0a22ce00-0000-4000-8000-000000000002';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const POSTAL = '99911';

async function countCustomerDetails(
  migrator: DbClient,
  tenantId: string,
  orderId: string,
): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: string }>(
      `select count(*)::text as n from order_customer_details where order_id = $1`,
      [orderId],
    );
    return Number(res.rows[0]?.n ?? '0');
  });
}
async function countOrders(migrator: DbClient, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
    return Number(res.rows[0]?.n ?? '0');
  });
}
async function eventTypesOf(
  migrator: DbClient,
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ type: string }>(
      `select type from order_events where order_id = $1 order by seq`,
      [orderId],
    );
    return res.rows.map((row) => row.type);
  });
}

describe('createOrder — the contact name never blocks an order (Q62)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedCounter(name: string, requireNameTakeaway?: boolean) {
    const tenant: SeededTenant = await seedTenant(migrator, { name });
    if (requireNameTakeaway !== undefined) {
      await setRequireNameTakeaway(migrator, tenant.id, requireNameTakeaway);
    }
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Familienpizza (erfunden)',
      priceCents: 1500,
    });
    return { tenant, item };
  }

  // Legt eine Bestellung ohne jede Personenangabe an und prueft: angelegt, genau ein `order.created`,
  // keine Klasse-a-Zeile.
  async function expectCreatedWithoutName(
    tenantId: string,
    item: { itemId: string; variantId: string },
    orderType: 'pickup' | 'takeaway',
  ): Promise<void> {
    const before = await countOrders(migrator, tenantId);
    const result = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: orderType,
          channel: orderType === 'pickup' ? 'voice' : 'manual',
          actor: orderType === 'pickup' ? 'voice' : USER,
          idempotency_key: `${orderType}-noname-${randomUUID()}`,
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) return;
    expect(await countOrders(migrator, tenantId)).toBe(before + 1);
    expect(await eventTypesOf(migrator, tenantId, result.order_id)).toEqual(['order.created']);
    // Keine Personenangabe → keine Zeile in der Klasse-a-Tabelle (nichts zu loeschen).
    expect(await countCustomerDetails(migrator, tenantId, result.order_id)).toBe(0);
  }

  it('FA-05-T5/T15: takeaway without any personal data creates NO order_customer_details row', async () => {
    const { tenant, item } = await seedCounter('Tresen A (erfunden)');
    await expectCreatedWithoutName(tenant.id, item, 'takeaway');
  });

  it('takeaway without a name is created even when require_name_takeaway is on', async () => {
    const { tenant, item } = await seedCounter('Tresen B (erfunden)', true);
    await expectCreatedWithoutName(tenant.id, item, 'takeaway');
  });

  it('takeaway WITH a name is accepted when require_name_takeaway is on, and stores the details row', async () => {
    const { tenant, item } = await seedCounter('Tresen C (erfunden)', true);

    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: USER,
          idempotency_key: `takeaway-name-${randomUUID()}`,
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await countCustomerDetails(migrator, tenant.id, result.order_id)).toBe(1);
  });

  it('pickup without a name is created with the setting off', async () => {
    const { tenant, item } = await seedCounter('Tresen D (erfunden)');
    await expectCreatedWithoutName(tenant.id, item, 'pickup');
  });

  it('pickup without a name is created with the setting on', async () => {
    const { tenant, item } = await seedCounter('Tresen E (erfunden)', true);
    await expectCreatedWithoutName(tenant.id, item, 'pickup');
  });

  describe('delivery', () => {
    async function seedDeliveryCounter(name: string) {
      const seeded = await seedCounter(name, true);
      await seedOpeningHours(migrator, seeded.tenant.id, {
        weekday: 2,
        openTime: '11:00',
        closeTime: '22:00',
      });
      const zone = await seedDeliveryZone(migrator, seeded.tenant.id, {
        name: 'Nord (erfunden)',
        deliveryFeeCents: 250,
        minOrderCents: 1500,
      });
      await seedDeliveryZoneArea(migrator, seeded.tenant.id, zone, { postalCode: POSTAL });
      return seeded;
    }

    it('a delivery without a name is created; the address row is kept without a name', async () => {
      const { tenant, item } = await seedDeliveryCounter('Lieferung ohne Name (erfunden)');
      const before = await countOrders(migrator, tenant.id);
      const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'delivery',
            channel: 'voice',
            actor: 'voice',
            idempotency_key: `delivery-noname-${randomUUID()}`,
            items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
            delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: POSTAL },
          },
          deps,
        ),
      );
      expect(result).toMatchObject({ ok: true, status: 'received' });
      if (!result.ok) return;
      expect(await countOrders(migrator, tenant.id)).toBe(before + 1);
      expect(await eventTypesOf(migrator, tenant.id, result.order_id)).toEqual(['order.created']);
      const details = await runAsTenant(migrator, tenant.id, async () => {
        const res = await migrator.query<{ contact_name: string | null; delivery_street: string }>(
          `select contact_name, delivery_street from order_customer_details where order_id = $1`,
          [result.order_id],
        );
        return res.rows;
      });
      expect(details).toEqual([{ contact_name: null, delivery_street: 'Teststraße' }]);
    });
  });
});
