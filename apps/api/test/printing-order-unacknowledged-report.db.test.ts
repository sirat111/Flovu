import type { EventRegistry } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { findOverduePrintJobs, JOB_OVERDUE_REPORT_MS } from '@fluvo/module-printing';
import type { ErrorReport } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import { manualTicker } from './helpers/manual-ticker.js';
import {
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
  setPrinterHealth,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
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
  placeAiOrder,
  PRINT_TIMER,
  PRINTED_EVENT,
  PRINTER_ADDED,
  printRegistry,
  revokePrinter,
  timerAndDispatch,
  timerPass,
} from './helpers/unacknowledged-print-fixture.js';

// Ein fehlender oder gestoerter Drucker wird gemeldet, nicht verschluckt (FA-06 2a, ADR 0060). Ohne aktiven Drucker
// entsteht kein `order.printed_unacknowledged` — „gedruckt“ waere unwahr —, sondern eine Meldung je Vorfall: Wiederholte
// Takte schweigen, bis nichts mehr faellig ist oder ein Drucker da war. Kommt innerhalb der 60 Minuten ein Drucker dazu,
// druckt der Bon noch. Geht der letzte Drucker zwischen Ereignis und Zustellung verloren, meldet es der Handler wie beim
// Quittieren. Ist ein Drucker da, aber ausgeschaltet, wartet der Auftrag, und der Waechter des Drucks nennt ihn.

const DUE = afterOrder(DUE_MS);

