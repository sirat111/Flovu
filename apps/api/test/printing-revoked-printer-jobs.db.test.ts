import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { readCancelPrintOutcome } from '@fluvo/module-printing';
import { amendOrderType } from './helpers/changed-bon-fixture.js';
import {
  deliverPendingEvents,
  placePrintedOrder,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff } from './helpers/reprint-fixture.js';

// Ein Auftrag an einem widerrufenen Drucker druckt nie: Beim Storno hat er nichts „nicht mehr gedruckt“, denn er wäre
// ohnehin nie gekommen. Beim Artwechsel vor dem ersten Druck lebt er nicht: Er weicht, und das Exemplar geht an den
// aktiven Drucker. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');

interface JobRow {
  readonly copy_label: string;
  readonly status: string;
  readonly on_active: boolean;
}

describe('jobs at a revoked printer', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function revoke(restaurant: PrintingRestaurant, printer: string): Promise<void> {
    await runAsTenant(migrator, restaurant.tenantId, async () => {
      await migrator.query(`update devices set revoked_at = $1 where id = $2`, [T0, printer]);
    });
  }

  async function jobsOf(
    restaurant: PrintingRestaurant,
    orderId: string,
    active: string,
  ): Promise<readonly JobRow[]> {
    return runAsTenant(migrator, restaurant.tenantId, async () => {
      const res = await migrator.query<JobRow>(
        `select copy_label, status, device_id = $2 as on_active
           from print_jobs where order_id = $1 order by copy_label, created_at`,
        [orderId, active],
      );
      return res.rows;
    });
  }

  function outcomeOf(restaurant: PrintingRestaurant, orderId: string) {
    return withTenant(restaurant.tenantId, (tx) =>
      readCancelPrintOutcome(tx, { tenantId: restaurant.tenantId, orderId }),
    );
  }

  it('a bon only ever at a revoked printer: the cancellation has nothing to withdraw, before and after dispatch', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Widerruf Storno');
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await revoke(restaurant, old);

    await cancelByStaff(restaurant.tenantId, orderId, T1);
    expect(await outcomeOf(restaurant, orderId)).toBe('none');
    await deliverPendingEvents(restaurant.tenantId, T1);
    expect(await outcomeOf(restaurant, orderId)).toBe('none');
  });

  it('pickup to takeaway: the bon waiting at the revoked printer gives way to one at the active printer', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Widerruf Artwechsel gleich');
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'pickup', T0);
    await revoke(restaurant, old);
    const active = await seedPrinter(migrator, restaurant.tenantId, { createdAt: T0 });

    await amendOrderType(restaurant, orderId, 'takeaway', T1);
    await deliverPendingEvents(restaurant.tenantId, T1);

    expect(await jobsOf(restaurant, orderId, active)).toEqual([
      { copy_label: 'single', status: 'withdrawn', on_active: false },
      { copy_label: 'single', status: 'queued', on_active: true },
    ]);
  });

  it('pickup to delivery: both new copies go to the active printer', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Widerruf Artwechsel Lieferung');
    const old = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'pickup', T0);
    await revoke(restaurant, old);
    const active = await seedPrinter(migrator, restaurant.tenantId, { createdAt: T0 });

    await amendOrderType(restaurant, orderId, 'delivery', T1);
    await deliverPendingEvents(restaurant.tenantId, T1);

    expect(await jobsOf(restaurant, orderId, active)).toEqual([
      { copy_label: 'fahrer_kunde', status: 'queued', on_active: true },
      { copy_label: 'single', status: 'withdrawn', on_active: false },
      { copy_label: 'station', status: 'queued', on_active: true },
    ]);
  });
});
