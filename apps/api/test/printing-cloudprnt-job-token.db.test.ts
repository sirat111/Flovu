import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  endOrder,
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
  testPrinter,
  type TestPrinter,
  type TestPrinterOptions,
} from './helpers/test-printer.js';

// Auftragskennung (`jobToken`, Star CloudPRNT): Die Abfrage nennt den Auftrag, den sie anbietet, und der Drucker gibt die
// Kennung beim Abholen und Bestätigen zurück. Eine verspätete oder wiederholte Bestätigung hakt so nie den Bon einer
// anderen Bestellung ab. Ob jedes Gerät die Kennung zurückgibt, ist nicht sicher: Fehlt sie oder ist sie nicht zu lesen,
// gilt, was ohne sie galt — der nächste Auftrag beim Abholen, der älteste abgeholte beim Bestätigen. Eine Kennung ist
// kein Ausweis: Sie wirkt nur für Aufträge des ausgewiesenen Druckers. Gelesen wird als `fluvo_app` unter RLS; jeder
// Test hat sein eigenes Restaurant. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const PAPER_OUT = '410%20Out%20of%20paper';
const PRINTER_ERROR = '510%20Printer%20error';

interface Shop {
  readonly restaurant: PrintingRestaurant;
  readonly credentials: PrinterCredentials;
  readonly app: FastifyInstance;
  readonly printer: TestPrinter;
  readonly lines: string[];
}

