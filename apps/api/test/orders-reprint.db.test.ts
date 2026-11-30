import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { PrintCopyLabel } from '@fluvo/schemas';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  type OrderKind,
} from './helpers/printing-fixture.js';
import { cancelByStaff, printNextJob, reprintJobsOf } from './helpers/reprint-fixture.js';
import {
  askReprint,
  CUSTOMER_TEXTS,
  eventCountOf,
  NOW,
  printedOrder,
  reprintBody,
  reprintedEventsOf,
  revokePrinter,
  seedReprintRestaurant,
  send,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// `POST /api/orders/:id/reprint` (FA-06 4d): Angemeldetes Personal fordert den Nachdruck eines Exemplars an. Die Route
// prueft in einer Transaktion zuerst den Drucker des Restaurants, dann ob das Exemplar schon einen offenen Auftrag hat,
// und ruft erst dann den Kern-Befehl `requestReprint`; der schreibt genau ein `order.reprinted`. Den Auftrag legt das
// Druck-Modul spaeter ueber den Verteiler an, nie die Route. Eine Wiederholung mit demselben Schluessel bekommt dieselbe
// Antwort wie der erste Tipp, auch wenn inzwischen der eigene Auftrag offen ist. Restaurant und Akteur kommen nur aus
// der Sitzung. Gelesen wird als `fluvo_app` unter RLS.

const REQUESTED = { ok: true, requested: true };

describe('POST /api/orders/:id/reprint', () => {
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

  async function expectNothingWritten(
    f: ReprintRestaurant,
    orderId: string,
    eventsBefore: number,
  ): Promise<void> {
    expect(await eventCountOf(reader, f.tenantId)).toBe(eventsBefore);
    await deliverPendingEvents(f.tenantId, NOW);
    expect(await reprintJobsOf(reader, f.tenantId, orderId)).toEqual([]);
  }

  describe('a request', () => {
    it.each<readonly [OrderKind, PrintCopyLabel]>([
      ['takeaway', 'single'],
      ['pickup', 'single'],
      ['delivery', 'station'],
      ['delivery', 'fahrer_kunde'],
    ])(
      'for a printed %s order and the copy %s: 200 requested, one order.reprinted, after dispatch one reprint job',
      async (kind, copy) => {
        const f = await seedReprintRestaurant(migrator);
        const orderId = await printedOrder(f, kind);

        const res = await askReprint(f, orderId, reprintBody(copy));

        expect(res.statusCode).toBe(200);
        expect(res.json).toEqual(REQUESTED);
        const events = await reprintedEventsOf(reader, f.tenantId, orderId);
        expect(events).toHaveLength(1);
        expect(events[0]?.payload).toEqual({ copy_label: copy });
        // Die Route legt keinen Auftrag an; das tut das Druck-Modul ueber den Verteiler.
        expect(await reprintJobsOf(reader, f.tenantId, orderId)).toEqual([]);

        await deliverPendingEvents(f.tenantId, NOW);

        const jobs = await reprintJobsOf(reader, f.tenantId, orderId);
        expect(jobs.map((job) => [job.copy_label, job.idempotency_key, job.status])).toEqual([
          [copy, `reprint:${events[0]?.id ?? ''}`, 'queued'],
        ]);
      },
    );

    it.each(['annahme', 'owner'] as const)(
      'by the role %s: the actor of the event is the signed-in person, not a value from the body',
      async (role) => {
        const f = await seedReprintRestaurant(migrator, { role });
        const orderId = await printedOrder(f, 'takeaway');

        const res = await askReprint(f, orderId, reprintBody('single'));

        expect(res.statusCode).toBe(200);
        const events = await reprintedEventsOf(reader, f.tenantId, orderId);
        expect(events.map((event) => event.actor)).toEqual([f.session.actor]);
      },
    );

    it('the path id may be upper case', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');

      const res = await askReprint(f, orderId.toUpperCase(), reprintBody('single'));

      expect(res.statusCode).toBe(200);
      expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(1);
    });

    it('a second tap with a new key after the reprint printed: a second event and a second job', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      expect((await askReprint(f, orderId, reprintBody('single'))).statusCode).toBe(200);
      await deliverPendingEvents(f.tenantId, NOW);
      await printNextJob(f.tenantId, f.printer ?? '', NOW);

      const res = await askReprint(f, orderId, reprintBody('single'));
      await deliverPendingEvents(f.tenantId, NOW);

      expect(res.statusCode).toBe(200);
      expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(2);
      expect(await reprintJobsOf(reader, f.tenantId, orderId)).toHaveLength(2);
    });
  });

  describe('a double tap with the same key', () => {
    it('gets the same answer while the own job is open: one event, one job', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const payload = reprintBody('single');

      const first = await askReprint(f, orderId, payload);
      await deliverPendingEvents(f.tenantId, NOW);
      const openJobs = await reprintJobsOf(reader, f.tenantId, orderId);
      expect(openJobs.map((job) => job.status)).toEqual(['queued']);

      const second = await askReprint(f, orderId, payload);
      await deliverPendingEvents(f.tenantId, NOW);

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(second.text).toBe(first.text);
      expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(1);
      expect(await reprintJobsOf(reader, f.tenantId, orderId)).toHaveLength(1);
    });

    it('gets the same answer before the dispatcher ran', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const payload = reprintBody('fahrer_kunde');

      const first = await askReprint(f, orderId, payload);
      const second = await askReprint(f, orderId, payload);

      expect(second.statusCode).toBe(200);
      expect(second.text).toBe(first.text);
      expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(1);
    });

    it('gets the same answer after the printer was revoked in between', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const payload = reprintBody('single');
      const first = await askReprint(f, orderId, payload);
      await revokePrinter(migrator, f);

      const second = await askReprint(f, orderId, payload);

      expect(second.statusCode).toBe(200);
      expect(second.text).toBe(first.text);
      expect(await reprintedEventsOf(reader, f.tenantId, orderId)).toHaveLength(1);
    });
  });

  describe('a refusal answers 409 with its reason and writes nothing', () => {
    it('no_printer: the restaurant has no printer', async () => {
      const f = await seedReprintRestaurant(migrator, { printer: false });
      const orderId = await printedOrder(f, 'takeaway');
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, reprintBody('single'));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'no_printer' });
      await expectNothingWritten(f, orderId, before);
    });

    it('no_printer: the only printer is revoked', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      await revokePrinter(migrator, f);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, reprintBody('single'));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'no_printer' });
      await expectNothingWritten(f, orderId, before);
    });

    it('reprint_copy_busy: the copy still has an open job; the other copy of the delivery is free', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placeOrder(
        f.restaurant,
        orderInput(f.restaurant, 'delivery', { acknowledged: true }),
        NOW,
      );
      await deliverPendingEvents(f.tenantId, NOW);
      // Der Drucker holt zuerst das Exemplar fuer die Station; das fuer Fahrer und Kunde wartet noch.
      await printNextJob(f.tenantId, f.printer ?? '', NOW);
      const before = await eventCountOf(reader, f.tenantId);

      const busy = await askReprint(f, orderId, reprintBody('fahrer_kunde'));

      expect(busy.statusCode).toBe(409);
      expect(busy.json).toEqual({ ok: false, error: 'reprint_copy_busy' });
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
      expect((await askReprint(f, orderId, reprintBody('station'))).statusCode).toBe(200);
      const events = await reprintedEventsOf(reader, f.tenantId, orderId);
      expect(events.map((event) => event.payload)).toEqual([{ copy_label: 'station' }]);
    });

    it('order_cancelled', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      await cancelByStaff(f.tenantId, orderId, NOW);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, reprintBody('single'));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'order_cancelled' });
      await expectNothingWritten(f, orderId, before);
    });

    it('not_acknowledged: there is no first print yet', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placeOrder(f.restaurant, orderInput(f.restaurant, 'takeaway'), NOW);
      await deliverPendingEvents(f.tenantId, NOW);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, reprintBody('single'));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_acknowledged' });
      await expectNothingWritten(f, orderId, before);
    });

    it.each<readonly [OrderKind, PrintCopyLabel]>([
      ['takeaway', 'station'],
      ['pickup', 'fahrer_kunde'],
      ['delivery', 'single'],
    ])('copy_not_for_order_type: a %s order has no copy %s', async (kind, copy) => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, kind);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, reprintBody(copy));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'copy_not_for_order_type' });
      await expectNothingWritten(f, orderId, before);
    });

    it('replay_mismatch: the key already asked for the other copy of this order', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const key = `reprint-route-${randomUUID()}`;
      expect(
        (await askReprint(f, orderId, { copy_label: 'station', idempotency_key: key })).statusCode,
      ).toBe(200);
      await deliverPendingEvents(f.tenantId, NOW);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, {
        copy_label: 'fahrer_kunde',
        idempotency_key: key,
      });

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'replay_mismatch' });
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
      await deliverPendingEvents(f.tenantId, NOW);
      const jobs = await reprintJobsOf(reader, f.tenantId, orderId);
      expect(jobs.map((job) => job.copy_label)).toEqual(['station']);
    });

    it('idempotency_key_reused: the key belongs to a reprint of another order', async () => {
      const f = await seedReprintRestaurant(migrator);
      const one = await printedOrder(f, 'takeaway');
      const two = await printedOrder(f, 'takeaway');
      const key = `reprint-route-${randomUUID()}`;
      expect(
        (await askReprint(f, one, { copy_label: 'single', idempotency_key: key })).statusCode,
      ).toBe(200);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, two, { copy_label: 'single', idempotency_key: key });

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'idempotency_key_reused' });
      await expectNothingWritten(f, two, before);
    });

    it('idempotency_key_reused: the key belongs to another command on the same order', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const key = `reprint-route-${randomUUID()}`;
      const note = await send(`/api/orders/${orderId}/note`, {
        headers: { cookie: f.session.cookie },
        payload: { idempotency_key: key, note: 'Hof Nachdruck (erfunden)' },
      });
      expect(note.statusCode).toBe(200);
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, { copy_label: 'single', idempotency_key: key });

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'idempotency_key_reused' });
      await expectNothingWritten(f, orderId, before);
    });
  });

  describe('a bad request writes nothing', () => {
    it.each<readonly [string, Record<string, unknown>]>([
      ['an unknown copy', reprintBody('kueche')],
      ['a missing copy', { idempotency_key: `reprint-route-${randomUUID()}` }],
      ['a missing key', { copy_label: 'single' }],
      ['a key with spaces', reprintBody('single', { idempotency_key: 'a key' })],
      ['an actor', reprintBody('single', { actor: `user:${randomUUID()}` })],
      ['a tenant', reprintBody('single', { tenant_id: randomUUID() })],
      ['a role', reprintBody('single', { role: 'owner' })],
      ['an order id', reprintBody('single', { order_id: randomUUID() })],
      ['an unknown field', reprintBody('single', { surprise: 1 })],
    ])('%s in the body answers 400 invalid_input', async (_label, payload) => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const before = await eventCountOf(reader, f.tenantId);

      const res = await askReprint(f, orderId, payload);

      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_input' });
      await expectNothingWritten(f, orderId, before);
    });

    it('an unknown and a malformed order id answer the same 404', async () => {
      const f = await seedReprintRestaurant(migrator);
      const before = await eventCountOf(reader, f.tenantId);

      const unknown = await askReprint(f, randomUUID(), reprintBody('single'));
      const malformed = await askReprint(f, 'not-a-uuid', reprintBody('single'));

      expect(unknown.statusCode).toBe(404);
      expect(unknown.json).toEqual({ error: 'not_found' });
      expect(malformed.text).toBe(unknown.text);
      expect(malformed.statusCode).toBe(404);
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
    });
  });

  describe('the session', () => {
    it.each<readonly [string, Record<string, string>]>([
      ['no session', {}],
      ['an unknown session', { cookie: unknownSessionCookie() }],
    ])('%s: 401, nothing written', async (_label, headers) => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const before = await eventCountOf(reader, f.tenantId);

      const res = await send(`/api/orders/${orderId}/reprint`, {
        headers,
        payload: reprintBody('single'),
      });

      expect(res.statusCode).toBe(401);
      expect(res.json).toEqual({ error: 'unauthorized' });
      await expectNothingWritten(f, orderId, before);
    });

    it('ADR 0037: a foreign origin is 403 even with a session', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'takeaway');
      const before = await eventCountOf(reader, f.tenantId);

      const res = await send(`/api/orders/${orderId}/reprint`, {
        headers: {
          host: 'tablet.erfunden',
          origin: 'https://angreifer.erfunden',
          cookie: f.session.cookie,
        },
        payload: reprintBody('single'),
      });

      expect(res.statusCode).toBe(403);
      await expectNothingWritten(f, orderId, before);
    });
  });

  describe('personal data', () => {
    it('neither answers nor log carry the name or phone number of the customer', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const lines: string[] = [];

      const answers = [
        await askReprint(f, orderId, reprintBody('station'), lines),
        await askReprint(f, orderId, reprintBody('single'), lines),
        await askReprint(f, orderId, reprintBody('kueche'), lines),
        await askReprint(f, randomUUID(), reprintBody('station'), lines),
      ];

      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 409, 400, 404]);
      const log = lines.join('\n');
      expect(log).toContain('/api/orders/:id/reprint');
      for (const text of CUSTOMER_TEXTS) {
        expect(log).not.toContain(text);
        for (const answer of answers) expect(answer.text).not.toContain(text);
      }
    });
  });
});
