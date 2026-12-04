import { runDispatchPass } from '@fluvo/core';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { DispatchedEvent } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { amendOrderType, amendQuantity } from './helpers/changed-bon-fixture.js';
import {
  orderInput,
  placeOrder,
  placePrintedOrder,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff, nextFetchKind, printNextJob } from './helpers/reprint-fixture.js';

// Artwechsel vor dem ersten Druck (FA-06, ADR 0008): Wechselt eine Änderung die Bestellart, solange noch kein Exemplar
// abgeholt ist, passen die wartenden Erstdrucke nicht mehr. Das Druck-Modul hört auf `order.amended`, zieht die
// wartenden Exemplare der alten Art zurück und legt die Erstdrucke der neuen Art an. Ist schon ein Exemplar abgeholt
// oder gedruckt, druckt nichts von selbst: Der geänderte Bon wird nur angeboten (FA-11). Gelesen als `fluvo_app` unter
// RLS; jeder Durchlauf bleibt über `listTenants` im eigenen Restaurant. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

interface JobRow {
  readonly copy_label: string;
  readonly bon_type: string;
  readonly status: string;
  readonly triggered_by: string;
}

describe('printing module follows a change of order type before anything is printed', () => {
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

  async function pass(tenantId: string, captured: DispatchedEvent[] = []): Promise<void> {
    const summary = await runDispatchPass(serverRegistryWithProbe(captured, 'order.amended'), {
      now: () => T2,
      listTenants: () => Promise.resolve([tenantId]),
    });
    if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
  }

  // Die Aufträge einer Bestellung, sortiert nach Exemplar und Zustand.
  async function jobsOf(tenantId: string, orderId: string): Promise<readonly JobRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<JobRow>(
        `select copy_label, bon_type, status, triggered_by
           from print_jobs where order_id = $1
          order by copy_label, status`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function eventCount(tenantId: string): Promise<number> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ n: string }>(`select count(*) as n from order_events`);
      return Number(res.rows[0]?.n);
    });
  }

  const queued = (copy: string): JobRow => ({
    copy_label: copy,
    bon_type: 'initial',
    status: 'queued',
    triggered_by: 'ack',
  });
  const withdrawn = (copy: string): JobRow => ({ ...queued(copy), status: 'withdrawn' });

  it('takeaway becomes delivery: the single copy is withdrawn, station and driver copy are queued', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Art Lieferung');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await amendOrderType(restaurant, orderId, 'delivery', T1);
    const eventsBefore = await eventCount(restaurant.tenantId);

    await pass(restaurant.tenantId);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual([
      queued('fahrer_kunde'),
      withdrawn('single'),
      queued('station'),
    ]);
    // Der Handler schreibt kein Ereignis; die Änderung selbst ist das Protokoll.
    expect(await eventCount(restaurant.tenantId)).toBe(eventsBefore);
    await printNextJob(restaurant.tenantId, printer, T2);
    await printNextJob(restaurant.tenantId, printer, T2);
    expect(await nextFetchKind(restaurant.tenantId, printer, T2)).toBe('none');
  });

  it('delivery becomes pickup: both delivery copies are withdrawn, the single copy is queued', async () => {
    const { restaurant } = await restaurantWithPrinter('Art Abholung');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await amendOrderType(restaurant, orderId, 'pickup', T1);

    await pass(restaurant.tenantId);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual([
      withdrawn('fahrer_kunde'),
      queued('single'),
      withdrawn('station'),
    ]);
  });

  it('switching back and forth before printing ends with the copies of the last order type', async () => {
    const { restaurant } = await restaurantWithPrinter('Art hin und her');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await amendOrderType(restaurant, orderId, 'pickup', T1);
    await pass(restaurant.tenantId);
    await amendOrderType(restaurant, orderId, 'delivery', T2);

    await pass(restaurant.tenantId);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual([
      queued('fahrer_kunde'),
      withdrawn('fahrer_kunde'),
      withdrawn('single'),
      queued('station'),
      withdrawn('station'),
    ]);
  });

  it('once a copy is printed nothing prints by itself: the changed bon is only offered', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Art nach Druck');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendOrderType(restaurant, orderId, 'pickup', T1);

    await pass(restaurant.tenantId);

    const jobs = await jobsOf(restaurant.tenantId, orderId);
    expect(jobs.map((job) => job.copy_label)).not.toContain('single');
    // Das wartende Fahrer-Exemplar passt nicht mehr; das Abholen zieht es zurück, statt es zu drucken.
    expect(await nextFetchKind(restaurant.tenantId, printer, T2)).toBe('none');
  });

  it('an amendment that keeps the order type changes no job', async () => {
    const { restaurant } = await restaurantWithPrinter('Art gleich');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await amendQuantity(restaurant, orderId, 2, T1);

    await pass(restaurant.tenantId);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual([
      queued('fahrer_kunde'),
      queued('station'),
    ]);
  });

  it('a second delivery of the same amendment changes nothing', async () => {
    const { restaurant } = await restaurantWithPrinter('Art doppelt');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await amendOrderType(restaurant, orderId, 'delivery', T1);
    const captured: DispatchedEvent[] = [];
    await pass(restaurant.tenantId, captured);
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.amended was not delivered');
    const before = await jobsOf(restaurant.tenantId, orderId);

    expect(await redeliverToPrinting(event)).toBe(1);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual(before);
  });

  it('an order without a first print gets none from a change of order type', async () => {
    const { restaurant } = await restaurantWithPrinter('Art ohne Erstdruck');
    // Nicht quittiert: Es gibt keinen Erstdruck, also auch keinen für die neue Art.
    const orderId = await placeOrder(restaurant, orderInput(restaurant, 'takeaway'), T0);
    await pass(restaurant.tenantId);
    await amendOrderType(restaurant, orderId, 'delivery', T1);

    await pass(restaurant.tenantId);

    expect(await jobsOf(restaurant.tenantId, orderId)).toEqual([]);
  });

  it('an order cancelled before the amendment is delivered gets no new copies', async () => {
    const { restaurant } = await restaurantWithPrinter('Art storniert');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await amendOrderType(restaurant, orderId, 'delivery', T1);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    await pass(restaurant.tenantId);

    const jobs = await jobsOf(restaurant.tenantId, orderId);
    expect(jobs.filter((job) => job.status === 'queued')).toEqual([]);
    expect(jobs.map((job) => job.copy_label)).toEqual(['single']);
  });

  it('two restaurants: a change of order type in A leaves the jobs of B alone', async () => {
    const a = await restaurantWithPrinter('Art A');
    const b = await restaurantWithPrinter('Art B');
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    await amendOrderType(a.restaurant, orderA, 'delivery', T1);

    await pass(a.restaurant.tenantId);

    expect(await jobsOf(a.restaurant.tenantId, orderA)).toHaveLength(3);
    expect(await jobsOf(b.restaurant.tenantId, orderB)).toEqual([queued('single')]);
    expect(await jobsOf(b.restaurant.tenantId, orderA)).toEqual([]);
  });
});
