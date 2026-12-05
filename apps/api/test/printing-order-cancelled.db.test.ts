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
import {
  placePrintedOrder,
  printJobStates,
  redeliverToPrinting,
  seedPrinter,
  seedPrintingRestaurant,
  serverRegistryWithProbe,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { cancelByStaff, nextFetchKind, printNextJob } from './helpers/reprint-fixture.js';

// Storno zieht wartende Bons zurück (ADR 0009: ein Storno bekommt keinen Bon). Das Druck-Modul hört über den
// Verteiler auf `order.cancelled` und setzt jeden noch wartenden Auftrag der Bestellung auf `withdrawn`. Was der Drucker
// schon abgeholt oder gedruckt hat, bleibt, wie es ist — das Papier liegt schon in der Küche. Der Handler schreibt kein
// Ereignis (der Storno selbst ist das Protokoll), eine erneute Zustellung ändert nichts, und er bleibt im eigenen
// Restaurant. Gelesen wird als `fluvo_app` unter RLS; jeder Durchlauf bleibt über `listTenants` im eigenen Tenant.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

describe('printing module withdraws waiting print jobs when an order is cancelled', () => {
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

  function pass(tenantId: string, captured: DispatchedEvent[] = []) {
    return runDispatchPass(serverRegistryWithProbe(captured, 'order.cancelled'), {
      now: () => T1,
      listTenants: () => Promise.resolve([tenantId]),
    });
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

  async function eventTypesOf(tenantId: string, orderId: string): Promise<readonly string[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows.map((row) => row.type);
    });
  }

  it('sets both waiting copies of a delivery to withdrawn and writes no event', async () => {
    const { restaurant } = await restaurantWithPrinter('Storno wartend');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    await cancelByStaff(restaurant.tenantId, orderId, T1);
    const eventsBefore = await eventTypesOf(restaurant.tenantId, orderId);

    const summary = await pass(restaurant.tenantId);

    expect(summary).toMatchObject({ errored: 0 });
    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'fahrer_kunde', status: 'withdrawn' },
      { order_id: orderId, copy: 'station', status: 'withdrawn' },
    ]);
    expect(await eventTypesOf(restaurant.tenantId, orderId)).toEqual(eventsBefore);
    expect(eventsBefore).toEqual(['order.created', 'order.cancelled']);
  });

  it('leaves a printed and a fetched copy as they are', async () => {
    const { restaurant, printer } = await restaurantWithPrinter('Storno draussen');
    const orderId = await placePrintedOrder(restaurant, 'delivery', T0);
    // Station gedruckt und bestätigt, Fahrer/Kunde abgeholt und noch nicht bestätigt.
    await printNextJob(restaurant.tenantId, printer, T0);
    expect(await nextFetchKind(restaurant.tenantId, printer, T0)).toBe('job');
    // Ein zweiter, wartender Auftrag einer anderen Bestellung als Gegenprobe: Er gehört nicht zum Storno.
    const other = await placePrintedOrder(restaurant, 'takeaway', T0);
    await cancelByStaff(restaurant.tenantId, orderId, T1);

    expect(await pass(restaurant.tenantId)).toMatchObject({ errored: 0 });

    expect(await statusesOf(restaurant.tenantId)).toEqual([
      { order_id: orderId, copy: 'fahrer_kunde', status: 'fetched' },
      { order_id: orderId, copy: 'station', status: 'printed' },
      { order_id: other, copy: 'single', status: 'queued' },
    ]);
  });

  it('a second delivery of the same order.cancelled changes nothing and does not throw', async () => {
    const { restaurant } = await restaurantWithPrinter('Storno doppelt');
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    await cancelByStaff(restaurant.tenantId, orderId, T1);
    const captured: DispatchedEvent[] = [];
    expect(await pass(restaurant.tenantId, captured)).toMatchObject({ errored: 0 });
    const [event] = captured;
    if (event === undefined) throw new Error('order.cancelled was not delivered');
    const before = await printJobStates(reader, restaurant.tenantId);
    const eventsBefore = await eventTypesOf(restaurant.tenantId, orderId);

    expect(await redeliverToPrinting(event)).toBe(1);

    expect(await printJobStates(reader, restaurant.tenantId)).toEqual(before);
    expect(before.map((job) => job.status)).toEqual(['withdrawn']);
    expect(await eventTypesOf(restaurant.tenantId, orderId)).toEqual(eventsBefore);
  });

  it('stays in its own restaurant: a cancellation in A leaves the waiting jobs of B queued', async () => {
    const a = await restaurantWithPrinter('Storno A');
    const b = await restaurantWithPrinter('Storno B');
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', T0);
    const orderB = await placePrintedOrder(b.restaurant, 'takeaway', T0);
    await cancelByStaff(a.restaurant.tenantId, orderA, T1);
    const captured: DispatchedEvent[] = [];
    expect(await pass(a.restaurant.tenantId, captured)).toMatchObject({ errored: 0 });
    const [event] = captured;
    if (event === undefined) throw new Error('order.cancelled was not delivered');

    // Ein verfälschtes Ereignis von A, das auf die Bestellung von B zeigt: Unter dem Tenant von A bleibt B unberührt.
    await redeliverToPrinting({ ...event, order_id: orderB });

    expect(await statusesOf(a.restaurant.tenantId)).toEqual([
      { order_id: orderA, copy: 'single', status: 'withdrawn' },
    ]);
    expect(await statusesOf(b.restaurant.tenantId)).toEqual([
      { order_id: orderB, copy: 'single', status: 'queued' },
    ]);
  });
});
