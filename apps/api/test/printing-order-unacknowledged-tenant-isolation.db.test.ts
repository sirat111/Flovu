import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { nextFetchKind } from './helpers/reprint-fixture.js';
import {
  afterOrder,
  DUE_MS,
  eventTypesOf,
  placeAiOrder,
  PRINT_TIMER,
  PRINTED_EVENT,
  PRINTER_ADDED,
  printRegistry,
  timerAndDispatch,
} from './helpers/unacknowledged-print-fixture.js';

// Zwei Restaurants in einem Durchlauf des Takts (Regel 6): Faelligkeit, Ereignis, Auftrag und Meldung bleiben bei dem
// Restaurant, dem die Bestellung gehoert. Der Drucker von B ist aelter als der von A: Eine Wahl ganz ohne Grenze, also
// auch ohne RLS, fiele auf ihn. Gelesen als `fluvo_app` unter RLS.

const DUE = afterOrder(DUE_MS);
const OLDER_PRINTER = new Date('2026-08-01T08:00:00.000Z');

describe('two restaurants in one pass of the print timer', () => {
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

  async function twoRestaurants(
    label: string,
  ): Promise<{ readonly a: PrintingRestaurant; readonly b: PrintingRestaurant }> {
    return {
      a: await seedPrintingRestaurant(migrator, `${label} A`),
      b: await seedPrintingRestaurant(migrator, `${label} B`),
    };
  }

  const printerOf = (restaurant: PrintingRestaurant, createdAt: Date): Promise<string> =>
    seedPrinter(migrator, restaurant.tenantId, { createdAt });

  const devicesOf = async (restaurant: PrintingRestaurant, orderId: string) =>
    (await printJobsOf(reader, restaurant.tenantId, orderId)).map((job) => job.device_id);

  it('A is due and B is not: only the printer of A gets jobs', async () => {
    const { a, b } = await twoRestaurants('Frist nur');
    const printerB = await printerOf(b, OLDER_PRINTER);
    const printerA = await printerOf(a, PRINTER_ADDED);
    const orderA = await placeAiOrder(a, 'delivery');
    const orderB = await placeAiOrder(b, 'delivery', afterOrder(1));
    const ids = [a.tenantId, b.tenantId];

    await timerAndDispatch(printRegistry(ids), ids, DUE);

    expect(await devicesOf(a, orderA)).toEqual([printerA, printerA]);
    expect(await printJobsOf(reader, b.tenantId)).toEqual([]);
    expect(await eventTypesOf(reader, b.tenantId, orderB)).toEqual(['order.created']);
    expect(await nextFetchKind(b.tenantId, printerB, DUE)).toBe('none');
    expect(await nextFetchKind(a.tenantId, printerA, DUE)).toBe('job');
  });

  it('both are due at once: each order prints on its own printer, invisible to the other', async () => {
    const { a, b } = await twoRestaurants('Frist beide');
    const printerB = await printerOf(b, OLDER_PRINTER);
    const printerA = await printerOf(a, PRINTER_ADDED);
    const orderA = await placeAiOrder(a, 'takeaway');
    const orderB = await placeAiOrder(b, 'takeaway');
    const ids = [a.tenantId, b.tenantId];

    await timerAndDispatch(printRegistry(ids), ids, DUE);

    expect(await devicesOf(a, orderA)).toEqual([printerA]);
    expect(await devicesOf(b, orderB)).toEqual([printerB]);
    expect(await devicesOf(a, orderB)).toEqual([]);
    expect(await devicesOf(b, orderA)).toEqual([]);
    for (const [restaurant, orderId] of [
      [a, orderA],
      [b, orderB],
    ] as const) {
      expect(await eventTypesOf(reader, restaurant.tenantId, orderId)).toEqual([
        'order.created',
        PRINTED_EVENT,
      ]);
    }
  });

  it('A has no printer and B has one: A is reported, B prints, and nothing of A goes to B', async () => {
    const { a, b } = await twoRestaurants('Frist ohne');
    const printerB = await printerOf(b, OLDER_PRINTER);
    const orderA = await placeAiOrder(a, 'takeaway');
    const orderB = await placeAiOrder(b, 'takeaway');
    const ids = [a.tenantId, b.tenantId];

    const summary = await timerAndDispatch(printRegistry(ids), ids, DUE);

    expect(summary.notices).toEqual([
      { moduleKey: 'printing', timer: PRINT_TIMER, tenantId: a.tenantId, code: 'no_printer' },
    ]);
    expect(await eventTypesOf(reader, a.tenantId, orderA)).toEqual(['order.created']);
    expect(await printJobsOf(reader, a.tenantId)).toEqual([]);
    expect(await devicesOf(b, orderB)).toEqual([printerB]);
    expect(await printJobsOf(reader, b.tenantId)).toHaveLength(1);
  });

  it('neither has a printer: each is reported and each counts its own expired order, once', async () => {
    const { a, b } = await twoRestaurants('Frist keiner');
    const now = afterOrder(2 * 3_600_000);
    const recent = new Date(now.getTime() - DUE_MS);
    for (const restaurant of [a, b]) {
      await placeAiOrder(restaurant, 'takeaway');
      await placeAiOrder(restaurant, 'takeaway', recent);
    }
    const ids = [a.tenantId, b.tenantId];
    const registry = printRegistry(ids);

    const first = await timerAndDispatch(registry, ids, now);
    const second = await timerAndDispatch(registry, ids, now);

    expect(first.notices.map((notice) => [notice.tenantId, notice.code])).toEqual(
      ids.map((id) => [id, 'no_printer']),
    );
    expect((first.logs ?? []).map((log) => [log.tenantId, log.code, log.count])).toEqual(
      ids.map((id) => [id, 'unacknowledged_print_expired', 1]),
    );
    expect(second.notices).toEqual([]);
    expect(second.logs ?? []).toEqual([]);
  });
});
