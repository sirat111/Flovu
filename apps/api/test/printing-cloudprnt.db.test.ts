import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  encodeStarPrnt,
  starCloudPrnt,
  toCp1252,
  type PrintConfirmation,
  type PrintProvider,
} from '@fluvo/module-printing';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  currentReceiptBytes,
  orderInput,
  placeOrder,
  placePrintedOrder,
  printJobStates,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  setRestaurantContact,
  type PrinterCredentials,
  type PrintingRestaurant,
  type PrintJobState,
} from './helpers/printing-fixture.js';
import {
  CLOUDPRNT_URL,
  OK_CODE,
  STAR_MEDIA_TYPE,
  basicAuthorization,
  containsBytes,
  testPrinter,
  type TestPrinter,
} from './helpers/test-printer.js';

// Ein Star-Drucker holt seine Bons per CloudPRNT (ADR 0056 Punkt 6, ADR 0058): Abfrage (POST), Abholen (GET),
// Bestaetigen (DELETE) auf demselben Pfad, Ausweis per HTTP Basic. Der Bon entsteht erst beim Abholen aus dem
// heutigen Stand von Bestellung und Restaurant; gedruckt zaehlt erst nach der Bestaetigung mit 2xx. Ein 4xx ist ein
// Geraetezustand (Papier leer, Deckel offen) — der Auftrag wird wieder angeboten; 5xx und Unlesbares gelten als
// fehlgeschlagen. Ein nicht druckbarer Auftrag blockiert die Warteschlange nicht.
//
// Druckauftraege entstehen ueber den echten Weg (`createOrder` + Zustellung an das Druck-Modul); nur Zustaende, die
// so nicht herstellbar sind, werden als Eigentuemer gesetzt. Gelesen wird als `fluvo_app` unter RLS. Jeder Test hat
// sein eigenes Restaurant.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const LONG_AGO = new Date('2026-01-01T08:00:00.000Z');
const MINUTE_MS = 60_000;

