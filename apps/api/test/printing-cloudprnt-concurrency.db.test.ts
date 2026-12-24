import { cancelOrder } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import { raceSameKey } from './helpers/key-race.js';
import {
  currentReceiptBytes,
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  STAFF,
} from './helpers/printing-fixture.js';
import { testPrinter } from './helpers/test-printer.js';

// Zwei gleichzeitige Abholungen desselben Druckers (z. B. ein wiederholter Abruf nach einer Zeitueberschreitung):
// Die Zeilensperre reiht sie hintereinander. Beide bekommen denselben Auftrag, die zweite mit dem Kennzeichen, dass er
// vielleicht schon gedruckt ist; danach gibt es genau einen abgeholten, und der zweite Auftrag wartet unberuehrt.
//
// Ein Storno, dessen Transaktion noch offen ist, hält die Bestellzeile: Das Abholen sperrt zuerst den Auftrag und
// wartet dann an der Bestellzeile, statt den Bon einer Bestellung herauszugeben, die gleich storniert ist.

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
    const { tenantId } = restaurant;
    const handedOut = { at: T0.toISOString(), changed: null };
    const unmarked = await currentReceiptBytes(tenantId, first, 'single');
    const marked = await currentReceiptBytes(tenantId, first, 'single', undefined, handedOut);
    // Wer zuerst drankommt, ist offen; der unmarkierte Bon ist der kuerzere.
    const byLength = [a.rawPayload, b.rawPayload].sort((x, y) => x.length - y.length);
    expect(byLength.map((bytes) => Array.from(bytes))).toEqual([
      Array.from(unmarked),
      Array.from(marked),
    ]);
    const states = await printJobStates(reader, restaurant.tenantId);
    expect(states.map((job) => job.status).sort()).toEqual(['fetched', 'queued']);
    expect(states.find((job) => job.status === 'fetched')?.order_id).toBe(first);
  });

  it('a cancellation still holding the order makes GET wait; afterwards GET hands out nothing', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Storno gleichzeitig');
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    const printer = testPrinter(app, credentials);

    const { first, response } = await raceSameKey(
      migrator,
      restaurant.tenantId,
      (tx) =>
        cancelOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            reason: 'kunde_abgesagt',
            idempotency_key: `cancel-${randomUUID()}`,
          },
          { now: () => T0, newId: () => randomUUID() },
        ),
      () => printer.fetchJob(),
    );

    expect(first).toMatchObject({ ok: true, changed: true });
    expect(response.statusCode).toBe(404);
    const states = await printJobStates(reader, restaurant.tenantId);
    expect(states.map((job) => job.status)).toEqual(['withdrawn']);
  });
});
