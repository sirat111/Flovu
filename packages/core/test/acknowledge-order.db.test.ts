import { acknowledgeOrder, advanceOrder, cancelOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { AcknowledgeOrderInput, CreateOrderResult } from '@fluvo/schemas';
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
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Kern-Befehl `acknowledgeOrder(tx, input, deps)`: Quittieren ist ein Merkmal am Kopf
// (`orders.acknowledged`), kein Zustand (ADR 0010, ADR 0015). Er setzt das Merkmal nur an OFFENEN
// Bestellungen (abgeleitet aus OPEN_STATES), schreibt dabei GENAU ein `order.acknowledged` mit dem
// Akteur in der Spalte und einer leeren, personenfreien Payload, und laesst den Status unangetastet.
// Doppelte Quittung ist wirkungslos (K3-T17), eine beendete Bestellung wird typisiert abgelehnt
// (K3-T18). Der Befehl verzweigt nie nach `channel` (Regel 3): KI- und Hand-Bestellung verhalten sich
// gleich.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000068';
const NAME = 'Testkundin Quittung (erfunden)';
const PHONE = '+49 30 23125 068';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
  readonly idempotency_key: string | null;
}

interface HeadRow {
  readonly status: string;
  readonly acknowledged: boolean;
  readonly current_revision: number;
  readonly total_cents: number;
}

