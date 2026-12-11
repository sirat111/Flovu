import { acknowledgeOrder, runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { AcknowledgeOrderResult, DispatchedEvent } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import {
  endOrder,
  orderInput,
  placeOrder,
  printJobsOf,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  STAFF,
  type OrderKind,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';

// Bon nach dem Quittieren (ADR 0010, ADR 0056 Punkt 6): Eine Bestellung, die nicht quittiert angelegt wurde — so legt die
// Telefon-KI an —, bekommt beim Zustellen von `order.created` keinen Druckauftrag. Ihre Erstdrucke entstehen erst mit
// `order.acknowledged`,
// je Exemplar der heutigen Bestellart einer: Lieferung `station` und `fahrer_kunde`, sonst `single`; Erstdruck der
// aktuellen Fassung, ausgeloest durch die Quittierung, am aeltesten nicht widerrufenen Drucker. Entschieden wird am
// Stand der Bestellung, nie am Kanal (Regel 3).
//  - Doppeltes Quittieren oder eine erneute Zustellung des Ereignisses legt keinen weiteren Auftrag an.
//  - Ist die Bestellung beim Zustellen schon storniert oder beendet, entsteht nichts. Ohne Drucker entsteht nichts,
//    und die Zustellung gilt trotzdem als erledigt.
//  - Wechselt die Bestellart vor dem Quittieren, druckt die heutige Art.
//  - Eine quittiert angelegte Bestellung (Annahme von Hand) druckt weiter genau einmal, beim Anlegen.
//  - Wird quittiert, bevor `order.created` zugestellt ist, entsteht trotzdem je Exemplar genau ein Auftrag; ist sie bis
//    zur ersten Zustellung schon storniert oder uebergeben, entsteht keiner. Eine quittiert angelegte Bestellung
//    druckt dagegen beim Anlegen, auch wenn sie vor der ersten Zustellung uebergeben ist.
// Zwei Restaurants: Die Quittierung in A druckt nur in A, am Drucker von A. Keine Personendaten in Logzeilen (Regel 8).
// Jeder Durchlauf bleibt ueber `listTenants` im eigenen, frischen Restaurant; gelesen als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:02:00.000Z');
const T2 = new Date('2026-10-06T10:04:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
// Kontaktdaten aus `orderInput`; erscheinen nie in einer Logzeile.
const CONTACT_NAME = 'Testkunde Druck (erfunden)';
const CONTACT_PHONE_DIGITS = '493023125128';

function depsAt(at: Date) {
  return { now: () => at, newId: () => randomUUID() };
}

describe('printing module prints an order that was not acknowledged when it is acknowledged', () => {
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

  // Eine Bestellung wie von der Telefon-KI: Kanal `voice`, nicht quittiert. Ihr `order.created` ist schon zugestellt,
  // ohne Auftrag; was danach druckt, kommt von der Quittierung.
  async function placeAiOrder(restaurant: PrintingRestaurant, kind: OrderKind): Promise<string> {
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, kind, { channel: 'voice' }),
      T0,
    );
    const summary = await runDispatchPass(createModuleRegistry(), {
      now: () => T0,
      listTenants: () => Promise.resolve([restaurant.tenantId]),
    });
    if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    return orderId;
  }

  async function acknowledge(
    restaurant: PrintingRestaurant,
    orderId: string,
    at: Date = T1,
  ): Promise<AcknowledgeOrderResult> {
    return withTenant(restaurant.tenantId, (tx) =>
      acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, depsAt(at)),
    );
  }

  async function pass(
    tenantIds: readonly string[],
    captured: DispatchedEvent[] = [],
  ): Promise<{ readonly dispatched: number; readonly errored: number }> {
    return runDispatchPass(serverRegistryWithProbe(captured, 'order.acknowledged'), {
      now: () => T2,
      listTenants: () => Promise.resolve([...tenantIds]),
    });
  }

  async function ackOutboxStatus(tenantId: string, orderId: string): Promise<string | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ status: string }>(
        `select d.status
           from event_dispatch d
           join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
          where e.order_id = $1 and e.type = 'order.acknowledged'`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
  }

  function capturedAck(captured: readonly DispatchedEvent[], orderId: string): DispatchedEvent {
    const event = captured.find(
      (candidate) => candidate.order_id === orderId && candidate.type === 'order.acknowledged',
    );
    if (event === undefined) throw new Error('order.acknowledged was not delivered');
    return event;
  }

  // Alles, was waehrend `run` auf die Konsole geht, als Text; geschrieben wird dabei nichts.
  async function consoleOutputOf(run: () => Promise<void>): Promise<string> {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      await run();
      return [...err.mock.calls, ...out.mock.calls].map(([chunk]) => String(chunk)).join('\n');
    } finally {
      err.mockRestore();
      out.mockRestore();
    }
  }

  it('an AI delivery gets no job when created, and a station and a driver/customer copy once acknowledged', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Quittiert Lieferung');
    const orderId = await placeAiOrder(restaurant, 'delivery');
    await pass([restaurant.tenantId]);
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);

    expect(await acknowledge(restaurant, orderId)).toEqual({
      ok: true,
      acknowledged: true,
      changed: true,
    });
    const summary = await pass([restaurant.tenantId]);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => job.copy_label)).toEqual(['fahrer_kunde', 'station']);
    for (const job of jobs) {
      expect(job).toMatchObject({
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        device_id: printer,
        bon_type: 'initial',
        revision: 1,
        status: 'queued',
        triggered_by: 'ack',
      });
    }
    expect(new Set(jobs.map((job) => job.idempotency_key)).size).toBe(2);
  });

  it.each(['takeaway', 'pickup'] as const)(
    'an AI %s gets a single copy once acknowledged',
    async (kind) => {
      const { restaurant, printer } = await restaurantWithPrinter(`Quittiert ${kind}`);
      const orderId = await placeAiOrder(restaurant, kind);
      await acknowledge(restaurant, orderId);

      await pass([restaurant.tenantId]);

      const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        order_id: orderId,
        device_id: printer,
        copy_label: 'single',
        bon_type: 'initial',
        revision: 1,
        status: 'queued',
        triggered_by: 'ack',
      });
    },
  );

  it('acknowledging twice gives one job per copy', async () => {
    const { restaurant } = await restaurantWithPrinter('Zweimal quittiert');
    const orderId = await placeAiOrder(restaurant, 'delivery');
    await acknowledge(restaurant, orderId, T1);
    expect(await acknowledge(restaurant, orderId, T2)).toEqual({
      ok: true,
      acknowledged: true,
      changed: false,
    });

    await pass([restaurant.tenantId]);
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toHaveLength(2);
  });

  it('a second delivery of order.acknowledged adds no job', async () => {
    const { restaurant } = await restaurantWithPrinter('Quittiert doppelt zugestellt');
    const orderId = await placeAiOrder(restaurant, 'delivery');
    await acknowledge(restaurant, orderId);
    const captured: DispatchedEvent[] = [];
    await pass([restaurant.tenantId], captured);
    const before = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(before).toHaveLength(2);

    const event = capturedAck(captured, orderId);
    // Wie nach einem Absturz zwischen Handler und `dispatched`: dasselbe Ereignis noch zweimal.
    expect(await redeliverToPrinting(event)).toBe(1);
    await redeliverToPrinting(event);

    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual(before);
  });

  it('a second pass adds no job', async () => {
    const { restaurant } = await restaurantWithPrinter('Quittiert zweiter Durchlauf');
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    await acknowledge(restaurant, orderId);
    await pass([restaurant.tenantId]);
    const before = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(before).toHaveLength(1);

    expect(await pass([restaurant.tenantId])).toMatchObject({ dispatched: 0, errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual(before);
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['handed over', 'handed_over'],
  ] as const)(
    'an order %s before the acknowledgement is delivered prints nothing',
    async (_label, end) => {
      const { restaurant } = await restaurantWithPrinter(`Quittiert dann ${end}`);
      const orderId = await placeAiOrder(restaurant, 'takeaway');
      await acknowledge(restaurant, orderId);
      await endOrder(restaurant, orderId, end, T1);
      const captured: DispatchedEvent[] = [];

      const summary = await pass([restaurant.tenantId], captured);

      expect(summary).toMatchObject({ errored: 0 });
      expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
      expect(await ackOutboxStatus(restaurant.tenantId, orderId)).toBe('dispatched');
      await redeliverToPrinting(capturedAck(captured, orderId));
      expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    },
  );

  it('without a printer queues nothing, does not fail, and finishes the delivery', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Quittiert ohne Drucker');
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      revokedAt: new Date('2026-09-02T08:00:00.000Z'),
    });
    const orderId = await placeAiOrder(restaurant, 'delivery');
    await acknowledge(restaurant, orderId);
    const captured: DispatchedEvent[] = [];

    const summary = await pass([restaurant.tenantId], captured);

    expect(summary).toMatchObject({ errored: 0 });
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    expect(await ackOutboxStatus(restaurant.tenantId, orderId)).toBe('dispatched');
    await expect(redeliverToPrinting(capturedAck(captured, orderId))).resolves.toBe(1);
    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
  });

  it('prints the copies of the order type of today when the type changed before the acknowledgement', async () => {
    const { restaurant } = await restaurantWithPrinter('Quittiert nach Artwechsel');
    const orderId = await placeAiOrder(restaurant, 'delivery');
    await amendOrderType(restaurant, orderId, 'takeaway', T1);
    await acknowledge(restaurant, orderId, T1);

    await pass([restaurant.tenantId]);

    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => [job.copy_label, job.bon_type, job.status])).toEqual([
      ['single', 'initial', 'queued'],
    ]);
  });

  it('an order acknowledged at creation prints exactly once, at creation, also when acknowledged again', async () => {
    const { restaurant } = await restaurantWithPrinter('Von Hand quittiert');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { acknowledged: true }),
      T0,
    );
    await pass([restaurant.tenantId]);
    const before = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(before).toHaveLength(2);

    expect(await acknowledge(restaurant, orderId)).toMatchObject({ ok: true, changed: false });
    await pass([restaurant.tenantId]);

    expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual(before);
  });

  it('writes no name and no phone number to the console while printing on acknowledgement', async () => {
    const { restaurant } = await restaurantWithPrinter('Quittiert Logzeilen');
    const printed = await placeAiOrder(restaurant, 'delivery');
    const cancelled = await placeAiOrder(restaurant, 'takeaway');
    await acknowledge(restaurant, printed);
    await acknowledge(restaurant, cancelled);
    await endOrder(restaurant, cancelled, 'cancelled', T1);

    const output = await consoleOutputOf(async () => {
      await pass([restaurant.tenantId]);
    });

    expect(await printJobsOf(reader, restaurant.tenantId, printed)).toHaveLength(2);
    expect(output).not.toContain(CONTACT_NAME);
    expect(output.replace(/\D/g, '')).not.toContain(CONTACT_PHONE_DIGITS);
  });

  it('acknowledged before order.created is delivered, one pass queues exactly one job per copy', async () => {
    const { restaurant } = await restaurantWithPrinter('Quittiert vor Zustellung');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'delivery', { channel: 'voice' }),
      T0,
    );
    await acknowledge(restaurant, orderId);

    expect(await pass([restaurant.tenantId])).toMatchObject({ dispatched: 2, errored: 0 });

    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => [job.copy_label, job.status])).toEqual([
      ['fahrer_kunde', 'queued'],
      ['station', 'queued'],
    ]);
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['handed over', 'handed_over'],
  ] as const)(
    'acknowledged and %s before the first pass, neither order.created nor the acknowledgement queues a job',
    async (_label, end) => {
      const { restaurant } = await restaurantWithPrinter(`Quittiert und ${end} vor Zustellung`);
      const orderId = await placeOrder(
        restaurant,
        orderInput(restaurant, 'takeaway', { channel: 'voice' }),
        T0,
      );
      await acknowledge(restaurant, orderId);
      await endOrder(restaurant, orderId, end, T1);

      const summary = await pass([restaurant.tenantId]);

      expect(summary).toMatchObject({ errored: 0 });
      expect(await printJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    },
  );

  it('an order acknowledged at creation and handed over before the first pass still prints at creation', async () => {
    const { restaurant } = await restaurantWithPrinter('Von Hand quittiert und uebergeben');
    const orderId = await placeOrder(
      restaurant,
      orderInput(restaurant, 'takeaway', { acknowledged: true }),
      T0,
    );
    await endOrder(restaurant, orderId, 'handed_over', T1);

    await pass([restaurant.tenantId]);

    const jobs = await printJobsOf(reader, restaurant.tenantId, orderId);
    expect(jobs.map((job) => [job.copy_label, job.status])).toEqual([['single', 'queued']]);
  });

  // Ohne aktiven Drucker entfaellt der Bon einer quittierten Bestellung nicht still: eine Warnzeile und eine Meldung,
  // wie beim Nachdruck, nur mit Kennungen. Haelt die Ende-Regel den Bon zurueck, nennt eine Info-Zeile die Bestellung.
  describe('what the acknowledgement leaves without a bon', () => {
    interface Reported {
      readonly kind: string;
      readonly context: unknown;
    }

    async function passReporting(
      tenantId: string,
    ): Promise<{ readonly reports: Reported[]; readonly lines: Record<string, unknown>[] }> {
      const reports: Reported[] = [];
      const registry = createModuleRegistry({
        report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
      });
      const output = await consoleOutputOf(async () => {
        await runDispatchPass(registry, {
          now: () => T2,
          listTenants: () => Promise.resolve([tenantId]),
        });
      });
      const lines = output
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line): Record<string, unknown> => {
          const parsed: unknown = JSON.parse(line);
          return typeof parsed === 'object' && parsed !== null ? { ...parsed } : {};
        });
      return { reports, lines };
    }

    it('without an active printer warns once and reports it with ids only', async () => {
      const restaurant = await seedPrintingRestaurant(migrator, 'Quittiert ohne Drucker Meldung');
      const orderId = await placeAiOrder(restaurant, 'delivery');
      await acknowledge(restaurant, orderId);

      const { reports, lines } = await passReporting(restaurant.tenantId);

      const skipped = lines.filter((line) => line['event'] === 'print_first_bon_skipped');
      expect(skipped).toEqual([
        expect.objectContaining({
          level: 'warn',
          reason: 'no_printer',
          tenant_id: restaurant.tenantId,
          order_id: orderId,
        }),
      ]);
      expect(reports).toEqual([
        {
          kind: 'server.print_first_bon_skipped',
          context: expect.objectContaining({
            tenantId: restaurant.tenantId,
            orderId,
            module: 'printing',
            errorType: 'no_printer',
          }),
        },
      ]);
      expect(JSON.stringify(lines)).not.toContain(CONTACT_NAME);
    });

    it('an order ended before the acknowledgement is delivered writes an info line with the order', async () => {
      const { restaurant } = await restaurantWithPrinter('Quittiert dann beendet Zeile');
      const orderId = await placeAiOrder(restaurant, 'takeaway');
      await acknowledge(restaurant, orderId);
      await endOrder(restaurant, orderId, 'cancelled', T1);

      const { reports, lines } = await passReporting(restaurant.tenantId);

      expect(lines.filter((line) => line['event'] === 'print_first_bon_skipped')).toEqual([
        expect.objectContaining({ level: 'info', reason: 'order_ended', order_id: orderId }),
      ]);
      expect(reports).toEqual([]);
    });
  });

  describe('two restaurants', () => {
    it('acknowledging in A queues jobs only in A, on the printer of A, and B gets none', async () => {
      const a = await seedPrintingRestaurant(migrator, 'Quittiert Mandant A');
      const b = await seedPrintingRestaurant(migrator, 'Quittiert Mandant B');
      // Der Drucker von B ist aelter: eine Wahl ohne Tenant-Grenze fiele auf ihn.
      const printerB = await seedPrinter(migrator, b.tenantId, {
        createdAt: new Date('2026-08-01T08:00:00.000Z'),
      });
      const printerA = await seedPrinter(migrator, a.tenantId, { createdAt: PRINTER_ADDED });
      const orderA = await placeAiOrder(a, 'delivery');
      const orderB = await placeAiOrder(b, 'delivery');
      await acknowledge(a, orderA);

      const summary = await runDispatchPass(createModuleRegistry(), {
        now: () => T2,
        listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
      });

      expect(summary).toMatchObject({ errored: 0 });
      const jobsA = await printJobsOf(reader, a.tenantId);
      expect(jobsA).toHaveLength(2);
      for (const job of jobsA) {
        expect(job).toMatchObject({ tenant_id: a.tenantId, order_id: orderA, device_id: printerA });
      }
      expect(await printJobsOf(reader, b.tenantId)).toEqual([]);
      expect(await printJobsOf(reader, b.tenantId, orderB)).toEqual([]);
      expect(jobsA.some((job) => job.device_id === printerB)).toBe(false);
    });

    it('B cannot acknowledge an order of A, so nothing prints anywhere', async () => {
      const a = await seedPrintingRestaurant(migrator, 'Quittiert fremd A');
      const b = await seedPrintingRestaurant(migrator, 'Quittiert fremd B');
      await seedPrinter(migrator, a.tenantId, { createdAt: PRINTER_ADDED });
      await seedPrinter(migrator, b.tenantId, { createdAt: PRINTER_ADDED });
      const orderA = await placeAiOrder(a, 'takeaway');

      expect(await acknowledge(b, orderA)).toEqual({ ok: false, error: 'not_found' });
      await runDispatchPass(createModuleRegistry(), {
        now: () => T2,
        listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
      });

      expect(await printJobsOf(reader, a.tenantId)).toEqual([]);
      expect(await printJobsOf(reader, b.tenantId)).toEqual([]);
    });
  });
});
