import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { confirmPrintJob, fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import { deliverPendingEvents, placePrintedOrder, POSTAL } from './helpers/printing-fixture.js';
import {
  NOW,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Was auf Papier ist, zählt ab dem Abholen (FA-06 4e, FA-11): Der Drucker kann den Bon gedruckt haben, auch wenn die
// Bestätigung ausblieb. Meldet er ihn als gescheitert, ist nichts auf Papier. Gibt er ihn mit „nochmal“ (retry)
// zurück, ist nichts gedruckt; der
// Auftrag wartet wieder wie vor dem Abholen. Das gilt gleich für den Stand der Exemplare nach dem Ändern, den
// geänderten Bon, den Satz beim Storno und den Artwechsel. Ein Artwechsel zählt nur Papier, das vor der Änderung
// abgeholt wurde. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const LATER = new Date(NOW.getTime() + 5 * 60_000);

describe('a bon counts as on paper from the moment the printer fetched it', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function printerOf(f: ReprintRestaurant): { tenant_id: string; device_id: string } {
    if (f.printer === null) throw new Error('test: no printer');
    return { tenant_id: f.tenantId, device_id: f.printer };
  }

  // Der Drucker holt den ersten Bon und gibt ihn mit „nochmal“ zurück: Der Auftrag wartet wieder.
  async function fetchedThenRetry(f: ReprintRestaurant): Promise<void> {
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printerOf(f), starCloudPrnt, NOW);
      if (fetched.kind !== 'job') throw new Error(`test: nothing fetched (${fetched.kind})`);
      await confirmPrintJob(tx, printerOf(f), 'retry', NOW);
    });
  }

  async function jobsOf(
    f: ReprintRestaurant,
    orderId: string,
  ): Promise<readonly { copy_label: string; status: string }[]> {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ copy_label: string; status: string }>(
        `select copy_label, status from print_jobs where order_id = $1 order by copy_label, status`,
        [orderId],
      );
      return res.rows;
    });
  }

  function json(answer: Answer): Record<string, unknown> {
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return { ...answer.json };
  }

  it('a pickup bon handed back with retry, then switched to delivery: the copies of the new type print', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'pickup', NOW);
    await fetchedThenRetry(f);

    const amended = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `paper-type-${randomUUID()}`,
        order_type: 'delivery',
        delivery_address: {
          street: 'Umzugsweg (erfunden)',
          house_number: '9D',
          postal_code: POSTAL,
        },
      },
    });

    expect(amended.statusCode).toBe(200);
    // Kein „Der alte Bon liegt in der Küche“: Es liegt keiner dort.
    expect(json(amended).print_copies).toEqual([{ copy_label: 'single', print: 'pending' }]);
    await deliverPendingEvents(f.tenantId, LATER);
    expect(await jobsOf(f, orderId)).toEqual([
      { copy_label: 'fahrer_kunde', status: 'queued' },
      { copy_label: 'single', status: 'withdrawn' },
      { copy_label: 'station', status: 'queued' },
    ]);
    await withTenant(f.tenantId, async (tx) => {
      const bon = await fetchNextPrintJob(tx, printerOf(f), starCloudPrnt, LATER);
      expect(bon.kind).toBe('job');
    });
  });

  it('a bon handed back with retry is waiting again: the changed bon is refused as waiting', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    await fetchedThenRetry(f);
    const amended = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `paper-amend-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity: 2 }],
      },
    });
    expect(json(amended).print_copies).toEqual([{ copy_label: 'single', print: 'pending' }]);

    const changed = await send(`/api/orders/${orderId}/changed-bon`, {
      headers: { cookie: f.session.cookie },
      payload: { revision: 2, idempotency_key: `paper-changed-${randomUUID()}` },
    });

    expect(changed.json).toEqual({ ok: false, error: 'bon_waiting' });
  });

  it('cancelled after the bon was handed back with retry: the waiting bon is withdrawn', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    await fetchedThenRetry(f);

    const cancelled = await send(`/api/orders/${orderId}/cancel`, {
      headers: { cookie: f.session.cookie },
      payload: { reason: 'kunde_abgesagt', idempotency_key: `paper-cancel-${randomUUID()}` },
    });

    expect(cancelled.statusCode).toBe(200);
    expect(json(cancelled).print_outcome).toBe('withdrawn');
  });

  it('fetched after the amendment but before its delivery: that bon shows the new state, missing copies still come', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
    // Das Exemplar des Fahrers fehlt, wie nach einem früheren Artwechsel zurückgezogen.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update print_jobs set status = 'withdrawn' where order_id = $1 and copy_label = 'fahrer_kunde'`,
        [orderId],
      );
    });
    const amended = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `paper-between-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity: 2 }],
      },
    });
    expect(amended.statusCode).toBe(200);
    await withTenant(f.tenantId, async (tx) => {
      const station = await fetchNextPrintJob(tx, printerOf(f), starCloudPrnt, NOW);
      expect(station.kind).toBe('job');
    });

    await deliverPendingEvents(f.tenantId, LATER);

    expect(await jobsOf(f, orderId)).toEqual([
      { copy_label: 'fahrer_kunde', status: 'queued' },
      { copy_label: 'fahrer_kunde', status: 'withdrawn' },
      { copy_label: 'station', status: 'fetched' },
    ]);
  });

  it('a first print that failed before any fetch is its own state: not out, not waiting', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    // Wie ein nicht druckbarer Auftrag: gescheitert, nie abgeholt.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`update print_jobs set status = 'failed' where order_id = $1`, [
        orderId,
      ]);
    });

    const amended = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `paper-failed-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity: 2 }],
      },
    });

    expect(json(amended).print_copies).toEqual([{ copy_label: 'single', print: 'failed' }]);
  });

  it('a bon confirmed as failed after the fetch is not out: the printer said nothing came', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
    await withTenant(f.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printerOf(f), starCloudPrnt, NOW);
      if (fetched.kind !== 'job') throw new Error('test: nothing fetched');
      await confirmPrintJob(tx, printerOf(f), 'failed', NOW);
    });

    const amended = await send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `paper-failed-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity: 2 }],
      },
    });

    expect(json(amended).print_copies).toEqual([{ copy_label: 'single', print: 'failed' }]);
  });

  it('two restaurants: a fetched bon of B makes nothing of A count as out', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', NOW);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', NOW);
    await withTenant(b.tenantId, async (tx) => {
      const fetched = await fetchNextPrintJob(tx, printerOf(b), starCloudPrnt, NOW);
      if (fetched.kind !== 'job') throw new Error('test: nothing fetched');
      await confirmPrintJob(tx, printerOf(b), 'failed', NOW);
    });

    const amended = await send(`/api/orders/${orderA}/amend`, {
      headers: { cookie: a.session.cookie },
      payload: {
        idempotency_key: `paper-two-${randomUUID()}`,
        items: [{ item_id: a.restaurant.itemId, variant_id: a.restaurant.variantId, quantity: 2 }],
      },
    });

    expect(json(amended).print_copies).toEqual([{ copy_label: 'single', print: 'pending' }]);
    expect(orderB).not.toBe(orderA);
  });
});
