import { clockIn } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { toCp1252 } from '@fluvo/module-printing';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  deliverPendingEvents,
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { reprintJobsOf, tapReprint } from './helpers/reprint-fixture.js';
import { containsBytes, testPrinter, type TestPrinter } from './helpers/test-printer.js';

// Ende-zu-Ende fuer den Nachdruck (FA-06 4d, Bon-Muster Nr. 8): Das Personal tippt „Nachdruck“ (`requestReprint`),
// der Verteiler stellt `order.reprinted` an das Druck-Modul zu, der Drucker holt den Auftrag per CloudPRNT. Der Bon
// traegt den Balken „NACHDRUCK“ und darunter die Zeit des Nachdruck-Auftrags und die des ersten bestaetigten Drucks
// desselben Exemplars, in der Zeitzone des Restaurants (Europe/Berlin). Der Takt des Druckers ist von Hand gestellt.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const MINUTE_MS = 60_000;
const TIMEZONE = 'Europe/Berlin';

describe('CloudPRNT: a reprint requested by staff reaches the printer with its times', () => {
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

  async function setup(label: string): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly clock: MovableClock;
    readonly printer: TestPrinter;
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const clock = movableClock(T0);
    const app = buildApp({ deps: clock.deps });
    apps.push(app);
    return { restaurant, clock, printer: testPrinter(app, credentials) };
  }

  it('prints "NACHDRUCK" with the time of the reprint and of the first print', async () => {
    const { restaurant, clock, printer } = await setup('Nachdruck Ende zu Ende');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    // Erstdruck um 12:00 in Berlin.
    expect(await printer.printNext()).not.toBeNull();
    clock.advance(20 * MINUTE_MS);
    const reprintAt = new Date(T0.getTime() + 20 * MINUTE_MS);
    await tapReprint(restaurant.tenantId, orderId, 'single', reprintAt);
    await deliverPendingEvents(restaurant.tenantId, reprintAt);
    const [job] = await reprintJobsOf(reader, restaurant.tenantId, orderId);
    if (job === undefined) throw new Error('no reprint job');

    const printed = await printer.printNext();

    if (printed === null) throw new Error('the printer found no reprint');
    expect(containsBytes(printed, toCp1252('NACHDRUCK'))).toBe(true);
    const timeLine = `Nachdruck ${clockIn(new Date(job.created_at), TIMEZONE)} · Erstdruck 12:00`;
    expect(containsBytes(printed, toCp1252(timeLine))).toBe(true);
    const reprint = { reprinted_at: job.created_at, first_printed_at: T0.toISOString() };
    expect(Array.from(printed)).toEqual(
      Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'single', reprint)),
    );
    const states = await printJobStates(reader, restaurant.tenantId);
    expect(states.map((state) => [state.bon_type, state.status])).toEqual([
      ['initial', 'printed'],
      ['reprint', 'printed'],
    ]);
  });

  it('names the first print of the same copy, not of the other copy and not of an earlier reprint', async () => {
    const { restaurant, clock, printer } = await setup('Nachdruck Exemplar Zeit');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    // Station um 12:00, Fahrer/Kunde um 12:03 in Berlin.
    await printer.printNext();
    clock.advance(3 * MINUTE_MS);
    await printer.printNext();
    // Ein erster Nachdruck von Fahrer/Kunde um 12:10, danach ein zweiter.
    clock.advance(7 * MINUTE_MS);
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T0);
    await deliverPendingEvents(restaurant.tenantId, T0);
    await printer.printNext();
    clock.advance(5 * MINUTE_MS);
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T0);
    await deliverPendingEvents(restaurant.tenantId, T0);

    const printed = await printer.printNext();

    if (printed === null) throw new Error('the printer found no reprint');
    expect(containsBytes(printed, toCp1252('Erstdruck 12:03'))).toBe(true);
  });
});
