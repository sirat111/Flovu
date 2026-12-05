import { runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import type { DispatchedEvent } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  amendOrderType,
  amendQuantity,
  changedReceiptBytes,
  tapChangedBon,
} from './helpers/changed-bon-fixture.js';
import {
  placePrintedOrder,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff, printNextJob, printingWarnings } from './helpers/reprint-fixture.js';

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): Das Druck-Modul hört auf `order.changed_bon_requested`
// und legt für jedes Exemplar der heutigen Bestellart einen Auftrag `changed` an — Lieferung Station und Fahrer/Kunde,
// sonst eines. Der Schlüssel hängt am Ereignis: eine erneute Zustellung legt nichts doppelt an. Ist für ein Exemplar
// schon ein Auftrag offen, entfällt es mit Warnzeile (er druckt ohnehin den heutigen Stand); ein Storno bekommt keinen
// Bon, ohne Drucker entsteht nichts. Gelesen als `fluvo_app` unter RLS; jeder Durchlauf bleibt im eigenen Restaurant.
// Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const SKIPPED = 'print_changed_bon_skipped';

interface JobRow {
  readonly copy_label: string;
  readonly bon_type: string;
  readonly status: string;
  readonly triggered_by: string;
  readonly idempotency_key: string;
}

describe('printing module queues a changed bon when staff asks for it', () => {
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
    const summary = await runDispatchPass(
      serverRegistryWithProbe(captured, 'order.changed_bon_requested'),
      { now: () => T2, listTenants: () => Promise.resolve([tenantId]) },
    );
    if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
  }

  async function changedJobsOf(tenantId: string, orderId: string): Promise<readonly JobRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<JobRow>(
        `select copy_label, bon_type, status, triggered_by, idempotency_key
           from print_jobs where order_id = $1 and bon_type = 'changed'
          order by copy_label`,
        [orderId],
      );
      return res.rows;
    });
  }

  // Eine Lieferung, beide Exemplare gedruckt, danach auf Menge 2 geändert (Fassung 2).
  async function printedAndAmended(
    restaurant: PrintingRestaurant,
    printer: string,
  ): Promise<string> {
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendQuantity(restaurant, orderId, 2, T1);
    return orderId;
  }

  it('a delivery gets a changed job for the station and the driver copy, each printed with "GEÄNDERT"', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert Lieferung');
    const orderId = await printedAndAmended(restaurant, printer);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    const captured: DispatchedEvent[] = [];

    await pass(restaurant.tenantId, captured);

    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.changed_bon_requested was not delivered');
    expect(await changedJobsOf(restaurant.tenantId, orderId)).toEqual([
      {
        copy_label: 'fahrer_kunde',
        bon_type: 'changed',
        status: 'queued',
        triggered_by: 'manual',
        idempotency_key: `changed:${event.id}:fahrer_kunde`,
      },
      {
        copy_label: 'station',
        bon_type: 'changed',
        status: 'queued',
        triggered_by: 'manual',
        idempotency_key: `changed:${event.id}:station`,
      },
    ]);
    const printerOf = { tenant_id: restaurant.tenantId, device_id: printer };
    const station = await withTenant(restaurant.tenantId, (tx) =>
      fetchNextPrintJob(tx, printerOf, starCloudPrnt, T2),
    );
    if (station.kind !== 'job') throw new Error('no changed bon to fetch');
    expect(Array.from(station.bytes)).toEqual(
      Array.from(await changedReceiptBytes(restaurant.tenantId, orderId, 'station', 1, T1)),
    );
  });

  it('a pickup gets one changed job; a second delivery of the event adds nothing', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert Abholung');
    const orderId = await placePrintedOrder(restaurant, 'pickup', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendQuantity(restaurant, orderId, 2, T1);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    const captured: DispatchedEvent[] = [];
    await pass(restaurant.tenantId, captured);
    const event = captured.find((candidate) => candidate.order_id === orderId);
    if (event === undefined) throw new Error('order.changed_bon_requested was not delivered');

    const warnings = await printingWarnings(async () => {
      expect(await redeliverToPrinting(event)).toBe(1);
    }, SKIPPED);

    expect(
      (await changedJobsOf(restaurant.tenantId, orderId)).map((job) => job.copy_label),
    ).toEqual(['single']);
    expect(warnings).toEqual([]);
  });

  it('a copy with an open job is skipped with a warning of ids only; the other copy is queued', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert offen');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    // Nur die Station ist gedruckt; Fahrer/Kunde wartet noch und druckt ohnehin die neue Fassung.
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendQuantity(restaurant, orderId, 2, T1);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    const captured: DispatchedEvent[] = [];

    const warnings = await printingWarnings(() => pass(restaurant.tenantId, captured), SKIPPED);

    const event = captured.find((candidate) => candidate.order_id === orderId);
    expect(
      (await changedJobsOf(restaurant.tenantId, orderId)).map((job) => job.copy_label),
    ).toEqual(['station']);
    expect(warnings).toEqual([
      {
        level: 'warn',
        event: SKIPPED,
        reason: 'open_copy_job',
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        event_id: event?.id,
        copy_label: 'fahrer_kunde',
      },
    ]);
  });

  it('after a change of order type the changed bon goes to the copies of the new type', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert neue Art');
    const orderId = await printedAndAmended(restaurant, printer);
    const revision = await amendOrderType(restaurant, orderId, 'takeaway', T1);
    await tapChangedBon(restaurant.tenantId, orderId, revision, T1);

    await pass(restaurant.tenantId);

    expect(
      (await changedJobsOf(restaurant.tenantId, orderId)).map((job) => job.copy_label),
    ).toEqual(['single']);
  });

  it('an order cancelled before the event is delivered gets no changed job', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert storniert');
    const orderId = await printedAndAmended(restaurant, printer);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    const warnings = await printingWarnings(() => pass(restaurant.tenantId), SKIPPED);

    expect(await changedJobsOf(restaurant.tenantId, orderId)).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'order_cancelled' })]),
    );
  });

  it('without an active printer nothing is queued', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Geaendert ohne Drucker');
    const orderId = await printedAndAmended(restaurant, printer);
    await runAsTenant(migrator, restaurant.tenantId, async () => {
      await migrator.query(`update devices set revoked_at = $1 where id = $2`, [T1, printer]);
    });
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);

    const warnings = await printingWarnings(() => pass(restaurant.tenantId), SKIPPED);

    expect(await changedJobsOf(restaurant.tenantId, orderId)).toEqual([]);
    expect(warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'no_printer' })]),
    );
  });

  it('two restaurants: a changed bon in A queues nothing in B', async () => {
    const a = await restaurantWithPrinter('Geaendert A');
    const b = await restaurantWithPrinter('Geaendert B');
    const orderA = await printedAndAmended(a.restaurant, a.printer);
    const orderB = await printedAndAmended(b.restaurant, b.printer);
    await tapChangedBon(a.restaurant.tenantId, orderA, 2, T1);

    await pass(a.restaurant.tenantId);
    await pass(b.restaurant.tenantId);

    expect(await changedJobsOf(a.restaurant.tenantId, orderA)).toHaveLength(2);
    expect(await changedJobsOf(b.restaurant.tenantId, orderB)).toEqual([]);
    expect(await changedJobsOf(b.restaurant.tenantId, orderA)).toEqual([]);
  });
});
