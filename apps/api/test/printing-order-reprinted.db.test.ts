import { runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  seedDevice,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { hasActivePrinter, isCopyHeld } from '@fluvo/module-printing';
import type { DispatchedEvent, PrintBonType, PrintJobStatus } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  placePrintedOrder,
  printJobsOf,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  seedPrintJob,
  serverRegistryWithProbe,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  changeNote,
  outboxOf,
  printingWarnings,
  printNextJob,
  reprintedEventIds,
  reprintJobsOf,
  tapReprint,
} from './helpers/reprint-fixture.js';

// Nachdruck-Auftraege (FA-06 4d, ADR 0056 Punkt 4 und 6): Das Druck-Modul reagiert ueber den Verteiler auf
// `order.reprinted` und legt genau einen Auftrag fuer das gewuenschte Exemplar an — Bon-Art `reprint`, ausgeloest von
// Hand, auf demselben Drucker, den der Erstdruck waehlt, mit dem Schluessel des Ereignisses. Eine erneute Zustellung
// desselben Ereignisses legt nichts nach und warnt nicht. Ist fuer das Exemplar schon ein Auftrag eines anderen
// Ursprungs offen oder hat das Restaurant keinen aktiven Drucker, entsteht kein Auftrag: Der Handler ueberspringt den
// Wunsch mit einer Warnzeile ohne Personendaten und wirft nicht, damit die Zustellung erledigt ist und juengere
// Ereignisse derselben Bestellung nicht haengen bleiben.
//
// Jeder Durchlauf bleibt ueber `listTenants` im eigenen, frischen Tenant. Gelesen wird als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const PRINTER_REVOKED = new Date('2026-09-20T08:00:00.000Z');

