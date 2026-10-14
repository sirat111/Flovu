import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedMenuTree,
  seedOrderableItem,
  setRequireNameTakeaway,
} from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Mitnehmen am Tresen und die Namenspflicht (K5/FA-05 Runde 57). Standard: Name bei Mitnehmen
// freiwillig → eine Bestellung OHNE jede Personenangabe erzeugt KEINE Zeile in
// `order_customer_details` (FA-05-T5/T15). Bei `tenants.require_name_takeaway=true` ist der Name
// Pflicht → ohne Name `name_required` (FA-05-T16). Bei Abholung ist der Name unabhaengig von der
// Einstellung Pflicht. Rot aus dem richtigen Grund, solange `createOrder`/Tabellen/Spalte fehlen.

const USER = 'user:0a22ce00-0000-4000-8000-000000000002';
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

async function countCustomerDetails(
  migrator: Awaited<ReturnType<typeof connectOrFail>>,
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
async function countOrders(
  migrator: Awaited<ReturnType<typeof connectOrFail>>,
  tenantId: string,
): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
    return Number(res.rows[0]?.n ?? '0');
  });
}

describe('createOrder — takeaway and the contact-name rule', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('FA-05-T5/T15: takeaway without any personal data creates NO order_customer_details row', async () => {
    const tenant: SeededTenant = await seedTenant(migrator, { name: 'Tresen A (erfunden)' });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);

    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: USER,
          idempotency_key: `takeaway-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('received');
    // Keine Personenangabe → keine Zeile in der Klasse-a-Tabelle (nichts zu loeschen).
    expect(await countCustomerDetails(migrator, tenant.id, result.order_id)).toBe(0);
  });

  it('FA-05-T16: takeaway without a name is name_required when require_name_takeaway is on; nothing written', async () => {
    const tenant: SeededTenant = await seedTenant(migrator, { name: 'Tresen B (erfunden)' });
    await setRequireNameTakeaway(migrator, tenant.id, true);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);

    const before = await countOrders(migrator, tenant.id);
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: USER,
          idempotency_key: `takeaway-noname-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'name_required' });
    expect(await countOrders(migrator, tenant.id)).toBe(before);
  });

  it('takeaway WITH a name is accepted when require_name_takeaway is on, and stores the details row', async () => {
    const tenant: SeededTenant = await seedTenant(migrator, { name: 'Tresen C (erfunden)' });
    await setRequireNameTakeaway(migrator, tenant.id, true);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);

    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: USER,
          idempotency_key: `takeaway-name-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await countCustomerDetails(migrator, tenant.id, result.order_id)).toBe(1);
  });

  it('pickup without a name is name_required regardless of the setting; nothing written', async () => {
    const tenant: SeededTenant = await seedTenant(migrator, { name: 'Tresen D (erfunden)' });
    // Einstellung aus (Standard) — Abholung verlangt den Namen trotzdem.
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);

    const before = await countOrders(migrator, tenant.id);
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `pickup-noname-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'name_required' });
    expect(await countOrders(migrator, tenant.id)).toBe(before);
  });
});