describe('an order nobody acknowledges and no working printer', () => {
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

  const jobsOf = (restaurant: PrintingRestaurant, orderId?: string) =>
    printJobsOf(reader, restaurant.tenantId, orderId);

  const eventsOf = (restaurant: PrintingRestaurant, orderId: string) =>
    eventTypesOf(reader, restaurant.tenantId, orderId);

  function noPrinter(restaurant: PrintingRestaurant) {
    return {
      moduleKey: 'printing',
      timer: PRINT_TIMER,
      tenantId: restaurant.tenantId,
      code: 'no_printer',
    };
  }

  async function noticesAt(
    registry: EventRegistry,
    restaurant: PrintingRestaurant,
    at: Date,
  ): Promise<readonly unknown[]> {
    return (await timerAndDispatch(registry, [restaurant.tenantId], at)).notices;
  }

  it('without a printer records nothing and reports once over several passes', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist ohne Drucker');
    // Ein widerrufener Drucker zaehlt nicht.
    await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      revokedAt: new Date('2026-09-02T08:00:00.000Z'),
    });
    const registry = printRegistry([restaurant.tenantId]);
    const first = await placeAiOrder(restaurant, 'delivery');
    // Wird im selben Vorfall faellig: keine zweite Meldung.
    const second = await placeAiOrder(restaurant, 'takeaway', afterOrder(5_000));

    expect(await noticesAt(registry, restaurant, afterOrder(DUE_MS - 1))).toEqual([]);
    expect(await noticesAt(registry, restaurant, DUE)).toEqual([noPrinter(restaurant)]);
    expect(await noticesAt(registry, restaurant, afterOrder(DUE_MS + 5_000))).toEqual([]);
    expect(await noticesAt(registry, restaurant, afterOrder(DUE_MS + 10_000))).toEqual([]);

    for (const orderId of [first, second]) {
      expect(await eventsOf(restaurant, orderId)).toEqual(['order.created']);
    }
    expect(await jobsOf(restaurant)).toEqual([]);
  });

  it('a new incident reports again after nothing was due in between', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist neuer Vorfall');
    const registry = printRegistry([restaurant.tenantId]);
    const orderId = await placeAiOrder(restaurant, 'takeaway');
    expect(await noticesAt(registry, restaurant, DUE)).toEqual([noPrinter(restaurant)]);
    await acknowledge(restaurant, orderId, DUE);
    expect((await timerPass(registry, afterOrder(DUE_MS + 5_000))).notices).toEqual([]);

    await placeAiOrder(restaurant, 'takeaway', afterOrder(10 * MINUTE_MS));
    const next = afterOrder(10 * MINUTE_MS + DUE_MS);

    expect((await timerPass(registry, next)).notices).toEqual([noPrinter(restaurant)]);
    expect((await timerPass(registry, next)).notices).toEqual([]);
  });

  it('a printer added within the sixty minutes still prints the bon, and losing it is a new incident', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist Drucker kommt');
    const registry = printRegistry([restaurant.tenantId]);
    const orderId = await placeAiOrder(restaurant, 'delivery');
    expect(await noticesAt(registry, restaurant, DUE)).toEqual([noPrinter(restaurant)]);

    const printer = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: afterOrder(20 * MINUTE_MS),
    });
    expect(await noticesAt(registry, restaurant, afterOrder(30 * MINUTE_MS))).toEqual([]);

    const jobs = await jobsOf(restaurant, orderId);
    expect(jobs.map((job) => [job.copy_label, job.device_id, job.triggered_by])).toEqual([
      ['fahrer_kunde', printer, 'timeout'],
      ['station', printer, 'timeout'],
    ]);
    expect(await eventsOf(restaurant, orderId)).toEqual(['order.created', PRINTED_EVENT]);

    await revokePrinter(migrator, restaurant.tenantId, printer, afterOrder(31 * MINUTE_MS));
    await placeAiOrder(restaurant, 'takeaway', afterOrder(32 * MINUTE_MS));
    expect(await noticesAt(registry, restaurant, afterOrder(32 * MINUTE_MS + DUE_MS))).toEqual([
      noPrinter(restaurant),
    ]);
  });

  it('a printer revoked between the event and its delivery is reported with ids only', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist Drucker geht');
    const ids = [restaurant.tenantId];
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placeAiOrder(restaurant, 'delivery');
    const reports: { readonly kind: string; readonly context: unknown }[] = [];
    const registry = printRegistry(ids, {
      report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    });
    expect((await timerPass(registry, DUE)).notices).toEqual([]);
    await revokePrinter(migrator, restaurant.tenantId, printer, DUE);

    const output = await consoleOutputOf(() => dispatchPass(registry, ids, DUE));

    expect(await jobsOf(restaurant, orderId)).toEqual([]);
    expect(reports).toEqual([
      {
        kind: 'server.print_unacknowledged_skipped',
        context: expect.objectContaining({
          tenantId: restaurant.tenantId,
          orderId,
          module: 'printing',
          errorType: 'no_printer',
        }),
      },
    ]);
    expect(output).toContain('print_first_bon_skipped');
    const written = `${output}${JSON.stringify(reports)}`;
    expect(written).not.toContain(CONTACT_NAME);
    expect(written).not.toContain(CONTACT_PHONE_DIGITS);
  });

  it('the running server sends the missing printer to the report path, once', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist Meldeweg');
    await placeAiOrder(restaurant, 'delivery');
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const app = buildApp({
      deps: movableClock(DUE).deps,
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      timers: { ticker: ticks.ticker },
      registry: printRegistry([restaurant.tenantId]),
    });
    try {
      await app.ready();
      expect(ticks.scheduled()).toEqual([5_000]);
      await ticks.fire();
      await ticks.fire();
    } finally {
      await app.close();
    }

    expect(reports).toEqual([
      expect.objectContaining({
        source: 'server',
        kind: 'server.print_unacknowledged_skipped',
        error_type: 'no_printer',
        route: 'none',
        tenant_id: restaurant.tenantId,
        module: 'printing',
      }),
    ]);
    const text = `${lines.join('')}${JSON.stringify(reports)}`;
    expect(text).toContain('no_printer');
    expect(text).not.toContain(CONTACT_NAME);
    expect(text).not.toContain(CONTACT_PHONE_DIGITS);
  });

  it('a printer that is switched off keeps the job waiting, and the print watch names it', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Frist Drucker aus');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    await setPrinterHealth(migrator, restaurant.tenantId, printer, {
      lastSeenAt: null,
      condition: null,
      conditionAt: null,
    });
    const orderId = await placeAiOrder(restaurant, 'takeaway');

    expect(await noticesAt(printRegistry([restaurant.tenantId]), restaurant, DUE)).toEqual([]);

    expect((await jobsOf(restaurant, orderId)).map((job) => job.status)).toEqual(['queued']);
    // Wie lange der Auftrag wartet, misst der Waechter an der Zeit, die die Datenbank ihm gab.
    const queued = await runAsTenant(reader, restaurant.tenantId, async () => {
      const res = await reader.query<{ id: string; created_at: Date }>(
        `select id, created_at from print_jobs where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
    if (queued === undefined) throw new Error('the order has no print job');
    const overdueAt = (waitedMs: number) =>
      withTenant(restaurant.tenantId, (tx) =>
        findOverduePrintJobs(
          tx,
          restaurant.tenantId,
          new Date(queued.created_at.getTime() + waitedMs),
          10,
        ),
      );
    expect(await overdueAt(JOB_OVERDUE_REPORT_MS - 1_000)).toEqual([]);
    expect(await overdueAt(JOB_OVERDUE_REPORT_MS + 1_000)).toEqual([
      {
        jobId: queued.id,
        tenantId: restaurant.tenantId,
        orderId,
        errorType: 'printer_silent',
      },
    ]);
  });
});
