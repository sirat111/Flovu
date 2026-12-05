import type { EventHandler, ModuleContext } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { registerPrintingModule } from '@fluvo/module-printing';
import { DispatchedEventSchema, type DispatchedEvent, type OrderEventType } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { amendOrderType, tapChangedBon } from './helpers/changed-bon-fixture.js';
import {
  deliverPendingEvents,
  placePrintedOrder,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import {
  cancelByStaff,
  nextFetchKind,
  printNextJob,
  tapReprint,
} from './helpers/reprint-fixture.js';

// Ein Abholen sperrt Aufträge eines Druckers nacheinander und hält sie bis zum Ende; ein Handler, der mehrere
// Aufträge einer Bestellung zurückzieht, sperrt in anderer Reihenfolge. Damit beide sich nie gegenseitig blockieren,
// überspringt der Handler Aufträge, die gerade ein Abholen hält: Das Abholen fragt vorher die Bestellung und zieht
// den Auftrag selbst zurück, wenn er nicht mehr passt. Die Sperre hält hier eine zweite Verbindung wie ein laufendes
// Abholen; die kurze Sperrfrist macht ein Warten des Handlers als Fehler sichtbar. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

function handlerFor(type: OrderEventType): EventHandler {
  const handlers = new Map<string, EventHandler>();
  const ctx: ModuleContext = {
    events: { on: (on, handler) => handlers.set(on, handler) },
    timers: { every: () => undefined },
  };
  registerPrintingModule(ctx);
  const handler = handlers.get(type);
  if (handler === undefined) throw new Error(`test: no printing handler for ${type}`);
  return handler;
}

describe('printing handlers never wait for a job a fetch holds', () => {
  let migrator: DbClient;
  let holder: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    holder = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(holder);
    await closeQuietly(migrator);
  });

  async function latestEvent(
    restaurant: PrintingRestaurant,
    orderId: string,
    type: OrderEventType,
  ): Promise<DispatchedEvent> {
    return runAsTenant(migrator, restaurant.tenantId, async () => {
      const res = await migrator.query<Record<string, unknown>>(
        `select id, tenant_id, type, order_id, seq::int as seq, payload, actor,
                to_json(occurred_at) #>> '{}' as occurred_at
           from order_events where order_id = $1 and type = $2 order by seq desc limit 1`,
        [orderId, type],
      );
      const row = res.rows[0];
      return DispatchedEventSchema.parse({
        ...row,
        occurred_at: new Date(String(row?.occurred_at)).toISOString(),
      });
    });
  }

  async function statusesOf(restaurant: PrintingRestaurant): Promise<Record<string, string>> {
    return runAsTenant(migrator, restaurant.tenantId, async () => {
      const res = await migrator.query<{ copy_label: string; status: string }>(
        `select copy_label, status from print_jobs order by copy_label`,
      );
      return Object.fromEntries(res.rows.map((row) => [row.copy_label, row.status]));
    });
  }

  // Hält den Auftrag des Exemplars wie ein laufendes Abholen und lässt währenddessen den Handler laufen.
  async function whileHeld(
    restaurant: PrintingRestaurant,
    copy: string,
    run: () => Promise<void>,
  ): Promise<void> {
    await runAsTenant(holder, restaurant.tenantId, async () => {
      await holder.query(`select id from print_jobs where copy_label = $1 for update`, [copy]);
      await run();
    });
  }

  function runHandler(
    restaurant: PrintingRestaurant,
    type: OrderEventType,
    event: DispatchedEvent,
  ): Promise<void> {
    return withTenant(restaurant.tenantId, async (tx) => {
      await tx.execute(sql`set local lock_timeout = '1s'`);
      await handlerFor(type)(tx, event);
    });
  }

  it('a cancellation withdraws the free job and leaves the held one to the fetch', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Sperre Storno');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await cancelByStaff(restaurant.tenantId, orderId, T1);
    const event = await latestEvent(restaurant, orderId, 'order.cancelled');

    await whileHeld(restaurant, 'station', () => runHandler(restaurant, 'order.cancelled', event));

    expect(await statusesOf(restaurant)).toEqual({ fahrer_kunde: 'withdrawn', station: 'queued' });
    // Das Abholen fragt die Bestellung und zieht den Auftrag selbst zurück.
    expect(await nextFetchKind(restaurant.tenantId, printer, T1)).toBe('none');
    expect(await statusesOf(restaurant)).toEqual({
      fahrer_kunde: 'withdrawn',
      station: 'withdrawn',
    });
  });

  it('a switch to pickup before the first print skips the held driver job; the fetch withdraws it', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Sperre Artwechsel');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await amendOrderType(restaurant, orderId, 'pickup', T1);
    const event = await latestEvent(restaurant, orderId, 'order.amended');

    await whileHeld(restaurant, 'fahrer_kunde', () =>
      runHandler(restaurant, 'order.amended', event),
    );

    // Der freie Auftrag der Station ist zurückgezogen, der gehaltene wartet, der Abhol-Bon ist neu angelegt.
    expect(await statusesOf(restaurant)).toEqual({
      fahrer_kunde: 'queued',
      single: 'queued',
      station: 'withdrawn',
    });
    await printNextJob(restaurant.tenantId, printer, T1);
    expect(await nextFetchKind(restaurant.tenantId, printer, T1)).toBe('none');
    expect(await statusesOf(restaurant)).toEqual({
      fahrer_kunde: 'withdrawn',
      single: 'printed',
      station: 'withdrawn',
    });
  });

  it('a changed bon whose old, never confirmed copy a fetch is just writing: the copy is skipped, nothing waits', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Sperre geänderter Bon');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    await printNextJob(restaurant.tenantId, printer, T0);
    // Ein Nachdruck für den Fahrer, abgeholt und nie bestätigt: lange her, er hält das Exemplar nicht mehr.
    await tapReprint(restaurant.tenantId, orderId, 'fahrer_kunde', T0);
    await deliverPendingEvents(restaurant.tenantId, T0);
    expect(await nextFetchKind(restaurant.tenantId, printer, T0)).toBe('job');
    await tapChangedBon(restaurant.tenantId, orderId, 1, T1);
    const event = await latestEvent(restaurant, orderId, 'order.changed_bon_requested');

    // Ein Abholen schreibt gerade an diesem Auftrag (wie `markFetched`), seine Transaktion ist noch offen.
    await runAsTenant(holder, restaurant.tenantId, async () => {
      await holder.query(
        `update print_jobs set fetched_at = fetched_at
          where copy_label = 'fahrer_kunde' and bon_type = 'reprint'`,
      );
      await runHandler(restaurant, 'order.changed_bon_requested', event);
    });

    const jobs = await runAsTenant(migrator, restaurant.tenantId, async () => {
      const res = await migrator.query<{ copy_label: string; bon_type: string; status: string }>(
        `select copy_label, bon_type, status from print_jobs
          where bon_type <> 'initial' order by copy_label, bon_type`,
      );
      return res.rows;
    });
    expect(jobs).toEqual([
      { copy_label: 'fahrer_kunde', bon_type: 'reprint', status: 'fetched' },
      { copy_label: 'station', bon_type: 'changed', status: 'queued' },
    ]);
  });
});