describe('CloudPRNT: a printer polls, fetches and confirms the print jobs of its restaurant', () => {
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

  interface Setup {
    readonly restaurant: PrintingRestaurant;
    readonly credentials: PrinterCredentials;
    readonly clock: MovableClock;
    readonly printer: TestPrinter;
  }

  async function setup(label: string, provider?: PrintProvider): Promise<Setup> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const clock = movableClock(T0);
    const app = buildApp({
      deps: clock.deps,
      ...(provider === undefined ? {} : { printProvider: provider }),
    });
    apps.push(app);
    return { restaurant, credentials, clock, printer: testPrinter(app, credentials) };
  }

  async function jobsOf(restaurant: PrintingRestaurant): Promise<readonly PrintJobState[]> {
    return printJobStates(reader, restaurant.tenantId);
  }

  async function onlyJob(restaurant: PrintingRestaurant): Promise<PrintJobState> {
    const jobs = await jobsOf(restaurant);
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    if (job === undefined) throw new Error('no print job');
    return job;
  }

  function bytesOf(res: { readonly rawPayload: Buffer }): number[] {
    return Array.from(res.rawPayload);
  }

  describe('poll (POST)', () => {
    it('answers jobReady false and the StarPRNT media type when nothing is waiting', async () => {
      const { printer } = await setup('Abfrage leer');

      const res = await printer.poll();

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ jobReady: false, mediaTypes: [STAR_MEDIA_TYPE] });
    });

    it('answers jobReady true for a queued job, without a job token', async () => {
      const { restaurant, printer } = await setup('Abfrage wartend');
      await placePrintedOrder(restaurant, 'takeaway', T0);

      const res = await printer.poll();

      expect(res.statusCode).toBe(200);
      // Genau diese Felder: ein `jobToken` kaeme vom Drucker in der URL zurueck.
      expect(res.json()).toEqual({ jobReady: true, mediaTypes: [STAR_MEDIA_TYPE] });
    });

    it('keeps answering jobReady true while a fetched job is not confirmed', async () => {
      const { restaurant, printer } = await setup('Abfrage abgeholt');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      expect((await printer.fetchJob()).statusCode).toBe(200);

      expect((await printer.poll()).json()).toEqual({
        jobReady: true,
        mediaTypes: [STAR_MEDIA_TYPE],
      });
    });

    it('answers jobReady false once the only job is printed', async () => {
      const { restaurant, printer } = await setup('Abfrage gedruckt');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      expect(await printer.printNext()).not.toBeNull();

      expect((await printer.poll()).json()).toEqual({
        jobReady: false,
        mediaTypes: [STAR_MEDIA_TYPE],
      });
    });

    it('accepts a status without statusCode and ignores unknown fields', async () => {
      const { restaurant, printer } = await setup('Abfrage ohne Code');
      await placePrintedOrder(restaurant, 'takeaway', T0);

      const res = await printer.poll(null);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ jobReady: true, mediaTypes: [STAR_MEDIA_TYPE] });
    });

    // Der Status des Druckers wird hier nicht ausgewertet: Ein unerwarteter Wert darf den Drucker nie in eine
    // 400-Schleife schicken, in der er still nicht mehr druckt.
    it.each([
      ['a very long statusCode', JSON.stringify({ statusCode: 'x'.repeat(2_000) })],
      ['a statusCode that is a number', JSON.stringify({ statusCode: 200 })],
      ['a statusCode that is an object', JSON.stringify({ statusCode: { code: '200' } })],
      ['an array', '[1, 2, 3]'],
      ['a string', '"23 86 00"'],
    ])('answers normally to valid JSON of any shape: %s', async (_label, payload) => {
      const { restaurant, credentials, clock } = await setup('Abfrage beliebig');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      const app = buildApp({ deps: clock.deps });
      apps.push(app);

      const res = await app.inject({
        method: 'POST',
        url: CLOUDPRNT_URL,
        headers: {
          authorization: basicAuthorization(credentials.deviceId, credentials.token),
          'content-type': 'application/json',
        },
        payload,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ jobReady: true, mediaTypes: [STAR_MEDIA_TYPE] });
    });

    it('refuses a body of more than a few kilobytes and changes nothing', async () => {
      const { restaurant, credentials, clock } = await setup('Abfrage zu gross');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      const app = buildApp({ deps: clock.deps });
      apps.push(app);

      const res = await app.inject({
        method: 'POST',
        url: CLOUDPRNT_URL,
        headers: {
          authorization: basicAuthorization(credentials.deviceId, credentials.token),
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ statusCode: 'x'.repeat(16_000) }),
      });

      expect(res.statusCode).toBe(413);
      expect((await onlyJob(restaurant)).status).toBe('queued');
    });

    it('answers as usual to a body that is not JSON and leaves the job as it was', async () => {
      const { restaurant, credentials, clock } = await setup('Abfrage kaputt');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      const app = buildApp({ deps: clock.deps });
      apps.push(app);

      const res = await app.inject({
        method: 'POST',
        url: CLOUDPRNT_URL,
        headers: {
          authorization: basicAuthorization(credentials.deviceId, credentials.token),
          'content-type': 'application/json',
        },
        payload: '{"status": "23 86',
      });

      // Kaputtes JSON heisst „Zustand unbekannt“: keine 400-Schleife am Drucker.
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ jobReady: true, mediaTypes: [STAR_MEDIA_TYPE] });
      expect((await onlyJob(restaurant)).status).toBe('queued');
    });
  });

  describe('fetch (GET)', () => {
    it('hands out the queued job as StarPRNT bytes and marks it fetched, not printed', async () => {
      const { restaurant, printer, clock } = await setup('Abholen');
      const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
      clock.advance(MINUTE_MS);

      const res = await printer.fetchJob();

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(STAR_MEDIA_TYPE);
      // Der Bon traegt Kundendaten: kein Zwischenspeicher darf ihn halten.
      expect(res.headers['cache-control']).toBe('no-store');
      expect(bytesOf(res)).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'single')),
      );
      expect(await onlyJob(restaurant)).toMatchObject({
        order_id: orderId,
        status: 'fetched',
        fetched_at: new Date(T0.getTime() + MINUTE_MS).toISOString(),
        confirmed_at: null,
      });
    });

    it('accepts a fetch without a type', async () => {
      const { restaurant, printer } = await setup('Abholen ohne Typ');
      await placePrintedOrder(restaurant, 'takeaway', T0);

      const res = await printer.fetchJob(null);

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(STAR_MEDIA_TYPE);
      expect((await onlyJob(restaurant)).status).toBe('fetched');
    });

    it('a HEAD request hands out nothing and leaves the job untouched', async () => {
      const { restaurant, credentials, clock } = await setup('Abholen HEAD');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      const app = buildApp({ deps: clock.deps });
      apps.push(app);

      const res = await app.inject({
        method: 'HEAD',
        url: `${CLOUDPRNT_URL}?type=${encodeURIComponent(STAR_MEDIA_TYPE)}`,
        headers: { authorization: basicAuthorization(credentials.deviceId, credentials.token) },
      });

      expect(res.statusCode).toBe(404);
      expect(await onlyJob(restaurant)).toMatchObject({ status: 'queued', fetched_at: null });
    });

    it('answers 404 not_found when nothing is waiting', async () => {
      const { printer } = await setup('Abholen leer');

      const res = await printer.fetchJob();

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    });

    it('answers 415 to another media type and leaves the job untouched', async () => {
      const { restaurant, printer } = await setup('Abholen falscher Typ');
      await placePrintedOrder(restaurant, 'takeaway', T0);

      const res = await printer.fetchJob('text/plain');

      expect(res.statusCode).toBe(415);
      expect(await onlyJob(restaurant)).toMatchObject({
        status: 'queued',
        fetched_at: null,
        confirmed_at: null,
      });
    });

    it('hands out the same receipt again when a fetched job is fetched again (after a power cut)', async () => {
      const { restaurant, printer, clock } = await setup('Abholen erneut');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      const first = await printer.fetchJob();
      clock.advance(MINUTE_MS);

      const second = await printer.fetchJob();

      expect(second.statusCode).toBe(200);
      expect(bytesOf(second)).toEqual(bytesOf(first));
      expect(await onlyJob(restaurant)).toMatchObject({ status: 'fetched', confirmed_at: null });
    });

    it('hands out the oldest queued job first', async () => {
      const { restaurant, printer } = await setup('Abholen Reihenfolge');
      const older = await placePrintedOrder(restaurant, 'takeaway', T0);
      const newer = await placePrintedOrder(restaurant, 'pickup', T0);

      const first = await printer.printNext();
      const second = await printer.printNext();

      expect(first).not.toBeNull();
      expect(Array.from(first ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, older, 'single')),
      );
      expect(Array.from(second ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, newer, 'single')),
      );
      expect(await printer.printNext()).toBeNull();
    });

    it('hands out the station copy of a delivery before the driver/customer copy', async () => {
      const { restaurant, printer } = await setup('Abholen Lieferung');
      const orderId = await placePrintedOrder(restaurant, 'delivery', T0);

      const first = await printer.printNext();
      const second = await printer.printNext();

      expect(Array.from(first ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'station')),
      );
      expect(Array.from(second ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'fahrer_kunde')),
      );
      expect((await jobsOf(restaurant)).map((job) => job.status)).toEqual(['printed', 'printed']);
    });

    it('hands out a fetched, unconfirmed job before an older queued one', async () => {
      const { restaurant, credentials, printer } = await setup('Abholen zuerst abgeholt');
      // Zwei Bestellungen ohne Quittierung: das Druck-Modul legt fuer sie nichts an, die Auftraege setzt der Test.
      const queuedOrder = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
      const fetchedOrder = await placeOrder(restaurant, orderInput(restaurant, 'pickup'), T0);
      await seedPrintJob(migrator, restaurant.tenantId, {
        orderId: queuedOrder,
        deviceId: credentials.deviceId,
        copyLabel: 'single',
        bonType: 'initial',
        status: 'queued',
        createdAt: LONG_AGO,
      });
      await seedPrintJob(migrator, restaurant.tenantId, {
        orderId: fetchedOrder,
        deviceId: credentials.deviceId,
        copyLabel: 'single',
        bonType: 'initial',
        status: 'fetched',
        createdAt: PRINTER_ADDED,
        fetchedAt: PRINTER_ADDED,
      });

      const res = await printer.fetchJob();

      expect(res.statusCode).toBe(200);
      expect(bytesOf(res)).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, fetchedOrder, 'single')),
      );
      const jobs = await jobsOf(restaurant);
      expect(jobs.find((job) => job.order_id === queuedOrder)?.status).toBe('queued');
    });

    // Nachdruck (FA-06 4d): derselbe Bon aus dem heutigen Stand, im Kopf als „NACHDRUCK“ gekennzeichnet.
    it('hands out a reprint job as a receipt marked "NACHDRUCK" and marks it fetched', async () => {
      const { restaurant, credentials, printer } = await setup('Abholen Nachdruck');
      // Ohne Quittierung legt das Druck-Modul nichts an; der Nachdruck ist der einzige Auftrag.
      const orderId = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
      await seedPrintJob(migrator, restaurant.tenantId, {
        orderId,
        deviceId: credentials.deviceId,
        copyLabel: 'single',
        bonType: 'reprint',
        status: 'queued',
        createdAt: LONG_AGO,
      });

      const res = await printer.fetchJob();

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(STAR_MEDIA_TYPE);
      const printed = new Uint8Array(res.rawPayload);
      expect(containsBytes(printed, toCp1252('NACHDRUCK'))).toBe(true);
      // Ohne bestaetigten Erstdruck nennt der Bon nur die Zeit des Nachdruck-Auftrags.
      const reprint = { reprinted_at: LONG_AGO.toISOString(), first_printed_at: null };
      expect(Array.from(printed)).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'single', reprint)),
      );
      expect(await onlyJob(restaurant)).toMatchObject({
        order_id: orderId,
        status: 'fetched',
        confirmed_at: null,
      });
    });
  });

  describe('rendering when fetched', () => {
    it('renders the receipt from the state at fetch time, not when the job was queued', async () => {
      const { restaurant, printer } = await setup('Rendern beim Abholen');
      const before = 'Tel. 030 23125 101';
      const after = 'Tel. 030 23125 202';
      await setRestaurantContact(restaurant.tenantId, '030 23125 101');
      const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
      // Der Auftrag liegt; danach aendert der Inhaber das Telefon im Bon-Fuss.
      await setRestaurantContact(restaurant.tenantId, '030 23125 202');

      const res = await printer.fetchJob();

      expect(res.statusCode).toBe(200);
      const printed = new Uint8Array(res.rawPayload);
      expect(containsBytes(printed, toCp1252(after))).toBe(true);
      expect(containsBytes(printed, toCp1252(before))).toBe(false);
      expect(Array.from(printed)).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'single')),
      );
    });
  });

  describe('confirm (DELETE)', () => {
    it.each([OK_CODE, '211%20OK%20Paper%20Low'])(
      'marks the fetched job printed on %s, with the confirmation time',
      async (code) => {
        const { restaurant, printer, clock } = await setup('Bestaetigen gedruckt');
        await placePrintedOrder(restaurant, 'takeaway', T0);
        await printer.fetchJob();
        clock.advance(2 * MINUTE_MS);

        const res = await printer.confirm(code);

        expect(res.statusCode).toBe(200);
        expect(await onlyJob(restaurant)).toMatchObject({
          status: 'printed',
          fetched_at: T0.toISOString(),
          confirmed_at: new Date(T0.getTime() + 2 * MINUTE_MS).toISOString(),
        });
      },
    );

    it.each(['410%20Out%20of%20paper', '420%20Cover%20Open'])(
      'puts the job back in the queue on device state %s, and offers it again',
      async (code) => {
        const { restaurant, printer } = await setup('Geraetezustand');
        const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
        await printer.fetchJob();

        const res = await printer.confirm(code);

        expect(res.statusCode).toBe(200);
        expect(await onlyJob(restaurant)).toMatchObject({ status: 'queued', confirmed_at: null });
        expect((await printer.poll()).json()).toEqual({
          jobReady: true,
          mediaTypes: [STAR_MEDIA_TYPE],
        });
        const again = await printer.printNext();
        expect(Array.from(again ?? [])).toEqual(
          Array.from(await currentReceiptBytes(restaurant.tenantId, orderId, 'single')),
        );
        expect((await onlyJob(restaurant)).status).toBe('printed');
      },
    );

    it.each([
      ['a printer error 510', '510%20Printer%20error'],
      ['a bare 520', '520'],
      ['a missing code', null],
      ['an unreadable code', 'abc'],
    ])('marks the fetched job failed on %s', async (_label, code) => {
      const { restaurant, printer } = await setup('Fehlgeschlagen');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      await printer.fetchJob();

      const res = await printer.confirm(code);

      expect(res.statusCode).toBe(200);
      expect((await onlyJob(restaurant)).status).toBe('failed');
      expect((await printer.poll()).json()).toEqual({
        jobReady: false,
        mediaTypes: [STAR_MEDIA_TYPE],
      });
    });

    it('reads an overlong code by its leading number instead of refusing it', async () => {
      const { restaurant, printer } = await setup('Bestaetigen lang');
      await placePrintedOrder(restaurant, 'takeaway', T0);
      await printer.fetchJob();

      const res = await printer.confirm(`200%20OK%20${'x'.repeat(500)}`);

      expect(res.statusCode).toBe(200);
      expect((await onlyJob(restaurant)).status).toBe('printed');
    });

    it('does not mark a queued job printed when nothing was fetched', async () => {
      const { restaurant, printer } = await setup('Bestaetigen ohne Abholen');
      await placePrintedOrder(restaurant, 'takeaway', T0);

      const res = await printer.confirm(OK_CODE);

      expect(res.statusCode).toBe(200);
      expect(await onlyJob(restaurant)).toMatchObject({
        status: 'queued',
        fetched_at: null,
        confirmed_at: null,
      });
    });

    it.each(['410%20Out%20of%20paper', '510%20Printer%20error'])(
      'changes nothing on %s when nothing was fetched',
      async (code) => {
        const { restaurant, printer } = await setup('Ohne Abholen');
        await placePrintedOrder(restaurant, 'takeaway', T0);

        expect((await printer.confirm(code)).statusCode).toBe(200);

        expect(await onlyJob(restaurant)).toMatchObject({ status: 'queued', fetched_at: null });
      },
    );

    it('answers 200 to a confirmation when the printer has no job at all', async () => {
      const { printer } = await setup('Bestaetigen leer');

      expect((await printer.confirm(OK_CODE)).statusCode).toBe(200);
    });

    it('a repeated confirmation after success changes nothing, not even the next queued job', async () => {
      const { restaurant, printer, clock } = await setup('Bestaetigen doppelt');
      const first = await placePrintedOrder(restaurant, 'takeaway', T0);
      const second = await placePrintedOrder(restaurant, 'pickup', T0);
      await printer.fetchJob();
      clock.advance(MINUTE_MS);
      await printer.confirm(OK_CODE);
      const afterFirst = await jobsOf(restaurant);
      clock.advance(MINUTE_MS);

      const repeated = await printer.confirm(OK_CODE);

      expect(repeated.statusCode).toBe(200);
      expect(await jobsOf(restaurant)).toEqual(afterFirst);
      const jobs = await jobsOf(restaurant);
      expect(jobs.find((job) => job.order_id === first)).toMatchObject({
        status: 'printed',
        confirmed_at: new Date(T0.getTime() + MINUTE_MS).toISOString(),
      });
      expect(jobs.find((job) => job.order_id === second)).toMatchObject({
        status: 'queued',
        fetched_at: null,
      });
    });
  });

  describe('a job that cannot be printed', () => {
    // Der geaenderte Bon hat noch kein Layout (FA-06 4e).
    it.each(['changed'] as const)(
      'a %s job fails on fetch with 404, and the next job is fetchable right after',
      async (bonType) => {
        const { restaurant, credentials, printer } = await setup('Nicht druckbar');
        const broken = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
        await seedPrintJob(migrator, restaurant.tenantId, {
          orderId: broken,
          deviceId: credentials.deviceId,
          copyLabel: 'single',
          bonType,
          status: 'queued',
          createdAt: LONG_AGO,
        });
        const next = await placePrintedOrder(restaurant, 'pickup', T0);

        const failed = await printer.fetchJob();

        expect(failed.statusCode).toBe(404);
        expect(failed.json()).toEqual({ error: 'not_found' });
        const jobs = await jobsOf(restaurant);
        expect(jobs.find((job) => job.order_id === broken)?.status).toBe('failed');
        expect(jobs.find((job) => job.order_id === next)?.status).toBe('queued');

        expect((await printer.poll()).json()).toEqual({
          jobReady: true,
          mediaTypes: [STAR_MEDIA_TYPE],
        });
        const printed = await printer.printNext();
        expect(Array.from(printed ?? [])).toEqual(
          Array.from(await currentReceiptBytes(restaurant.tenantId, next, 'single')),
        );
      },
    );

    it('a job whose rendering throws fails on fetch with 404, and the next job is fetchable', async () => {
      // Ein Adapter, dessen Kodierung beim ersten Bon wirft und danach wie der Star-Adapter arbeitet.
      let calls = 0;
      const flaky: PrintProvider = {
        ...starCloudPrnt,
        encode(lines) {
          calls += 1;
          if (calls === 1) throw new Error('encode failed on purpose');
          return encodeStarPrnt(lines);
        },
      };
      const { restaurant, printer } = await setup('Rendern wirft', flaky);
      const broken = await placePrintedOrder(restaurant, 'takeaway', T0);
      const next = await placePrintedOrder(restaurant, 'pickup', T0);

      const failed = await printer.fetchJob();

      expect(failed.statusCode).toBe(404);
      const jobs = await jobsOf(restaurant);
      expect(jobs.find((job) => job.order_id === broken)?.status).toBe('failed');
      expect(jobs.find((job) => job.order_id === next)?.status).toBe('queued');
      const printed = await printer.printNext();
      expect(Array.from(printed ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, next, 'single')),
      );
    });

    it('an order whose reading breaks an invariant fails on fetch with 404, and the next job is fetchable', async () => {
      const { restaurant, printer } = await setup('Nicht lesbar');
      const broken = await placePrintedOrder(restaurant, 'takeaway', T0);
      // Die Spalte erlaubt jedes JSON; der Kern verlangt ein Array und bricht sonst laut ab (Invariante).
      await runAsTenant(migrator, restaurant.tenantId, async () => {
        await migrator.query(
          `update order_items set options_snapshot = '{}'::jsonb
            where tenant_id = $1 and order_id = $2`,
          [restaurant.tenantId, broken],
        );
      });
      const next = await placePrintedOrder(restaurant, 'pickup', T0);

      const failed = await printer.fetchJob();

      expect(failed.statusCode).toBe(404);
      expect(failed.json()).toEqual({ error: 'not_found' });
      const jobs = await jobsOf(restaurant);
      expect(jobs.find((job) => job.order_id === broken)?.status).toBe('failed');
      expect(jobs.find((job) => job.order_id === next)?.status).toBe('queued');
      const printed = await printer.printNext();
      expect(Array.from(printed ?? [])).toEqual(
        Array.from(await currentReceiptBytes(restaurant.tenantId, next, 'single')),
      );
    });
  });

  describe('cloudprnt-setting.json', () => {
    it.each(['/api/cloudprnt/cloudprnt-setting.json', '/cloudprnt-setting.json'])(
      'answers 404 on %s, with and without the printer credentials',
      async (url) => {
        const { credentials, clock } = await setup('Einstellungen');
        const app = buildApp({ deps: clock.deps });
        apps.push(app);

        const plain = await app.inject({ method: 'GET', url });
        const authorised = await app.inject({
          method: 'GET',
          url,
          headers: {
            authorization: basicAuthorization(credentials.deviceId, credentials.token),
          },
        });

        expect(plain.statusCode).toBe(404);
        expect(authorised.statusCode).toBe(404);
      },
    );
  });

  describe('behind the print provider', () => {
    // Ein erfundener Adapter: eigener Medientyp, die Bon-Zeilen als einfacher Text, eigene Bestaetigungswoerter.
    const TEST_MEDIA_TYPE = 'application/x-fluvo-test-printer';
    function textProvider(): PrintProvider & { readonly encoded: number } {
      let encoded = 0;
      return {
        mediaType: TEST_MEDIA_TYPE,
        encode(lines) {
          encoded += 1;
          const text = lines
            .map((line) => (line.kind === 'text' ? line.text : `[${line.kind}]`))
            .join('\n');
          return new TextEncoder().encode(text);
        },
        readConfirmation(code): PrintConfirmation {
          if (code === 'gedruckt') return 'printed';
          if (code === 'nochmal') return 'retry';
          return 'failed';
        },
        // Dieser Drucker meldet keinen Zustand.
        readPollStatus: () => ({ kind: 'absent' }),
        get encoded() {
          return encoded;
        },
      };
    }

    it('offers, hands out and confirms in the terms of the provider', async () => {
      const provider = textProvider();
      const { restaurant, printer } = await setup('Adapter', provider);
      await placePrintedOrder(restaurant, 'takeaway', T0);

      expect((await printer.poll()).json()).toEqual({
        jobReady: true,
        mediaTypes: [TEST_MEDIA_TYPE],
      });
      // Der Star-Typ ist jetzt ein fremder Typ.
      expect((await printer.fetchJob(STAR_MEDIA_TYPE)).statusCode).toBe(415);

      const fetched = await printer.fetchJob(TEST_MEDIA_TYPE);
      expect(fetched.statusCode).toBe(200);
      expect(fetched.headers['content-type']).toBe(TEST_MEDIA_TYPE);
      expect(fetched.body).toContain('GESAMT');
      expect(fetched.body).toContain('[cut]');
      expect(provider.encoded).toBeGreaterThan(0);

      // Gelesen wird die Bestaetigung vom Adapter: `200 OK` ist fuer ihn kein Erfolg.
      await printer.confirm('nochmal');
      expect((await onlyJob(restaurant)).status).toBe('queued');
      await printer.fetchJob(TEST_MEDIA_TYPE);
      await printer.confirm('gedruckt');
      expect((await onlyJob(restaurant)).status).toBe('printed');
    });

    it('lets the provider decide that a star success code is a failure', async () => {
      const { restaurant, printer } = await setup('Adapter Code', textProvider());
      await placePrintedOrder(restaurant, 'takeaway', T0);
      await printer.fetchJob(TEST_MEDIA_TYPE);

      await printer.confirm(OK_CODE);

      expect((await onlyJob(restaurant)).status).toBe('failed');
    });
  });
});
