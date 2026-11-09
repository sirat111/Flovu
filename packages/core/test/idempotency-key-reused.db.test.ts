import {
  acknowledgeOrder,
  advanceOrder,
  cancelOrder,
  changeOrderNote,
  createOrder,
  recordReprintDecision,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Ein Idempotenz-Schluessel gehoert zu genau einer Aktion auf einer Bestellung. Ist er schon fuer eine andere
// Bestellung oder einen anderen Befehl vergeben, lehnen die Befehle, deren Schluessel bis in das Ereignis
// reicht, typisiert mit `idempotency_key_reused` ab, statt zu werfen. Weder Kopf noch Ereignis-Log aendern
// sich.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-0000000000a7';
const REUSED = { ok: false, error: 'idempotency_key_reused' } as const;

describe('commands reject a key already used for another action', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Schluessel (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // KI-Kanal: die Bestellung ist noch nicht quittiert.
  async function makeOrder(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `reused-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  // Vergibt den Schluessel an eine andere Aktion: eine Notiz auf einer anderen Bestellung.
  async function spendKey(key: string): Promise<void> {
    const other = await makeOrder();
    const noted = await withTenant(tenant.id, (tx) =>
      changeOrderNote(
        tx,
        {
          order_id: other,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: key,
          note: 'Schluessel vergeben (erfunden)',
        },
        deps,
      ),
    );
    expect(noted).toEqual({ ok: true, changed: true });
  }

  async function stateOf(orderId: string) {
    return runAsTenant(migrator, tenant.id, async () => {
      const head = await migrator.query<{ status: string; acknowledged: boolean }>(
        `select status, acknowledged from orders where id = $1`,
        [orderId],
      );
      const events = await migrator.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return { head: head.rows[0], events: events.rows.map((row) => row.type) };
    });
  }

  it('acknowledgeOrder', async () => {
    const orderId = await makeOrder();
    const key = `reused-ack-${randomUUID()}`;
    await spendKey(key);
    const before = await stateOf(orderId);

    const result = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, idempotency_key: key },
        deps,
      ),
    );

    expect(result).toEqual(REUSED);
    expect(await stateOf(orderId)).toEqual(before);
  });

  it('advanceOrder', async () => {
    const orderId = await makeOrder();
    const key = `reused-advance-${randomUUID()}`;
    await spendKey(key);
    const before = await stateOf(orderId);

    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'handed_over',
          idempotency_key: key,
        },
        deps,
      ),
    );

    expect(result).toEqual(REUSED);
    expect(await stateOf(orderId)).toEqual(before);
  });

  it('cancelOrder', async () => {
    const orderId = await makeOrder();
    const key = `reused-cancel-${randomUUID()}`;
    await spendKey(key);
    const before = await stateOf(orderId);

    const result = await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          reason: 'kunde_abgesagt',
          idempotency_key: key,
        },
        deps,
      ),
    );

    expect(result).toEqual(REUSED);
    expect(await stateOf(orderId)).toEqual(before);
  });

  it('recordReprintDecision: a reused key is no silent changed:false', async () => {
    const orderId = await makeOrder();
    const key = `reused-reprint-${randomUUID()}`;
    await spendKey(key);
    const before = await stateOf(orderId);

    const result = await withTenant(tenant.id, (tx) =>
      recordReprintDecision(
        tx,
        {
          order_id: orderId,
          actor: STAFF,
          decision: 'printed',
          from_total_cents: 2000,
          idempotency_key: key,
        },
        deps,
      ),
    );

    expect(result).toEqual(REUSED);
    expect(await stateOf(orderId)).toEqual(before);
  });
});

describe('the same key in two restaurants', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function restaurantWithOrder(name: string): Promise<{ tenantId: string; orderId: string }> {
    const tenant = await seedTenant(migrator, { name });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `two-tenants-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    return { tenantId: tenant.id, orderId: created.order_id };
  }

  it('is two separate actions, never idempotency_key_reused', async () => {
    const a = await restaurantWithOrder('Test-Pizzeria Schluessel A (erfunden)');
    const b = await restaurantWithOrder('Test-Pizzeria Schluessel B (erfunden)');
    const key = `two-tenants-shared-${randomUUID()}`;

    for (const { tenantId, orderId } of [a, b]) {
      const acknowledged = await withTenant(tenantId, (tx) =>
        acknowledgeOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, idempotency_key: key },
          deps,
        ),
      );
      expect(acknowledged).toEqual({ ok: true, acknowledged: true, changed: true });
    }
  });
});
