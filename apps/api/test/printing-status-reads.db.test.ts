import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { readOrderPrintCopies, readPrintingStatus } from '@fluvo/module-printing';
import {
  OrderPrintCopiesResponseSchema,
  PrintingStatusResponseSchema,
  type PrintCopyLabel,
  type PrintJobStatus,
  type PrinterCondition,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  endOrder,
  orderInput,
  placeOrder,
  seedPrintJob,
  seedPrinter,
  seedPrintingRestaurant,
  setPrinterHealth,
  type OrderKind,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';

// Lesen des Druckzustands im Druck-Modul. Der Status nennt den Zustand der aktiven Drucker (widerrufene zaehlen nicht)
// und die Bons, die seit 30 Sekunden oder laenger offen sind (`queued`/`fetched`), dazu die in den letzten zwoelf
// Stunden fehlgeschlagenen, solange fuer dasselbe Exemplar kein neuerer Auftrag offen, gedruckt oder fehlgeschlagen ist; aelteste
// zuerst, hoechstens 20, den Rest als Anzahl. Jeder Bon traegt die Ursache seines eigenen Druckers: widerrufen, stumm,
// dessen gemeldeter Fehler, abgeholt und seit 30 Sekunden unbestaetigt, sonst wartend; ein fehlgeschlagener `failed`.
// Ein gemeldeter Zustand gilt nur, wenn der Drucker ihn in der letzten Minute gemeldet hat. Je Exemplar einer
// Bestellung zaehlt ihr neuester Auftrag: keiner oder zurueckgezogen → nicht angefordert; offen unter 30 Sekunden →
// wartet; offen laenger → nicht gedruckt, mit derselben Ursache; `failed` → nicht gedruckt (endgueltig); `printed` →
// gedruckt mit Bestaetigungszeit. Alles in der Tenant-Transaktion
// und gebunden an das Restaurant: A sieht weder Auftraege noch Drucker von B, eine fremde Bestellung ist fuer A
// unbekannt (`null`). Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const ORDERED = new Date('2026-10-06T09:50:00.000Z');

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

describe('printing status reads', () => {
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

  interface Shop {
    readonly restaurant: PrintingRestaurant;
    readonly tenantId: string;
  }

  async function shop(label: string): Promise<Shop> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    return { restaurant, tenantId: restaurant.tenantId };
  }

  // Ein aktiver Drucker mit Lebenszeichen und Zustand; Vorgabe: vor fuenf Sekunden gesehen, ok.
  async function printer(
    s: Shop,
    health: {
      readonly lastSeenAt?: Date | null;
      readonly condition?: PrinterCondition | null;
      readonly conditionAt?: Date | null;
      readonly conditionReportedAt?: Date | null;
      readonly revoked?: boolean;
    } = {},
  ): Promise<string> {
    const deviceId = await seedPrinter(migrator, s.tenantId, {
      createdAt: PRINTER_ADDED,
      ...(health.revoked === true ? { revokedAt: ago(3_600_000) } : {}),
    });
    await setPrinterHealth(migrator, s.tenantId, deviceId, {
      lastSeenAt: health.lastSeenAt === undefined ? ago(5_000) : health.lastSeenAt,
      condition: health.condition === undefined ? 'ok' : health.condition,
      conditionAt: health.conditionAt === undefined ? ago(600_000) : health.conditionAt,
      ...(health.conditionReportedAt === undefined
        ? {}
        : { conditionReportedAt: health.conditionReportedAt }),
    });
    return deviceId;
  }

  function order(s: Shop, kind: OrderKind = 'takeaway'): Promise<string> {
    return placeOrder(s.restaurant, orderInput(s.restaurant, kind), ORDERED);
  }

  function job(
    s: Shop,
    orderId: string,
    deviceId: string,
    opts: {
      readonly copy?: PrintCopyLabel;
      readonly status: PrintJobStatus;
      readonly createdAt: Date;
      readonly fetchedAt?: Date;
      readonly confirmedAt?: Date;
    },
  ): Promise<string> {
    return seedPrintJob(migrator, s.tenantId, {
      orderId,
      deviceId,
      copyLabel: opts.copy ?? 'single',
      bonType: 'initial',
      status: opts.status,
      createdAt: opts.createdAt,
      ...(opts.status === 'fetched' ? { fetchedAt: opts.fetchedAt ?? opts.createdAt } : {}),
      ...(opts.confirmedAt === undefined ? {} : { confirmedAt: opts.confirmedAt }),
    });
  }

  async function orderNumberOf(s: Shop, orderId: string): Promise<string> {
    return runAsTenant(reader, s.tenantId, async () => {
      const res = await reader.query<{ order_number: string }>(
        `select order_number from orders where id = $1`,
        [orderId],
      );
      const number = res.rows[0]?.order_number;
      if (number === undefined) throw new Error('order not found');
      return number;
    });
  }

  async function status(s: Shop) {
    const result = await withTenant(s.tenantId, (tx) => readPrintingStatus(tx, s.tenantId, NOW));
    return PrintingStatusResponseSchema.parse(result);
  }

  async function copies(s: Shop, orderId: string) {
    const result = await withTenant(s.tenantId, (tx) =>
      readOrderPrintCopies(tx, s.tenantId, orderId, NOW),
    );
    return result === null ? null : OrderPrintCopiesResponseSchema.parse(result);
  }

  describe('readPrintingStatus', () => {
    it('without a printer: none, nothing waiting, checked now', async () => {
      const s = await shop('Status ohne Drucker');

      expect(await status(s)).toEqual({
        printer: { state: 'none' },
        waiting: [],
        waiting_more: 0,
        checked_at: NOW.toISOString(),
      });
    });

    it('lists an open job from 30 seconds on, with order number, copy and since when it waits', async () => {
      const s = await shop('Status Grenze');
      const deviceId = await printer(s);
      const young = await order(s);
      const due = await order(s);
      const fetched = await order(s);
      await job(s, young, deviceId, { status: 'queued', createdAt: ago(29_999) });
      await job(s, due, deviceId, { status: 'queued', createdAt: ago(30_000) });
      await job(s, fetched, deviceId, { status: 'fetched', createdAt: ago(45_000) });

      expect(await status(s)).toEqual({
        printer: { state: 'ok' },
        waiting: [
          {
            order_id: fetched,
            order_number: await orderNumberOf(s, fetched),
            copy_label: 'single',
            cause: 'fetched_unconfirmed',
            waiting_since: ago(45_000).toISOString(),
          },
          {
            order_id: due,
            order_number: await orderNumberOf(s, due),
            copy_label: 'single',
            cause: 'still_waiting',
            waiting_since: ago(30_000).toISOString(),
          },
        ],
        waiting_more: 0,
        checked_at: NOW.toISOString(),
      });
    });

    it.each(['printed', 'withdrawn'] as const)(
      'does not list a %s job, however old',
      async (jobStatus) => {
        const s = await shop(`Status ${jobStatus}`);
        const deviceId = await printer(s);
        const orderId = await order(s);
        await job(s, orderId, deviceId, {
          status: jobStatus,
          createdAt: ago(600_000),
          ...(jobStatus === 'printed' ? { confirmedAt: ago(590_000) } : {}),
        });

        expect((await status(s)).waiting).toEqual([]);
      },
    );

    it('lists at most 20 waiting jobs, the oldest first, and counts the rest', async () => {
      const s = await shop('Status Deckel');
      const deviceId = await printer(s);
      const orders: string[] = [];
      for (let i = 0; i < 22; i += 1) {
        const orderId = await order(s);
        // Je Bon eine Sekunde aelter: der erste ist der juengste.
        await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(60_000 + i * 1_000) });
        orders.push(orderId);
      }

      const result = await status(s);

      expect(result.waiting).toHaveLength(20);
      expect(result.waiting_more).toBe(2);
      expect(result.waiting.map((waiting) => waiting.order_id)).toEqual(orders.slice(2).reverse());
    });

    it('a revoked printer does not count, neither its condition nor as a printer', async () => {
      const s = await shop('Status widerrufen');
      await printer(s, { revoked: true, condition: 'paper_out', conditionAt: ago(10_000) });

      expect((await status(s)).printer).toEqual({ state: 'none' });

      await printer(s);
      expect((await status(s)).printer).toEqual({ state: 'ok' });
    });

    it('reports a fault of the printer with its cause and since when', async () => {
      const s = await shop('Status Stoerung');
      await printer(s, { condition: 'cover_open', conditionAt: ago(40_000) });

      expect((await status(s)).printer).toEqual({
        state: 'fault',
        cause: 'cover_open',
        since: ago(40_000).toISOString(),
      });
    });

    it.each([
      ['silent', { lastSeenAt: ago(90_000) }, 'printer_silent'],
      ['never seen', { lastSeenAt: null, condition: null, conditionAt: null }, 'printer_silent'],
      ['revoked', { revoked: true }, 'printer_revoked'],
      ['out of paper', { condition: 'paper_out', conditionAt: ago(40_000) }, 'paper_out'],
      ['with the cover open', { condition: 'cover_open', conditionAt: ago(40_000) }, 'cover_open'],
      ['at fault', { condition: 'fault', conditionAt: ago(40_000) }, 'printer_fault'],
      ['ok', {}, 'still_waiting'],
    ] as const)(
      'a waiting job at a printer %s carries the cause %s',
      async (_label, health, cause) => {
        const s = await shop(`Status Ursache ${cause}`);
        const deviceId = await printer(s, health);
        const orderId = await order(s);
        await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(45_000) });

        expect((await status(s)).waiting).toEqual([
          {
            order_id: orderId,
            order_number: await orderNumberOf(s, orderId),
            copy_label: 'single',
            cause,
            waiting_since: ago(45_000).toISOString(),
          },
        ]);
      },
    );

    it('takes the cause of each job from its own printer, not from another one', async () => {
      const s = await shop('Status zwei Drucker');
      const kitchen = await printer(s, { condition: 'paper_out', conditionAt: ago(40_000) });
      const counter = await printer(s);
      const atKitchen = await order(s);
      const atCounter = await order(s);
      await job(s, atKitchen, kitchen, { status: 'queued', createdAt: ago(50_000) });
      await job(s, atCounter, counter, { status: 'queued', createdAt: ago(45_000) });

      const result = await status(s);

      expect(result.printer).toEqual(
        expect.objectContaining({ state: 'fault', cause: 'paper_out' }),
      );
      expect(result.waiting.map((waiting) => [waiting.order_id, waiting.cause])).toEqual([
        [atKitchen, 'paper_out'],
        [atCounter, 'still_waiting'],
      ]);
    });

    it('a job fetched less than 30 seconds ago is not listed, however old; from then on it is unconfirmed', async () => {
      const s = await shop('Status abgeholt');
      const deviceId = await printer(s);
      const justFetched = await order(s);
      const longFetched = await order(s);
      await job(s, justFetched, deviceId, {
        status: 'fetched',
        createdAt: ago(90_000),
        fetchedAt: ago(29_999),
      });
      await job(s, longFetched, deviceId, {
        status: 'fetched',
        createdAt: ago(80_000),
        fetchedAt: ago(30_000),
      });

      const result = await status(s);

      expect(result.waiting.map((waiting) => [waiting.order_id, waiting.cause])).toEqual([
        [longFetched, 'fetched_unconfirmed'],
      ]);
      expect(result.waiting_more).toBe(0);
    });

    it.each(['cancelled', 'handed_over'] as const)(
      'lists no waiting or failed job of an order that has ended (%s)',
      async (end) => {
        const s = await shop(`Status Ende ${end}`);
        const deviceId = await printer(s);
        const waitingEnded = await order(s);
        const fetchedEnded = await order(s);
        const failedEnded = await order(s);
        const stillOpen = await order(s);
        await job(s, waitingEnded, deviceId, { status: 'queued', createdAt: ago(90_000) });
        await job(s, fetchedEnded, deviceId, { status: 'fetched', createdAt: ago(85_000) });
        await job(s, failedEnded, deviceId, { status: 'failed', createdAt: ago(80_000) });
        await job(s, stillOpen, deviceId, { status: 'queued', createdAt: ago(70_000) });
        for (const ended of [waitingEnded, fetchedEnded, failedEnded]) {
          await endOrder(s.restaurant, ended, end, ORDERED);
        }

        const result = await status(s);

        expect(result.waiting.map((waiting) => waiting.order_id)).toEqual([stillOpen]);
        expect(result.waiting_more).toBe(0);
      },
    );

    it('reads failed jobs through their own index, not through every job of the restaurant', async () => {
      const s = await shop('Status Plan');
      const deviceId = await printer(s);
      const failed = await order(s);
      await job(s, failed, deviceId, { status: 'failed', createdAt: ago(80_000) });
      const plans: string[] = [];
      // Ohne Statistik schätzt der Planer jeden Index gleich teuer und wählt je nach Lauf einen anderen; mit ihr
      // hängt die Wahl an den Zeilen, nicht an der Reihenfolge der Testdateien. Analysieren darf nur der Eigentümer.
      await migrator.query('analyze print_jobs');

      await withTenant(s.tenantId, async (tx) => {
        // Bei wenigen Zeilen laese die Datenbank sonst einfach alles; so zeigt der Plan, welcher Index traegt.
        await tx.execute(sql`set local enable_seqscan = off`);
        const explaining = new Proxy(tx, {
          get(target, property, receiver): unknown {
            if (property !== 'execute') return Reflect.get(target, property, receiver);
            return async (query: Parameters<Tx['execute']>[0]) => {
              const plan = await target.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`);
              plans.push(plan.rows.map((row) => row['QUERY PLAN']).join('\n'));
              return target.execute(query);
            };
          },
        });
        await readPrintingStatus(explaining, s.tenantId, NOW);
      });

      const waitingPlan = plans.find((plan) => plan.includes('print_jobs'));
      expect(waitingPlan).toContain('print_jobs_failed_recent_idx');
    });

    it('a fault the printer no longer reports expires after a minute', async () => {
      const s = await shop('Status Zustand abgelaufen');
      const deviceId = await printer(s, {
        lastSeenAt: ago(2_000),
        condition: 'paper_out',
        conditionAt: ago(300_000),
        conditionReportedAt: ago(60_000),
      });
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(45_000) });

      const result = await status(s);

      expect(result.printer).toEqual({ state: 'ok' });
      expect(result.waiting.map((waiting) => waiting.cause)).toEqual(['still_waiting']);
    });

    it('a fault reported within the last minute still counts', async () => {
      const s = await shop('Status Zustand frisch');
      await printer(s, {
        lastSeenAt: ago(2_000),
        condition: 'paper_out',
        conditionAt: ago(300_000),
        conditionReportedAt: ago(59_999),
      });

      expect((await status(s)).printer).toEqual({
        state: 'fault',
        cause: 'paper_out',
        since: ago(300_000).toISOString(),
      });
    });

    it('lists a job that failed within twelve hours with cause failed, an older one not', async () => {
      const s = await shop('Status fehlgeschlagen');
      const deviceId = await printer(s);
      const recent = await order(s);
      const young = await order(s);
      const old = await order(s);
      await job(s, recent, deviceId, { status: 'failed', createdAt: ago(12 * 3_600_000 - 1) });
      await job(s, young, deviceId, { status: 'failed', createdAt: ago(1_000) });
      await job(s, old, deviceId, { status: 'failed', createdAt: ago(12 * 3_600_000) });

      expect((await status(s)).waiting).toEqual([
        {
          order_id: recent,
          order_number: await orderNumberOf(s, recent),
          copy_label: 'single',
          cause: 'failed',
          waiting_since: ago(12 * 3_600_000 - 1).toISOString(),
        },
        {
          order_id: young,
          order_number: await orderNumberOf(s, young),
          copy_label: 'single',
          cause: 'failed',
          waiting_since: ago(1_000).toISOString(),
        },
      ]);
    });

    it('a failed job is no longer listed once a newer job of the same copy is printed or open', async () => {
      const s = await shop('Status fehlgeschlagen nachgedruckt');
      const deviceId = await printer(s);
      const printedAgain = await order(s);
      const queuedAgain = await order(s);
      const otherCopy = await order(s, 'delivery');
      await job(s, printedAgain, deviceId, { status: 'failed', createdAt: ago(300_000) });
      await job(s, printedAgain, deviceId, {
        status: 'printed',
        createdAt: ago(200_000),
        confirmedAt: ago(190_000),
      });
      await job(s, queuedAgain, deviceId, { status: 'failed', createdAt: ago(300_000) });
      await job(s, queuedAgain, deviceId, { status: 'queued', createdAt: ago(5_000) });
      // Gedruckt ist nur das andere Exemplar: Der Bon der Station fehlt weiter.
      await job(s, otherCopy, deviceId, {
        copy: 'station',
        status: 'failed',
        createdAt: ago(300_000),
      });
      await job(s, otherCopy, deviceId, {
        copy: 'fahrer_kunde',
        status: 'printed',
        createdAt: ago(200_000),
        confirmedAt: ago(190_000),
      });

      expect(
        (await status(s)).waiting.map((waiting) => [
          waiting.order_id,
          waiting.copy_label,
          waiting.cause,
        ]),
      ).toEqual([[otherCopy, 'station', 'failed']]);
    });

    it('a failed job stays listed when only an older job of the same copy was printed', async () => {
      const s = await shop('Status fehlgeschlagen nach Druck');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, {
        status: 'printed',
        createdAt: ago(300_000),
        confirmedAt: ago(290_000),
      });
      await job(s, orderId, deviceId, { status: 'failed', createdAt: ago(200_000) });

      expect((await status(s)).waiting.map((waiting) => waiting.cause)).toEqual(['failed']);
    });

    it('two failed jobs of the same copy are listed once, the newest, and counted once', async () => {
      const s = await shop('Status zweimal fehlgeschlagen');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'failed', createdAt: ago(300_000) });
      await job(s, orderId, deviceId, { status: 'failed', createdAt: ago(200_000) });

      const result = await status(s);

      expect(result.waiting).toEqual([
        {
          order_id: orderId,
          order_number: await orderNumberOf(s, orderId),
          copy_label: 'single',
          cause: 'failed',
          waiting_since: ago(200_000).toISOString(),
        },
      ]);
      expect(result.waiting_more).toBe(0);
    });

    it('failed and waiting jobs share the list, the oldest first, and count together', async () => {
      const s = await shop('Status gemischt');
      const deviceId = await printer(s);
      const ids: string[] = [];
      for (let i = 0; i < 21; i += 1) {
        const orderId = await order(s);
        await job(s, orderId, deviceId, {
          status: i % 2 === 0 ? 'failed' : 'queued',
          createdAt: ago(60_000 + i * 1_000),
        });
        ids.push(orderId);
      }

      const result = await status(s);

      expect(result.waiting).toHaveLength(20);
      expect(result.waiting_more).toBe(1);
      expect(result.waiting.map((waiting) => waiting.order_id)).toEqual(ids.slice(1).reverse());
    });

    it('A sees neither the printers nor the waiting or failed jobs of B', async () => {
      const a = await shop('Status Zwei A');
      const b = await shop('Status Zwei B');
      const printerB = await printer(b, { condition: 'paper_out', conditionAt: ago(50_000) });
      const orderB = await order(b);
      const failedB = await order(b);
      await job(b, orderB, printerB, { status: 'queued', createdAt: ago(90_000) });
      await job(b, failedB, printerB, { status: 'failed', createdAt: ago(80_000) });

      expect(await status(a)).toEqual({
        printer: { state: 'none' },
        waiting: [],
        waiting_more: 0,
        checked_at: NOW.toISOString(),
      });

      await printer(a);
      const withPrinter = await status(a);
      expect(withPrinter.printer).toEqual({ state: 'ok' });
      expect(withPrinter.waiting).toEqual([]);

      // Kontrolle: B selbst sieht seinen Zustand und seinen Bon.
      const ofB = await status(b);
      expect(ofB.printer).toEqual(expect.objectContaining({ state: 'fault', cause: 'paper_out' }));
      expect(ofB.waiting.map((waiting) => [waiting.order_id, waiting.cause])).toEqual([
        [orderB, 'paper_out'],
        [failedB, 'failed'],
      ]);
    });
  });

  describe('readOrderPrintCopies', () => {
    it('names every copy of the order type, not requested without a job', async () => {
      const s = await shop('Exemplare ohne Auftrag');
      await printer(s);
      const takeaway = await order(s, 'takeaway');
      const delivery = await order(s, 'delivery');

      expect(await copies(s, takeaway)).toEqual({
        copies: [{ copy_label: 'single', state: { state: 'not_requested' } }],
      });
      expect(await copies(s, delivery)).toEqual({
        copies: [
          { copy_label: 'station', state: { state: 'not_requested' } },
          { copy_label: 'fahrer_kunde', state: { state: 'not_requested' } },
        ],
      });
    });

    it('a printed copy carries its confirmation time, a young open one waits', async () => {
      const s = await shop('Exemplare gedruckt');
      const deviceId = await printer(s);
      const delivery = await order(s, 'delivery');
      await job(s, delivery, deviceId, {
        copy: 'station',
        status: 'printed',
        createdAt: ago(120_000),
        confirmedAt: ago(115_000),
      });
      await job(s, delivery, deviceId, {
        copy: 'fahrer_kunde',
        status: 'queued',
        createdAt: ago(29_999),
      });

      expect(await copies(s, delivery)).toEqual({
        copies: [
          { copy_label: 'station', state: { state: 'printed', at: ago(115_000).toISOString() } },
          { copy_label: 'fahrer_kunde', state: { state: 'waiting' } },
        ],
      });
    });

    it('an open copy is not printed from 30 seconds on; with a printer ok it is still waiting', async () => {
      const s = await shop('Exemplare Grenze');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(30_000) });

      expect(await copies(s, orderId)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'still_waiting' } },
        ],
      });
    });

    it.each([
      ['silent', { lastSeenAt: ago(90_000) }, 'printer_silent'],
      ['never seen', { lastSeenAt: null, condition: null, conditionAt: null }, 'printer_silent'],
      ['out of paper', { condition: 'paper_out', conditionAt: ago(40_000) }, 'paper_out'],
      ['with the cover open', { condition: 'cover_open', conditionAt: ago(40_000) }, 'cover_open'],
      ['at fault', { condition: 'fault', conditionAt: ago(40_000) }, 'printer_fault'],
    ] as const)(
      'with the printer %s an overdue copy is not printed for that reason',
      async (_label, health, reason) => {
        const s = await shop(`Exemplare Grund ${reason}`);
        const deviceId = await printer(s, health);
        const orderId = await order(s);
        await job(s, orderId, deviceId, { status: 'fetched', createdAt: ago(45_000) });

        expect(await copies(s, orderId)).toEqual({
          copies: [{ copy_label: 'single', state: { state: 'not_printed', reason } }],
        });
      },
    );

    it('an overdue copy whose printer has since been revoked names the revocation', async () => {
      const s = await shop('Exemplare widerrufen');
      const deviceId = await printer(s, { revoked: true });
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(45_000) });

      expect(await copies(s, orderId)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'printer_revoked' } },
        ],
      });
    });

    it('a copy fetched 30 seconds ago and never confirmed is fetched_unconfirmed', async () => {
      const s = await shop('Exemplare abgeholt');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, {
        status: 'fetched',
        createdAt: ago(60_000),
        fetchedAt: ago(30_000),
      });

      expect(await copies(s, orderId)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'fetched_unconfirmed' } },
        ],
      });
    });

    it('a copy fetched less than 30 seconds ago waits, however old its job', async () => {
      const s = await shop('Exemplare gerade abgeholt');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, {
        status: 'fetched',
        createdAt: ago(90_000),
        fetchedAt: ago(29_999),
      });

      expect(await copies(s, orderId)).toEqual({
        copies: [{ copy_label: 'single', state: { state: 'waiting' } }],
      });
    });

    it('a cancelled order still shows the state of its copies', async () => {
      const s = await shop('Exemplare storniert');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'failed', createdAt: ago(80_000) });
      await endOrder(s.restaurant, orderId, 'cancelled', ORDERED);

      expect(await copies(s, orderId)).toEqual({
        copies: [{ copy_label: 'single', state: { state: 'not_printed', reason: 'failed' } }],
      });
    });

    it('a fault no longer reported for a minute is no reason for an overdue copy', async () => {
      const s = await shop('Exemplare Zustand abgelaufen');
      const deviceId = await printer(s, {
        lastSeenAt: ago(2_000),
        condition: 'cover_open',
        conditionAt: ago(300_000),
        conditionReportedAt: ago(60_000),
      });
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'queued', createdAt: ago(45_000) });

      expect(await copies(s, orderId)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'still_waiting' } },
        ],
      });
    });

    it('a failed copy is not printed for good, a young one too', async () => {
      const s = await shop('Exemplare fehlgeschlagen');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, { status: 'failed', createdAt: ago(5_000) });

      expect(await copies(s, orderId)).toEqual({
        copies: [{ copy_label: 'single', state: { state: 'not_printed', reason: 'failed' } }],
      });
    });

    it('the newest job of a copy counts', async () => {
      const s = await shop('Exemplare neuester');
      const deviceId = await printer(s);
      const reprinted = await order(s);
      await job(s, reprinted, deviceId, { status: 'failed', createdAt: ago(300_000) });
      await job(s, reprinted, deviceId, {
        status: 'printed',
        createdAt: ago(100_000),
        confirmedAt: ago(90_000),
      });
      const again = await order(s);
      await job(s, again, deviceId, {
        status: 'printed',
        createdAt: ago(300_000),
        confirmedAt: ago(290_000),
      });
      await job(s, again, deviceId, { status: 'queued', createdAt: ago(40_000) });

      expect(await copies(s, reprinted)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'printed', at: ago(90_000).toISOString() } },
        ],
      });
      expect(await copies(s, again)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'still_waiting' } },
        ],
      });
    });

    it('a withdrawn newest job counts as not requested', async () => {
      const s = await shop('Exemplare zurueckgezogen');
      const deviceId = await printer(s);
      const orderId = await order(s);
      await job(s, orderId, deviceId, {
        status: 'printed',
        createdAt: ago(300_000),
        confirmedAt: ago(290_000),
      });
      await job(s, orderId, deviceId, { status: 'withdrawn', createdAt: ago(200_000) });

      expect(await copies(s, orderId)).toEqual({
        copies: [{ copy_label: 'single', state: { state: 'not_requested' } }],
      });
    });

    it('an unknown order is null', async () => {
      const s = await shop('Exemplare unbekannt');
      await printer(s);

      expect(await copies(s, randomUUID())).toBeNull();
    });

    it('an order of B is null for A, even with a job of B waiting', async () => {
      const a = await shop('Exemplare Zwei A');
      const b = await shop('Exemplare Zwei B');
      await printer(a);
      const printerB = await printer(b);
      const orderB = await order(b);
      await job(b, orderB, printerB, { status: 'queued', createdAt: ago(45_000) });

      expect(await copies(a, orderB)).toBeNull();
      // Kontrolle: B selbst sieht sein Exemplar.
      expect(await copies(b, orderB)).toEqual({
        copies: [
          { copy_label: 'single', state: { state: 'not_printed', reason: 'still_waiting' } },
        ],
      });
    });
  });
});
