import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { toCp1252 } from '@fluvo/module-printing';
import type { PrintCopyLabel } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  amendOrderType,
  amendQuantity,
  changedReceiptBytes,
} from './helpers/changed-bon-fixture.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  orderInput,
  placeOrder,
  placePrintedOrder,
  printJobStates,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { containsBytes, testPrinter, type TestPrinter } from './helpers/test-printer.js';

// Der geänderte Bon (FA-06 4e, Bon-Muster Nr. 7) beim Abholen per CloudPRNT: Er entsteht aus dem heutigen Stand und
// markiert gegen die Fassung, die zuletzt auf Papier ging — die beim Abholen gemerkte Fassung (`rendered_revision`) des
// jüngsten abgeholten oder gedruckten Auftrags desselben Exemplars, sonst der ganzen Bestellung. Der Auftrag selbst
// liegt hier wie nach dem Wunsch des Personals (`bon_type = 'changed'`). Zeiten in der Zeitzone des Restaurants
// (Europe/Berlin). Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');
const T3 = new Date('2026-10-06T10:15:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

interface Shop {
  readonly restaurant: PrintingRestaurant;
  readonly clock: MovableClock;
  readonly printer: TestPrinter;
  readonly deviceId: string;
}

describe('CloudPRNT: a changed bon marks what changed since the printed revision', () => {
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
    const clock = movableClock(T0);
    const app = buildApp({ deps: clock.deps });
    apps.push(app);
    return {
      restaurant,
      clock,
      printer: testPrinter(app, credentials),
      deviceId: credentials.deviceId,
    };
  }

  async function queueChanged(
    shop: Shop,
    orderId: string,
    copy: PrintCopyLabel,
    at: Date,
  ): Promise<string> {
    return seedPrintJob(migrator, shop.restaurant.tenantId, {
      orderId,
      deviceId: shop.deviceId,
      copyLabel: copy,
      bonType: 'changed',
      status: 'queued',
      createdAt: at,
    });
  }

  async function printed(shop: Shop): Promise<Uint8Array> {
    const bytes = await shop.printer.printNext();
    if (bytes === null) throw new Error('the printer found nothing');
    return bytes;
  }

  function has(bytes: Uint8Array, text: string): boolean {
    return containsBytes(bytes, toCp1252(text));
  }

  it('prints "GEÄNDERT" with the new revision, marks the new line and names what is gone', async () => {
    const shop = await setup('Geaendert Ende zu Ende');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await queueChanged(shop, orderId, 'single', T2);

    const bytes = await printed(shop);

    expect(has(bytes, 'GEÄNDERT')).toBe(true);
    expect(has(bytes, 'Fassung 2 · geändert 12:05')).toBe(true);
    expect(has(bytes, 'NEU')).toBe(true);
    expect(has(bytes, 'ENTFÄLLT: 1x')).toBe(true);
    expect(has(bytes, 'NACHDRUCK')).toBe(false);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', 1, T1)),
    );
    const states = await printJobStates(reader, shop.restaurant.tenantId);
    expect(states.map((state) => [state.bon_type, state.status]).sort()).toEqual([
      ['changed', 'printed'],
      ['initial', 'printed'],
    ]);
  });

  it('marks against the revision that was printed, not the one the first job was created for', async () => {
    const shop = await setup('Geaendert gedruckte Fassung');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    // Vor dem Abholen geändert: Der Erstdruck zeigt schon Fassung 2.
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 3, T2);
    await queueChanged(shop, orderId, 'single', T3);

    const bytes = await printed(shop);

    expect(has(bytes, 'ENTFÄLLT: 2x')).toBe(true);
    expect(has(bytes, 'ENTFÄLLT: 1x')).toBe(false);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', 2, T2)),
    );
  });

  it('a second amendment before the printer fetches shows the newest revision against the printed one', async () => {
    const shop = await setup('Geaendert zweimal');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await queueChanged(shop, orderId, 'single', T1);
    await amendQuantity(shop.restaurant, orderId, 3, T2);

    const bytes = await printed(shop);

    expect(has(bytes, 'Fassung 3 · geändert 12:10')).toBe(true);
    expect(has(bytes, 'ENTFÄLLT: 1x')).toBe(true);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', 1, T2)),
    );
  });

  it('each copy marks against its own last print', async () => {
    const shop = await setup('Geaendert je Exemplar');
    const orderId = await placePrintedOrder(shop.restaurant, 'delivery', T0);
    // Station druckt Fassung 1; Fahrer/Kunde wird erst nach der Änderung abgeholt und zeigt Fassung 2.
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 3, T2);
    await queueChanged(shop, orderId, 'station', T3);
    await queueChanged(shop, orderId, 'fahrer_kunde', T3);

    const station = await printed(shop);
    const driver = await printed(shop);

    const tenantId = shop.restaurant.tenantId;
    expect(Array.from(station)).toEqual(
      Array.from(await changedReceiptBytes(tenantId, orderId, 'station', 1, T2)),
    );
    expect(Array.from(driver)).toEqual(
      Array.from(await changedReceiptBytes(tenantId, orderId, 'fahrer_kunde', 2, T2)),
    );
  });

  it('a copy that was never printed marks against the last print of the order', async () => {
    const shop = await setup('Geaendert Artwechsel');
    const orderId = await placePrintedOrder(shop.restaurant, 'delivery', T0);
    await printed(shop);
    await printed(shop);
    await amendOrderType(shop.restaurant, orderId, 'pickup', T1);
    await queueChanged(shop, orderId, 'single', T2);

    const bytes = await printed(shop);

    expect(has(bytes, 'GEÄNDERT')).toBe(true);
    expect(has(bytes, 'ENTFÄLLT')).toBe(false);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', 1, T1)),
    );
  });

  it('fetched again after a power cut, the changed bon still marks against the earlier print, not itself', async () => {
    const shop = await setup('Geaendert erneut abgeholt');
    const orderId = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    await printed(shop);
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await queueChanged(shop, orderId, 'single', T2);
    expect((await shop.printer.fetchJob()).statusCode).toBe(200);

    const again = await shop.printer.fetchJob();

    expect(again.statusCode).toBe(200);
    const handedOut = { at: T0.toISOString(), changed: null };
    expect(Array.from(again.rawPayload)).toEqual(
      Array.from(
        await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', 1, T1, handedOut),
      ),
    );
    expect(has(new Uint8Array(again.rawPayload), 'ENTFÄLLT: 1x')).toBe(true);
  });

  it('without any earlier print the bon carries the bar but no marks', async () => {
    const shop = await setup('Geaendert ohne Vorlage');
    // Quittiert, aber ohne Zustellung an das Druck-Modul: Es gibt keinen Erstdruck.
    const orderId = await placeOrder(
      shop.restaurant,
      orderInput(shop.restaurant, 'takeaway', { acknowledged: true }),
      T0,
    );
    await amendQuantity(shop.restaurant, orderId, 2, T1);
    await queueChanged(shop, orderId, 'single', T2);

    const bytes = await printed(shop);

    expect(has(bytes, 'GEÄNDERT')).toBe(true);
    expect(has(bytes, 'ENTFÄLLT')).toBe(false);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(shop.restaurant.tenantId, orderId, 'single', null, T1)),
    );
  });

  it('two restaurants: the changed bon of A never marks against a print of B', async () => {
    const a = await setup('Geaendert A');
    const b = await setup('Geaendert B');
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    await printed(a);
    await printed(b);
    await amendQuantity(b.restaurant, orderB, 2, T1);
    await amendQuantity(b.restaurant, orderB, 4, T2);
    await amendQuantity(a.restaurant, orderA, 3, T1);
    await queueChanged(a, orderA, 'single', T2);

    const bytes = await printed(a);

    expect(has(bytes, 'ENTFÄLLT: 1x')).toBe(true);
    expect(Array.from(bytes)).toEqual(
      Array.from(await changedReceiptBytes(a.restaurant.tenantId, orderA, 'single', 1, T1)),
    );
    expect(await b.printer.printNext()).toBeNull();
  });
});
