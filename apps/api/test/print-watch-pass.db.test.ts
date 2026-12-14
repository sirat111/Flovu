import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { findOverduePrintJobs, type OverduePrintJob } from '@fluvo/module-printing';
import type { PrintJobStatus, PrinterCondition } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORTED_JOBS_LIMIT, runPrintWatchPass } from '../src/print-watch-pass.js';
import {
  endOrder,
  orderInput,
  placeOrder,
  seedPrintJob,
  seedPrinter,
  seedPrintingRestaurant,
  setPrinterHealth,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';

// Was der Waechter-Takt des Drucks liest: offene Bons (`queued`/`fetched`), die seit zwei Minuten oder laenger auf
// ihren Drucker warten, je mit der vermutlichen Ursache aus dem Zustand dieses Druckers — stumm (eine Minute ohne
// Abfrage oder nie), Papier leer, Deckel offen, sonstiger Fehler, widerrufen, oder ohne erkennbare Ursache
// `job_waiting`. Je Restaurant in dessen Tenant-Transaktion; jede Zeile traegt ihr Restaurant, und A liest nie einen
// Bon von B. Der Durchlauf geht ueber alle Restaurants, die der Rundblick nennt. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const ORDERED = new Date('2026-10-06T09:40:00.000Z');

// Der Rundblick ohne Vorgabe oeffnet eine Transaktion je Restaurant der Datenbank, also auch fuer alle, die andere
// Testdateien im selben Lauf angelegt haben. Allein dauert das 0,2 Sekunden, im vollen Lauf der DB-Tests 3,5 (CI), neben
// weiteren Laeufen auf demselben Rechner 18,3. Diese Grenze laesst dafuer Raum und meldet einen Haenger weiterhin.
const FULL_SCAN_TIMEOUT_MS = 120_000;

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

describe('overdue print jobs', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function printerOf(
    restaurant: PrintingRestaurant,
    health: {
      readonly lastSeenAt?: Date | null;
      readonly condition?: PrinterCondition | null;
      readonly conditionReportedAt?: Date;
      readonly revoked?: boolean;
    } = {},
  ): Promise<string> {
    const deviceId = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      ...(health.revoked === true ? { revokedAt: ago(60_000) } : {}),
    });
    const condition = health.condition === undefined ? 'ok' : health.condition;
    await setPrinterHealth(migrator, restaurant.tenantId, deviceId, {
      lastSeenAt: health.lastSeenAt === undefined ? ago(5_000) : health.lastSeenAt,
      condition,
      conditionAt: condition === null ? null : ago(300_000),
      ...(health.conditionReportedAt === undefined
        ? {}
        : { conditionReportedAt: health.conditionReportedAt }),
    });
    return deviceId;
  }

  async function waitingOrder(
    restaurant: PrintingRestaurant,
    deviceId: string,
    waitedMs: number,
    status: PrintJobStatus = 'queued',
  ): Promise<{ readonly orderId: string; readonly jobId: string }> {
    const orderId = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), ORDERED);
    const jobId = await seedPrintJob(migrator, restaurant.tenantId, {
      orderId,
      deviceId,
      copyLabel: 'single',
      bonType: 'initial',
      status,
      createdAt: ago(waitedMs),
      ...(status === 'fetched' ? { fetchedAt: ago(waitedMs) } : {}),
      ...(status === 'printed' ? { confirmedAt: ago(waitedMs - 1_000) } : {}),
    });
    return { orderId, jobId };
  }

  function overdueOf(
    restaurant: PrintingRestaurant,
    limit = REPORTED_JOBS_LIMIT,
  ): Promise<readonly OverduePrintJob[]> {
    return withTenant(restaurant.tenantId, (tx) =>
      findOverduePrintJobs(tx, restaurant.tenantId, NOW, limit),
    );
  }

  describe('findOverduePrintJobs', () => {
    it('finds an open job from two minutes on, not before', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Waechter Grenze');
      const deviceId = await printerOf(restaurant);
      await waitingOrder(restaurant, deviceId, 119_999);
      const due = await waitingOrder(restaurant, deviceId, 120_000);
      const fetched = await waitingOrder(restaurant, deviceId, 300_000, 'fetched');

      const found = await overdueOf(restaurant);

      expect([...found].sort((x, y) => x.jobId.localeCompare(y.jobId))).toEqual(
        [
          { ...due, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
          { ...fetched, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
        ].sort((x, y) => x.jobId.localeCompare(y.jobId)),
      );
    });

    it.each(['printed', 'failed', 'withdrawn'] as const)(
      'does not find a %s job, however old',
      async (status) => {
        const restaurant = await seedPrintingRestaurant(migrator, `Waechter ${status}`);
        const deviceId = await printerOf(restaurant);
        await waitingOrder(restaurant, deviceId, 600_000, status);

        expect(await overdueOf(restaurant)).toEqual([]);
      },
    );

    it.each([
      ['silent for a minute', { lastSeenAt: ago(60_000) }, 'printer_silent'],
      ['never seen', { lastSeenAt: null, condition: null }, 'printer_silent'],
      ['out of paper', { condition: 'paper_out' }, 'paper_out'],
      ['with the cover open', { condition: 'cover_open' }, 'cover_open'],
      ['at fault', { condition: 'fault' }, 'printer_fault'],
      ['revoked', { revoked: true }, 'printer_revoked'],
      ['ok', {}, 'job_waiting'],
      ['without a readable condition', { condition: null }, 'job_waiting'],
    ] as const)('names the cause of a printer %s', async (_label, health, errorType) => {
      const restaurant = await seedPrintingRestaurant(migrator, `Waechter Ursache ${errorType}`);
      const deviceId = await printerOf(restaurant, health);
      const job = await waitingOrder(restaurant, deviceId, 150_000);

      expect(await overdueOf(restaurant)).toEqual([
        { ...job, tenantId: restaurant.tenantId, errorType },
      ]);
    });

    it.each(['cancelled', 'handed_over'] as const)(
      'does not find a job of an order that has ended (%s)',
      async (end) => {
        const restaurant = await seedPrintingRestaurant(migrator, `Waechter Ende ${end}`);
        const deviceId = await printerOf(restaurant);
        const queued = await waitingOrder(restaurant, deviceId, 300_000);
        const fetched = await waitingOrder(restaurant, deviceId, 250_000, 'fetched');
        const open = await waitingOrder(restaurant, deviceId, 200_000);
        await endOrder(restaurant, queued.orderId, end, ORDERED);
        await endOrder(restaurant, fetched.orderId, end, ORDERED);

        expect(await overdueOf(restaurant)).toEqual([
          { ...open, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
        ]);
      },
    );

    it('finds at most as many jobs as asked for, the longest waiting first', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Waechter Deckel');
      const deviceId = await printerOf(restaurant);
      const newest = await waitingOrder(restaurant, deviceId, 150_000);
      const oldest = await waitingOrder(restaurant, deviceId, 400_000);
      const middle = await waitingOrder(restaurant, deviceId, 300_000);

      const found = await overdueOf(restaurant, 2);

      expect(found.map((job) => job.jobId)).toEqual([oldest.jobId, middle.jobId]);
      expect(found.map((job) => job.jobId)).not.toContain(newest.jobId);
    });

    it('a fault the printer has not reported for a minute is no longer the cause', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Waechter Zustand abgelaufen');
      const stale = await printerOf(restaurant, {
        condition: 'paper_out',
        conditionReportedAt: ago(60_000),
      });
      const job = await waitingOrder(restaurant, stale, 150_000);

      expect(await overdueOf(restaurant)).toEqual([
        { ...job, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
      ]);
    });

    it('takes the cause from the printer of the job, not from another printer', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Waechter zwei Drucker');
      const kitchen = await printerOf(restaurant, { condition: 'paper_out' });
      const counter = await printerOf(restaurant);
      const atKitchen = await waitingOrder(restaurant, kitchen, 150_000);
      const atCounter = await waitingOrder(restaurant, counter, 150_000);

      const found = await overdueOf(restaurant);

      expect(found).toHaveLength(2);
      expect(found).toEqual(
        expect.arrayContaining([
          { ...atKitchen, tenantId: restaurant.tenantId, errorType: 'paper_out' },
          { ...atCounter, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
        ]),
      );
    });

    it('A finds only its own jobs, each carrying A', async () => {
      const a = await seedPrintingRestaurant(migrator, 'Waechter Zwei A');
      const b = await seedPrintingRestaurant(migrator, 'Waechter Zwei B');
      const jobA = await waitingOrder(a, await printerOf(a), 150_000);
      const jobB = await waitingOrder(b, await printerOf(b, { lastSeenAt: null }), 150_000);

      expect(await overdueOf(a)).toEqual([
        { ...jobA, tenantId: a.tenantId, errorType: 'job_waiting' },
      ]);
      expect(await overdueOf(b)).toEqual([
        { ...jobB, tenantId: b.tenantId, errorType: 'printer_silent' },
      ]);
    });
  });

  describe('runPrintWatchPass', () => {
    it('collects the overdue jobs of every listed restaurant, each with its restaurant', async () => {
      const a = await seedPrintingRestaurant(migrator, 'Durchlauf A');
      const b = await seedPrintingRestaurant(migrator, 'Durchlauf B');
      const quiet = await seedPrintingRestaurant(migrator, 'Durchlauf ruhig');
      const jobA = await waitingOrder(a, await printerOf(a, { condition: 'cover_open' }), 150_000);
      const jobB = await waitingOrder(b, await printerOf(b, { lastSeenAt: ago(90_000) }), 200_000);
      // Ein stummer Drucker ohne wartenden Bon ist kein Fall fuer den Waechter.
      await printerOf(quiet, { lastSeenAt: null, condition: null });

      const result = await runPrintWatchPass({
        now: () => NOW,
        listTenants: () => Promise.resolve([a.tenantId, b.tenantId, quiet.tenantId]),
      });

      expect(result.failedTenants).toEqual([]);
      expect(result.tenantCount).toBe(3);
      expect(result.overdue).toHaveLength(2);
      expect(result.overdue).toEqual(
        expect.arrayContaining([
          { ...jobA, tenantId: a.tenantId, errorType: 'cover_open' },
          { ...jobB, tenantId: b.tenantId, errorType: 'printer_silent' },
        ]),
      );
    });

    it('names how many restaurants it looked at, also none', async () => {
      expect(
        await runPrintWatchPass({ now: () => NOW, listTenants: () => Promise.resolve([]) }),
      ).toEqual({ overdue: [], failedTenants: [], tenantCount: 0 });
    });

    it('by default looks at every restaurant', { timeout: FULL_SCAN_TIMEOUT_MS }, async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Durchlauf alle');
      const job = await waitingOrder(restaurant, await printerOf(restaurant), 150_000);

      const result = await runPrintWatchPass({ now: () => NOW });

      expect(result.tenantCount).toBeGreaterThanOrEqual(1);
      expect(result.overdue).toEqual(
        expect.arrayContaining([
          { ...job, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
        ]),
      );
    });

    it('a failing restaurant keeps the error with its id, and the others are still read', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Durchlauf scheitert');
      const job = await waitingOrder(restaurant, await printerOf(restaurant), 150_000);
      // Keine UUID: Die Tenant-Transaktion dieses Eintrags scheitert, bevor sie etwas liest.
      const broken = 'kein-restaurant-erfunden';

      const result = await runPrintWatchPass({
        now: () => NOW,
        listTenants: () => Promise.resolve([broken, restaurant.tenantId]),
      });

      expect(result.failedTenants).toEqual([{ tenantId: broken, error: expect.any(Error) }]);
      expect(result.overdue).toEqual([
        { ...job, tenantId: restaurant.tenantId, errorType: 'job_waiting' },
      ]);
    });

    it('a failing listing of restaurants fails the pass', async () => {
      const failure = Object.assign(new Error('scan failed'), { code: '57P01' });

      await expect(
        runPrintWatchPass({ now: () => NOW, listTenants: () => Promise.reject(failure) }),
      ).rejects.toBe(failure);
    });
  });
});
