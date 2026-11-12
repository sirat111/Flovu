import { runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import {
  orderInput,
  placeOrder,
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
} from './helpers/printing-fixture.js';

// Zwei-Tenant-Nachweis fuer die Druckauftraege (Regel 6, ADR 0056 Punkt 3): Eine Bestellung in A
// erzeugt Auftraege nur in A und nur fuer den Drucker von A — auch wenn der Drucker von B aelter ist.
// B sieht als `fluvo_app` keinen Auftrag von A und umgekehrt. Beide Tenants laufen im selben Durchlauf.

const T0 = new Date('2026-10-06T10:00:00.000Z');

describe('print jobs stay in the tenant of the order', () => {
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

  it('an order in A queues jobs only in A, on the printer of A, and B gets none', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Mandant A');
    const b = await seedPrintingRestaurant(migrator, 'Mandant B');
    // Der Drucker von B ist aelter: eine Wahl ohne Tenant-Grenze fiele auf ihn.
    const printerB = await seedPrinter(migrator, b.tenantId, {
      createdAt: new Date('2026-08-01T08:00:00.000Z'),
    });
    const printerA = await seedPrinter(migrator, a.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderA = await placeOrder(a, orderInput(a, 'delivery', { acknowledged: true }), T0);

    const summary = await runDispatchPass(createModuleRegistry(), {
      now: () => T0,
      listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
    });

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const jobsA = await printJobsOf(reader, a.tenantId);
    expect(jobsA).toHaveLength(2);
    for (const job of jobsA) {
      expect(job).toMatchObject({ tenant_id: a.tenantId, order_id: orderA, device_id: printerA });
    }
    expect(await printJobsOf(reader, b.tenantId)).toEqual([]);
    expect(jobsA.some((job) => job.device_id === printerB)).toBe(false);
  });

  it('orders in both tenants in one pass each land on their own printer', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Mandant A beide');
    const b = await seedPrintingRestaurant(migrator, 'Mandant B beide');
    const printerA = await seedPrinter(migrator, a.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const printerB = await seedPrinter(migrator, b.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderA = await placeOrder(a, orderInput(a, 'takeaway', { acknowledged: true }), T0);
    const orderB = await placeOrder(b, orderInput(b, 'delivery', { acknowledged: true }), T0);

    await runDispatchPass(createModuleRegistry(), {
      now: () => T0,
      listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
    });

    const jobsA = await printJobsOf(reader, a.tenantId);
    const jobsB = await printJobsOf(reader, b.tenantId);
    expect(jobsA.map((job) => [job.order_id, job.device_id, job.copy_label])).toEqual([
      [orderA, printerA, 'single'],
    ]);
    expect(jobsB.map((job) => [job.order_id, job.device_id, job.copy_label])).toEqual([
      [orderB, printerB, 'fahrer_kunde'],
      [orderB, printerB, 'station'],
    ]);
  });
});
