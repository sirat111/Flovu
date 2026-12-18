import {
  acknowledgeOrder,
  advanceOrder,
  cancelOrder,
  countExpiredUnacknowledgedOrders,
  listDueUnacknowledgedOrders,
  readOrderHistory,
  recordUnacknowledgedPrint,
  UNACKNOWLEDGED_PRINT_AFTER_MS,
  UNACKNOWLEDGED_PRINT_MAX_AGE_MS,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedOrderableTenant,
  type DbClient,
  type OrderableTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  afterPlaced,
  eventsOf,
  eventTypesOf,
  headOf,
  placeOrder,
  PLACED_AT,
  PRINT_STAFF,
  recordPrint,
} from './helpers/unacknowledged-print.js';

// Kern-Befehl `recordUnacknowledgedPrint` (ADR 0010, FA-06 2a): Quittiert niemand, druckt der Bon zwei Minuten nach
// Eingang von selbst. Der Befehl haelt das als genau ein `order.printed_unacknowledged` fest — Akteur System, leere
// Payload, fester Schluessel je Bestellung. Es ist ein Merkmal, kein Zustand: Status und `acknowledged` bleiben, und
// Quittieren geht danach weiter. Faellig ist eine offene, nicht quittierte Bestellung ab genau 120 Sekunden und bis
// genau 60 Minuten nach Eingang; aelteres holt niemand mehr nach. Entschieden wird am Merkmal, nie am Kanal (Regel 3).
// `listDueUnacknowledgedOrders` und `countExpiredUnacknowledgedOrders` folgen denselben Bedingungen. Jeder Test hat sein
// eigenes Restaurant, damit Liste und Zaehler nur seine Bestellungen sehen; gelesen als `fluvo_app` unter RLS.

const DUE = 120_000;
const MAX_AGE = 3_600_000;
const PRINTED = 'order.printed_unacknowledged';

