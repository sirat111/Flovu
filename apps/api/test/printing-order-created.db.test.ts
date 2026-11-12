import { runDispatchPass } from '@fluvo/core';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import type { DispatchedEvent } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  orderInput,
  placeOrder,
  printJobsOf,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';

// Druckauftraege beim Anlegen (FA-06, ADR 0056 Punkt 4 und 6): Das Druck-Modul reagiert ueber den
// Verteiler auf `order.created`. Nur eine quittierte Bestellung bekommt Auftraege — die Handanlage gilt
// als quittiert (ADR 0010); eine KI-Bestellung ohne Quittierung bekommt beim Anlegen keinen. Entschieden
// wird am Merkmal `acknowledged`, nie am Kanal (Regel 3). Je Exemplar ein Auftrag: Lieferung `station`
// und `fahrer_kunde`, sonst `single`; Erstdruck der aktuellen Fassung, ausgeloest durch die Quittierung,
// wartend auf den aeltesten nicht widerrufenen Drucker des Restaurants. Ohne Drucker entsteht nichts und
// die Zustellung gilt trotzdem als erledigt. Eine zweite Zustellung desselben Ereignisses legt keinen
// zweiten Auftrag an.
//
// Andere Testdateien schreiben gleichzeitig offene Outbox-Zeilen; jeder Durchlauf bleibt deshalb ueber
// `listTenants` im eigenen, frischen Tenant. Gelesen wird als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const EARLIER = new Date('2026-09-01T08:00:00.000Z');
const LATER = new Date('2026-09-02T08:00:00.000Z');

