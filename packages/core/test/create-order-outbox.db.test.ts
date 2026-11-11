import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectApp,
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

// Outbox von Ende zu Ende (ADR 0056 Punkt 1): Ein Kern-Befehl schreibt sein Ereignis ueber
// `appendOrderEvent`, also hinterlaesst `createOrder` fuer sein `order.created` genau eine offene
// `event_dispatch`-Zeile im eigenen Tenant. Die Wiederholung mit demselben Schluessel fuegt keine
// zweite hinzu. Gelesen als `fluvo_app` unter dem Tenant (RLS greift).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);

interface OutboxRow {
  readonly tenant_id: string;
  readonly event_id: string;
  readonly type: string;
  readonly status: string;
  readonly attempts: number;
}

describe('createOrder leaves one pending outbox row for its order.created', () => {
  let app: DbClient;
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function outboxOf(orderId: string): Promise<OutboxRow[]> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<OutboxRow>(
        `select d.tenant_id, d.event_id, e.type, d.status, d.attempts
           from event_dispatch d
           join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
          where e.order_id = $1`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function createdEventId(orderId: string): Promise<string | undefined> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ id: string }>(
        `select id from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return res.rows[0]?.id;
    });
  }

  it('a new order and its replay with the same key leave exactly one pending row', async () => {
    const input = {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: `outbox-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
    } as const;

    const first = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input, deps),
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const eventId = await createdEventId(first.order_id);
    expect(eventId).toBeDefined();

    const expected = [
      {
        tenant_id: tenant.id,
        event_id: eventId,
        type: 'order.created',
        status: 'pending',
        attempts: 0,
      },
    ];
    expect(await outboxOf(first.order_id)).toEqual(expected);

    const replay = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(tx, input, deps),
    );
    expect(replay).toMatchObject({ ok: true, order_id: first.order_id });
    expect(await outboxOf(first.order_id)).toEqual(expected);
  });
});