describe('acknowledgeOrder — flag on open orders, one event, status untouched', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine noch nicht quittierte Bestellung ueber den echten Eingang anlegen. Standard ist der KI-Kanal;
  // die Hand-Bestellung ohne Merkmal dient dem Nachweis, dass der Befehl den Kanal nicht liest.
  async function makeOrder(channel: 'voice' | 'manual' = 'voice'): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel,
          actor: channel === 'voice' ? 'voice' : STAFF,
          idempotency_key: `ack-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: NAME,
          contact_phone: PHONE,
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function headOf(orderId: string): Promise<HeadRow> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<HeadRow>(
        `select status, acknowledged, current_revision, total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('order missing');
      return row;
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, seq, actor, payload, idempotency_key from order_events
          where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  function acknowledgedEvents(events: readonly EventRow[]): readonly EventRow[] {
    return events.filter((e) => e.type === 'order.acknowledged');
  }

  it('first acknowledgement sets the flag, writes one order.acknowledged and keeps the status', async () => {
    const orderId = await makeOrder();
    const before = await headOf(orderId);
    expect(before.acknowledged).toBe(false);

    const result = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, deps),
    );
    expect(result).toEqual({ ok: true, acknowledged: true, changed: true });

    const after = await headOf(orderId);
    expect(after.acknowledged).toBe(true);
    // Merkmal statt Zustand: Status, Fassung und Summe bleiben, wie sie waren.
    expect(after.status).toBe('received');
    expect(after.current_revision).toBe(before.current_revision);
    expect(after.total_cents).toBe(before.total_cents);

    const events = await eventsOf(orderId);
    expect(events.map((e) => e.type)).toEqual(['order.created', 'order.acknowledged']);
    const ack = events[1];
    expect(Number(ack?.seq)).toBe(2);
    expect(ack?.actor).toBe(STAFF);
    expect(ack?.payload).toEqual({});
  });

  it('the order.acknowledged payload carries no personal data', async () => {
    const orderId = await makeOrder();
    await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'owner', actor: STAFF }, deps),
    );
    const ack = acknowledgedEvents(await eventsOf(orderId));
    expect(ack).toHaveLength(1);
    const serialized = JSON.stringify(ack[0]?.payload);
    expect(serialized).not.toContain(NAME);
    expect(serialized).not.toContain(PHONE);
  });

  it('K3-T17: a second acknowledgement is a no-op (changed:false, no second event, no error)', async () => {
    const orderId = await makeOrder();
    const first = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, deps),
    );
    expect(first).toEqual({ ok: true, acknowledged: true, changed: true });

    const second = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, deps),
    );
    expect(second).toEqual({ ok: true, acknowledged: true, changed: false });
    expect(acknowledgedEvents(await eventsOf(orderId))).toHaveLength(1);
    expect((await headOf(orderId)).acknowledged).toBe(true);
  });

  it('a replay with the same idempotency_key is a no-op and the one event carries the key', async () => {
    const orderId = await makeOrder();
    const key = `ack-idem-${randomUUID()}`;
    const input = {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: key,
    } as const;

    const first = await withTenant(tenant.id, (tx) => acknowledgeOrder(tx, input, deps));
    const second = await withTenant(tenant.id, (tx) => acknowledgeOrder(tx, input, deps));
    expect(first).toEqual({ ok: true, acknowledged: true, changed: true });
    expect(second).toEqual({ ok: true, acknowledged: true, changed: false });

    const ack = acknowledgedEvents(await eventsOf(orderId));
    expect(ack).toHaveLength(1);
    expect(ack[0]?.idempotency_key).toBe(key);
  });

  it('a manual order without the flag is acknowledged the same way (the command ignores the channel)', async () => {
    const orderId = await makeOrder('manual');
    expect((await headOf(orderId)).acknowledged).toBe(false);

    const result = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, deps),
    );
    expect(result).toEqual({ ok: true, acknowledged: true, changed: true });
    expect((await headOf(orderId)).acknowledged).toBe(true);
    expect(acknowledgedEvents(await eventsOf(orderId))).toHaveLength(1);
  });

  describe('K3-T18: an ended order is rejected as not_open, never silently', () => {
    type Ending = 'delivered' | 'handed_over' | 'ended_unpaid' | 'cancelled';

    async function endBy(orderId: string, how: Ending): Promise<void> {
      if (how === 'cancelled') {
        const cancelled = await withTenant(tenant.id, (tx) =>
          cancelOrder(
            tx,
            { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
            deps,
          ),
        );
        if (!cancelled.ok) throw new Error(`setup cancel failed: ${cancelled.error}`);
        return;
      }
      const advanced = await withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          how === 'ended_unpaid'
            ? {
                order_id: orderId,
                role: 'annahme',
                actor: STAFF,
                to: 'ended_unpaid',
                reason: 'nicht_abgeholt',
              }
            : { order_id: orderId, role: 'annahme', actor: STAFF, to: how },
          deps,
        ),
      );
      if (!advanced.ok) throw new Error(`setup advance failed: ${advanced.error}`);
    }

    it.each(['delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const)(
      'an order ended as %s is not_open; flag and event log stay unchanged',
      async (how) => {
        const orderId = await makeOrder();
        await endBy(orderId, how);
        const eventsBefore = await eventsOf(orderId);

        const result = await withTenant(tenant.id, (tx) =>
          acknowledgeOrder(tx, { order_id: orderId, role: 'owner', actor: STAFF }, deps),
        );
        expect(result).toEqual({ ok: false, error: 'not_open' });

        const head = await headOf(orderId);
        expect(head.acknowledged).toBe(false);
        expect(head.status).toBe(how);
        expect(await eventsOf(orderId)).toHaveLength(eventsBefore.length);
      },
    );
  });

  it('an unknown order id returns not_found and writes nothing', async () => {
    const unknown = randomUUID();
    const result = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: unknown, role: 'annahme', actor: STAFF }, deps),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await eventsOf(unknown)).toHaveLength(0);
  });

  it('a malformed order id or a name as actor is invalid_input, nothing is touched', async () => {
    const orderId = await makeOrder();
    const malformedId = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: 'not-a-uuid', role: 'annahme', actor: STAFF }, deps),
    );
    expect(malformedId).toEqual({ ok: false, error: 'invalid_input' });

    const nameAsActor = await withTenant(tenant.id, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: 'Mustermann' }, deps),
    );
    expect(nameAsActor).toEqual({ ok: false, error: 'invalid_input' });

    expect((await headOf(orderId)).acknowledged).toBe(false);
    expect(acknowledgedEvents(await eventsOf(orderId))).toHaveLength(0);
  });

  it('a foreign field such as confirmed_minutes is invalid_input, nothing is touched', async () => {
    const orderId = await makeOrder();
    // Typ absichtlich erweitert (kein Cast): so kommt das Fremdfeld durch die Signatur zum Schema.
    const withMinutes: AcknowledgeOrderInput & { readonly confirmed_minutes: number } = {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      confirmed_minutes: 20,
    };
    const result = await withTenant(tenant.id, (tx) => acknowledgeOrder(tx, withMinutes, deps));
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect((await headOf(orderId)).acknowledged).toBe(false);
    expect(acknowledgedEvents(await eventsOf(orderId))).toHaveLength(0);
  });
});