describe('printing module queues a reprint job when order.reprinted arrives', () => {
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
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    return { restaurant, printer };
  }

  async function pass(tenantId: string, captured: DispatchedEvent[] = []) {
    return runDispatchPass(serverRegistryWithProbe(captured, 'order.reprinted'), {
      now: () => T1,
      listTenants: () => Promise.resolve([tenantId]),
    });
  }

  it('queues exactly one reprint job for the copy, triggered by hand, on the printer of the first print', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck einer');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const [eventId] = await reprintedEventIds(reader, restaurant.tenantId, orderId);
    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs).toHaveLength(2);
    expect(jobs.filter((job) => job.bon_type === 'reprint')).toEqual([
      {
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        device_id: printer,
        copy_label: 'single',
        bon_type: 'reprint',
        revision: 1,
        idempotency_key: `reprint:${eventId ?? ''}`,
        status: 'queued',
        triggered_by: 'manual',
      },
    ]);
  });

  it('queues the reprint only for the requested copy of a delivery', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck Exemplar');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T1);

    await pass(restaurant.tenantId);

    const reprints = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    expect(reprints.map((job) => [job.copy_label, job.status])).toEqual([
      ['fahrer_kunde', 'queued'],
    ]);
  });

  it('a second delivery of the same event adds no job, while the job waits and after it was printed', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck doppelt');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    const captured: DispatchedEvent[] = [];
    await pass(restaurant.tenantId, captured);
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.reprinted was not delivered');

    // Wie nach einem Absturz zwischen Handler und `dispatched`: dasselbe Ereignis noch einmal, solange der Auftrag
    // wartet, und noch einmal, nachdem er gedruckt ist.
    expect(await redeliverToPrinting(event)).toBe(1);
    expect(await reprintJobsOf(reader, restaurant.tenantId, orderId)).toHaveLength(1);
    await printNextJob(restaurant.tenantId, printer, T2);
    await expect(redeliverToPrinting(event)).resolves.toBe(1);

    const reprints = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    expect(reprints.map((job) => [job.idempotency_key, job.status])).toEqual([
      [`reprint:${event.id}`, 'printed'],
    ]);
  });

  it('an open job of the same copy: no second job, no failure, one warning with ids only, younger events go on', async () => {
    const { restaurant } = await restaurantWithPrinter('Nachdruck offen');
    // Der Erstdruck wartet noch.
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await changeNote(restaurant.tenantId, orderId, T1);
    const [eventId] = await reprintedEventIds(reader, restaurant.tenantId, orderId);

    let summary: Awaited<ReturnType<typeof pass>> | undefined;
    const warnings = await printingWarnings(async () => {
      summary = await pass(restaurant.tenantId);
    });

    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    expect(await outboxOf(reader, restaurant.tenantId, orderId)).toEqual([
      { type: 'order.created', status: 'dispatched', attempts: 0 },
      { type: 'order.reprinted', status: 'dispatched', attempts: 0 },
      { type: 'order.note_changed', status: 'dispatched', attempts: 0 },
    ]);
    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => [job.bon_type, job.status])).toEqual([['initial', 'queued']]);
    // Nur Code und Kennungen (Regel 8): kein Name, keine Rufnummer, kein Bon-Inhalt.
    expect(warnings).toEqual([
      {
        level: 'warn',
        event: 'print_reprint_skipped',
        reason: 'open_copy_job',
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        event_id: eventId,
        copy_label: 'single',
      },
    ]);
  });

  it('two reprint events of the same copy in one pass queue one job, for the older event', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck zweimal');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    const [older] = await reprintedEventIds(reader, restaurant.tenantId, orderId);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    const reprints = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    expect(reprints.map((job) => job.idempotency_key)).toEqual([`reprint:${older ?? ''}`]);
    const outbox = await outboxOf(reader, restaurant.tenantId, orderId);
    expect(outbox.map((row) => row.status)).toEqual(['dispatched', 'dispatched', 'dispatched']);
  });

  it('after the reprint was printed, a new reprint of the same copy queues a new job', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck erneut');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await pass(restaurant.tenantId);
    await printNextJob(restaurant.tenantId, printer, T1);
    await tapReprint(restaurant.tenantId, orderId, 'single', T2);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const events = await reprintedEventIds(reader, restaurant.tenantId, orderId);
    const reprints = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    expect(reprints.map((job) => [job.idempotency_key, job.status])).toEqual(
      events.map((id, index) => [`reprint:${id}`, index === 0 ? 'printed' : 'queued']),
    );
    expect(reprints).toHaveLength(2);
  });

  it('an open job of the other copy does not hold the reprint back', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck andere Kopie');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    // Die Station kommt zuerst; das Exemplar Fahrer/Kunde wartet weiter.
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'station', T1);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => [job.copy_label, job.bon_type, job.status]).sort()).toEqual([
      ['fahrer_kunde', 'initial', 'queued'],
      ['station', 'initial', 'printed'],
      ['station', 'reprint', 'queued'],
    ]);
  });

  it.each([
    ['no printer', null],
    ['only a revoked printer', PRINTER_REVOKED],
  ] as const)(
    'with %s queues nothing, does not fail, finishes the delivery and warns once with ids only',
    async (label, revokedAt) => {
      const restaurant = await seedPrintingRestaurant(migrator, `Nachdruck ohne Drucker ${label}`);
      if (revokedAt !== null) {
        await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED, revokedAt });
      }
      const orderId = await placeOrder(
        restaurant,
        orderInput(restaurant, 'takeaway', { acknowledged: true }),
        T0,
      );
      await deliverPendingEvents(restaurant.tenantId, T0);
      await tapReprint(restaurant.tenantId, orderId, 'single', T1);
      const [eventId] = await reprintedEventIds(reader, restaurant.tenantId, orderId);

      let summary: Awaited<ReturnType<typeof pass>> | undefined;
      const warnings = await printingWarnings(async () => {
        summary = await pass(restaurant.tenantId);
      });

      expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
      expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
      expect(await outboxOf(reader, restaurant.tenantId, orderId)).toEqual([
        { type: 'order.created', status: 'dispatched', attempts: 0 },
        { type: 'order.reprinted', status: 'dispatched', attempts: 0 },
      ]);
      // Sonst verschwaende der Wunsch spurlos; nur Code und Kennungen (Regel 8).
      expect(warnings).toEqual([
        {
          level: 'warn',
          event: 'print_reprint_skipped',
          reason: 'no_printer',
          tenant_id: restaurant.tenantId,
          order_id: orderId,
          event_id: eventId,
          copy_label: 'single',
        },
      ]);
    },
  );

  it('a second delivery of the same event while its own job waits stays silent, a reprint of another event still warns', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Nachdruck still');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    const captured: DispatchedEvent[] = [];
    await pass(restaurant.tenantId, captured);
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.reprinted was not delivered');
    await tapReprint(restaurant.tenantId, orderId, 'single', T2);
    const [, younger] = await reprintedEventIds(reader, restaurant.tenantId, orderId);

    const warnings = await printingWarnings(async () => {
      await redeliverToPrinting(event);
      await pass(restaurant.tenantId);
    });

    // Der eigene Auftrag ist der offene: kein Wunsch ging verloren, also keine Warnung.
    expect(warnings).toEqual([
      {
        level: 'warn',
        event: 'print_reprint_skipped',
        reason: 'open_copy_job',
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        event_id: younger,
        copy_label: 'single',
      },
    ]);
    const reprints = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    expect(reprints.map((job) => [job.idempotency_key, job.status])).toEqual([
      [`reprint:${event.id}`, 'queued'],
    ]);
  });
});

