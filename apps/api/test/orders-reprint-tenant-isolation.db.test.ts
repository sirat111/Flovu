import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  placePrintedOrder,
} from './helpers/printing-fixture.js';
import { reprintJobsOf } from './helpers/reprint-fixture.js';
import {
  askReprint,
  eventCountOf,
  NOW,
  printedOrder,
  reprintBody,
  reprintedEventsOf,
  revokePrinter,
  seedReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Zwei Restaurants und `POST /api/orders/:id/reprint`: B loest fuer eine Bestellung von A nichts aus und erfaehrt nichts
// ueber sie — die Antwort ist dieselbe wie fuer eine unbekannte ID, auch wenn bei A das Exemplar gerade druckt. Drucker
// und offene Auftraege von B zaehlen fuer A nicht, Schluessel gelten je Restaurant. Gelesen als `fluvo_app` unter RLS.

describe('POST /api/orders/:id/reprint with two tenants', () => {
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

  it('B on an order of A: the same 404 as an unknown and a malformed id; A gets no event and no job', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'takeaway');
    const before = await eventCountOf(reader, a.tenantId);

    const answers = [];
    for (const id of [orderA, randomUUID(), 'not-a-uuid']) {
      answers.push(await askReprint(b, id, reprintBody('single')));
    }

    for (const answer of answers) expect(answer.statusCode).toBe(404);
    expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
    expect(await eventCountOf(reader, a.tenantId)).toBe(before);
    await deliverPendingEvents(a.tenantId, NOW);
    expect(await reprintJobsOf(reader, a.tenantId, orderA)).toEqual([]);

    // Positivkontrolle: A selbst darf.
    expect((await askReprint(a, orderA, reprintBody('single'))).statusCode).toBe(200);
  });

  it('a copy that is printing at A is not revealed to B: still the 404 of an unknown id', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    // Der Erstdruck wartet noch: Fuer A waere das Exemplar belegt.
    const orderA = await placePrintedOrder(a.restaurant, 'takeaway', NOW);
    expect((await askReprint(a, orderA, reprintBody('single'))).json).toEqual({
      ok: false,
      error: 'reprint_copy_busy',
    });

    const foreign = await askReprint(b, orderA, reprintBody('single'));
    const unknown = await askReprint(b, randomUUID(), reprintBody('single'));

    expect(foreign.statusCode).toBe(404);
    expect(foreign.text).toBe(unknown.text);
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toEqual([]);
  });

  it('B without a printer: an order of A answers like an unknown id', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator, { printer: false });
    const orderA = await printedOrder(a, 'takeaway');

    const foreign = await askReprint(b, orderA, reprintBody('single'));
    const unknown = await askReprint(b, randomUUID(), reprintBody('single'));

    expect(foreign.statusCode).toBe(unknown.statusCode);
    expect(foreign.text).toBe(unknown.text);
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toEqual([]);
  });

  // Die Drucker-Pruefung kommt vor dem Nachschlagen der Bestellung: Ohne aktiven Drucker antwortet die Route auch fuer
  // eine gueltige, aber unbekannte ID `no_printer`, nicht 404. Eine Bestellung von A sieht fuer B genauso aus.
  it.each(['without a printer', 'with its only printer revoked'] as const)(
    'B %s: a valid but unknown id and an order of A both answer 409 no_printer; nobody gets an event',
    async (state) => {
      const a = await seedReprintRestaurant(migrator);
      const b = await seedReprintRestaurant(
        migrator,
        state === 'without a printer' ? { printer: false } : {},
      );
      if (state === 'with its only printer revoked') await revokePrinter(migrator, b);
      const orderA = await printedOrder(a, 'takeaway');
      const beforeA = await eventCountOf(reader, a.tenantId);
      const beforeB = await eventCountOf(reader, b.tenantId);

      const unknown = await askReprint(b, randomUUID(), reprintBody('single'));
      const foreign = await askReprint(b, orderA, reprintBody('single'));

      expect(unknown.statusCode).toBe(409);
      expect(unknown.json).toEqual({ ok: false, error: 'no_printer' });
      expect(foreign.statusCode).toBe(409);
      expect(foreign.text).toBe(unknown.text);
      expect(await eventCountOf(reader, a.tenantId)).toBe(beforeA);
      expect(await eventCountOf(reader, b.tenantId)).toBe(beforeB);
    },
  );

  it('the printer of B does not count for A: A without a printer gets no_printer', async () => {
    const a = await seedReprintRestaurant(migrator, { printer: false });
    const b = await seedReprintRestaurant(migrator);
    await printedOrder(b, 'takeaway');
    const orderA = await printedOrder(a, 'takeaway');

    const res = await askReprint(a, orderA, reprintBody('single'));

    expect(res.statusCode).toBe(409);
    expect(res.json).toEqual({ ok: false, error: 'no_printer' });
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toEqual([]);
  });

  it('an open job of B does not make the copy of A busy', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    // B hat fuer dasselbe Exemplar einen offenen Auftrag, A nicht.
    await placePrintedOrder(b.restaurant, 'takeaway', NOW);
    const orderA = await printedOrder(a, 'takeaway');

    const res = await askReprint(a, orderA, reprintBody('single'));

    expect(res.statusCode).toBe(200);
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toHaveLength(1);
  });

  it('the same key in A and B: each restaurant records its own reprint', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'takeaway');
    const orderB = await printedOrder(b, 'takeaway');
    const payload = reprintBody('single');

    const inB = await askReprint(b, orderB, payload);
    const inA = await askReprint(a, orderA, payload);

    expect([inB.statusCode, inA.statusCode]).toEqual([200, 200]);
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toHaveLength(1);
    expect(await reprintedEventsOf(reader, b.tenantId, orderB)).toHaveLength(1);
  });

  it('a key that A used is a replay for A only: B cannot pass it off on an order of A', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'takeaway');
    const payload = reprintBody('single');
    expect((await askReprint(a, orderA, payload)).statusCode).toBe(200);

    const res = await askReprint(b, orderA, payload);

    expect(res.statusCode).toBe(404);
    expect(await reprintedEventsOf(reader, a.tenantId, orderA)).toHaveLength(1);
    // Eine unquittierte Bestellung von B bleibt ohne Ereignis; der Schluessel von A gilt dort nicht als Wiederholung.
    const orderB = await placeOrder(b.restaurant, orderInput(b.restaurant, 'takeaway'), NOW);
    expect((await askReprint(b, orderB, payload)).json).toEqual({
      ok: false,
      error: 'not_acknowledged',
    });
  });
});
