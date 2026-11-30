import {
  advanceOrder,
  cancelOrder,
  changeOrderNote,
  createEventRegistry,
  createOrder,
  requestReprint,
  runDispatchPass,
  type DispatchedEvent,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';
import type {
  CreateOrderInput,
  OrderType,
  PrintCopyLabel,
  RequestReprintInput,
  RequestReprintResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { passDeps } from './helpers/dispatch.js';

// Nachdruck eines Bons (FA-06 4d, T9): `requestReprint` protokolliert die ausdrueckliche Aktion des Personals je
// Exemplar als genau ein `order.reprinted` mit dem Exemplar in der Payload; Bestellung, Akteur und Zeit stehen in der
// Ereigniszeile, nie Personendaten. Der Status bleibt, einen Druckauftrag legt der Kern nicht an (Regel 2): Das
// Ereignis erreicht das Druck-Modul ueber den Ereignis-Weg (ADR 0056). Jede Ablehnung ist typisiert und schreibt
// nichts. Befehle laufen als `fluvo_app` unter `withTenant`, gelesen wird ebenfalls als `fluvo_app`. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000861';
const POSTAL = '99Q86';
const PRICE = 2500;

interface ReprintedRow {
  readonly id: string;
  readonly order_id: string | null;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
  readonly occurred_at: Date | null;
}

interface HeadRow {
  readonly status: string;
  readonly order_type: string;
  readonly acknowledged: boolean;
  readonly current_revision: number;
  readonly total_cents: string | number;
}

interface OrderSetup {
  readonly orderType: OrderType;
  // Eine Bestellung der KI ohne Quittierung hat noch keinen Erstdruck (FA-06).
  readonly acknowledged: boolean;
}

describe('requestReprint — one event per deliberate tap, typed refusals, status untouched', () => {
  let migrator: DbClient;
  let app: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Nachdruck (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Nachdruck (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZonePostalCode(migrator, tenant.id, zoneId, POSTAL);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function makeOrder(setup: OrderSetup): Promise<string> {
    const channelPart = setup.acknowledged
      ? { channel: 'manual' as const, actor: STAFF, acknowledged: true }
      : { channel: 'voice' as const, actor: 'voice' };
    const common = {
      ...channelPart,
      idempotency_key: `reprint-setup-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
    };
    const input: CreateOrderInput =
      setup.orderType === 'delivery'
        ? {
            ...common,
            order_type: 'delivery',
            delivery_address: {
              street: 'Nachdruckweg (erfunden)',
              house_number: '86',
              postal_code: POSTAL,
            },
          }
        : { ...common, order_type: setup.orderType };
    const result = await withTenant(tenant.id, (tx) => createOrder(tx, input, deps));
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  function tap(
    orderId: string,
    copy: PrintCopyLabel,
    key = `reprint-tap-${randomUUID()}`,
  ): RequestReprintInput {
    return { order_id: orderId, actor: STAFF, copy_label: copy, idempotency_key: key };
  }

  function reprint(input: RequestReprintInput): Promise<RequestReprintResult> {
    return withTenant(tenant.id, (tx) => requestReprint(tx, input, deps));
  }

  async function reprintedEvents(orderId: string): Promise<readonly ReprintedRow[]> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<ReprintedRow>(
        `select id, order_id, seq, actor, payload, idempotency_key, occurred_at
           from order_events
          where tenant_id = $1 and order_id = $2 and type = 'order.reprinted'
          order by seq`,
        [tenant.id, orderId],
      );
      return res.rows;
    });
  }

  async function reprintedWithKey(key: string): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where tenant_id = $1 and idempotency_key = $2 and type = 'order.reprinted'`,
        [tenant.id, key],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function headOf(orderId: string): Promise<HeadRow | undefined> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<HeadRow>(
        `select status, order_type, acknowledged, current_revision, total_cents
           from orders where tenant_id = $1 and id = $2`,
        [tenant.id, orderId],
      );
      return res.rows[0];
    });
  }

  async function lastSeqOf(orderId: string): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ seq: string | null }>(
        `select max(seq)::text as seq from order_events where tenant_id = $1 and order_id = $2`,
        [tenant.id, orderId],
      );
      return Number(res.rows[0]?.seq ?? '0');
    });
  }

  async function printJobsOf(orderId: string): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from print_jobs where tenant_id = $1 and order_id = $2`,
        [tenant.id, orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function outboxStatusOf(eventId: string): Promise<string | undefined> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ status: string }>(
        `select status from event_dispatch where tenant_id = $1 and event_id = $2`,
        [tenant.id, eventId],
      );
      return res.rows[0]?.status;
    });
  }

  it('records order.reprinted with order, copy, actor, key and time; the order and its print jobs stay as they were', async () => {
    const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });
    const before = await headOf(orderId);
    const seqBefore = await lastSeqOf(orderId);
    const input = tap(orderId, 'station');

    const result = await reprint(input);

    expect(result).toEqual({ ok: true, changed: true });
    const events = await reprintedEvents(orderId);
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event?.order_id).toBe(orderId);
    expect(Number(event?.seq)).toBe(seqBefore + 1);
    expect(event?.actor).toBe(STAFF);
    expect(event?.idempotency_key).toBe(input.idempotency_key);
    expect(event?.occurred_at).toBeInstanceOf(Date);
    // Nur das Exemplar: kein Name, keine Rufnummer, keine Adresse, kein Status.
    expect(event?.payload).toEqual({ copy_label: 'station' });
    expect(await headOf(orderId)).toEqual(before);
    expect(await printJobsOf(orderId)).toBe(0);
    // Wie jedes neue Ereignis wartet es in der Outbox auf die Zustellung an die Module.
    expect(await outboxStatusOf(event?.id ?? '')).toBe('pending');
  });

  it('reprints only the driver/customer copy of a delivery, never both', async () => {
    const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });

    expect(await reprint(tap(orderId, 'fahrer_kunde'))).toEqual({ ok: true, changed: true });

    const events = await reprintedEvents(orderId);
    expect(events.map((event) => event.payload)).toEqual([{ copy_label: 'fahrer_kunde' }]);
  });

  it.each(['pickup', 'takeaway'] as const)(
    'reprints the single copy of a %s order',
    async (type) => {
      const orderId = await makeOrder({ orderType: type, acknowledged: true });

      expect(await reprint(tap(orderId, 'single'))).toEqual({ ok: true, changed: true });

      const events = await reprintedEvents(orderId);
      expect(events.map((event) => event.payload)).toEqual([{ copy_label: 'single' }]);
    },
  );

  it('a double tap with the same key counts once: one event, the second answer is ok without change', async () => {
    const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });
    const input = tap(orderId, 'station');

    const first = await reprint(input);
    const second = await reprint(input);
    const third = await reprint(input);

    expect(first).toEqual({ ok: true, changed: true });
    expect(second).toEqual({ ok: true, changed: false });
    expect(third).toEqual(second);
    expect(await reprintedEvents(orderId)).toHaveLength(1);
  });

  it('every deliberate tap is its own reprint: two keys for the same copy are two events', async () => {
    const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });

    expect(await reprint(tap(orderId, 'station'))).toEqual({ ok: true, changed: true });
    expect(await reprint(tap(orderId, 'station'))).toEqual({ ok: true, changed: true });

    const events = await reprintedEvents(orderId);
    expect(events.map((event) => event.payload)).toEqual([
      { copy_label: 'station' },
      { copy_label: 'station' },
    ]);
    expect(new Set(events.map((event) => event.id)).size).toBe(2);
  });

  it('a repeated key still answers after the order was cancelled in between', async () => {
    const orderId = await makeOrder({ orderType: 'takeaway', acknowledged: true });
    const input = tap(orderId, 'single');
    expect(await reprint(input)).toEqual({ ok: true, changed: true });
    const cancelled = await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
        deps,
      ),
    );
    expect(cancelled.ok).toBe(true);

    expect(await reprint(input)).toEqual({ ok: true, changed: false });
    expect(await reprintedEvents(orderId)).toHaveLength(1);
  });

  it('a finished order can still be reprinted', async () => {
    const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });
    const delivered = await withTenant(tenant.id, (tx) =>
      advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
    );
    expect(delivered.ok).toBe(true);
    const before = await headOf(orderId);

    expect(await reprint(tap(orderId, 'fahrer_kunde'))).toEqual({ ok: true, changed: true });

    expect(await reprintedEvents(orderId)).toHaveLength(1);
    expect(await headOf(orderId)).toEqual(before);
  });

  describe('refusals are typed and write nothing', () => {
    it('a cancelled order is order_cancelled', async () => {
      const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });
      const cancelled = await withTenant(tenant.id, (tx) =>
        cancelOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      );
      expect(cancelled.ok).toBe(true);

      expect(await reprint(tap(orderId, 'station'))).toEqual({
        ok: false,
        error: 'order_cancelled',
      });
      expect(await reprintedEvents(orderId)).toHaveLength(0);
    });

    it('an order of the AI that nobody acknowledged yet is not_acknowledged', async () => {
      const orderId = await makeOrder({ orderType: 'delivery', acknowledged: false });

      expect(await reprint(tap(orderId, 'station'))).toEqual({
        ok: false,
        error: 'not_acknowledged',
      });
      expect(await reprintedEvents(orderId)).toHaveLength(0);
    });

    it('an unknown order is not_found', async () => {
      const input = tap(randomUUID(), 'station');

      expect(await reprint(input)).toEqual({ ok: false, error: 'not_found' });
      expect(await reprintedWithKey(input.idempotency_key)).toBe(0);
    });

    it.each([
      ['delivery', 'single'],
      ['takeaway', 'station'],
      ['takeaway', 'fahrer_kunde'],
      ['pickup', 'fahrer_kunde'],
    ] as const)('a %s order has no %s copy: copy_not_for_order_type', async (orderType, copy) => {
      const orderId = await makeOrder({ orderType, acknowledged: true });

      expect(await reprint(tap(orderId, copy))).toEqual({
        ok: false,
        error: 'copy_not_for_order_type',
      });
      expect(await reprintedEvents(orderId)).toHaveLength(0);
    });

    it('the same key for another copy of the same order is replay_mismatch and keeps the one event', async () => {
      const orderId = await makeOrder({ orderType: 'delivery', acknowledged: true });
      const key = `reprint-tap-${randomUUID()}`;
      expect(await reprint(tap(orderId, 'station', key))).toEqual({ ok: true, changed: true });

      expect(await reprint(tap(orderId, 'fahrer_kunde', key))).toEqual({
        ok: false,
        error: 'replay_mismatch',
      });
      const events = await reprintedEvents(orderId);
      expect(events.map((event) => event.payload)).toEqual([{ copy_label: 'station' }]);
    });

    it('a key already used for another order is idempotency_key_reused', async () => {
      const first = await makeOrder({ orderType: 'takeaway', acknowledged: true });
      const second = await makeOrder({ orderType: 'takeaway', acknowledged: true });
      const key = `reprint-tap-${randomUUID()}`;
      expect(await reprint(tap(first, 'single', key))).toEqual({ ok: true, changed: true });

      expect(await reprint(tap(second, 'single', key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await reprintedEvents(second)).toHaveLength(0);
    });

    it('a key already used by another command is idempotency_key_reused', async () => {
      const orderId = await makeOrder({ orderType: 'takeaway', acknowledged: true });
      const key = `reprint-tap-${randomUUID()}`;
      const noted = await withTenant(tenant.id, (tx) =>
        changeOrderNote(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: key,
            note: 'bitte klingeln (erfunden)',
          },
          deps,
        ),
      );
      expect(noted).toEqual({ ok: true, changed: true });

      expect(await reprint(tap(orderId, 'single', key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await reprintedEvents(orderId)).toHaveLength(0);
    });

    it('an input outside the schema is invalid_input', async () => {
      const orderId = await makeOrder({ orderType: 'takeaway', acknowledged: true });
      const input = tap(orderId, 'single');

      expect(await reprint({ ...input, order_id: 'not-an-order' })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await reprint({ ...input, idempotency_key: '' })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await reprintedEvents(orderId)).toHaveLength(0);
    });
  });
});

// Der Ereignis-Weg zu den Modulen (ADR 0056): Ein Modul, das `order.reprinted` abonniert, bekommt das Ereignis mit
// Bestellung, Akteur und Exemplar. Eigener Tenant, damit der Durchlauf nur dessen Ereignisse sieht.
describe('order.reprinted reaches a module on the event path', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Nachdruck-Weg ${randomUUID()} (erfunden)`,
    });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('a handler for order.reprinted receives the event with its copy', async () => {
    const created = await withTenant(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF,
          acknowledged: true,
          idempotency_key: `reprint-setup-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    const reprinted = await withTenant(tenant.id, (tx) =>
      requestReprint(
        tx,
        {
          order_id: created.order_id,
          actor: STAFF,
          copy_label: 'single',
          idempotency_key: `reprint-tap-${randomUUID()}`,
        },
        deps,
      ),
    );
    expect(reprinted).toEqual({ ok: true, changed: true });

    const received: DispatchedEvent[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('order.reprinted', async (_tx, event) => {
        received.push(event);
      });
    });
    await runDispatchPass(registry, passDeps(TUESDAY_NOON_BERLIN, [tenant.id]));

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      type: 'order.reprinted',
      tenant_id: tenant.id,
      order_id: created.order_id,
      actor: STAFF,
      payload: { copy_label: 'single' },
    });
  });
});
