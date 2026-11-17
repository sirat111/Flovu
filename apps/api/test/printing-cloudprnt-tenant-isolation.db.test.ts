// Eine einzige Pool-Verbindung: Anfragen der Drucker von A und B laufen nacheinander ueber DIESELBE Verbindung, ein
// ueberlaufender Tenant-Kontext fiele auf. Gesetzt, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  OK_CODE,
  STAR_MEDIA_TYPE,
  basicAuthorization,
  testPrinter,
} from './helpers/test-printer.js';

// Zwei-Tenant-Nachweis der CloudPRNT-Route (Regel 6, ADR 0058): Ein Drucker sieht, holt und bestaetigt nur die
// Auftraege, die auf IHN warten — nie die eines anderen Restaurants und nie die eines anderen Druckers im selben
// Restaurant. Der Zustand wird als `fluvo_app` unter dem jeweiligen Tenant gelesen (RLS greift), nie als Eigentuemer.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const MINUTE_MS = 60_000;

describe('CloudPRNT keeps printers to their own jobs', () => {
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

  function newApp() {
    const clock = movableClock(T0);
    const app = buildApp({ deps: clock.deps });
    apps.push(app);
    return { app, clock };
  }

  async function restaurantWithPrinter(
    label: string,
    createdAt: Date,
  ): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly credentials: PrinterCredentials;
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, { createdAt });
    return { restaurant, credentials };
  }

  it('the printer of A sees and fetches nothing while only B has jobs, and B stays untouched', async () => {
    // Der Drucker von A ist aelter: eine Auswahl ohne Tenant-Grenze fiele auf ihn.
    const a = await restaurantWithPrinter('CloudPRNT A', new Date('2026-08-01T08:00:00.000Z'));
    const b = await restaurantWithPrinter('CloudPRNT B', new Date('2026-09-01T08:00:00.000Z'));
    await placePrintedOrder(b.restaurant, 'delivery', T0);
    const before = await printJobStates(reader, b.restaurant.tenantId);
    expect(before).toHaveLength(2);
    const { app } = newApp();
    const printerA = testPrinter(app, a.credentials);

    expect((await printerA.poll()).json()).toEqual({
      jobReady: false,
      mediaTypes: [STAR_MEDIA_TYPE],
    });
    const fetched = await printerA.fetchJob();
    expect(fetched.statusCode).toBe(404);
    expect((await printerA.confirm(OK_CODE)).statusCode).toBe(200);

    expect(await printJobStates(reader, b.restaurant.tenantId)).toEqual(before);
    expect(await printJobStates(reader, a.restaurant.tenantId)).toEqual([]);
  });

  it('a confirmation by the printer of A never confirms the fetched job of B', async () => {
    const a = await restaurantWithPrinter(
      'CloudPRNT A bestaetigt',
      new Date('2026-08-01T08:00:00.000Z'),
    );
    const b = await restaurantWithPrinter(
      'CloudPRNT B abgeholt',
      new Date('2026-09-01T08:00:00.000Z'),
    );
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    const { app, clock } = newApp();
    const printerA = testPrinter(app, a.credentials);
    const printerB = testPrinter(app, b.credentials);
    expect((await printerB.fetchJob()).statusCode).toBe(200);

    for (const code of [OK_CODE, '410%20Out%20of%20paper', '510%20Printer%20error']) {
      expect((await printerA.confirm(code)).statusCode).toBe(200);
    }

    const [jobB] = await printJobStates(reader, b.restaurant.tenantId);
    expect(jobB).toMatchObject({ order_id: orderB, status: 'fetched', confirmed_at: null });
    clock.advance(MINUTE_MS);
    expect((await printerB.confirm(OK_CODE)).statusCode).toBe(200);
    expect((await printJobStates(reader, b.restaurant.tenantId))[0]).toMatchObject({
      status: 'printed',
      confirmed_at: new Date(T0.getTime() + MINUTE_MS).toISOString(),
    });
  });

  it('the key of A with the device id of B is rejected', async () => {
    const a = await restaurantWithPrinter(
      'CloudPRNT A Schluessel',
      new Date('2026-08-01T08:00:00.000Z'),
    );
    const b = await restaurantWithPrinter(
      'CloudPRNT B Kennung',
      new Date('2026-09-01T08:00:00.000Z'),
    );
    await placePrintedOrder(b.restaurant, 'takeaway', T0);
    const { app } = newApp();

    const res = await app.inject({
      method: 'GET',
      url: `/api/cloudprnt?type=${encodeURIComponent(STAR_MEDIA_TYPE)}`,
      headers: { authorization: basicAuthorization(b.credentials.deviceId, a.credentials.token) },
    });

    expect(res.statusCode).toBe(401);
    expect((await printJobStates(reader, b.restaurant.tenantId))[0]?.status).toBe('queued');
  });

  it('printers of A and B, alternating over one connection, each print exactly their own receipts', async () => {
    const a = await restaurantWithPrinter(
      'CloudPRNT A beide',
      new Date('2026-09-01T08:00:00.000Z'),
    );
    const b = await restaurantWithPrinter(
      'CloudPRNT B beide',
      new Date('2026-09-01T08:00:00.000Z'),
    );
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'pickup', T0);
    const { app } = newApp();
    const printerA = testPrinter(app, a.credentials);
    const printerB = testPrinter(app, b.credentials);

    const fetchedA = await printerA.fetchJob();
    const fetchedB = await printerB.fetchJob();
    await printerA.confirm(OK_CODE);
    await printerB.confirm(OK_CODE);

    expect(Array.from(fetchedA.rawPayload)).toEqual(
      Array.from(await currentReceiptBytes(a.restaurant.tenantId, orderA, 'single')),
    );
    expect(Array.from(fetchedB.rawPayload)).toEqual(
      Array.from(await currentReceiptBytes(b.restaurant.tenantId, orderB, 'single')),
    );
    expect((await printJobStates(reader, a.restaurant.tenantId)).map((job) => job.status)).toEqual([
      'printed',
    ]);
    expect((await printJobStates(reader, b.restaurant.tenantId)).map((job) => job.status)).toEqual([
      'printed',
    ]);
    expect(await printerA.printNext()).toBeNull();
    expect(await printerB.printNext()).toBeNull();
  });

  it('a second printer of the same restaurant never gets or confirms the jobs of the first', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'CloudPRNT zwei Drucker');
    // Der aeltere Drucker bekommt die Auftraege.
    const first = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-08-01T08:00:00.000Z'),
    });
    const second = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    await placePrintedOrder(restaurant, 'delivery', T0);
    const { app } = newApp();
    const printer1 = testPrinter(app, first);
    const printer2 = testPrinter(app, second);
    expect((await printer1.fetchJob()).statusCode).toBe(200);
    const before = await printJobStates(reader, restaurant.tenantId);
    expect(before.map((job) => job.device_id)).toEqual([first.deviceId, first.deviceId]);

    expect((await printer2.poll()).json()).toEqual({
      jobReady: false,
      mediaTypes: [STAR_MEDIA_TYPE],
    });
    expect((await printer2.fetchJob()).statusCode).toBe(404);
    expect((await printer2.confirm(OK_CODE)).statusCode).toBe(200);

    expect(await printJobStates(reader, restaurant.tenantId)).toEqual(before);
    expect(
      (await printJobStates(reader, restaurant.tenantId)).map((job) => job.status).sort(),
    ).toEqual(['fetched', 'queued']);
  });
});