describe('CloudPRNT job token', () => {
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

  async function setup(
    label: string,
    options: TestPrinterOptions = { returnsJobToken: true },
  ): Promise<Shop> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const lines: string[] = [];
    const app = buildApp({
      deps: movableClock(T1).deps,
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    apps.push(app);
    return { restaurant, credentials, app, printer: testPrinter(app, credentials, options), lines };
  }

  async function jobIdOf(shop: Shop, orderId: string): Promise<string> {
    const states = await printJobStates(reader, shop.restaurant.tenantId);
    const [job] = states.filter((state) => state.order_id === orderId);
    if (job === undefined) throw new Error('test: no print job');
    return job.id;
  }

  async function statusOf(shop: Shop, orderId: string): Promise<string | undefined> {
    const states = await printJobStates(reader, shop.restaurant.tenantId);
    return states.find((state) => state.order_id === orderId)?.status;
  }

  // Zwei Bestellungen, deren Bons nacheinander warten.
  async function twoOrders(shop: Shop): Promise<readonly [string, string]> {
    const first = await placePrintedOrder(shop.restaurant, 'takeaway', T0);
    const second = await placePrintedOrder(shop.restaurant, 'pickup', T1);
    return [first, second];
  }

  function warnings(shop: Shop, event: string): Record<string, unknown>[] {
    return shop.lines
      .map((line): unknown => JSON.parse(line))
      .filter((line): line is object => typeof line === 'object' && line !== null)
      .map((line): Record<string, unknown> => ({ ...line }))
      .filter((line) => line['event'] === event);
  }

  describe('poll', () => {
    it('names the job it offers, and no token when nothing is waiting', async () => {
      const shop = await setup('Kennung Abfrage');
      expect((await shop.printer.poll()).json()).toEqual({
        jobReady: false,
        mediaTypes: [STAR_MEDIA_TYPE],
      });
      const [first] = await twoOrders(shop);

      expect((await shop.printer.poll()).json()).toEqual({
        jobReady: true,
        mediaTypes: [STAR_MEDIA_TYPE],
        jobToken: await jobIdOf(shop, first),
      });
    });

    it('names a fetched, unconfirmed job before a waiting one', async () => {
      const shop = await setup('Kennung abgeholt');
      const [first, second] = await twoOrders(shop);
      const secondJob = await jobIdOf(shop, second);
      expect((await shop.printer.fetchJob(STAR_MEDIA_TYPE, secondJob)).statusCode).toBe(200);

      expect((await shop.printer.poll()).json()).toMatchObject({ jobToken: secondJob });
      expect(await statusOf(shop, first)).toBe('queued');
    });

    it('skips a job of an ended order and names the next one', async () => {
      const shop = await setup('Kennung beendet');
      const [first, second] = await twoOrders(shop);
      await endOrder(shop.restaurant, first, 'handed_over', T1);

      expect((await shop.printer.poll()).json()).toMatchObject({
        jobReady: true,
        jobToken: await jobIdOf(shop, second),
      });
    });
  });

  describe('a printer that returns the token', () => {
    it('prints and confirms one bon after the other', async () => {
      const shop = await setup('Kennung Alltag');
      const [first, second] = await twoOrders(shop);

      const bons = [await shop.printer.printNext(), await shop.printer.printNext()];

      expect(bons.map((bon) => Array.from(bon ?? []))).toEqual([
        Array.from(await currentReceiptBytes(shop.restaurant.tenantId, first, 'single')),
        Array.from(await currentReceiptBytes(shop.restaurant.tenantId, second, 'single')),
      ]);
      expect(await shop.printer.printNext()).toBeNull();
      expect([await statusOf(shop, first), await statusOf(shop, second)]).toEqual([
        'printed',
        'printed',
      ]);
    });

    it.each([
      ['a success', OK_CODE],
      ['paper out', PAPER_OUT],
      ['an error', PRINTER_ERROR],
    ])('%s arriving late for one bon leaves the next one open', async (_label, code) => {
      const shop = await setup('Kennung verspaetet');
      const [first, second] = await twoOrders(shop);
      const firstJob = await jobIdOf(shop, first);
      await shop.printer.printNext();
      await shop.printer.poll();
      expect((await shop.printer.fetchJob()).statusCode).toBe(200);

      expect((await shop.printer.confirm(code, firstJob)).statusCode).toBe(200);

      expect(await statusOf(shop, first)).toBe('printed');
      expect(await statusOf(shop, second)).toBe('fetched');
      const [warning] = warnings(shop, 'cloudprnt.confirm_without_job');
      expect(warning).toMatchObject({
        job_id: firstJob,
        tenant_id: shop.restaurant.tenantId,
        device_id: shop.credentials.deviceId,
      });
    });

    it('confirms the job it names even when another one was fetched earlier', async () => {
      const shop = await setup('Kennung juengerer');
      const [first, second] = await twoOrders(shop);
      const secondJob = await jobIdOf(shop, second);
      expect((await shop.printer.fetchJob(STAR_MEDIA_TYPE, null)).statusCode).toBe(200);
      expect((await shop.printer.fetchJob(STAR_MEDIA_TYPE, secondJob)).statusCode).toBe(200);

      await shop.printer.confirm(OK_CODE, secondJob);

      expect([await statusOf(shop, first), await statusOf(shop, second)]).toEqual([
        'fetched',
        'printed',
      ]);
    });

    it('a token of a waiting job confirms nothing', async () => {
      const shop = await setup('Kennung wartet');
      const [first] = await twoOrders(shop);

      await shop.printer.confirm(OK_CODE, await jobIdOf(shop, first));

      expect(await statusOf(shop, first)).toBe('queued');
    });

    it('a token of a printed job fetches nothing, not even the next bon', async () => {
      const shop = await setup('Kennung gedruckt');
      const [first, second] = await twoOrders(shop);
      await shop.printer.printNext();

      const again = await shop.printer.fetchJob(STAR_MEDIA_TYPE, await jobIdOf(shop, first));

      expect(again.statusCode).toBe(404);
      expect(await statusOf(shop, first)).toBe('printed');
      expect(await statusOf(shop, second)).toBe('queued');
    });

    it('an order that ended after the poll: its job is withdrawn, the next one is not handed out under its token', async () => {
      const shop = await setup('Kennung Ende dazwischen');
      const [first, second] = await twoOrders(shop);
      await shop.printer.poll();
      await endOrder(shop.restaurant, first, 'handed_over', T1);

      expect((await shop.printer.fetchJob()).statusCode).toBe(404);

      expect(await statusOf(shop, first)).toBe('withdrawn');
      expect(await statusOf(shop, second)).toBe('queued');
      expect(await shop.printer.printNext()).not.toBeNull();
      expect(await statusOf(shop, second)).toBe('printed');
    });
  });

  describe('a printer that returns no readable token', () => {
    it('prints and confirms as if there were none', async () => {
      const shop = await setup('Ohne Kennung', {});
      const [first, second] = await twoOrders(shop);

      expect(await shop.printer.printNext()).not.toBeNull();
      expect(await shop.printer.printNext()).not.toBeNull();

      expect([await statusOf(shop, first), await statusOf(shop, second)]).toEqual([
        'printed',
        'printed',
      ]);
    });

    it.each([
      ['no uuid', 'erfundene-kennung-0815'],
      ['empty', ''],
      ['cut off', '7e57e57e-0000-4000-8000'],
    ])(
      'a token that is %s counts as none, with one warning that does not quote it',
      async (_label, token) => {
        const shop = await setup('Kennung unlesbar', { extraQuery: { token } });
        const [first, second] = await twoOrders(shop);

        expect(await shop.printer.printNext()).not.toBeNull();
        expect(await shop.printer.printNext()).not.toBeNull();

        expect([await statusOf(shop, first), await statusOf(shop, second)]).toEqual([
          'printed',
          'printed',
        ]);
        expect(warnings(shop, 'cloudprnt.job_token_unreadable')).toEqual([
          expect.objectContaining({
            level: 40,
            tenant_id: shop.restaurant.tenantId,
            device_id: shop.credentials.deviceId,
          }),
        ]);
        if (token !== '') expect(shop.lines.join('')).not.toContain(token);
      },
    );
  });

  describe('a token is no credential', () => {
    it('two restaurants: a token of B fetches and confirms nothing for the printer of A', async () => {
      const a = await setup('Kennung Mandant A');
      const b = await setup('Kennung Mandant B');
      const waitingB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
      const fetchedB = await placePrintedOrder(b.restaurant, 'pickup', T1);
      const fetchedJobB = await jobIdOf(b, fetchedB);
      expect((await b.printer.fetchJob(STAR_MEDIA_TYPE, fetchedJobB)).statusCode).toBe(200);
      const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
      const before = await printJobStates(reader, b.restaurant.tenantId);

      for (const token of [await jobIdOf(b, waitingB), fetchedJobB, randomUUID()]) {
        const fetched = await a.printer.fetchJob(STAR_MEDIA_TYPE, token);
        // Fremde und erfundene Kennung sehen gleich aus.
        expect(fetched.statusCode).toBe(404);
        expect(fetched.json()).toEqual({ error: 'not_found' });
        for (const code of [OK_CODE, PAPER_OUT, PRINTER_ERROR]) {
          expect((await a.printer.confirm(code, token)).statusCode).toBe(200);
        }
      }

      expect(await printJobStates(reader, b.restaurant.tenantId)).toEqual(before);
      expect(await statusOf(a, orderA)).toBe('queued');
    });

    it('two printers of one restaurant: a token of the first does nothing for the second', async () => {
      const shop = await setup('Kennung zwei Drucker');
      const second = testPrinter(
        shop.app,
        await seedPrinterWithKey(migrator, shop.restaurant.tenantId, { createdAt: T0 }),
      );
      const [first] = await twoOrders(shop);
      const firstJob = await jobIdOf(shop, first);
      expect((await shop.printer.fetchJob(STAR_MEDIA_TYPE, firstJob)).statusCode).toBe(200);

      expect((await second.fetchJob(STAR_MEDIA_TYPE, firstJob)).statusCode).toBe(404);
      expect((await second.confirm(OK_CODE, firstJob)).statusCode).toBe(200);

      expect(await statusOf(shop, first)).toBe('fetched');
    });
  });
});