// Vorab-Pruefung fuer eine Route: Druckt ein Nachdruck hier ueberhaupt? Dieselbe Bedingung wie die Wahl des Druckers
// im Handler: ein nicht widerrufenes Geraet der Art `printer` des Restaurants.
describe('hasActivePrinter', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function activeFor(tenantId: string): Promise<boolean> {
    return withTenant(tenantId, (tx) => hasActivePrinter(tx, { tenantId }));
  }

  it('is false without any device, with only a revoked printer and with only a tablet', async () => {
    const none = await seedPrintingRestaurant(migrator, 'Drucker keiner');
    const revoked = await seedPrintingRestaurant(migrator, 'Drucker widerrufen');
    await seedPrinter(migrator, revoked.tenantId, {
      createdAt: PRINTER_ADDED,
      revokedAt: PRINTER_REVOKED,
    });
    const tablet = await seedPrintingRestaurant(migrator, 'Drucker Tablet');
    await seedDevice(migrator, tablet.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      createdAt: PRINTER_ADDED,
    });

    expect(await activeFor(none.tenantId)).toBe(false);
    expect(await activeFor(revoked.tenantId)).toBe(false);
    expect(await activeFor(tablet.tenantId)).toBe(false);
  });

  it('is true with an active printer, also next to a revoked one', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Drucker aktiv');
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      revokedAt: PRINTER_REVOKED,
    });
    await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });

    expect(await activeFor(restaurant.tenantId)).toBe(true);
  });
});

// Vorab-Prüfung für den Nachdruck-Wunsch: Ein Auftrag hält das Exemplar, solange er an einem aktiven Drucker wartet
// oder dort frisch abgeholt und unbestätigt ist — gleich welcher Bon-Art. Gezählt wird nur dasselbe Exemplar derselben
// Bestellung.
describe('isCopyHeld', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function orderWithJob(
    label: string,
    job: {
      readonly status: PrintJobStatus;
      readonly bonType: PrintBonType;
      readonly fetchedAt?: Date;
      readonly revokedAt?: Date;
    },
  ): Promise<{ readonly restaurant: PrintingRestaurant; readonly orderId: string }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const deviceId = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      ...(job.revokedAt === undefined ? {} : { revokedAt: job.revokedAt }),
    });
    // Ohne Quittierung legt das Druck-Modul nichts an; der gesetzte Auftrag ist der einzige.
    const orderId = await placeOrder(restaurant, orderInput(restaurant, 'delivery'), T0);
    await seedPrintJob(migrator, restaurant.tenantId, {
      orderId,
      deviceId,
      copyLabel: 'station',
      bonType: job.bonType,
      status: job.status,
      createdAt: T0,
      ...(job.fetchedAt === undefined ? {} : { fetchedAt: job.fetchedAt }),
    });
    return { restaurant, orderId };
  }

  function openFor(tenantId: string, orderId: string, copyLabel: 'station' | 'fahrer_kunde') {
    return withTenant(tenantId, (tx) => isCopyHeld(tx, { tenantId, orderId, copyLabel }, T0));
  }

  it.each([
    ['queued', true],
    ['fetched', true],
    ['printed', false],
    ['failed', false],
    ['withdrawn', false],
  ] as const)('a %s job of the copy is open: %s', async (status, open) => {
    const { restaurant, orderId } = await orderWithJob(`Offen ${status}`, {
      status,
      bonType: 'initial',
      fetchedAt: T0,
    });

    expect(await openFor(restaurant.tenantId, orderId, 'station')).toBe(open);
  });

  it.each(['initial', 'changed', 'reprint'] as const)(
    'counts a waiting %s job as open',
    async (bonType) => {
      const { restaurant, orderId } = await orderWithJob(`Offen ${bonType}`, {
        status: 'queued',
        bonType,
      });

      expect(await openFor(restaurant.tenantId, orderId, 'station')).toBe(true);
    },
  );

  it('a job fetched long ago and never confirmed no longer holds the copy', async () => {
    const { restaurant, orderId } = await orderWithJob('Offen alt abgeholt', {
      status: 'fetched',
      bonType: 'initial',
      fetchedAt: new Date(T0.getTime() - 60_000),
    });

    expect(await openFor(restaurant.tenantId, orderId, 'station')).toBe(false);
  });

  it('a job waiting on a revoked printer does not hold the copy', async () => {
    const { restaurant, orderId } = await orderWithJob('Offen widerrufen', {
      status: 'queued',
      bonType: 'initial',
      revokedAt: T0,
    });

    expect(await openFor(restaurant.tenantId, orderId, 'station')).toBe(false);
  });

  it('is false for the other copy and for another order of the same restaurant', async () => {
    const { restaurant, orderId } = await orderWithJob('Offen andere', {
      status: 'queued',
      bonType: 'initial',
    });
    const other = await placeOrder(restaurant, orderInput(restaurant, 'delivery'), T0);

    expect(await openFor(restaurant.tenantId, orderId, 'fahrer_kunde')).toBe(false);
    expect(await openFor(restaurant.tenantId, other, 'station')).toBe(false);
    expect(await openFor(restaurant.tenantId, orderId, 'station')).toBe(true);
  });
});
