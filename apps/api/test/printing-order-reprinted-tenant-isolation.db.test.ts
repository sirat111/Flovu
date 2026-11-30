import { runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { hasActivePrinter, hasOpenCopyJob } from '@fluvo/module-printing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';
import {
  placePrintedOrder,
  printJobsOf,
  seedPrinter,
  seedPrintingRestaurant,
} from './helpers/printing-fixture.js';
import { printNextJob, tapReprint } from './helpers/reprint-fixture.js';

// Zwei-Tenant-Nachweis fuer den Nachdruck (Regel 6, ADR 0056 Punkt 3): `order.reprinted` in A legt einen Auftrag nur
// in A und nur fuer den Drucker von A an — auch wenn der Drucker von B aelter ist und beide Tenants im selben
// Durchlauf laufen. Die Vorab-Pruefung auf einen offenen Auftrag sieht unter A keinen Auftrag von B, selbst wenn sie
// nach dessen Tenant und Bestellung fragt; ebenso sieht die Frage nach einem aktiven Drucker unter A den Drucker von B
// nicht. Gelesen wird als `fluvo_app` unter RLS.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');

describe('reprint jobs stay in the tenant of the order', () => {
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

  it('order.reprinted in A queues a job only in A, on the printer of A, and B gets none', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Nachdruck Mandant A');
    const b = await seedPrintingRestaurant(migrator, 'Nachdruck Mandant B');
    // Der Drucker von B ist aelter: eine Wahl ohne Tenant-Grenze fiele auf ihn.
    const printerB = await seedPrinter(migrator, b.tenantId, {
      createdAt: new Date('2026-08-01T08:00:00.000Z'),
    });
    const printerA = await seedPrinter(migrator, a.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const orderA = await placePrintedOrder(a, 'takeaway', T0);
    await printNextJob(a.tenantId, printerA, T0);
    await tapReprint(a.tenantId, orderA, 'single', T1);

    const summary = await runDispatchPass(createModuleRegistry(), {
      now: () => T1,
      listTenants: () => Promise.resolve([a.tenantId, b.tenantId]),
    });

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    const reprintsA = (await printJobsOf(reader, a.tenantId)).filter(
      (job) => job.bon_type === 'reprint',
    );
    expect(reprintsA.map((job) => [job.tenant_id, job.order_id, job.device_id])).toEqual([
      [a.tenantId, orderA, printerA],
    ]);
    expect(await printJobsOf(reader, b.tenantId)).toEqual([]);
    expect(reprintsA.some((job) => job.device_id === printerB)).toBe(false);
  });

  it('the check for an open job under A does not see the waiting job of B', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Offen Mandant A');
    const b = await seedPrintingRestaurant(migrator, 'Offen Mandant B');
    await seedPrinter(migrator, b.tenantId, { createdAt: new Date('2026-09-01T08:00:00.000Z') });
    // Der Erstdruck von B wartet.
    const orderB = await placePrintedOrder(b, 'takeaway', T0);
    const asked = { orderId: orderB, copyLabel: 'single' } as const;

    const underA = await withTenant(a.tenantId, async (tx) => [
      await hasOpenCopyJob(tx, { ...asked, tenantId: b.tenantId }),
      await hasOpenCopyJob(tx, { ...asked, tenantId: a.tenantId }),
    ]);
    const underB = await withTenant(b.tenantId, (tx) =>
      hasOpenCopyJob(tx, { ...asked, tenantId: b.tenantId }),
    );

    expect(underA).toEqual([false, false]);
    expect(underB).toBe(true);
  });

  it('the check for an active printer under A does not see the printer of B', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Drucker Mandant A');
    const b = await seedPrintingRestaurant(migrator, 'Drucker Mandant B');
    await seedPrinter(migrator, b.tenantId, { createdAt: new Date('2026-09-01T08:00:00.000Z') });

    const underA = await withTenant(a.tenantId, async (tx) => [
      await hasActivePrinter(tx, { tenantId: b.tenantId }),
      await hasActivePrinter(tx, { tenantId: a.tenantId }),
    ]);
    const underB = await withTenant(b.tenantId, (tx) =>
      hasActivePrinter(tx, { tenantId: b.tenantId }),
    );

    expect(underA).toEqual([false, false]);
    expect(underB).toBe(true);
  });
});
