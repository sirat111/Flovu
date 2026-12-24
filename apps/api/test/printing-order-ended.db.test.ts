import { runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { isCopyHeld, toCp1252 } from '@fluvo/module-printing';
import type { DispatchedEvent, OrderEventType, PrintBonType } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  deliverPendingEvents,
  endOrder,
  orderInput,
  placeOrder,
  placePrintedOrder,
  printJobStates,
  redeliverToPrinting,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  type OrderEnd,
  type OrderKind,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { tapReprint } from './helpers/reprint-fixture.js';
import { OK_CODE, containsBytes, testPrinter, type TestPrinter } from './helpers/test-printer.js';

// Endet eine Bestellung, bevor ihr Bon gedruckt ist, druckt er nicht mehr: Die Küche kochte sonst etwas, das schon
// übergeben oder geliefert ist. Der wartende Auftrag wird wie beim Storno zurückgezogen (`withdrawn`), sobald das Ende
// zugestellt ist; Abfrage und Abholen sehen selbst auf die Bestellung, falls der Drucker schneller ist. Ein bewusst
// angeforderter Nachdruck druckt weiter, ein Storno bekommt gar keinen Bon (ADR 0009). Was der Drucker schon geholt hat,
// kann er noch bestätigen. Gelesen wird als `fluvo_app` unter RLS; jeder Test hat sein eigenes Restaurant. Erfundene
// Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PAPER_OUT = '410%20Out%20of%20paper';
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

type FinishedEnd = Exclude<OrderEnd, 'cancelled'>;

// Jedes Ende ohne Storno, mit einer Bestellart, die es hat, und dem Ereignis, das es meldet.
const FINISHED: readonly (readonly [FinishedEnd, OrderKind, OrderEventType])[] = [
  ['handed_over', 'takeaway', 'order.handed_over'],
  ['delivered', 'delivery', 'order.delivered'],
  ['ended_unpaid', 'pickup', 'order.ended_unpaid'],
];

interface Shop {
  readonly restaurant: PrintingRestaurant;
  readonly credentials: PrinterCredentials;
  readonly printer: TestPrinter;
}

describe('an order that ends before its bon is printed', () => {
  let migrator: DbClient;
  let reader: DbClient;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function setup(label: string): Promise<Shop> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const app = buildApp({ deps: movableClock(T1).deps });
    apps.push(app);
    return { restaurant, credentials, printer: testPrinter(app, credentials) };
  }

  async function statusesOf(tenantId: string): Promise<readonly string[]> {
    return (await printJobStates(reader, tenantId)).map((job) => job.status);
  }

  async function passCapturing(tenantId: string, type: OrderEventType): Promise<DispatchedEvent> {
    const captured: DispatchedEvent[] = [];
    const summary = await runDispatchPass(serverRegistryWithProbe(captured, type), {
      now: () => T1,
      listTenants: () => Promise.resolve([tenantId]),
    });
    expect(summary).toMatchObject({ errored: 0 });
    const [event] = captured;
    if (event === undefined) throw new Error(`${type} was not delivered`);
    return event;
  }

  async function seedWaiting(shop: Shop, orderId: string, bonType: PrintBonType): Promise<string> {
    return seedPrintJob(migrator, shop.restaurant.tenantId, {
      orderId,
      deviceId: shop.credentials.deviceId,
      copyLabel: 'single',
      bonType,
      status: 'queued',
      createdAt: T0,
    });
  }

  describe('when the end is delivered to the printing module', () => {
    it.each(FINISHED)('%s withdraws every waiting copy (%s)', async (end, kind, type) => {
      const shop = await setup(`Ende ${end}`);
      const { tenantId } = shop.restaurant;
      const orderId = await placePrintedOrder(shop.restaurant, kind, T0);
      const waiting = await statusesOf(tenantId);
      expect(new Set(waiting)).toEqual(new Set(['queued']));
      await endOrder(shop.restaurant, orderId, end, T1);

      const event = await passCapturing(tenantId, type);

      expect(await statusesOf(tenantId)).toEqual(waiting.map(() => 'withdrawn'));
      // Eine erneute Zustellung ändert nichts.
      const before = await printJobStates(reader, tenantId);
      await redeliverToPrinting(event);
      expect(await printJobStates(reader, tenantId)).toEqual(before);
    });

    it('leaves a printed and a fetched copy as they are', async () => {
      const shop = await setup('Ende draussen');
      const orderId = await placePrintedOrder(shop.restaurant, 'delivery', T0);
      expect(await shop.printer.printNext()).not.toBeNull();
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);
      await endOrder(shop.restaurant, orderId, 'delivered', T1);

      await deliverPendingEvents(shop.restaurant.tenantId, T1);

      const states = await printJobStates(reader, shop.restaurant.tenantId);
      expect(states.map((job) => [job.copy_label, job.status])).toEqual([
        ['fahrer_kunde', 'fetched'],
        ['station', 'printed'],
      ]);
    });

    it('leaves a waiting reprint alone, and the printer still gets it', async () => {
      const shop = await setup('Ende Nachdruck');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      expect(await shop.printer.printNext()).not.toBeNull();
      await tapReprint(shop.restaurant.tenantId, orderId, 'single', T0);
      await deliverPendingEvents(shop.restaurant.tenantId, T0);
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);

      await deliverPendingEvents(shop.restaurant.tenantId, T1);
      const reprinted = await shop.printer.printNext();

      if (reprinted === null) throw new Error('the reprint was not offered');
      expect(containsBytes(reprinted, toCp1252('NACHDRUCK'))).toBe(true);
      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['printed', 'printed']);
    });

    it('two restaurants: the end of an order in A withdraws nothing in B', async () => {
      const a = await setup('Ende Mandant A');
      const b = await setup('Ende Mandant B');
      const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
      const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
      await endOrder(a.restaurant, orderA, 'handed_over', T1);
      // Auch B ist beendet, aber noch nicht zugestellt: Nur sein eigenes Ereignis zieht zurück.
      await endOrder(b.restaurant, orderB, 'handed_over', T1);

      const event = await passCapturing(a.restaurant.tenantId, 'order.handed_over');
      // Ein verfälschtes Ereignis von A, das auf die Bestellung von B zeigt.
      await redeliverToPrinting({ ...event, order_id: orderB });

      expect(await statusesOf(a.restaurant.tenantId)).toEqual(['withdrawn']);
      expect(await statusesOf(b.restaurant.tenantId)).toEqual(['queued']);
    });
  });

  describe('when the printer is faster than the delivery', () => {
    it.each(FINISHED)('%s: poll offers nothing, GET withdraws the job (%s)', async (end, kind) => {
      const shop = await setup(`Ende Abholen ${end}`);
      const orderId = await placePrintedOrder(shop.restaurant, kind, T0);
      await endOrder(shop.restaurant, orderId, end, T1);

      expect((await shop.printer.poll()).json()).toMatchObject({ jobReady: false });
      expect((await shop.printer.fetchJob()).statusCode).toBe(404);

      expect(new Set(await statusesOf(shop.restaurant.tenantId))).toEqual(new Set(['withdrawn']));
    });

    it('hands out the next bon instead of the one of the ended order', async () => {
      const shop = await setup('Ende naechster');
      const ended = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      const next = await placePrintedOrder(shop.restaurant, 'pickup', T1);
      await endOrder(shop.restaurant, ended, 'handed_over', T1);

      expect((await shop.printer.poll()).json()).toMatchObject({ jobReady: true });
      const fetched = await shop.printer.fetchJob();

      expect(Array.from(fetched.rawPayload)).toEqual(
        Array.from(await currentReceiptBytes(shop.restaurant.tenantId, next, 'single')),
      );
      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['withdrawn', 'fetched']);
    });

    it('a waiting reprint of an ended order is offered and handed out', async () => {
      const shop = await setup('Ende Nachdruck Abholen');
      const orderId = await placeOrder(
        shop.restaurant,
        orderInput(shop.restaurant, 'takeaway'),
        T0,
      );
      await seedWaiting(shop, orderId, 'reprint');
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);

      expect((await shop.printer.poll()).json()).toMatchObject({ jobReady: true });
      const fetched = await shop.printer.fetchJob();

      expect(fetched.statusCode).toBe(200);
      expect(containsBytes(new Uint8Array(fetched.rawPayload), toCp1252('NACHDRUCK'))).toBe(true);
    });

    it('a bon fetched before the end can still be confirmed', async () => {
      const shop = await setup('Ende bestaetigen');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);
      await deliverPendingEvents(shop.restaurant.tenantId, T1);

      expect((await shop.printer.confirm(OK_CODE)).statusCode).toBe(200);

      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['printed']);
    });

    // Sonst bliebe er für immer wartend liegen: Die Abfrage bietet ihn nicht mehr an, und der Rückzug beim Ende ist vorbei.
    it('a bon fetched before the end is withdrawn when the printer reports it could not print', async () => {
      const shop = await setup('Ende dann Papier leer');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);
      await deliverPendingEvents(shop.restaurant.tenantId, T1);

      expect((await shop.printer.confirm(PAPER_OUT)).statusCode).toBe(200);

      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['withdrawn']);
    });

    it('a reprint fetched before the end waits again when the printer reports it could not print', async () => {
      const shop = await setup('Ende Nachdruck Papier leer');
      const orderId = await placeOrder(
        shop.restaurant,
        orderInput(shop.restaurant, 'takeaway'),
        T0,
      );
      await seedWaiting(shop, orderId, 'reprint');
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);

      expect((await shop.printer.confirm(PAPER_OUT)).statusCode).toBe(200);

      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['queued']);
      expect(await shop.printer.printNext()).not.toBeNull();
    });

    it('a bon fetched before the end is not handed out a second time', async () => {
      const shop = await setup('Ende erneut holen');
      const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);

      expect((await shop.printer.fetchJob()).statusCode).toBe(404);

      expect(await statusesOf(shop.restaurant.tenantId)).toEqual(['withdrawn']);
    });
  });

  describe('when the order ended before its bon was even requested', () => {
    it('an order handed over before the first pass gets no bon', async () => {
      const shop = await setup('Ende vor Anlage');
      const { tenantId } = shop.restaurant;
      const orderId = await placeOrder(
        shop.restaurant,
        orderInput(shop.restaurant, 'takeaway', { acknowledged: true }),
        T0,
      );
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);

      await deliverPendingEvents(tenantId, T1);

      expect(await printJobStates(reader, tenantId)).toEqual([]);
    });

    it('order.created delivered again after the withdrawal queues no new bon', async () => {
      const shop = await setup('Ende erneute Anlage');
      const { tenantId } = shop.restaurant;
      const orderId = await placeOrder(
        shop.restaurant,
        orderInput(shop.restaurant, 'takeaway', { acknowledged: true }),
        T0,
      );
      const created = await passCapturing(tenantId, 'order.created');
      await endOrder(shop.restaurant, orderId, 'handed_over', T1);
      await deliverPendingEvents(tenantId, T1);

      await redeliverToPrinting(created);

      expect(await statusesOf(tenantId)).toEqual(['withdrawn']);
    });
  });

  // „Warum kam kein Bon?“ muss sich aus dem Log beantworten lassen: Sonst verschwände er ohne Spur.
  it('withdrawing writes one info line with ids only, delivered again none', async () => {
    const shop = await setup('Ende Logzeile');
    const { tenantId } = shop.restaurant;
    const orderId = await placePrintedOrder(shop.restaurant, 'delivery', T0);
    await endOrder(shop.restaurant, orderId, 'delivered', T1);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    let lines: readonly string[];
    try {
      const event = await passCapturing(tenantId, 'order.delivered');
      await redeliverToPrinting(event);
      lines = stderr.mock.calls.map(([chunk]) => String(chunk));
    } finally {
      stderr.mockRestore();
    }

    const withdrawn = lines.filter((line) => line.includes('print_jobs_withdrawn'));
    expect(withdrawn.map((line): unknown => JSON.parse(line))).toEqual([
      {
        level: 'info',
        event: 'print_jobs_withdrawn',
        tenant_id: tenantId,
        order_id: orderId,
        event_id: expect.any(String),
        job_ids: expect.toSatisfy((ids: unknown) => Array.isArray(ids) && ids.length === 2),
      },
    ]);
  });

  it('a leftover waiting bon of an ended order does not block a reprint', async () => {
    const shop = await setup('Ende blockiert nicht');
    const { tenantId } = shop.restaurant;
    const orderId = await placeOrder(shop.restaurant, orderInput(shop.restaurant, 'takeaway'), T0);
    await seedWaiting(shop, orderId, 'initial');
    await endOrder(shop.restaurant, orderId, 'handed_over', T1);

    const held = await withTenant(tenantId, (tx) =>
      isCopyHeld(tx, { tenantId, orderId, copyLabel: 'single' }, T1),
    );

    expect(held).toBe(false);
  });

  it('a waiting reprint of an ended order keeps holding its copy', async () => {
    const shop = await setup('Ende Nachdruck haelt');
    const { tenantId } = shop.restaurant;
    const orderId = await placeOrder(shop.restaurant, orderInput(shop.restaurant, 'takeaway'), T0);
    await seedWaiting(shop, orderId, 'reprint');
    await endOrder(shop.restaurant, orderId, 'handed_over', T1);

    const held = await withTenant(tenantId, (tx) =>
      isCopyHeld(tx, { tenantId, orderId, copyLabel: 'single' }, T1),
    );

    expect(held).toBe(true);
  });
});
