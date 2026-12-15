import { amendOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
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
  seedPrintJob,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  STAFF,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff } from './helpers/reprint-fixture.js';
import { OK_CODE, testPrinter, type TestPrinter } from './helpers/test-printer.js';
import { searchableFor } from './helpers/control-values.js';

// Der Drucker fragt erneut, bevor er druckt (ADR 0009, ADR 0056 Punkt 6). Der Verteiler läuft nach dem Storno erst
// später; bis dahin wartet der Auftrag noch. Abfrage und Abholen sehen deshalb selbst auf die Bestellung: Eine
// stornierte Bestellung meldet keinen bereiten Auftrag, und das Abholen zieht ihren Auftrag zurück (`withdrawn`) und
// gibt den nächsten heraus — auch einen schon abgeholten, den der Drucker nach Stromausfall erneut holt. Ebenso ein
// Exemplar, das nach einem Wechsel der Bestellart nicht mehr zur Bestellung passt: zurückgezogen, nicht `failed`, und
// ohne Meldung, denn nichts ist kaputt. Die Logzeile `cloudprnt.job_withdrawn` trägt nur Kennungen.
//
// Gelesen wird als `fluvo_app` unter RLS. Jeder Test hat sein eigenes Restaurant. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function linesWithEvent(lines: readonly string[], event: string): Record<string, unknown>[] {
  return lines
    .map((line): unknown => JSON.parse(line))
    .filter(
      (parsed): parsed is object =>
        typeof parsed === 'object' && parsed !== null && Reflect.get(parsed, 'event') === event,
    )
    .map((parsed) => Object.fromEntries(Object.entries(parsed)));
}

