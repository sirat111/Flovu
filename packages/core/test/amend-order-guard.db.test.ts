import { advanceOrder, amendOrder, beginShift, cancelOrder, recordCollection } from '@fluvo/core';
import type { BeginShiftResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReceivedOrder } from './helpers/received-order.js';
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

// FA-11-T31/T26, K3-T25: `amendOrder` ist nur zulaessig, solange die Bestellung
// offen (`received`) UND keine Zahlung erfasst ist. Nach erfasster Zahlung und aus jedem Endzustand →
// typisiertes `not_amendable` (nie stumm), Status/Fassung unveraendert, kein `order.amended`.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000024';
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000025';

describe('amendOrder — guard: only received + unpaid is amendable', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function makeReceivedOrder(): Promise<string> {
    return createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId: itemId,
        variantId: variantId,
        actor: ANNAHME,
        keyPrefix: 'amend-guard',
      },
      deps,
    );
  }

  async function headOf(orderId: string): Promise<{ status: string; current_revision: number }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string; current_revision: number }>(
        `select status, current_revision from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { status: row.status, current_revision: Number(row.current_revision) };
    });
  }
  async function amendedCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.amended'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  function amend(orderId: string) {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-guard-op-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
  }

  // ADR 0023 Punkt 8: „received mit erfasster Zahlung" ist nicht darstellbar, weil der Zahlungsstand
  // aus `order_collections` abgeleitet wird — eine Kassierung fuehrt die Bestellung
  // nach `handed_over` (die „bezahltes Mitnehmen in received"-Variante kommt erst mit der Zahlart-
  // Scheibe). K3-T25 „Aenderung nach erfasster Zahlung abgelehnt" wird daher ueber eine echte Kassierung
  // geprueft: kassiert (→ handed_over) → `amendOrder` → `not_amendable`.
  it('K3-T25: amending after a recorded collection (handed_over) -> not_amendable, nothing changed', async () => {
    const orderId = await makeReceivedOrder();
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(tenant.id, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: ANNAHME }, deps),
    );
    if (!shift.ok) throw new Error(`setup beginShift failed: ${shift.error}`);
    const collected = await withTenant(tenant.id, (tx) =>
      recordCollection(
        tx,
        {
          order_id: orderId,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 795,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!collected.ok) throw new Error(`setup recordCollection failed: ${collected.error}`);
    const result = await amend(orderId);
    expect(result).toEqual({ ok: false, error: 'not_amendable' });
    expect(await headOf(orderId)).toEqual({ status: 'handed_over', current_revision: 1 });
    expect(await amendedCount(orderId)).toBe(0);
  });

  it('amending from each end state -> not_amendable (never silent)', async () => {
    // delivered
    const delivered = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: delivered, role: 'annahme', actor: ANNAHME, to: 'delivered' },
        deps,
      ),
    );
    // handed_over
    const handedOver = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: handedOver, role: 'annahme', actor: ANNAHME, to: 'handed_over' },
        deps,
      ),
    );
    // ended_unpaid
    const endedUnpaid = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: endedUnpaid,
          role: 'annahme',
          actor: ANNAHME,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    // cancelled
    const cancelled = await makeReceivedOrder();
    await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: cancelled,
          role: 'owner',
          actor: OWNER,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );

    for (const orderId of [delivered, handedOver, endedUnpaid, cancelled]) {
      const result = await amend(orderId);
      expect(result).toEqual({ ok: false, error: 'not_amendable' });
      expect(await amendedCount(orderId)).toBe(0);
    }
  });
});