describe('printing module creates print jobs when an acknowledged order is created', () => {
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

  async function restaurantWithPrinter(
    label: string,
  ): Promise<{ readonly restaurant: PrintingRestaurant; readonly printer: string }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: EARLIER });
    return { restaurant, printer };
  }

  async function pass(tenantId: string, captured: DispatchedEvent[] = []) {
    return runDispatchPass(serverRegistryWithProbe(captured), {
      now: () => T0,
      listTenants: () => Promise.resolve([tenantId]),
    });
  }

  type OutboxRow = { status: string; attempts: number };

  async function createdOutbox(tenantId: string, orderId: string): Promise<OutboxRow | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<OutboxRow>(
        `select d.status, d.attempts
           from event_dispatch d
           join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
          where e.order_id = $1 and e.type = 'order.created'`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('queues a station copy and a driver/customer copy for a delivery created by hand', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Lieferung');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { acknowledged: true }),
      T0,
    );

    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => job.copy_label)).toEqual(['fahrer_kunde', 'station']);
    for (const job of jobs) {
      expect(job).toMatchObject({
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        device_id: printer,
        bon_type: 'initial',
        revision: 1,
        status: 'queued',
        triggered_by: 'ack',
      });
    }
    // Je Exemplar ein eigener Schluessel.
    expect(new Set(jobs.map((job) => job.idempotency_key)).size).toBe(2);
  });

  it.each(['takeaway', 'pickup'] as const)(
    'queues a single copy for a %s order created by hand',
    async (kind) => {
      const { restaurant, printer } = await restaurantWithPrinter(kind);
      const orderId = await placeOrder(
        restaurant,
        orderInput(restaurant, kind, { acknowledged: true }),
        T0,
      );

      await pass(restaurant.tenantId);

      const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        order_id: orderId,
        device_id: printer,
        copy_label: 'single',
        bon_type: 'initial',
        revision: 1,
        status: 'queued',
        triggered_by: 'ack',
      });
    },
  );

  it('queues nothing for an AI order that is not yet acknowledged, and still finishes the delivery', async () => {
    const { restaurant } = await restaurantWithPrinter('KI offen');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { channel: 'voice' }),
      T0,
    );

    const captured: DispatchedEvent[] = [];

    const summary = await pass(restaurant.tenantId, captured);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    expect((await createdOutbox(restaurant.tenantId, orderId))?.status).toBe('dispatched');
    // Der Druck-Handler hat das Ereignis bekommen und bewusst nichts angelegt.
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.created was not delivered');
    expect(await redeliverToPrinting(event)).toBe(1);
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
  });

  it('decides on the acknowledgement, not on the channel', async () => {
    const { restaurant } = await restaurantWithPrinter('Merkmal statt Kanal');
    const voiceAcknowledged = await placeOrder(
      restaurant,
      orderInput(restaurant, 'takeaway', { channel: 'voice', acknowledged: true }),
      T0,
    );
    const manualUnacknowledged = await placeOrder(
      restaurant,
      orderInput(restaurant, 'takeaway', { channel: 'manual' }),
      T0,
    );

    await pass(restaurant.tenantId);

    expect(await printJobsOf(reader, restaurant.tenantId, voiceAcknowledged)).toHaveLength(1);
    expect(await printJobsOf(reader, restaurant.tenantId, manualUnacknowledged)).toEqual([]);
  });

  it('a second delivery of the same event adds no job', async () => {
    const { restaurant } = await restaurantWithPrinter('Doppelt');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { acknowledged: true }),
      T0,
    );
    const captured: DispatchedEvent[] = [];
    await pass(restaurant.tenantId, captured);
    const before = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(before).toHaveLength(2);

    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.created was not delivered');
    // Wie nach einem Absturz zwischen Handler und `dispatched`: dasselbe Ereignis noch zweimal.
    expect(await redeliverToPrinting(event)).toBe(1);
    await redeliverToPrinting(event);

    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual(before);
  });

  it('a second pass adds no job', async () => {
    const { restaurant } = await restaurantWithPrinter('Zweiter Durchlauf');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'takeaway', { acknowledged: true }),
      T0,
    );
    await pass(restaurant.tenantId);
    const before = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(before).toHaveLength(1);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 0, errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual(before);
  });

  it('sends the jobs to the oldest printer that is not revoked, ignoring other devices', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Druckerwahl');
    // Aelter als jeder Drucker, aber kein Drucker.
    await seedDevice(migrator, restaurant.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      createdAt: new Date('2026-07-01T08:00:00.000Z'),
    });
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-08-01T08:00:00.000Z'),
      revokedAt: new Date('2026-08-15T08:00:00.000Z'),
    });
    await seedPrinter(migrator, restaurant.tenantId, { createdAt: LATER });
    const oldestActive = await seedPrinter(migrator, restaurant.tenantId, { createdAt: EARLIER });
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { acknowledged: true }),
      T0,
    );

    await pass(restaurant.tenantId);

    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs).toHaveLength(2);
    expect(jobs.map((job) => job.device_id)).toEqual([oldestActive, oldestActive]);
  });

  it('picks the printer with the smaller id when two were added at the same moment', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Gleichzeitig');
    const first = await seedPrinter(migrator, restaurant.tenantId, { createdAt: EARLIER });
    const second = await seedPrinter(migrator, restaurant.tenantId, { createdAt: EARLIER });
    const expected = first < second ? first : second;
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'takeaway', { acknowledged: true }),
      T0,
    );

    await pass(restaurant.tenantId);

    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => job.device_id)).toEqual([expected]);
  });

  it('without a printer queues nothing, does not fail, and finishes the delivery', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Ohne Drucker');
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: EARLIER,
      revokedAt: LATER,
    });
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { acknowledged: true }),
      T0,
    );
    const captured: DispatchedEvent[] = [];

    const summary = await pass(restaurant.tenantId, captured);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    expect(await createdOutbox(restaurant.tenantId, orderId)).toMatchObject({
      status: 'dispatched',
      attempts: 0,
    });
    // Der Druck-Handler nimmt das Ereignis an, ohne zu werfen, auch bei erneuter Zustellung.
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.created was not delivered');
    await expect(redeliverToPrinting(event)).resolves.toBe(1);
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
  });
});
