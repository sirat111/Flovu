import { appendOrderEvent, withTenant } from '@fluvo/db';
import {
  confirmPrintJob,
  nextOpenPrintJob,
  readPrintedUnacknowledged,
} from '@fluvo/module-printing';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import {
  endOrder,
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { changeNote, nextFetchKind, printNextJob } from './helpers/reprint-fixture.js';
import { read, seedReprintRestaurant } from './helpers/reprint-route-fixture.js';
import {
  acknowledge,
  afterOrder,
  DUE_MS,
  eventTypesOf,
  MINUTE_MS,
  ORDERED,
  placeAiOrder,
  PRINTED_EVENT,
  PRINTER_ADDED,
  printRegistry,
  dispatchPass,
  revokePrinter,
  timerAndDispatch,
  timerPass,
} from './helpers/unacknowledged-print-fixture.js';

// Was nach dem Druck ohne Quittieren (FA-06 2a) noch geschieht:
//  - Wartet der Bon an einem Drucker, der inzwischen widerrufen ist, kommt er nie heraus. Das spaete Quittieren druckt
//    dann am neuen Drucker, auch wenn eine Aenderung dazwischen die alten Auftraege schon zurueckgezogen hat.
//  - Ist die Bestellung beim Abholen beendet, entfaellt der Bon: „bitte noch quittieren“ ginge ins Leere.
//  - Die Uebersicht nennt eine Bestellung erst „unquittiert gedruckt“, wenn der Drucker den Druck bestaetigt hat.

const DUE = afterOrder(DUE_MS);
const at = (minutes: number) => afterOrder(DUE_MS + minutes * MINUTE_MS);

describe('after an order printed without anyone acknowledging it', () => {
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

  const liveJobsOf = async (restaurant: PrintingRestaurant, orderId: string) =>
    (await printJobsOf(reader, restaurant.tenantId, orderId))
      .filter((job) => job.status !== 'withdrawn')
      .map((job) => [job.copy_label, job.device_id, job.status, job.triggered_by]);

  async function printedAtDeadPrinter(label: string) {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const ids = [restaurant.tenantId];
    const dead = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'delivery');
    const registry = printRegistry(ids);
    await timerAndDispatch(registry, ids, DUE);
    await revokePrinter(migrator, restaurant.tenantId, dead, at(1));
    const deliver = (when: Date) => dispatchPass(registry, ids, when);
    const newPrinter = () => seedPrinter(migrator, restaurant.tenantId, { createdAt: at(3) });
    return { restaurant, orderId, deliver, newPrinter };
  }

  it('acknowledging prints at the new printer when the old one never did', async () => {
    const { restaurant, orderId, deliver, newPrinter } = await printedAtDeadPrinter('Tausch');
    const printer = await newPrinter();
    await acknowledge(restaurant, orderId, at(4));

    await deliver(at(4));

    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['fahrer_kunde', printer, 'queued', 'ack'],
      ['station', printer, 'queued', 'ack'],
    ]);
    await deliver(at(5));
    expect(await liveJobsOf(restaurant, orderId)).toHaveLength(2);
  });

  it.each(['note', 'type'] as const)(
    'a change (%s) while no printer was there does not swallow the bon',
    async (change) => {
      const { restaurant, orderId, deliver, newPrinter } = await printedAtDeadPrinter(
        `Tausch ${change}`,
      );
      if (change === 'note') await changeNote(restaurant.tenantId, orderId, at(2));
      else {
        await amendOrderType(restaurant, orderId, 'takeaway', at(2));
        await deliver(at(2));
        await amendOrderType(restaurant, orderId, 'delivery', at(2));
      }
      await deliver(at(2));
      const printer = await newPrinter();
      await acknowledge(restaurant, orderId, at(4));

      await deliver(at(4));

      expect(await liveJobsOf(restaurant, orderId)).toEqual([
        ['fahrer_kunde', printer, 'queued', 'ack'],
        ['station', printer, 'queued', 'ack'],
      ]);
    },
  );

  it('the new printer gets only the copy the old one never printed', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Tausch mittendrin');
    const ids = [restaurant.tenantId];
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'delivery');
    const registry = printRegistry(ids);
    await timerAndDispatch(registry, ids, DUE);
    await printNextJob(restaurant.tenantId, old, DUE);
    await revokePrinter(migrator, restaurant.tenantId, old, at(1));
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: at(2) });
    await acknowledge(restaurant, orderId, at(3));

    await dispatchPass(registry, ids, at(3));

    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['fahrer_kunde', printer, 'queued', 'ack'],
      ['station', old, 'printed', 'timeout'],
    ]);
  });

  it('nobody acknowledges: the timer hands the waiting bon to the new printer, each time, once', async () => {
    const { restaurant, orderId, newPrinter } =
      await printedAtDeadPrinter('Tausch ohne Quittieren');
    const ids = [restaurant.tenantId];
    const registry = printRegistry(ids);
    const second = await newPrinter();
    for (const minute of [4, 5]) await timerAndDispatch(registry, ids, at(minute));
    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['fahrer_kunde', second, 'queued', 'timeout'],
      ['station', second, 'queued', 'timeout'],
    ]);

    await revokePrinter(migrator, restaurant.tenantId, second, at(6));
    const third = await seedPrinter(migrator, restaurant.tenantId, { createdAt: at(7) });
    for (const minute of [8, 9]) await timerAndDispatch(registry, ids, at(minute));
    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['fahrer_kunde', third, 'queued', 'timeout'],
      ['station', third, 'queued', 'timeout'],
    ]);
  });

  it('the last printer was revoked before the job came to be: a printer added within the hour still prints', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Kein Auftrag');
    const ids = [restaurant.tenantId];
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    const late = await placeAiOrder(restaurant, 'takeaway', afterOrder(-1));
    const registry = printRegistry(ids);
    await timerPass(registry, DUE);
    await revokePrinter(migrator, restaurant.tenantId, old, DUE);
    await dispatchPass(registry, ids, DUE);
    expect(await liveJobsOf(restaurant, orderId)).toEqual([]);
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: at(1) });

    // Genau eine Stunde nach dem Eingang; die um eine Millisekunde aeltere ist zu alt.
    await timerAndDispatch(registry, ids, afterOrder(60 * MINUTE_MS));

    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['single', printer, 'queued', 'timeout'],
    ]);
    expect(await liveJobsOf(restaurant, late)).toEqual([]);
  });

  it('a copy the old printer reported as failed stays with the staff, the waiting one moves', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Gescheitert');
    const ids = [restaurant.tenantId];
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'delivery');
    const registry = printRegistry(ids);
    await timerAndDispatch(registry, ids, DUE);
    expect(await nextFetchKind(restaurant.tenantId, old, DUE)).toBe('job');
    await withTenant(restaurant.tenantId, (tx) =>
      confirmPrintJob(tx, { tenant_id: restaurant.tenantId, device_id: old }, 'failed', DUE),
    );
    await revokePrinter(migrator, restaurant.tenantId, old, at(1));
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: at(2) });

    await timerAndDispatch(registry, ids, at(3));

    expect(await liveJobsOf(restaurant, orderId)).toEqual([
      ['fahrer_kunde', printer, 'queued', 'timeout'],
      ['station', old, 'failed', 'timeout'],
    ]);
  });

  it('a bon on paper counts, even unconfirmed and no longer fitting: no second set', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Bestaetigung verloren');
    const ids = [restaurant.tenantId];
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    const registry = printRegistry(ids);
    await timerAndDispatch(registry, ids, DUE);
    expect(await nextFetchKind(restaurant.tenantId, printer, DUE)).toBe('job');
    await amendOrderType(restaurant, orderId, 'delivery', at(1));
    expect(await nextFetchKind(restaurant.tenantId, printer, at(1))).toBe('none');
    await timerAndDispatch(registry, ids, at(1));
    await acknowledge(restaurant, orderId, at(2));

    await timerAndDispatch(registry, ids, at(2));

    expect(await liveJobsOf(restaurant, orderId)).toEqual([]);
  });

  it('a bon still waiting when the order ends without acknowledgement is not printed any more', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Beendet');
    const ids = [restaurant.tenantId];
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    await timerAndDispatch(printRegistry(ids), ids, DUE);
    await endOrder(restaurant, orderId, 'handed_over', at(1));

    expect(
      await withTenant(restaurant.tenantId, (tx) =>
        nextOpenPrintJob(tx, { tenant_id: restaurant.tenantId, device_id: printer }),
      ),
    ).toBeNull();
    expect(await nextFetchKind(restaurant.tenantId, printer, at(1))).toBe('none');
    expect(await liveJobsOf(restaurant, orderId)).toEqual([]);
  });

  it('a key of the staff that looks like the one of the print does not block it', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Schluessel');
    const ids = [restaurant.tenantId];
    await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    await withTenant(restaurant.tenantId, (tx) =>
      appendOrderEvent(tx, {
        type: 'order.note_changed',
        order_id: orderId,
        actor: 'system',
        payload: {},
        idempotency_key: `printed_unacknowledged:${orderId}`,
      }),
    );

    await timerAndDispatch(printRegistry(ids), ids, DUE);

    expect(await eventTypesOf(reader, restaurant.tenantId, orderId)).toContain(PRINTED_EVENT);
  });

  describe('the open list', () => {
    async function flagIn(cookie: string, orderId: string): Promise<unknown> {
      const answer = await read('/api/orders?view=open', cookie);
      expect(answer.statusCode).toBe(200);
      const orders: unknown = Reflect.get(Object(answer.json), 'orders');
      if (!Array.isArray(orders)) throw new Error('test: no orders');
      const row: unknown = orders.find((entry) => Reflect.get(Object(entry), 'id') === orderId);
      if (row === undefined) throw new Error('test: order not in the list');
      return Reflect.get(Object(row), 'printed_unacknowledged');
    }

    it('says „printed“ only once the printer confirmed every copy', async () => {
      const { session, restaurant, printer } = await seedReprintRestaurant(migrator);
      if (printer === null) throw new Error('test: no printer');
      const ids = [restaurant.tenantId];
      const orderId = await placeAiOrder(restaurant, 'delivery', ORDERED);
      await timerAndDispatch(printRegistry(ids), ids, DUE);
      expect(await flagIn(session.cookie, orderId)).toBeUndefined();

      await printNextJob(restaurant.tenantId, printer, DUE);
      expect(await flagIn(session.cookie, orderId)).toBeUndefined();

      await printNextJob(restaurant.tenantId, printer, DUE);
      expect(await flagIn(session.cookie, orderId)).toBe(true);
    });

    it('reads the confirmation of the own printer only', async () => {
      const a = await seedReprintRestaurant(migrator);
      const b = await seedReprintRestaurant(migrator);
      if (a.printer === null) throw new Error('test: no printer');
      const orderOfA = await placeAiOrder(a.restaurant, 'takeaway', ORDERED);
      const orderOfB = await placeAiOrder(b.restaurant, 'takeaway', ORDERED);
      const ids = [a.tenantId, b.tenantId];
      await timerAndDispatch(printRegistry(ids), ids, DUE);
      await printNextJob(a.tenantId, a.printer, DUE);

      expect(await flagIn(a.session.cookie, orderOfA)).toBe(true);
      expect(await flagIn(b.session.cookie, orderOfB)).toBeUndefined();
      const seenByB = await read('/api/orders?view=open', b.session.cookie);
      expect(seenByB.text).not.toContain(orderOfA);
      const readAs = (tenantId: string, orderIds: readonly string[]) =>
        withTenant(tenantId, (tx) => readPrintedUnacknowledged(tx, { tenantId, orderIds }));
      expect([...(await readAs(a.tenantId, [orderOfA, orderOfB]))]).toEqual([orderOfA]);
      expect([...(await readAs(b.tenantId, [orderOfA, orderOfB]))]).toEqual([]);
    });
  });

  it('replacing the jobs of a revoked printer touches only the own restaurant', async () => {
    const a = await printedAtDeadPrinter('Tausch A');
    const b = await printedAtDeadPrinter('Tausch B');
    const printer = await a.newPrinter();
    await b.newPrinter();
    const untouched = await liveJobsOf(b.restaurant, b.orderId);
    await acknowledge(a.restaurant, a.orderId, at(4));

    await a.deliver(at(4));

    expect((await liveJobsOf(a.restaurant, a.orderId)).map((job) => job[1])).toEqual([
      printer,
      printer,
    ]);
    expect(await liveJobsOf(b.restaurant, b.orderId)).toEqual(untouched);
    expect(untouched).toHaveLength(2);
  });
});
