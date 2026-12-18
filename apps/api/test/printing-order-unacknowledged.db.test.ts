import { type TenantScope } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { toCp1252 } from '@fluvo/module-printing';
import type { DispatchedEvent } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import { movableClock } from './helpers/clock.js';
import {
  endOrder,
  orderInput,
  placeOrder,
  printJobsOf,
  redeliverToPrinting,
  seedPrinter,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { printNextJob } from './helpers/reprint-fixture.js';
import { containsBytes, testPrinter, type TestPrinter } from './helpers/test-printer.js';
import {
  acknowledge,
  afterOrder,
  consoleOutputOf,
  CONTACT_NAME,
  CONTACT_PHONE_DIGITS,
  dispatchPass,
  DUE_MS,
  eventTypesOf,
  MINUTE_MS,
  orderHeadOf,
  placeAiOrder,
  placeQuotedOrder,
  PRINT_TIMER,
  PRINTED_EVENT,
  PRINTER_ADDED,
  printRegistry,
  timerAndDispatch,
  timerPass,
} from './helpers/unacknowledged-print-fixture.js';

// Druck ohne Quittieren (ADR 0010, FA-06 2a): Quittiert niemand, haelt der Takt `print_timeout` zwei Minuten nach Eingang
// `order.printed_unacknowledged` fest, und der Verteiler legt daraus die Erstdrucke an (`triggered_by = 'timeout'`), je
// Exemplar der heutigen Bestellart einen. Takt und Verteiler laufen ueber die Registry des Servers; eine frische Registry
// steht fuer einen neu gestarteten Server.
//  - Genau einmal: Weder ein zweiter Takt, eine erneute Zustellung noch ein spaetes Quittieren druckt noch einmal, auch
//    nicht, wenn die Bestellart nach dem Druck wechselt und damit neue Exemplare faellig waeren.
//  - Eine beendete oder stornierte Bestellung druckt nicht; ein Storno zieht einen wartenden Auftrag zurueck.
//  - Nachgeholt wird nur, was hoechstens 60 Minuten alt ist; aelteres nennt eine Logzeile mit der Zahl.
//  - Der Bon traegt „NICHT QUITTIERT“, solange beim Abholen niemand quittiert hat, und die Zeit der Telefon-KI.
// Keine Personendaten in Logzeilen (Regel 8).

const DUE = afterOrder(DUE_MS);
const LATER = afterOrder(DUE_MS + MINUTE_MS);
const MUCH_LATER = afterOrder(DUE_MS + 2 * MINUTE_MS);

describe('an order nobody acknowledges prints by itself after two minutes', () => {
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

  async function restaurantWithPrinter(
    label: string,
  ): Promise<{ readonly restaurant: PrintingRestaurant; readonly printer: string }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    return { restaurant, printer };
  }

  const jobsOf = (restaurant: PrintingRestaurant, orderId: string) =>
    printJobsOf(reader, restaurant.tenantId, orderId);

  const eventsOf = (restaurant: PrintingRestaurant, orderId: string) =>
    eventTypesOf(reader, restaurant.tenantId, orderId);

  async function tick(restaurant: PrintingRestaurant, at: Date): Promise<void> {
    const ids = [restaurant.tenantId];
    await timerAndDispatch(printRegistry(ids), ids, at);
  }

  async function deliver(restaurant: PrintingRestaurant, at: Date): Promise<void> {
    const ids = [restaurant.tenantId];
    await dispatchPass(printRegistry(ids), ids, at);
  }

  describe('which copies it prints', () => {
    it('a delivery gets a station and a driver/customer copy, not a moment earlier', async () => {
      const { restaurant, printer } = await restaurantWithPrinter('Frist Lieferung');
      const orderId = await placeAiOrder(restaurant, 'delivery');

      await tick(restaurant, afterOrder(DUE_MS - 1));
      expect(await jobsOf(restaurant, orderId)).toEqual([]);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created']);

      await tick(restaurant, DUE);
      const expected = (copy: string) => ({
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        device_id: printer,
        copy_label: copy,
        bon_type: 'initial',
        revision: 1,
        idempotency_key: `initial:${orderId}:${copy}`,
        status: 'queued',
        triggered_by: 'timeout',
      });
      expect(await jobsOf(restaurant, orderId)).toEqual([
        expected('fahrer_kunde'),
        expected('station'),
      ]);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', PRINTED_EVENT]);
      expect(await orderHeadOf(reader, restaurant.tenantId, orderId)).toEqual({
        status: 'received',
        acknowledged: false,
      });
    });

    it.each(['pickup', 'takeaway'] as const)('a %s gets a single copy', async (kind) => {
      const { restaurant } = await restaurantWithPrinter(`Frist ${kind}`);
      const orderId = await placeAiOrder(restaurant, kind);

      await tick(restaurant, DUE);

      expect(
        (await jobsOf(restaurant, orderId)).map((job) => [job.copy_label, job.triggered_by]),
      ).toEqual([['single', 'timeout']]);
    });

    it('an order type changed before the two minutes are over prints the copies of today', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist nach Artwechsel');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await amendOrderType(restaurant, orderId, 'takeaway', afterOrder(MINUTE_MS));

      await tick(restaurant, DUE);

      const jobs = await jobsOf(restaurant, orderId);
      expect(jobs.map((job) => [job.copy_label, job.revision])).toEqual([['single', 2]]);
    });

    it('an order acknowledged at creation prints at creation and never again', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist von Hand');
      const orderId = await placeOrder(
        restaurant,
        orderInput(restaurant, 'delivery', { acknowledged: true }),
        afterOrder(0),
      );
      await deliver(restaurant, afterOrder(0));
      const before = await jobsOf(restaurant, orderId);
      expect(before.map((job) => job.triggered_by)).toEqual(['ack', 'ack']);

      await tick(restaurant, DUE);

      expect(await jobsOf(restaurant, orderId)).toEqual(before);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created']);
    });
  });

  describe('it prints exactly once', () => {
    it('a second pass and a second delivery of the event add nothing', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist doppelt');
      const ids = [restaurant.tenantId];
      const orderId = await placeAiOrder(restaurant, 'delivery');
      const captured: DispatchedEvent[] = [];
      const registry = printRegistry(ids, {}, captured);
      await timerAndDispatch(registry, ids, DUE);
      const before = await jobsOf(restaurant, orderId);
      expect(before).toHaveLength(2);

      await timerAndDispatch(registry, ids, afterOrder(DUE_MS + 5_000));
      const [event] = captured;
      if (event === undefined) throw new Error(`${PRINTED_EVENT} was not delivered`);
      // Wie nach einem Absturz zwischen Handler und `dispatched`.
      expect(await redeliverToPrinting(event)).toBe(1);

      expect(await jobsOf(restaurant, orderId)).toEqual(before);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', PRINTED_EVENT]);
    });

    it('acknowledged in time it prints for the acknowledgement alone', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist rechtzeitig quittiert');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await acknowledge(restaurant, orderId, afterOrder(MINUTE_MS));

      await tick(restaurant, DUE);

      const jobs = await jobsOf(restaurant, orderId);
      expect(jobs.map((job) => job.triggered_by)).toEqual(['ack', 'ack']);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', 'order.acknowledged']);
    });

    it.each([
      ['while the bon still waits', false],
      ['after the bon is printed', true],
    ] as const)('a late acknowledgement %s adds no bon', async (_label, printed) => {
      const { restaurant, printer } = await restaurantWithPrinter(`Frist spaet ${String(printed)}`);
      const orderId = await placeAiOrder(restaurant, 'takeaway');
      await tick(restaurant, DUE);
      if (printed) await printNextJob(restaurant.tenantId, printer, DUE);
      const before = await jobsOf(restaurant, orderId);
      expect(before.map((job) => job.status)).toEqual([printed ? 'printed' : 'queued']);

      await acknowledge(restaurant, orderId, LATER);
      await tick(restaurant, LATER);

      expect(await jobsOf(restaurant, orderId)).toEqual(before);
    });

    it('an acknowledgement between the event and its delivery gives one job per copy', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist gleichzeitig quittiert');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await timerPass(printRegistry([restaurant.tenantId]), DUE);
      await acknowledge(restaurant, orderId, DUE);

      await deliver(restaurant, LATER);

      expect((await jobsOf(restaurant, orderId)).map((job) => job.copy_label)).toEqual([
        'fahrer_kunde',
        'station',
      ]);
    });

    it('a pickup that became a delivery after its bon was printed stays with that bon', async () => {
      const { restaurant, printer } = await restaurantWithPrinter('Frist Artwechsel nach Druck');
      const orderId = await placeAiOrder(restaurant, 'pickup');
      await tick(restaurant, DUE);
      await printNextJob(restaurant.tenantId, printer, DUE);
      await amendOrderType(restaurant, orderId, 'delivery', LATER);
      await tick(restaurant, LATER);

      await acknowledge(restaurant, orderId, MUCH_LATER);
      await tick(restaurant, MUCH_LATER);

      const jobs = await jobsOf(restaurant, orderId);
      expect(jobs.map((job) => [job.copy_label, job.status])).toEqual([['single', 'printed']]);
    });

    it('a pickup that became a delivery before its bon was fetched prints the two new copies once', async () => {
      const { restaurant, printer } = await restaurantWithPrinter('Frist Artwechsel vor Druck');
      const orderId = await placeAiOrder(restaurant, 'pickup');
      await tick(restaurant, DUE);
      await amendOrderType(restaurant, orderId, 'delivery', LATER);
      await tick(restaurant, LATER);
      await printNextJob(restaurant.tenantId, printer, LATER);
      await printNextJob(restaurant.tenantId, printer, LATER);

      await acknowledge(restaurant, orderId, MUCH_LATER);
      await tick(restaurant, MUCH_LATER);

      const jobs = await jobsOf(restaurant, orderId);
      expect(jobs.map((job) => [job.copy_label, job.status])).toEqual([
        ['fahrer_kunde', 'printed'],
        ['single', 'withdrawn'],
        ['station', 'printed'],
      ]);
    });
  });

  describe('an ended order', () => {
    it('cancelled before the two minutes are over neither records nor prints', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist frueh storniert');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await endOrder(restaurant, orderId, 'cancelled', afterOrder(MINUTE_MS));

      await tick(restaurant, DUE);

      expect(await jobsOf(restaurant, orderId)).toEqual([]);
      expect(await eventsOf(restaurant, orderId)).not.toContain(PRINTED_EVENT);
    });

    it.each(['cancelled', 'handed_over'] as const)(
      '%s between the event and its delivery prints nothing',
      async (end) => {
        const { restaurant } = await restaurantWithPrinter(`Frist dann ${end}`);
        const orderId = await placeAiOrder(restaurant, 'takeaway');
        await timerPass(printRegistry([restaurant.tenantId]), DUE);
        expect(await eventsOf(restaurant, orderId)).toContain(PRINTED_EVENT);
        await endOrder(restaurant, orderId, end, DUE);

        await deliver(restaurant, LATER);

        expect(await jobsOf(restaurant, orderId)).toEqual([]);
      },
    );

    it('cancelled while the bon waits withdraws it', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist Storno nach Auftrag');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await tick(restaurant, DUE);
      await endOrder(restaurant, orderId, 'cancelled', LATER);

      await tick(restaurant, LATER);

      expect((await jobsOf(restaurant, orderId)).map((job) => job.status)).toEqual([
        'withdrawn',
        'withdrawn',
      ]);
    });
  });

  describe('after an outage', () => {
    it('a restarted server catches up, once, up to exactly sixty minutes', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist Neustart');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      const back = afterOrder(60 * MINUTE_MS);

      await tick(restaurant, back);
      await tick(restaurant, back);

      const jobs = await jobsOf(restaurant, orderId);
      expect(jobs.map((job) => job.triggered_by)).toEqual(['timeout', 'timeout']);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', PRINTED_EVENT]);
    });

    it('a server that stopped between the event and its delivery prints after the restart', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist Neustart Zustellung');
      const orderId = await placeAiOrder(restaurant, 'takeaway');
      await timerPass(printRegistry([restaurant.tenantId]), DUE);
      expect(await jobsOf(restaurant, orderId)).toEqual([]);

      await tick(restaurant, LATER);

      expect(await jobsOf(restaurant, orderId)).toHaveLength(1);
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', PRINTED_EVENT]);
    });

    it('an older order does not print, and each start of the server logs the number once', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist zu alt');
      const ids = [restaurant.tenantId];
      const orders = [
        await placeAiOrder(restaurant, 'delivery'),
        await placeAiOrder(restaurant, 'takeaway'),
      ];
      const back = afterOrder(60 * MINUTE_MS + 1);
      const registry = printRegistry(ids);
      const expired = {
        moduleKey: 'printing',
        timer: PRINT_TIMER,
        tenantId: restaurant.tenantId,
        level: 'warn',
        code: 'unacknowledged_print_expired',
        count: 2,
      };

      const first = await timerAndDispatch(registry, ids, back);
      const second = await timerAndDispatch(registry, ids, back);
      const restarted = await timerAndDispatch(printRegistry(ids), ids, back);

      expect(first.logs).toEqual([expired]);
      expect(second.logs ?? []).toEqual([]);
      expect(restarted.logs).toEqual([expired]);
      for (const orderId of orders) {
        expect(await jobsOf(restaurant, orderId)).toEqual([]);
        expect(await eventsOf(restaurant, orderId)).toEqual(['order.created']);
      }
    });

    it('without an older order there is nothing to log', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist nichts zu alt');
      const ids = [restaurant.tenantId];
      await placeAiOrder(restaurant, 'takeaway');

      const summary = await timerAndDispatch(printRegistry(ids), ids, DUE);

      expect(summary.logs ?? []).toEqual([]);
      expect(summary.notices).toEqual([]);
    });
  });

  it('writes no name and no phone number to the console', async () => {
    const { restaurant } = await restaurantWithPrinter('Frist Logzeilen');
    const printed = await placeAiOrder(restaurant, 'delivery');
    const ended = await placeAiOrder(restaurant, 'takeaway');
    await placeAiOrder(restaurant, 'takeaway', afterOrder(-60 * MINUTE_MS));
    const ids = [restaurant.tenantId];
    const registry = printRegistry(ids);
    const summaries: unknown[] = [];

    const output = await consoleOutputOf(async () => {
      summaries.push(await timerPass(registry, DUE));
      await endOrder(restaurant, ended, 'cancelled', DUE);
      await dispatchPass(registry, ids, LATER);
    });

    expect(await jobsOf(restaurant, printed)).toHaveLength(2);
    // Die Zeilen des Takts schreibt der Server aus diesem Ergebnis.
    const text = `${output}\n${JSON.stringify(summaries)}`;
    expect(text).toContain('unacknowledged_print_expired');
    expect(text).not.toContain(CONTACT_NAME);
    expect(text).not.toContain(CONTACT_PHONE_DIGITS);
    expect(text).not.toContain('23125 128');
  });

  describe('when one order fails', () => {
    function mentions(value: unknown, needle: string): boolean {
      if (value === needle) return true;
      if (Array.isArray(value)) return value.some((entry) => mentions(entry, needle));
      if (typeof value !== 'object' || value === null) return false;
      if ('queryChunks' in value) return mentions(value.queryChunks, needle);
      return 'value' in value && mentions(value.value, needle);
    }

    // Jede Abfrage, die diese Bestellung als Parameter nennt, scheitert; alle anderen laufen gegen die Datenbank.
    function failingFor(tx: Tx, orderId: string): Tx {
      return new Proxy(tx, {
        get(target, property, receiver): unknown {
          const value: unknown = Reflect.get(target, property, receiver);
          if (property !== 'execute' || typeof value !== 'function') return value;
          return (...args: unknown[]): unknown =>
            mentions(args[0], orderId)
              ? Promise.reject(new Error('simulated failure of one order'))
              : Reflect.apply(value, target, args);
        },
      });
    }

    it('the others are still recorded, the run fails, and the next one catches up', async () => {
      const { restaurant } = await restaurantWithPrinter('Frist eine scheitert');
      const ids = [restaurant.tenantId];
      const before = await placeAiOrder(restaurant, 'takeaway', afterOrder(0));
      const broken = await placeAiOrder(restaurant, 'takeaway', afterOrder(1_000));
      const after = await placeAiOrder(restaurant, 'takeaway', afterOrder(2_000));
      const at = afterOrder(DUE_MS + 2_000);
      const registry = printRegistry(ids);
      const timer = registry.timers().find((candidate) => candidate.name === PRINT_TIMER);
      if (timer === undefined) throw new Error(`the timer ${PRINT_TIMER} is not registered`);
      const scope: TenantScope = {
        tenantId: restaurant.tenantId,
        transaction: (fn) => withTenant(restaurant.tenantId, (tx) => fn(failingFor(tx, broken))),
      };

      const output = await consoleOutputOf(async () => {
        await expect(timer.runTenant(scope, at)).rejects.toThrow();
        await expect(timer.runTenant(scope, at)).rejects.toThrow();
      });
      const failures = output
        .split('\n')
        .filter((line) => line.includes('unacknowledged_print_failed'));
      // Nur die Kennung, und je Bestellung einmal: Der Takt laeuft alle paar Sekunden.
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain(broken);
      expect(output).not.toContain('simulated failure');

      expect(await eventsOf(restaurant, before)).toContain(PRINTED_EVENT);
      expect(await eventsOf(restaurant, broken)).toEqual(['order.created']);
      expect(await eventsOf(restaurant, after)).toContain(PRINTED_EVENT);

      await timerAndDispatch(registry, ids, at);
      for (const orderId of [before, broken, after]) {
        expect(await jobsOf(restaurant, orderId)).toHaveLength(1);
      }
    });
  });

  describe('the bon the printer fetches', () => {
    const apps: FastifyInstance[] = [];

    afterEach(async () => {
      for (const app of apps.splice(0)) await app.close();
    });

    async function fetchingPrinter(restaurant: PrintingRestaurant): Promise<TestPrinter> {
      const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
        createdAt: PRINTER_ADDED,
      });
      const app = buildApp({ deps: movableClock(LATER).deps });
      apps.push(app);
      return testPrinter(app, credentials);
    }

    async function printed(printer: TestPrinter): Promise<Uint8Array> {
      const bytes = await printer.printNext();
      if (bytes === null) throw new Error('the printer found nothing');
      return bytes;
    }

    function has(bytes: Uint8Array, text: string): boolean {
      return containsBytes(bytes, toCp1252(text));
    }

    it('says "NICHT QUITTIERT" and the minutes of the AI on both copies of a delivery', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Frist Bon Lieferung');
      const printer = await fetchingPrinter(restaurant);
      const { minutes } = await placeQuotedOrder(restaurant, 'delivery');
      await tick(restaurant, DUE);

      for (const copy of ['Exemplar Station', 'Exemplar Fahrer/Kunde']) {
        const bytes = await printed(printer);
        expect(has(bytes, copy)).toBe(true);
        expect(has(bytes, 'NICHT QUITTIERT')).toBe(true);
        expect(has(bytes, 'Von selbst gedruckt · bitte noch quittieren')).toBe(true);
        expect(has(bytes, `ca. ${String(minutes)} Min (KI)`)).toBe(true);
      }
      expect(await printer.printNext()).toBeNull();
    });

    it('drops the bar when somebody acknowledges before the printer fetches it', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Frist Bon quittiert');
      const printer = await fetchingPrinter(restaurant);
      const { orderId, minutes } = await placeQuotedOrder(restaurant, 'pickup');
      await tick(restaurant, DUE);
      expect(await jobsOf(restaurant, orderId)).toHaveLength(1);
      await acknowledge(restaurant, orderId, LATER);
      await tick(restaurant, LATER);

      const bytes = await printed(printer);

      expect(has(bytes, 'NICHT QUITTIERT')).toBe(false);
      expect(has(bytes, 'Von selbst gedruckt')).toBe(false);
      expect(has(bytes, `ca. ${String(minutes)} Min (KI)`)).toBe(true);
      expect(await printer.printNext()).toBeNull();
    });
  });
});
