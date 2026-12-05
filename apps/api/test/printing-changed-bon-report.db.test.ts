import { runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { ServerErrorKind } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerErrorContext } from '../src/error-report/point.js';
import { createModuleRegistry } from '../src/modules.js';
import { amendQuantity, tapChangedBon } from './helpers/changed-bon-fixture.js';
import {
  endOrder,
  placePrintedOrder,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff, printNextJob, tapReprint } from './helpers/reprint-fixture.js';

// Ein geänderter Bon oder Nachdruck, der mangels aktivem Drucker entfällt, geht an den Meldeweg (ADR 0060), je
// Ereignis einmal: Sonst glaubt die Annahme, der Fahrer bekomme den neuen Bon. Entfällt er, weil die Bestellung
// storniert oder beendet ist oder schon ein Bon wartet, ist das keine Störung: nur die Warnzeile im Log. Nur Kennungen
// und der feste Grund. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const T2 = new Date('2026-10-06T10:10:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

interface Reported {
  readonly kind: ServerErrorKind;
  readonly error: unknown;
  readonly context: ServerErrorContext | undefined;
}

describe('a changed bon skipped for a copy reaches the error reporting path', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function printedAndAmended(
    label: string,
  ): Promise<{ restaurant: PrintingRestaurant; printer: string; orderId: string }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendQuantity(restaurant, orderId, 2, T1);
    return { restaurant, printer, orderId };
  }

  async function pass(tenantId: string): Promise<Reported[]> {
    const reported: Reported[] = [];
    const point = {
      server(kind: ServerErrorKind, error: unknown, context?: ServerErrorContext): void {
        reported.push({ kind, error, context });
      },
    };
    const summary = await runDispatchPass(createModuleRegistry({ report: point, now: () => T2 }), {
      now: () => T2,
      listTenants: () => Promise.resolve([tenantId]),
    });
    if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
    return reported;
  }

  async function requestedEventId(tenantId: string, orderId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from order_events where order_id = $1 and type = 'order.changed_bon_requested'`,
        [orderId],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('test: no request event');
      return id;
    });
  }

  it('without an active printer: one report for the event, ids and the reason only', async () => {
    const { restaurant, printer, orderId } = await printedAndAmended('Meldung ohne Drucker');
    await runAsTenant(migrator, restaurant.tenantId, async () => {
      await migrator.query(`update devices set revoked_at = $1 where id = $2`, [T1, printer]);
    });
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);

    const reported = await pass(restaurant.tenantId);

    const context = {
      route: 'none',
      tenantId: restaurant.tenantId,
      orderId,
      eventId: await requestedEventId(restaurant.tenantId, orderId),
      module: 'printing',
      errorType: 'no_printer',
    };
    expect(reported).toEqual([{ kind: 'server.print_changed_bon_skipped', error: null, context }]);
  });

  it('a cancelled order reports nothing: no fault, only the warning line', async () => {
    const { restaurant, orderId } = await printedAndAmended('Meldung storniert');
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    expect(await pass(restaurant.tenantId)).toEqual([]);
  });

  it('a copy whose bon is already waiting reports nothing: that bon prints the new state', async () => {
    const { restaurant, orderId } = await printedAndAmended('Meldung wartet');
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T1);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);

    expect(await pass(restaurant.tenantId)).toEqual([]);
  });

  it('a reprint without an active printer reaches the reporting path the same way', async () => {
    const { restaurant, printer, orderId } = await printedAndAmended('Meldung Nachdruck');
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T1);
    await runAsTenant(migrator, restaurant.tenantId, async () => {
      await migrator.query(`update devices set revoked_at = $1 where id = $2`, [T1, printer]);
    });

    const reported = await pass(restaurant.tenantId);

    expect(reported).toEqual([
      {
        kind: 'server.print_reprint_skipped',
        error: null,
        context: expect.objectContaining({
          tenantId: restaurant.tenantId,
          orderId,
          module: 'printing',
          errorType: 'no_printer',
        }),
      },
    ]);
  });

  it('a reprint of a cancelled order reports nothing', async () => {
    const { restaurant, orderId } = await printedAndAmended('Meldung Nachdruck storniert');
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T1);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    expect(await pass(restaurant.tenantId)).toEqual([]);
  });

  it('an order ended after the tap reports nothing', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Meldung beendet');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await amendQuantity(restaurant, orderId, 2, T1);
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);
    await endOrder(restaurant, orderId, 'handed_over', T1);

    expect(await pass(restaurant.tenantId)).toEqual([]);
  });

  it('a queued changed bon reports nothing', async () => {
    const { restaurant, orderId } = await printedAndAmended('Meldung gedruckt');
    await tapChangedBon(restaurant.tenantId, orderId, 2, T1);

    expect(await pass(restaurant.tenantId)).toEqual([]);
  });

  it('two restaurants: a skipped copy in A reports only ids of A', async () => {
    const a = await printedAndAmended('Meldung A');
    const b = await printedAndAmended('Meldung B');
    await runAsTenant(migrator, a.restaurant.tenantId, async () => {
      await migrator.query(`update devices set revoked_at = $1 where id = $2`, [T1, a.printer]);
    });
    await tapChangedBon(a.restaurant.tenantId, a.orderId, 2, T1);
    await tapChangedBon(b.restaurant.tenantId, b.orderId, 2, T1);

    const reportedA = await pass(a.restaurant.tenantId);
    const reportedB = await pass(b.restaurant.tenantId);

    expect(reportedA.map((entry) => entry.context?.tenantId)).toEqual([a.restaurant.tenantId]);
    expect(reportedB).toEqual([]);
  });
});
