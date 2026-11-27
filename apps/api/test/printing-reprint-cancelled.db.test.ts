import { runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import {
  placePrintedOrder,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  cancelByStaff,
  nextFetchKind,
  outboxOf,
  printingWarnings,
  printNextJob,
  reprintedEventIds,
  reprintJobsOf,
  tapReprint,
} from './helpers/reprint-fixture.js';

// Storno zwischen Nachdruck-Wunsch und Zustellung (FA-06 4d, ADR 0009): Eine stornierte Bestellung bekommt keinen Bon.
// Kommt `order.reprinted` erst nach dem Storno beim Druck-Modul an, entsteht kein Auftrag; der Handler ueberspringt
// mit einer Warnzeile ohne Personendaten, wirft nicht, und das juengere Ereignis (der Storno) geht im selben Durchlauf
// hinaus. Gelesen wird als `fluvo_app` unter RLS; jeder Durchlauf bleibt ueber `listTenants` im eigenen Tenant.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');

describe('a reprint meets the cancellation of its order', () => {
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

  async function printedOrder(label: string): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly printer: string;
    readonly orderId: string;
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printer = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    return { restaurant, printer, orderId };
  }

  function pass(tenantId: string) {
    return runDispatchPass(createModuleRegistry(), {
      now: () => T1,
      listTenants: () => Promise.resolve([tenantId]),
    });
  }

  it('cancelled before the reprint is delivered: no job, no failure, one warning with ids only', async () => {
    const { restaurant, printer, orderId } = await printedOrder('Storno vor Zustellung');
    await tapReprint(restaurant.tenantId, orderId, 'single', T1);
    await cancelByStaff(restaurant.tenantId, orderId, T1);
    const [eventId] = await reprintedEventIds(reader, restaurant.tenantId, orderId);

    let summary: Awaited<ReturnType<typeof pass>> | undefined;
    const warnings = await printingWarnings(async () => {
      summary = await pass(restaurant.tenantId);
    });

    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    expect(await outboxOf(reader, restaurant.tenantId, orderId)).toEqual([
      { type: 'order.created', status: 'dispatched', attempts: 0 },
      { type: 'order.reprinted', status: 'dispatched', attempts: 0 },
      { type: 'order.cancelled', status: 'dispatched', attempts: 0 },
    ]);
    expect(await reprintJobsOf(reader, restaurant.tenantId, orderId)).toEqual([]);
    expect(await nextFetchKind(restaurant.tenantId, printer, T2)).toBe('none');
    expect(warnings).toEqual([
      {
        level: 'warn',
        event: 'print_reprint_skipped',
        reason: 'order_cancelled',
        tenant_id: restaurant.tenantId,
        order_id: orderId,
        event_id: eventId,
        copy_label: 'single',
      },
    ]);
  });
});
