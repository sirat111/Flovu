import { amendOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  placePrintedOrder,
  seedPrinter,
  seedPrintingRestaurant,
  STAFF,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { nextFetchKind } from './helpers/reprint-fixture.js';

// Der Bon entsteht beim Abholen aus dem heutigen Stand; welche Fassung das war, hält der Auftrag beim Abholen fest
// (`rendered_revision`, Migration 0052). `revision` bleibt die Fassung beim Anlegen. Ein geänderter Bon markiert später
// gegen die gedruckte Fassung. Gelesen als `fluvo_app` unter RLS; jedes Restaurant ist frisch. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const T1 = new Date('2026-10-06T10:05:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

interface Revisions {
  readonly revision: number;
  readonly rendered_revision: number | null;
}

describe('a fetched job remembers the revision it was rendered from', () => {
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

  async function revisionsOf(tenantId: string): Promise<readonly Revisions[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<Revisions>(
        `select revision, rendered_revision from print_jobs order by created_at, copy_label`,
      );
      return res.rows;
    });
  }

  async function amendToTwo(restaurant: PrintingRestaurant, orderId: string): Promise<void> {
    const amended = await withTenant(restaurant.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: `amend-${randomUUID()}`,
          items: [{ item_id: restaurant.itemId, variant_id: restaurant.variantId, quantity: 2 }],
        },
        { now: () => T1, newId: () => randomUUID() },
      ),
    );
    if (!amended.ok || amended.revision !== 2) throw new Error('test: amendment failed');
  }

  it('amended before the printer fetched: created for revision 1, rendered from revision 2', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Fassung');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect(await revisionsOf(restaurant.tenantId)).toEqual([
      { revision: 1, rendered_revision: null },
    ]);
    await amendToTwo(restaurant, orderId);

    expect(await nextFetchKind(restaurant.tenantId, printer, T1)).toBe('job');

    expect(await revisionsOf(restaurant.tenantId)).toEqual([{ revision: 1, rendered_revision: 2 }]);
  });

  it('fetched before the amendment: rendered from revision 1; fetching again after it renders revision 2', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Fassung erneut');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect(await nextFetchKind(restaurant.tenantId, printer, T0)).toBe('job');
    expect(await revisionsOf(restaurant.tenantId)).toEqual([{ revision: 1, rendered_revision: 1 }]);
    await amendToTwo(restaurant, orderId);

    // Nach Stromausfall holt der Drucker denselben Auftrag erneut; der Bon kommt aus dem heutigen Stand.
    expect(await nextFetchKind(restaurant.tenantId, printer, T1)).toBe('job');

    expect(await revisionsOf(restaurant.tenantId)).toEqual([{ revision: 1, rendered_revision: 2 }]);
  });

  // Bis zu welchem Ereignis der Bestellung der Bon beim Abholen reichte: Ein Pflicht-Hinweis zählt nur Änderungen
  // danach (ADR 0022 Punkt 9). Die Uhrzeit taugt dafür nicht, die Ereignisse tragen die Zeit der Datenbank.
  async function eventSeqsOf(
    tenantId: string,
  ): Promise<{ readonly job: number | null; readonly last: number }> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ job: string | null; last: string }>(
        `select (select rendered_event_seq from print_jobs order by created_at limit 1) as job,
                (select max(seq) from order_events) as last`,
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('test: nothing read');
      return { job: row.job === null ? null : Number(row.job), last: Number(row.last) };
    });
  }

  it('a fetch remembers the last event of the order; fetching again after a change moves it on', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Ereignisstand');
    const printer = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    const orderId = await placePrintedOrder(restaurant, 'takeaway', T0);
    expect((await eventSeqsOf(restaurant.tenantId)).job).toBeNull();

    expect(await nextFetchKind(restaurant.tenantId, printer, T0)).toBe('job');
    const first = await eventSeqsOf(restaurant.tenantId);
    expect(first.job).toBe(first.last);

    await amendToTwo(restaurant, orderId);
    const amended = await eventSeqsOf(restaurant.tenantId);
    expect(amended.job).toBe(first.last);
    expect(amended.last).toBeGreaterThan(first.last);

    expect(await nextFetchKind(restaurant.tenantId, printer, T1)).toBe('job');
    const again = await eventSeqsOf(restaurant.tenantId);
    expect(again.job).toBe(again.last);
  });

  it('two restaurants: fetching in A sets nothing on the waiting job of B', async () => {
    const a = await seedPrintingRestaurant(migrator, 'Fassung A');
    const b = await seedPrintingRestaurant(migrator, 'Fassung B');
    const printerA = await seedPrinter(migrator, a.tenantId, { createdAt: PRINTER_ADDED });
    await seedPrinter(migrator, b.tenantId, { createdAt: PRINTER_ADDED });
    await placePrintedOrder(a, 'takeaway', T0);
    await placePrintedOrder(b, 'takeaway', T0);

    expect(await nextFetchKind(a.tenantId, printerA, T0)).toBe('job');

    expect(await revisionsOf(a.tenantId)).toEqual([{ revision: 1, rendered_revision: 1 }]);
    expect(await revisionsOf(b.tenantId)).toEqual([{ revision: 1, rendered_revision: null }]);
    expect((await eventSeqsOf(b.tenantId)).job).toBeNull();
  });
});