describe('CloudPRNT checks the order again before it hands out a job', () => {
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
    readonly printer: TestPrinter;
    readonly lines: string[];
    readonly reports: ErrorReport[];
  }

  async function setup(label: string): Promise<Setup> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const credentials = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildApp({
      deps: movableClock(T0).deps,
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report: ErrorReport) => void reports.push(report) }),
    });
    apps.push(app);
    return { restaurant, credentials, printer: testPrinter(app, credentials), lines, reports };
  }

  async function statusesOf(
    tenantId: string,
  ): Promise<
    readonly { readonly order_id: string; readonly copy: string; readonly status: string }[]
  > {
    const states = await printJobStates(reader, tenantId);
    return states.map((job) => ({
      order_id: job.order_id,
      copy: job.copy_label,
      status: job.status,
    }));
  }

  async function jobIdsOf(tenantId: string, orderId: string): Promise<readonly string[]> {
    const states = await printJobStates(reader, tenantId);
    return states.filter((job) => job.order_id === orderId).map((job) => job.id);
  }

  it('cancelled before the dispatcher ran: poll says nothing is ready, GET is 404, the job is withdrawn and logged with ids only', async () => {
    const { restaurant, credentials, printer, lines, reports } =
      await setup('Storno ohne Verteiler');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await cancelByStaff(restaurant.tenantId, orderId, T1);
    const [jobId] = await jobIdsOf(restaurant.tenantId, orderId);

    expect((await printer.poll()).json()).toMatchObject({ jobReady: false });
    const fetched = await printer.fetchJob();

    expect(fetched.statusCode).toBe(404);
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'single', status: 'withdrawn' },
    ]);
    const withdrawn = linesWithEvent(lines, 'cloudprnt.job_withdrawn');
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]).toMatchObject({
      job_id: jobId,
      order_id: orderId,
      tenant_id: restaurant.tenantId,
      device_id: credentials.deviceId,
    });
    expect(JSON.stringify(withdrawn)).not.toContain('Testkunde');
    expect(searchableFor(JSON.stringify(withdrawn), '23125')).not.toContain('23125');
    expect(linesWithEvent(lines, 'cloudprnt.job_unprintable')).toEqual([]);
    expect(reports).toEqual([]);
  });

  it('a fetched job of an order cancelled since is not handed out again; a later DELETE confirms nothing', async () => {
    const { restaurant, printer, lines } = await setup('Storno abgeholt');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect((await printer.fetchJob()).statusCode).toBe(200);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    // Der Drucker holt nach einem Stromausfall erneut.
    const again = await printer.fetchJob();

    expect(again.statusCode).toBe(404);
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'single', status: 'withdrawn' },
    ]);

    const confirmed = await printer.confirm(OK_CODE);

    expect(confirmed.statusCode).toBe(200);
    expect(linesWithEvent(lines, 'cloudprnt.confirm_without_job')).toHaveLength(1);
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'single', status: 'withdrawn' },
    ]);
  });

  it('a changed bon of an order handed over since: poll says nothing is ready, GET withdraws it', async () => {
    const { restaurant, credentials, printer } = await setup('Geänderter Bon übergeben');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect((await printer.fetchJob()).statusCode).toBe(200);
    expect((await printer.confirm(OK_CODE)).statusCode).toBe(200);
    await seedPrintJob(migrator, restaurant.tenantId, {
      orderId,
      deviceId: credentials.deviceId,
      copyLabel: 'single',
      bonType: 'changed',
      status: 'queued',
      createdAt: T1,
    });
    await endOrder(restaurant, orderId, 'handed_over', T1);

    expect((await printer.poll()).json()).toMatchObject({ jobReady: false });
    expect((await printer.fetchJob()).statusCode).toBe(404);
  });

  it('the oldest job belongs to a cancelled order: GET withdraws it and hands out the next one', async () => {
    const { restaurant, printer } = await setup('Storno erster');
    const cancelled = await placePrintedOrder(restaurant, 'takeaway', T0);
    const next = await placePrintedOrder(restaurant, 'pickup', T1);
    await cancelByStaff(restaurant.tenantId, cancelled, T1);

    expect((await printer.poll()).json()).toMatchObject({ jobReady: true });
    const fetched = await printer.fetchJob();

    expect(fetched.statusCode).toBe(200);
    expect(Array.from(fetched.rawPayload)).toEqual(
      Array.from(await currentReceiptBytes(restaurant.tenantId, next, 'single')),
    );
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: cancelled, copy: 'single', status: 'withdrawn' },
      { order_id: next, copy: 'single', status: 'fetched' },
    ]);
  });

  it('copies that no longer fit the order type are withdrawn instead of failed, without a report', async () => {
    const { restaurant, printer, lines, reports } = await setup('Artwechsel');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    const amended = await withTenant(restaurant.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: `amend-${randomUUID()}`,
          order_type: 'pickup',
        },
        { now: () => T1, newId: () => randomUUID() },
      ),
    );
    expect(amended).toMatchObject({ ok: true, changed: true });

    const fetched = await printer.fetchJob();

    expect(fetched.statusCode).toBe(404);
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'fahrer_kunde', status: 'withdrawn' },
      { order_id: orderId, copy: 'station', status: 'withdrawn' },
    ]);
    expect(linesWithEvent(lines, 'cloudprnt.job_withdrawn')).toHaveLength(2);
    expect(linesWithEvent(lines, 'cloudprnt.job_unprintable')).toEqual([]);
    expect(reports).toEqual([]);
  });

  it('stays in its own restaurant: a cancelled order of B neither hides nor withdraws the waiting job of A', async () => {
    const a = await setup('Storno Abholen A');
    const b = await setup('Storno Abholen B');
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    await cancelByStaff(b.restaurant.tenantId, orderB, T1);

    expect((await a.printer.poll()).json()).toMatchObject({ jobReady: true });
    expect((await b.printer.poll()).json()).toMatchObject({ jobReady: false });
    const fetchedA = await a.printer.fetchJob();

    expect(fetchedA.statusCode).toBe(200);
    expect(Array.from(fetchedA.rawPayload)).toEqual(
      Array.from(await currentReceiptBytes(a.restaurant.tenantId, orderA, 'single')),
    );
    expect(await statusesOf(a.restaurant.tenantId)).toEqual([
      { order_id: orderA, copy: 'single', status: 'fetched' },
    ]);
    // B hat noch nicht abgeholt: Sein Auftrag wartet, bis sein eigener Drucker fragt.
    expect(await statusesOf(b.restaurant.tenantId)).toEqual([
      { order_id: orderB, copy: 'single', status: 'queued' },
    ]);
    expect((await b.printer.fetchJob()).statusCode).toBe(404);
    expect(await statusesOf(b.restaurant.tenantId)).toEqual([
      { order_id: orderB, copy: 'single', status: 'withdrawn' },
    ]);
    expect(linesWithEvent(a.lines, 'cloudprnt.job_withdrawn')).toEqual([]);
  });
});
