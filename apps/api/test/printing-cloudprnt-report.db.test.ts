import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { encodeStarPrnt, starCloudPrnt, type PrintProvider } from '@fluvo/module-printing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  placePrintedOrder,
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { tapReprint } from './helpers/reprint-fixture.js';
import { testPrinter, type TestPrinter } from './helpers/test-printer.js';
import { searchableFor } from './helpers/control-values.js';

// Ein Auftrag, der beim Abholen nicht druckbar ist, ist endgueltig `failed`: Der Bon kommt nie, auch kein
// Nachdruck. Deshalb geht dieser Fehlschlag ausser ins Log auch an den Meldeweg (ADR 0060), wie eine endgueltig
// gescheiterte Zustellung des Verteilers — genau eine Meldung je Auftrag, fuer jede Bon-Art. Sie traegt nur Kennungen
// und den festen Grund, nie die Meldung des Renderns (sie kann Bon-Inhalt tragen) und keine Geraete-ID.
// Beobachtet wird an der Anschlussstelle (`errorReporter`). Gelesen und geschrieben wird als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const LONG_AGO = new Date('2026-01-01T08:00:00.000Z');
// Eine Meldung, wie sie ein Fehler beim Kodieren tragen koennte: mit Bon-Inhalt.
const RENDER_MESSAGE = 'Testkunde Druck (erfunden) +49 30 23125 128 GESAMT';
const KIND = 'server.print_job_unprintable';

describe('CloudPRNT reports a job that cannot be printed to the error reporting path', () => {
  let migrator: DbClient;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Ein Adapter, der beim `failingCall`-ten Kodieren wirft und sonst wie der Star-Adapter arbeitet.
  function failingOnCall(failingCall: number): PrintProvider {
    let calls = 0;
    return {
      ...starCloudPrnt,
      encode(lines) {
        calls += 1;
        if (calls === failingCall) throw new Error(RENDER_MESSAGE);
        return encodeStarPrnt(lines);
      },
    };
  }

  async function setup(
    label: string,
    provider: PrintProvider = starCloudPrnt,
  ): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly credentials: PrinterCredentials;
    readonly printer: TestPrinter;
    readonly reports: ErrorReport[];
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const reports: ErrorReport[] = [];
    const app = buildApp({
      deps: movableClock(T0).deps,
      printProvider: provider,
      errorReporter: () => ({ report: (report: ErrorReport) => void reports.push(report) }),
    });
    apps.push(app);
    return { restaurant, credentials, printer: testPrinter(app, credentials), reports };
  }

  function expectOneReport(
    reports: readonly ErrorReport[],
    expected: { readonly tenantId: string; readonly orderId: string; readonly reason: string },
  ): void {
    expect(reports).toHaveLength(1);
    const [report] = reports;
    expect(report).toEqual({
      report_id: expect.any(String),
      source: 'server',
      kind: KIND,
      error_type: expected.reason,
      route: '/api/cloudprnt',
      version: 'dev',
      at: T0.toISOString(),
      tenant_id: expected.tenantId,
      order_id: expected.orderId,
      module: 'printing',
    });
  }

  it('an initial job whose rendering throws: one report with the fixed reason and ids, never the message', async () => {
    const { restaurant, printer, reports } = await setup('Meldung Erstdruck', failingOnCall(1));
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);

    const failed = await printer.fetchJob();

    expect(failed.statusCode).toBe(404);
    expectOneReport(reports, { tenantId: restaurant.tenantId, orderId, reason: 'render_failed' });
    expect(JSON.stringify(reports)).not.toContain('Testkunde');
    expect(searchableFor(JSON.stringify(reports), '23125')).not.toContain('23125');
  });

  it('a reprint job whose rendering throws is reported the same way', async () => {
    const { restaurant, printer, reports } = await setup('Meldung Nachdruck', failingOnCall(2));
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect(await printer.printNext()).not.toBeNull();
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await deliverPendingEvents(restaurant.tenantId, T1);

    const failed = await printer.fetchJob();

    expect(failed.statusCode).toBe(404);
    expectOneReport(reports, { tenantId: restaurant.tenantId, orderId, reason: 'render_failed' });
    expect(JSON.stringify(reports)).not.toContain('GESAMT');
  });

  it('a changed job whose rendering throws is reported the same way', async () => {
    const { restaurant, credentials, printer, reports } = await setup(
      'Meldung geaendert',
      failingOnCall(1),
    );
    const orderId = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
    await seedPrintJob(migrator, restaurant.tenantId, {
      orderId,
      deviceId: credentials.deviceId,
      copyLabel: 'single',
      bonType: 'changed',
      status: 'queued',
      createdAt: LONG_AGO,
    });

    const failed = await printer.fetchJob();

    expect(failed.statusCode).toBe(404);
    expectOneReport(reports, { tenantId: restaurant.tenantId, orderId, reason: 'render_failed' });
  });

  it('a job the printer reports as failed: one report with ids only, never the code of the printer', async () => {
    const { restaurant, printer, reports } = await setup('Meldung abgelehnt');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect((await printer.fetchJob()).statusCode).toBe(200);

    const confirmed = await printer.confirm('510%20Printer%20error');

    expect(confirmed.statusCode).toBe(200);
    expect(reports).toEqual([
      {
        report_id: expect.any(String),
        source: 'server',
        kind: 'server.print_job_failed',
        error_type: 'printer_reported_failure',
        route: '/api/cloudprnt',
        version: 'dev',
        at: T0.toISOString(),
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        module: 'printing',
      },
    ]);
  });

  it('a confirmation that only asks to try again reports nothing', async () => {
    const { restaurant, printer, reports } = await setup('Meldung erneut');
    await placePrintedOrder(restaurant, 'takeaway', T0);
    expect((await printer.fetchJob()).statusCode).toBe(200);

    expect((await printer.confirm('410%20Out%20of%20paper')).statusCode).toBe(200);

    expect(reports).toEqual([]);
  });

  it('a printed job and an empty queue report nothing', async () => {
    const { restaurant, printer, reports } = await setup('Meldung keine');
    await placePrintedOrder(restaurant, 'takeaway', T0);

    expect(await printer.printNext()).not.toBeNull();
    expect((await printer.fetchJob()).statusCode).toBe(404);

    expect(reports).toEqual([]);
  });
});
