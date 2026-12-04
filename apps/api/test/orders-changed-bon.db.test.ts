import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import { amendQuantity } from './helpers/changed-bon-fixture.js';
import { deliverPendingEvents, endOrder, placePrintedOrder } from './helpers/printing-fixture.js';
import { cancelByStaff } from './helpers/reprint-fixture.js';
import {
  CUSTOMER_TEXTS,
  eventCountOf,
  NOW,
  printedOrder,
  revokePrinter,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// `POST /api/orders/:id/changed-bon` (FA-06 4e, FA-11): Nach einer Änderung, deren alter Bon schon in der Küche
// liegt, fordert die Annahme den geänderten Bon an. Die Route prüft in einer Transaktion den Drucker, ob ein Exemplar
// gerade abgeholt und unbestätigt ist, und ob überhaupt schon ein Bon auf Papier ist; erst dann schreibt der
// Kern-Befehl `requestChangedBon` genau ein `order.changed_bon_requested`. Die Aufträge legt das Druck-Modul über den
// Verteiler an. Eine Wiederholung mit demselben Schlüssel bekommt dieselbe Antwort. Restaurant und Akteur kommen nur
// aus der Sitzung; gelesen wird als `fluvo_app` unter RLS. Erfundene Testdaten.

const REQUESTED = { ok: true, requested: true };
const LATER = new Date(NOW.getTime() + 5 * 60_000);

describe('POST /api/orders/:id/changed-bon', () => {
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

  function body(revision: number, key = `changed-route-${randomUUID()}`): Record<string, unknown> {
    return { revision, idempotency_key: key };
  }

  function ask(
    f: ReprintRestaurant,
    orderId: string,
    payload: Record<string, unknown>,
    lines?: string[],
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/changed-bon`, {
      headers: { cookie: f.session.cookie },
      payload,
      ...(lines === undefined ? {} : { lines }),
    });
  }

  async function requestedEventsOf(
    tenantId: string,
    orderId: string,
  ): Promise<readonly { readonly actor: string; readonly payload: unknown }[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where order_id = $1 and type = 'order.changed_bon_requested' order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function changedJobsOf(tenantId: string, orderId: string): Promise<readonly string[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ copy_label: string }>(
        `select copy_label from print_jobs where order_id = $1 and bon_type = 'changed'
          order by copy_label`,
        [orderId],
      );
      return res.rows.map((row) => row.copy_label);
    });
  }

  // Gedruckt und danach geändert: Fassung 2.
  async function printedAndAmended(
    f: ReprintRestaurant,
    kind: 'delivery' | 'takeaway',
  ): Promise<string> {
    const orderId = await printedOrder(f, kind);
    await amendQuantity(f.restaurant, orderId, 2, LATER);
    return orderId;
  }

  describe('a request', () => {
    it('for a printed and amended delivery: 200 requested, one event, after dispatch both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'delivery');

      const res = await ask(f, orderId, body(2));

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual(REQUESTED);
      expect(await requestedEventsOf(f.tenantId, orderId)).toEqual([
        { actor: f.session.actor, payload: { revision: 2 } },
      ]);
      expect(await changedJobsOf(f.tenantId, orderId)).toEqual([]);
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f.tenantId, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('a double tap gets the same answer while the own jobs are open: one event, one job per copy', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');
      const payload = body(2);
      expect((await ask(f, orderId, payload)).json).toEqual(REQUESTED);
      await deliverPendingEvents(f.tenantId, LATER);

      const again = await ask(f, orderId, payload);

      expect(again.statusCode).toBe(200);
      expect(again.json).toEqual(REQUESTED);
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await requestedEventsOf(f.tenantId, orderId)).toHaveLength(1);
      expect(await changedJobsOf(f.tenantId, orderId)).toEqual(['single']);
    });

    it('the path id may be upper case', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');

      const res = await ask(f, orderId.toUpperCase(), body(2));

      expect(res.json).toEqual(REQUESTED);
    });
  });

  describe('refusals write nothing', () => {
    async function expectRefused(
      f: ReprintRestaurant,
      orderId: string,
      payload: Record<string, unknown>,
      error: string,
    ): Promise<void> {
      const before = await eventCountOf(reader, f.tenantId);

      const res = await ask(f, orderId, payload);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error });
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
    }

    it('no_printer: the restaurant has no printer', async () => {
      const f = await seedReprintRestaurant(migrator, { printer: false });
      const orderId = await printedAndAmended(f, 'takeaway');

      await expectRefused(f, orderId, body(2), 'no_printer');
    });

    it('no_printer: the only printer is revoked', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');
      await revokePrinter(migrator, f);

      await expectRefused(f, orderId, body(2), 'no_printer');
    });

    it('changed_bon_copy_busy: the printer fetched a bon of this order and has not confirmed it', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
      const printer = f.printer;
      if (printer === null) throw new Error('test: no printer');
      await withTenant(f.tenantId, (tx) =>
        fetchNextPrintJob(tx, { tenant_id: f.tenantId, device_id: printer }, starCloudPrnt, NOW),
      );
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body(2), 'changed_bon_copy_busy');
    });

    it('a bon fetched long ago and never confirmed no longer counts as busy: the printer went away', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
      const printer = f.printer;
      if (printer === null) throw new Error('test: no printer');
      const longAgo = new Date(NOW.getTime() - 60_000);
      await withTenant(f.tenantId, (tx) =>
        fetchNextPrintJob(
          tx,
          { tenant_id: f.tenantId, device_id: printer },
          starCloudPrnt,
          longAgo,
        ),
      );
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      const res = await ask(f, orderId, body(2));

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual(REQUESTED);
    });

    it('bon_waiting: the first print still waits and prints the new revision anyway', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body(2), 'bon_waiting');
    });

    it('nothing_printed: no bon on paper and none waiting, the first print failed', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'takeaway', NOW);
      await runAsTenant(migrator, f.tenantId, async () => {
        await migrator.query(`update print_jobs set status = 'failed' where order_id = $1`, [
          orderId,
        ]);
      });
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body(2), 'nothing_printed');
    });

    it('revision_changed: someone saved another revision meanwhile', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');
      await amendQuantity(f.restaurant, orderId, 3, LATER);

      await expectRefused(f, orderId, body(2), 'revision_changed');
    });

    it('order_cancelled', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');
      await cancelByStaff(f.tenantId, orderId, LATER);

      await expectRefused(f, orderId, body(2), 'order_cancelled');
    });

    it('order_ended: a handed-over order gets no changed bon', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');
      await endOrder(f.restaurant, orderId, 'handed_over', LATER);

      await expectRefused(f, orderId, body(2), 'order_ended');
    });

    it('an unknown and a malformed order id answer the same 404; a body outside the schema 400', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');

      const unknown = await ask(f, randomUUID(), body(2));
      const malformed = await ask(f, 'keine-bestellung', body(2));
      const invalid = await ask(f, orderId, { revision: 2, copy_label: 'single' });

      expect(unknown.statusCode).toBe(404);
      expect(malformed.statusCode).toBe(404);
      expect(unknown.json).toEqual(malformed.json);
      expect(invalid.statusCode).toBe(400);
    });

    it('without a session: 401 and no event', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f, 'takeaway');

      const res = await send(`/api/orders/${orderId}/changed-bon`, {
        headers: { cookie: unknownSessionCookie() },
        payload: body(2),
      });

      expect(res.statusCode).toBe(401);
      expect(await requestedEventsOf(f.tenantId, orderId)).toEqual([]);
    });
  });

  it('two restaurants: B on an order of A gets the 404 of an unknown id, A gets no event', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedAndAmended(a, 'takeaway');

    const res = await ask(b, orderA, body(2));
    const unknown = await ask(b, randomUUID(), body(2));

    expect(res.statusCode).toBe(404);
    expect(res.json).toEqual(unknown.json);
    expect(await requestedEventsOf(a.tenantId, orderA)).toEqual([]);
  });

  it('two restaurants: a bon of B that the printer just fetched does not make A busy', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedAndAmended(a, 'takeaway');
    await placePrintedOrder(b.restaurant, 'takeaway', NOW);
    const printerB = b.printer;
    if (printerB === null) throw new Error('test: no printer');
    await withTenant(b.tenantId, (tx) =>
      fetchNextPrintJob(tx, { tenant_id: b.tenantId, device_id: printerB }, starCloudPrnt, NOW),
    );

    const res = await ask(a, orderA, body(2));

    expect(res.json).toEqual(REQUESTED);
  });

  it('neither answer nor log carries the name or phone number of the customer', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedAndAmended(f, 'delivery');
    const lines: string[] = [];

    const res = await ask(f, orderId, body(2), lines);

    expect(res.statusCode).toBe(200);
    for (const text of CUSTOMER_TEXTS) {
      expect(res.text).not.toContain(text);
      expect(lines.join('\n')).not.toContain(text);
    }
  });
});
