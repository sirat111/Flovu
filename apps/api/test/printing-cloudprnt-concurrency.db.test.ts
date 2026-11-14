import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
} from './helpers/printing-fixture.js';
import { testPrinter } from './helpers/test-printer.js';

// Zwei gleichzeitige Abholungen desselben Druckers (z. B. ein wiederholter Abruf nach einer Zeitueberschreitung):
// Die Zeilensperre reiht sie hintereinander. Beide bekommen denselben Auftrag; danach gibt es genau einen
// abgeholten, und der zweite Auftrag wartet unberuehrt.

const T0 = new Date('2026-10-06T10:00:00.000Z');

describe('CloudPRNT: concurrent fetches of one printer', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    app = buildApp({ deps: movableClock(T0).deps });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('two simultaneous GETs hand out the same job, and exactly one job is fetched afterwards', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Gleichzeitig');
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const first = await placePrintedOrder(restaurant, 'takeaway', T0);
    await placePrintedOrder(restaurant, 'pickup', T0);
    const printer = testPrinter(app, credentials);

    const [a, b] = await Promise.all([printer.fetchJob(), printer.fetchJob()]);

    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const expected = Array.from(await currentReceiptBytes(restaurant.tenantId, first, 'single'));
    expect(Array.from(a.rawPayload)).toEqual(expected);
    expect(Array.from(b.rawPayload)).toEqual(expected);
    const states = await printJobStates(reader, restaurant.tenantId);
    expect(states.map((job) => job.status).sort()).toEqual(['fetched', 'queued']);
    expect(states.find((job) => job.status === 'fetched')?.order_id).toBe(first);
  });
});
