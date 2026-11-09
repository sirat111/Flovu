import {
  acknowledgeOrder,
  advanceOrder,
  cancelOrder,
  createOrder,
  readOrderDetail,
  readOrderHistory,
  readOrderTimeOptions,
  rescheduleOrder,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrder,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Die Form der Bestell-ID: Die Leser suchen jede ID, die Postgres als uuid speichert, auch grossgeschrieben
// und ohne RFC-Version; alles andere ist `not_found`, ohne Abfrage. Die Befehle erkennen eine Wiederholung
// auch dann, wenn die ID beim zweiten Mal gross geschrieben ist.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000097';

// Eine ID, die Postgres als uuid speichert, die aber keine RFC-Version und -Variante traegt.
function plainId(): string {
  const raw = randomUUID();
  return `${raw.slice(0, 14)}0${raw.slice(15, 19)}0${raw.slice(20)}`;
}

describe('order id form', () => {
  let migrator: DbClient;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria ID-Form (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const tree = await seedMenuTree(migrator, tenantId);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function order(): Promise<string> {
    const input: CreateOrderInput = {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: `id-case-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      confirmed_minutes: 20,
      contact_name: 'Testkundin ID-Form (erfunden)',
    };
    const result = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function eventTypesOf(orderId: string): Promise<readonly string[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows.map((row) => row.type);
    });
  }

  const readers = {
    detail: (id: string) => withTenant(tenantId, (tx) => readOrderDetail(tx, id)),
    history: (id: string) => withTenant(tenantId, (tx) => readOrderHistory(tx, id)),
    time: (id: string) =>
      withTenant(tenantId, (tx) => readOrderTimeOptions(tx, id, TUESDAY_NOON_BERLIN)),
  };

  describe('the readers', () => {
    it('find an order named in capitals', async () => {
      const id = await order();
      const upper = id.toUpperCase();
      expect(await readers.detail(upper)).toMatchObject({ ok: true, detail: { id } });
      expect(await readers.history(upper)).toMatchObject({ ok: true });
      expect(await readers.time(upper)).toMatchObject({ ok: true });
    });

    it('find a stored id without RFC version', async () => {
      const id = await seedOrder(migrator, tenantId, plainId());
      expect(await readers.detail(id)).toMatchObject({ ok: true, detail: { id } });
      expect(await readers.history(id)).toMatchObject({ ok: true });
      // Die Gerueste-Zeile liegt am Tag der Datenbank; ob heute oder nicht, gesucht wurde sie.
      expect(await readers.time(id)).not.toEqual({ ok: false, reason: 'not_found' });
    });

    it('answer not_found for any other form, even one Postgres would read as the same uuid', async () => {
      const id = await order();
      const forms = ['not-a-uuid', `{${id}}`, ` ${id}`, `${id} `, id.replaceAll('-', '')];
      for (const form of forms) {
        expect(await readers.detail(form), form).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.history(form), form).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.time(form), form).toEqual({ ok: false, reason: 'not_found' });
      }
    });
  });

  describe('a repetition naming the order in capitals', () => {
    it('advanceOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-advance-${randomUUID()}`;
      const advance = (orderId: string) =>
        withTenant(tenantId, (tx) =>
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
      expect(await advance(id)).toEqual({ ok: true, status: 'handed_over', changed: true });
      expect(await advance(id.toUpperCase())).toEqual({
        ok: true,
        status: 'handed_over',
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.handed_over']);
    });

    it('cancelOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-cancel-${randomUUID()}`;
      const cancel = (orderId: string) =>
        withTenant(tenantId, (tx) =>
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
      expect(await cancel(id)).toEqual({ ok: true, status: 'cancelled', changed: true });
      expect(await cancel(id.toUpperCase())).toEqual({
        ok: true,
        status: 'cancelled',
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.cancelled']);
    });

    it('acknowledgeOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-ack-${randomUUID()}`;
      const acknowledge = (orderId: string) =>
        withTenant(tenantId, (tx) =>
          acknowledgeOrder(
            tx,
            { order_id: orderId, role: 'annahme', actor: STAFF, idempotency_key: key },
            deps,
          ),
        );
      expect(await acknowledge(id)).toEqual({ ok: true, acknowledged: true, changed: true });
      expect(await acknowledge(id.toUpperCase())).toEqual({
        ok: true,
        acknowledged: true,
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.acknowledged']);
    });

    it('rescheduleOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-time-${randomUUID()}`;
      const move = (orderId: string) =>
        withTenant(tenantId, (tx) =>
          rescheduleOrder(
            tx,
            {
              order_id: orderId,
              role: 'annahme',
              actor: STAFF,
              idempotency_key: key,
              confirmed_minutes: 30,
            },
            deps,
          ),
        );
      expect(await move(id)).toEqual({ ok: true, changed: true });
      expect(await move(id.toUpperCase())).toEqual({ ok: true, changed: false });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.time_changed']);
    });
  });
});
