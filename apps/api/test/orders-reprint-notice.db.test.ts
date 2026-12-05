import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  placePrintedOrder,
  POSTAL,
} from './helpers/printing-fixture.js';
import { printNextJob } from './helpers/reprint-fixture.js';
import {
  CUSTOMER_TEXTS,
  NOW,
  printedOrder,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Pflicht-Hinweis nach einer Änderung (FA-11 3d, ADR 0022 Punkt 9): Liegt von einer Lieferung schon ein Bon auf Papier
// (ein Exemplar abgeholt oder gedruckt) und ändert die Änderung den Betrag gegenüber dem gedruckten Stand oder die
// Adresse, trägt die Antwort `reprint_notice` mit dem Grund und beiden Summen. Beide rechnet der Server: `from` ist der
// zahlbare Betrag der zuletzt gedruckten Fassung, auch mit Gesamtpreis von Hand. Kein Hinweis bei Abholung und
// Mitnehmen, ohne Änderung von Betrag oder Adresse und solange nichts gedruckt ist. Dasselbe gilt für den
// Adress-Nachtrag, der dadurch nie gesperrt wird. Die Antwort trägt nie eine Adresse. Erfundene Testdaten.

// Artikel 15,00 €, Liefergebühr 3,00 €.
const ONE = 1800;
const TWO = 3300;
const NEW_ADDRESS = { street: 'Umzugsweg (erfunden)', house_number: '9D', postal_code: POSTAL };

describe('reprint notice after amending or completing the address of a printed delivery', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    change: { readonly quantity?: number; readonly address?: boolean } = {},
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `amend-route-${randomUUID()}`,
        items: [
          {
            item_id: f.restaurant.itemId,
            variant_id: f.restaurant.variantId,
            quantity: change.quantity ?? 1,
          },
        ],
        ...(change.address === true
          ? { order_type: 'delivery', delivery_address: NEW_ADDRESS }
          : {}),
      },
    });
  }

  function completeAddress(f: ReprintRestaurant, orderId: string): Promise<Answer> {
    return send(`/api/orders/${orderId}/delivery-address`, {
      headers: { cookie: f.session.cookie },
      payload: {
        street: NEW_ADDRESS.street,
        house_number: NEW_ADDRESS.house_number,
        idempotency_key: `address-route-${randomUUID()}`,
      },
    });
  }

  function noticeOf(answer: Answer): unknown {
    expect(answer.statusCode).toBe(200);
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return Reflect.get(answer.json, 'reprint_notice');
  }

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  // Eine Lieferung ohne Straße und Hausnummer, quittiert und an den Drucker gegeben.
  async function gapOrder(f: ReprintRestaurant, print: boolean): Promise<string> {
    const input = orderInput(f.restaurant, 'delivery', { acknowledged: true });
    const orderId = await placeOrder(
      f.restaurant,
      { ...input, order_type: 'delivery', delivery_address: { postal_code: POSTAL } },
      NOW,
    );
    await deliverPendingEvents(f.tenantId, NOW);
    if (print) {
      await printNextJob(f.tenantId, printerOf(f), NOW);
      await printNextJob(f.tenantId, printerOf(f), NOW);
    }
    return orderId;
  }

  describe('amend', () => {
    it('a changed amount: reason amount with the printed and the new total', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      expect(noticeOf(await amend(f, orderId, { quantity: 2 }))).toEqual({
        reason: 'amount',
        from_total_cents: ONE,
        to_total_cents: TWO,
        notice_seq: expect.any(Number),
        copies: 'both',
      });
    });

    it('a changed address with the same amount: reason address', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      expect(noticeOf(await amend(f, orderId, { address: true }))).toEqual({
        reason: 'address',
        from_total_cents: ONE,
        to_total_cents: ONE,
        notice_seq: expect.any(Number),
        copies: 'driver_only',
      });
    });

    it('both changed: reason amount_and_address', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      expect(noticeOf(await amend(f, orderId, { quantity: 2, address: true }))).toEqual({
        reason: 'amount_and_address',
        from_total_cents: ONE,
        to_total_cents: TWO,
        notice_seq: expect.any(Number),
        copies: 'both',
      });
    });

    it('the kitchen copy printed while the driver copy still waits: no notice, that bon prints the new state', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
      await printNextJob(f.tenantId, printerOf(f), NOW);

      expect(noticeOf(await amend(f, orderId, { quantity: 2 }))).toBeUndefined();
    });

    it('the printed total is what the customer pays, also with a total set by hand', async () => {
      const f = await seedReprintRestaurant(migrator);
      const input = orderInput(f.restaurant, 'delivery', { acknowledged: true });
      const orderId = await placeOrder(f.restaurant, { ...input, manual_total_cents: 2000 }, NOW);
      await deliverPendingEvents(f.tenantId, NOW);
      await printNextJob(f.tenantId, printerOf(f), NOW);
      await printNextJob(f.tenantId, printerOf(f), NOW);

      expect(noticeOf(await amend(f, orderId, { quantity: 2 }))).toEqual({
        reason: 'amount',
        from_total_cents: 2000,
        to_total_cents: TWO,
        notice_seq: expect.any(Number),
        copies: 'both',
      });
    });

    it('the basis is the newest bon on paper: back to the printed amount needs no notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amend(f, orderId, { quantity: 2 });

      expect(noticeOf(await amend(f, orderId, { quantity: 1 }))).toBeUndefined();
    });

    it.each([['pickup'], ['takeaway']] as const)(
      'a %s order never gets the notice',
      async (kind) => {
        const f = await seedReprintRestaurant(migrator);
        const orderId = await printedOrder(f, kind);

        expect(noticeOf(await amend(f, orderId, { quantity: 2 }))).toBeUndefined();
      },
    );

    it('nothing printed yet: no notice, the waiting bon prints the new revision', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);

      expect(noticeOf(await amend(f, orderId, { quantity: 2 }))).toBeUndefined();
    });

    it('neither amount nor address changed: no notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      expect(noticeOf(await amend(f, orderId, { quantity: 1 }))).toBeUndefined();
    });

    it('the answer never carries the address', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      const res = await amend(f, orderId, { quantity: 2, address: true });

      expect(res.text).not.toContain(NEW_ADDRESS.street);
      expect(res.text).not.toContain('Probeweg');
      for (const text of CUSTOMER_TEXTS) expect(res.text).not.toContain(text);
    });
  });

  describe('completing the address', () => {
    it('after the bon is on paper: reason address, the completion is saved', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await gapOrder(f, true);

      const res = await completeAddress(f, orderId);

      expect(res.json).toMatchObject({ ok: true, changed: true });
      expect(noticeOf(res)).toEqual({
        reason: 'address',
        from_total_cents: ONE,
        to_total_cents: ONE,
        notice_seq: expect.any(Number),
        copies: 'driver_only',
      });
      expect(res.text).not.toContain(NEW_ADDRESS.street);
    });

    it('nothing printed yet: no notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await gapOrder(f, false);

      const res = await completeAddress(f, orderId);

      expect(res.json).toMatchObject({ ok: true, changed: true });
      expect(noticeOf(res)).toBeUndefined();
    });
  });

  describe('an order id in capitals in the path', () => {
    it('amend: the answer carries the notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');

      const res = await amend(f, orderId.toUpperCase(), { quantity: 2 });

      expect(noticeOf(res)).toMatchObject({ reason: 'amount', from_total_cents: ONE });
    });

    it('completing the address: the answer carries the notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await gapOrder(f, true);

      const res = await completeAddress(f, orderId.toUpperCase());

      expect(noticeOf(res)).toMatchObject({ reason: 'address' });
    });

    it('the choice is recorded', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      const notice = noticeOf(await amend(f, orderId, { quantity: 2 }));
      const seq =
        typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : null;

      const res = await send(`/api/orders/${orderId.toUpperCase()}/reprint-decision`, {
        headers: { cookie: f.session.cookie },
        payload: {
          decision: 'driver_informed',
          notice_seq: seq,
          idempotency_key: `upper-decide-${randomUUID()}`,
        },
      });

      expect(res.statusCode).toBe(200);
    });
  });

  it('two restaurants: a printed bon of B gives A no notice', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await placePrintedOrder(a.restaurant, 'delivery', NOW);
    await printedOrder(b, 'delivery');

    expect(noticeOf(await amend(a, orderA, { quantity: 2 }))).toBeUndefined();
  });
});
