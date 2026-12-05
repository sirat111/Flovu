import { amendOrder, createOrder, readOrderDetail, readRevisionPositions } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { createReceivedOrder } from './helpers/received-order.js';

// Positionen, Kombi-Gruppen und zahlbarer Betrag EINER Fassung einer Bestellung (FA-06 4e): Ein geänderter Bon markiert
// gegen die Fassung, die schon in der Küche liegt, nicht gegen die heutige. Dieselbe Lesart wie das Bestelldetail
// (eingefrorene Kopien, Notizen je Fassung), nur für eine genannte Fassung; die heutige Fassung liest sich genau wie
// im Detail. Eine fremde, unbekannte oder ungültige Bestellung und eine unbekannte Fassung geben `not_found`. Als
// `fluvo_app` unter RLS. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000052';
const PRICE = 795;

describe('readRevisionPositions', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let itemId: string;
  let variantId: string;
  let otherItem: { readonly itemId: string; readonly variantId: string };

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    other = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    await seedAlwaysOpen(migrator, other.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
    const otherTree = await seedMenuTree(migrator, other.id);
    otherItem = await seedOrderableItem(migrator, other.id, otherTree.categoryId, {
      priceCents: PRICE,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function orderAmendedToThree(): Promise<string> {
    const orderId = await createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId,
        variantId,
        actor: ANNAHME,
        keyPrefix: 'rev-pos',
        quantity: 2,
      },
      deps,
    );
    const amended = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `rev-pos-amend-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 3 }],
        },
        deps,
      ),
    );
    if (!amended.ok || amended.revision !== 2) throw new Error('test: amendment failed');
    return orderId;
  }

  it('revision 1 stays readable after an amendment, with its own positions and total', async () => {
    const orderId = await orderAmendedToThree();

    const first = await withTenant(tenant.id, (tx) => readRevisionPositions(tx, orderId, 1));

    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.revision.total_cents).toBe(2 * PRICE);
    expect(first.revision.combo_groups).toEqual([]);
    expect(first.revision.positions).toHaveLength(1);
    expect(first.revision.positions[0]).toMatchObject({
      position_no: 1,
      quantity: 2,
      line_total_cents: 2 * PRICE,
    });
  });

  it('a revision with a total set by hand carries the payable amount, not the computed sum (ADR 0048)', async () => {
    const MANUAL = 1000;
    const created = await withTenant(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `rev-pos-manual-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          manual_total_cents: MANUAL,
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error('test: order not created');
    const amended = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: created.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `rev-pos-manual-amend-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 3 }],
        },
        deps,
      ),
    );
    if (!amended.ok) throw new Error('test: amendment failed');

    const first = await withTenant(tenant.id, (tx) =>
      readRevisionPositions(tx, created.order_id, 1),
    );

    expect(first).toMatchObject({ ok: true, revision: { total_cents: MANUAL } });
  });

  it('the current revision reads exactly like the order detail', async () => {
    const orderId = await orderAmendedToThree();

    const [current, detail] = await withTenant(tenant.id, async (tx) => [
      await readRevisionPositions(tx, orderId, 2),
      await readOrderDetail(tx, orderId),
    ]);

    if (!current.ok || !detail.ok) throw new Error('test: not readable');
    expect(current.revision).toEqual({
      positions: detail.detail.positions,
      combo_groups: detail.detail.combo_groups,
      total_cents: detail.detail.total_cents,
    });
    expect(current.revision.positions[0]).toMatchObject({ quantity: 3 });
  });

  it('an unknown revision is not_found', async () => {
    const orderId = await orderAmendedToThree();

    expect(await withTenant(tenant.id, (tx) => readRevisionPositions(tx, orderId, 3))).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('an invalid or unknown order id is not_found', async () => {
    const [invalid, unknown] = await withTenant(tenant.id, async (tx) => [
      await readRevisionPositions(tx, 'keine-uuid', 1),
      await readRevisionPositions(tx, randomUUID(), 1),
    ]);

    expect(invalid).toEqual({ ok: false, reason: 'not_found' });
    expect(unknown).toEqual({ ok: false, reason: 'not_found' });
  });

  it('two restaurants: an order of B read under A is not_found, under B it is readable', async () => {
    const orderB = await createReceivedOrder(
      {
        tenantId: other.id,
        itemId: otherItem.itemId,
        variantId: otherItem.variantId,
        actor: ANNAHME,
        keyPrefix: 'rev-pos-b',
        quantity: 1,
      },
      deps,
    );

    expect(await withTenant(tenant.id, (tx) => readRevisionPositions(tx, orderB, 1))).toEqual({
      ok: false,
      reason: 'not_found',
    });
    const underB = await withTenant(other.id, (tx) => readRevisionPositions(tx, orderB, 1));
    expect(underB).toMatchObject({ ok: true, revision: { total_cents: PRICE } });
  });
});
