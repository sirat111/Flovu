import { advanceOrder, cancelOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult, OrderStatus } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  countOrders,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Eine verspaetete Wiederholung mit demselben idempotency_key liefert IMMER die bestehende
// Bestellung mit ihrem AKTUELLEN Status zurueck — auch wenn sie inzwischen weitergelaufen ist
// (delivered / handed_over / ended_unpaid / cancelled). Nie ein Fehler, nie eine zweite Bestellung,
// nie ein neues Ereignis.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000030';
const deps = fixedDeps(TUESDAY_NOON_BERLIN);

type DriveToTarget = (orderId: string) => Promise<void>;

const CASES: ReadonlyArray<{ target: OrderStatus; drive: DriveToTarget }> = [
  {
    target: 'delivered',
    drive: (orderId) =>
      withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' },
          deps,
        ),
      ).then(() => undefined),
  },
  {
    target: 'handed_over',
    drive: (orderId) =>
      withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, to: 'handed_over' },
          deps,
        ),
      ).then(() => undefined),
  },
  {
    target: 'ended_unpaid',
    drive: (orderId) =>
      withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            to: 'ended_unpaid',
            reason: 'nicht_abgeholt',
          },
          deps,
        ),
      ).then(() => undefined),
  },
  {
    target: 'cancelled',
    drive: (orderId) =>
      withTenant(tenant.id, (tx) =>
        cancelOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      ).then(() => undefined),
  },
];

let migrator: DbClient;
let tenant: SeededTenant;
let itemId: string;
let variantId: string;

describe('createOrder — late replay returns the existing order with its current status', () => {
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

  function orderCount(): Promise<number> {
    return countOrders(migrator, tenant.id);
  }
  async function eventCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it.each(CASES)(
    'replay after $target returns the same order, the current status, no second order, no new event',
    async ({ target, drive }) => {
      const input = {
        order_type: 'takeaway',
        channel: 'voice',
        actor: 'voice',
        idempotency_key: `replay-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      } as const;

      const first = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(tx, input, deps),
      );
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      // Zielzustand ueber die echten Kern-Befehle, nie per DB-UPDATE.
      await drive(first.order_id);

      const ordersBefore = await orderCount();
      const eventsBefore = await eventCount(first.order_id);

      // Dieselbe Eingabe erneut — die Telefon-KI wiederholt nach einer Stoerung im Gespraech.
      const replay = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(tx, input, deps),
      );

      expect(replay.ok).toBe(true);
      if (!replay.ok) return;
      expect(replay.order_id).toBe(first.order_id);
      expect(replay.order_number).toBe(first.order_number);
      expect(replay.status).toBe(target);
      expect(await orderCount()).toBe(ordersBefore);
      expect(await eventCount(first.order_id)).toBe(eventsBefore);
    },
  );
});