describe('recordUnacknowledgedPrint', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function newShop(label: string): Promise<OrderableTenant> {
    return seedOrderableTenant(migrator, `Frist ${label}`);
  }

  function due(shop: OrderableTenant, at: Date, limit = 100): Promise<readonly string[]> {
    return withTenant(shop.tenantId, (tx) => listDueUnacknowledgedOrders(tx, at, limit));
  }

  function expired(shop: OrderableTenant, at: Date): Promise<number> {
    return withTenant(shop.tenantId, (tx) => countExpiredUnacknowledgedOrders(tx, at));
  }

  async function acknowledge(shop: OrderableTenant, orderId: string, at: Date): Promise<void> {
    const result = await withTenant(shop.tenantId, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: PRINT_STAFF },
        fixedDeps(at),
      ),
    );
    expect(result).toEqual({ ok: true, acknowledged: true, changed: true });
  }

  async function endOrder(
    shop: OrderableTenant,
    orderId: string,
    end: 'cancelled' | 'handed_over',
  ): Promise<void> {
    const deps = fixedDeps(afterPlaced(60_000));
    const common = { order_id: orderId, role: 'annahme', actor: PRINT_STAFF } as const;
    const result = await withTenant(shop.tenantId, async (tx) =>
      end === 'cancelled'
        ? cancelOrder(tx, { ...common, reason: 'kunde_abgesagt' }, deps)
        : advanceOrder(tx, { ...common, to: 'handed_over' }, deps),
    );
    if (!result.ok) throw new Error(`setup ${end} failed: ${result.error}`);
  }

  it('waits two minutes and catches up for at most sixty', () => {
    expect(UNACKNOWLEDGED_PRINT_AFTER_MS).toBe(DUE);
    expect(UNACKNOWLEDGED_PRINT_MAX_AGE_MS).toBe(MAX_AGE);
  });

  describe('the window', () => {
    it.each([
      ['one millisecond before two minutes', DUE - 1, 'not_due'],
      ['one millisecond after sixty minutes', MAX_AGE + 1, 'too_old'],
    ] as const)('%s nothing is recorded', async (_label, ageMs, error) => {
      const shop = await newShop(error);
      const orderId = await placeOrder(shop);

      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(ageMs))).toEqual({
        ok: false,
        error,
      });

      expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual(['order.created']);
      expect(await due(shop, afterPlaced(ageMs))).toEqual([]);
    });

    it.each([
      ['exactly two minutes', DUE],
      ['exactly sixty minutes', MAX_AGE],
    ] as const)('%s after the order it is recorded', async (_label, ageMs) => {
      const shop = await newShop(`Grenze ${String(ageMs)}`);
      const orderId = await placeOrder(shop);
      expect(await due(shop, afterPlaced(ageMs))).toEqual([orderId]);

      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(ageMs))).toEqual({
        ok: true,
        changed: true,
      });

      expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
        'order.created',
        PRINTED,
      ]);
    });
  });

  it('writes one event by the system with an empty payload and no key', async () => {
    const shop = await newShop('Ereignis');
    const orderId = await placeOrder(shop);

    await recordPrint(shop.tenantId, orderId, afterPlaced(DUE));

    const events = await eventsOf(reader, shop.tenantId, orderId);
    expect(events.filter((event) => event.type === PRINTED)).toEqual([
      {
        type: PRINTED,
        actor: 'system',
        payload: {},
        idempotency_key: null,
      },
    ]);
  });

  it('leaves the status, the flag, the revision and the total as they were', async () => {
    const shop = await newShop('Kopf');
    const orderId = await placeOrder(shop);
    const before = await headOf(reader, shop.tenantId, orderId);
    expect(before).toMatchObject({ status: 'received', acknowledged: false });

    expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toMatchObject({ ok: true });

    expect(await headOf(reader, shop.tenantId, orderId)).toEqual(before);
  });

  it('a second run changes nothing, also after the sixty minutes', async () => {
    const shop = await newShop('Wiederholung');
    const orderId = await placeOrder(shop);
    expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
      ok: true,
      changed: true,
    });

    for (const ageMs of [DUE, DUE + 5_000, MAX_AGE + 1]) {
      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(ageMs))).toEqual({
        ok: true,
        changed: false,
      });
    }
    // Eine ID in anderer Schreibweise ist dieselbe Bestellung.
    expect(await recordPrint(shop.tenantId, orderId.toUpperCase(), afterPlaced(DUE))).toEqual({
      ok: true,
      changed: false,
    });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual(['order.created', PRINTED]);
    expect(await due(shop, afterPlaced(DUE + 5_000))).toEqual([]);
  });

  it.each(['voice', 'manual'] as const)(
    'an unacknowledged order of the channel %s is recorded the same way',
    async (channel) => {
      const shop = await newShop(`Kanal ${channel}`);
      const orderId = await placeOrder(shop, { channel });

      expect(await due(shop, afterPlaced(DUE))).toEqual([orderId]);
      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
        ok: true,
        changed: true,
      });
    },
  );

  it('a preorder counts from its arrival, not from its requested time', async () => {
    const shop = await newShop('Vorbestellung');
    const orderId = await placeOrder(shop, {
      requestedTime: { date: '2026-10-08', time: '18:00' },
    });
    expect((await headOf(reader, shop.tenantId, orderId)).is_preorder).toBe(true);

    expect(await due(shop, afterPlaced(DUE))).toEqual([orderId]);
    expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
      ok: true,
      changed: true,
    });
  });

  describe('orders that must not print by themselves', () => {
    it.each(['voice', 'manual'] as const)(
      'acknowledged at creation over the channel %s',
      async (channel) => {
        const shop = await newShop(`schon quittiert ${channel}`);
        const orderId = await placeOrder(shop, { channel, acknowledged: true });

        expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
          ok: false,
          error: 'acknowledged',
        });
        expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual(['order.created']);
      },
    );

    it('acknowledged before the two minutes are over', async () => {
      const shop = await newShop('rechtzeitig');
      const orderId = await placeOrder(shop);
      await acknowledge(shop, orderId, afterPlaced(60_000));

      expect(await due(shop, afterPlaced(DUE))).toEqual([]);
      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
        ok: false,
        error: 'acknowledged',
      });
      expect(await eventTypesOf(reader, shop.tenantId, orderId)).not.toContain(PRINTED);
    });

    it.each(['cancelled', 'handed_over'] as const)('already %s', async (end) => {
      const shop = await newShop(end);
      const orderId = await placeOrder(shop);
      await endOrder(shop, orderId, end);

      expect(await due(shop, afterPlaced(DUE))).toEqual([]);
      expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE))).toEqual({
        ok: false,
        error: 'not_open',
      });
      expect(await eventTypesOf(reader, shop.tenantId, orderId)).not.toContain(PRINTED);
      expect((await headOf(reader, shop.tenantId, orderId)).status).toBe(end);
    });
  });

  it('checks in a fixed order: already recorded, ended, acknowledged, then the time', async () => {
    const shop = await newShop('Reihenfolge');
    const early = afterPlaced(DUE - 1);

    const recorded = await placeOrder(shop);
    await recordPrint(shop.tenantId, recorded, afterPlaced(DUE));
    await endOrder(shop, recorded, 'cancelled');
    expect(await recordPrint(shop.tenantId, recorded, early)).toEqual({ ok: true, changed: false });

    const ended = await placeOrder(shop, { acknowledged: true });
    await endOrder(shop, ended, 'handed_over');
    expect(await recordPrint(shop.tenantId, ended, early)).toEqual({
      ok: false,
      error: 'not_open',
    });

    const acknowledged = await placeOrder(shop, { acknowledged: true });
    for (const at of [early, afterPlaced(MAX_AGE + 1)]) {
      expect(await recordPrint(shop.tenantId, acknowledged, at)).toEqual({
        ok: false,
        error: 'acknowledged',
      });
    }
  });

  it('an unknown order is not_found, a malformed input invalid_input, and nothing is written', async () => {
    const shop = await newShop('Eingabe');
    const orderId = await placeOrder(shop);

    expect(await recordPrint(shop.tenantId, randomUUID(), afterPlaced(DUE))).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(await recordPrint(shop.tenantId, 'not-a-uuid', afterPlaced(DUE))).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    // Der Akteur ist immer das System: Ein mitgeschickter wird abgelehnt, nicht uebergangen.
    const withActor = { order_id: orderId, actor: PRINT_STAFF };
    expect(
      await withTenant(shop.tenantId, (tx) =>
        recordUnacknowledgedPrint(tx, withActor, fixedDeps(afterPlaced(DUE))),
      ),
    ).toEqual({ ok: false, error: 'invalid_input' });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual(['order.created']);
  });

  it('acknowledging stays possible afterwards, and both events stand in the log', async () => {
    const shop = await newShop('spaet quittiert');
    const orderId = await placeOrder(shop);
    await recordPrint(shop.tenantId, orderId, afterPlaced(DUE));

    await acknowledge(shop, orderId, afterPlaced(DUE + 60_000));

    expect(await headOf(reader, shop.tenantId, orderId)).toMatchObject({
      status: 'received',
      acknowledged: true,
    });
    expect(await eventTypesOf(reader, shop.tenantId, orderId)).toEqual([
      'order.created',
      PRINTED,
      'order.acknowledged',
    ]);
    expect(await recordPrint(shop.tenantId, orderId, afterPlaced(DUE + 60_000))).toEqual({
      ok: true,
      changed: false,
    });
  });

  it('the history of the order names the print, by the system and without a reason', async () => {
    const shop = await newShop('Verlauf');
    const orderId = await placeOrder(shop);
    await recordPrint(shop.tenantId, orderId, afterPlaced(DUE));

    const read = await withTenant(shop.tenantId, (tx) => readOrderHistory(tx, orderId));

    if (!read.ok) throw new Error('expected a history');
    expect(read.history.map((entry) => entry.type)).toEqual(['order.created', PRINTED]);
    expect(read.history[1]).toMatchObject({ actor_kind: 'system', reason_code: null });
  });

  describe('listDueUnacknowledgedOrders', () => {
    it('names the due orders, oldest first, at most as many as asked for', async () => {
      const shop = await newShop('Liste');
      const second = await placeOrder(shop, { at: afterPlaced(20_000) });
      const first = await placeOrder(shop, { at: afterPlaced(10_000) });
      const third = await placeOrder(shop, { at: afterPlaced(30_000) });
      const at = afterPlaced(30_000 + DUE);
      // Noch nicht faellig, quittiert, schon festgehalten, storniert, zu alt: alle fehlen.
      await placeOrder(shop, { at: afterPlaced(30_001) });
      await placeOrder(shop, { acknowledged: true });
      await recordPrint(shop.tenantId, await placeOrder(shop), at);
      await endOrder(shop, await placeOrder(shop), 'cancelled');
      await placeOrder(shop, { at: new Date(at.getTime() - MAX_AGE - 1) });

      expect(await due(shop, at)).toEqual([first, second, third]);
      expect(await due(shop, at, 2)).toEqual([first, second]);
    });

    it('is empty when nothing is due', async () => {
      expect(await due(await newShop('leer'), PLACED_AT)).toEqual([]);
    });
  });

  describe('countExpiredUnacknowledgedOrders', () => {
    it('counts an open unacknowledged order from one millisecond after sixty minutes', async () => {
      const shop = await newShop('Zaehler Grenze');
      await placeOrder(shop);

      expect(await expired(shop, afterPlaced(DUE))).toBe(0);
      expect(await expired(shop, afterPlaced(MAX_AGE))).toBe(0);
      expect(await expired(shop, afterPlaced(MAX_AGE + 1))).toBe(1);
    });

    it('leaves out acknowledged, ended and already recorded orders', async () => {
      const shop = await newShop('Zaehler Ausnahmen');
      await placeOrder(shop);
      await placeOrder(shop);
      await placeOrder(shop, { acknowledged: true });
      await endOrder(shop, await placeOrder(shop), 'cancelled');
      await endOrder(shop, await placeOrder(shop), 'handed_over');
      await recordPrint(shop.tenantId, await placeOrder(shop), afterPlaced(DUE));

      expect(await expired(shop, afterPlaced(MAX_AGE + 1))).toBe(2);
    });
  });
});
