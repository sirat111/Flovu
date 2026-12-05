import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  deliverPendingEvents,
  orderInput,
  placeOrder,
  POSTAL,
} from './helpers/printing-fixture.js';
import { printNextJob } from './helpers/reprint-fixture.js';
import {
  CUSTOMER_TEXTS,
  NOW,
  printedOrder,
  read,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Ob ein Pflicht-Hinweis offen ist, leitet der Server ab (ADR 0022 Punkt 9): Lieferung, ein Bon auf Papier, seitdem
// Betrag oder Adresse geändert, und seit der letzten solchen Änderung keine Wahl protokolliert. Solange er offen ist,
// trägt auch das Detail der Bestellung `reprint_notice`; so kommt er nach Neuladen oder abgelaufener Sitzung wieder.
// Nie eine Adresse in der Antwort. Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

// Artikel 15,00 €, Liefergebühr 3,00 €.
const ONE = 1800;
const TWO = 3300;
const FIRST_MOVE = { street: 'Umzugsweg (erfunden)', house_number: '9D', postal_code: POSTAL };
const SECOND_MOVE = {
  street: 'Zweitumzugsweg (erfunden)',
  house_number: '7D',
  postal_code: POSTAL,
};

describe('an open reprint notice is derived by the server', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function json(answer: Answer): Record<string, unknown> {
    expect(answer.statusCode).toBe(200);
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return { ...answer.json };
  }

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    change: { readonly quantity?: number; readonly address?: typeof FIRST_MOVE } = {},
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `amend-open-${randomUUID()}`,
        items: [
          {
            item_id: f.restaurant.itemId,
            variant_id: f.restaurant.variantId,
            quantity: change.quantity ?? 1,
          },
        ],
        ...(change.address === undefined
          ? {}
          : { order_type: 'delivery', delivery_address: change.address }),
      },
    });
  }

  // Gewählt wird für den Hinweis, den das Detail gerade zeigt — wie in der App.
  async function decide(f: ReprintRestaurant, orderId: string): Promise<Answer> {
    const seen: unknown = await detailNotice(f, orderId);
    const seq: unknown =
      typeof seen === 'object' && seen !== null ? Reflect.get(seen, 'notice_seq') : undefined;
    return send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision: 'driver_informed',
        notice_seq: typeof seq === 'number' ? seq : 1,
        idempotency_key: `decide-open-${randomUUID()}`,
      },
    });
  }

  async function detailNotice(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    return json(await read(`/api/orders/${orderId}`, f.session.cookie)).reprint_notice;
  }

  function seqOf(answer: Record<string, unknown>): number {
    const notice: unknown = answer.reprint_notice;
    const seq: unknown =
      typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : undefined;
    if (typeof seq !== 'number') throw new Error('test: notice without notice_seq');
    return seq;
  }

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  it('the detail carries the open notice, and no longer after the decision', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amend(f, orderId, { quantity: 2 });

    expect(await detailNotice(f, orderId)).toEqual({
      reason: 'amount',
      from_total_cents: ONE,
      to_total_cents: TWO,
      notice_seq: expect.any(Number),
      copies: 'both',
    });
    expect(json(await decide(f, orderId))).toEqual({ ok: true });
    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  it('a decided notice stays closed when a later amendment changes neither amount nor address', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amend(f, orderId, { quantity: 2 });
    await decide(f, orderId);

    const again = await amend(f, orderId, { quantity: 2 });

    expect(json(again).reprint_notice).toBeUndefined();
    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  it('after an address change was decided, a second address change opens the notice again', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    expect(json(await amend(f, orderId, { address: FIRST_MOVE })).reprint_notice).toMatchObject({
      reason: 'address',
    });
    await decide(f, orderId);
    expect(await detailNotice(f, orderId)).toBeUndefined();

    const second = await amend(f, orderId, { address: SECOND_MOVE });

    const expected = {
      reason: 'address',
      from_total_cents: ONE,
      to_total_cents: ONE,
      notice_seq: expect.any(Number),
      copies: 'driver_only',
    };
    expect(json(second).reprint_notice).toEqual(expected);
    expect(await detailNotice(f, orderId)).toEqual(expected);
  });

  it('after a completed address was decided, a later address change opens the notice again', async () => {
    const f = await seedReprintRestaurant(migrator);
    const input = orderInput(f.restaurant, 'delivery', { acknowledged: true });
    const orderId = await placeOrder(
      f.restaurant,
      { ...input, order_type: 'delivery', delivery_address: { postal_code: POSTAL } },
      NOW,
    );
    await deliverPendingEvents(f.tenantId, NOW);
    await printNextJob(f.tenantId, printerOf(f), NOW);
    await printNextJob(f.tenantId, printerOf(f), NOW);
    const completed = await send(`/api/orders/${orderId}/delivery-address`, {
      headers: { cookie: f.session.cookie },
      payload: {
        street: FIRST_MOVE.street,
        house_number: FIRST_MOVE.house_number,
        idempotency_key: `complete-open-${randomUUID()}`,
      },
    });
    expect(json(completed).reprint_notice).toMatchObject({ reason: 'address' });
    expect(await detailNotice(f, orderId)).toMatchObject({ reason: 'address' });
    await decide(f, orderId);
    expect(await detailNotice(f, orderId)).toBeUndefined();

    const moved = await amend(f, orderId, { address: SECOND_MOVE });

    expect(json(moved).reprint_notice).toEqual({
      reason: 'address',
      from_total_cents: ONE,
      to_total_cents: ONE,
      notice_seq: expect.any(Number),
      copies: 'driver_only',
    });
  });

  it('a bon fetched before migration 0052: notice, readiness and the choice agree', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    // Wie ein Auftrag von vor der Migration: keine gemerkte Fassung, kein Ereignisstand; abgeholt jetzt.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `update print_jobs set rendered_revision = null, rendered_event_seq = null,
                fetched_at = clock_timestamp()
          where order_id = $1`,
        [orderId],
      );
    });

    const amended = await amend(f, orderId, { quantity: 2 });

    const notice = {
      reason: 'amount',
      from_total_cents: ONE,
      to_total_cents: TWO,
      notice_seq: expect.any(Number),
      copies: 'both',
    };
    expect(json(amended).reprint_notice).toEqual(notice);
    expect(await detailNotice(f, orderId)).toEqual(notice);
    const printed = await send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision: 'printed',
        notice_seq: seqOf(json(amended)),
        idempotency_key: `decide-old-${randomUUID()}`,
      },
    });
    expect(json(printed)).toEqual({ ok: true, copies: 'both' });
    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  it('the detail never carries the address in the notice', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amend(f, orderId, { address: FIRST_MOVE });

    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);

    expect(JSON.stringify(json(detail).reprint_notice)).not.toContain(FIRST_MOVE.street);
    for (const text of CUSTOMER_TEXTS) {
      expect(JSON.stringify(json(detail).reprint_notice)).not.toContain(text);
    }
  });

  it('two restaurants: the open notice of A is not in the detail B gets, and B has none of its own', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    const orderB = await printedOrder(b, 'delivery');
    await amend(a, orderA, { quantity: 2 });

    const foreign = await read(`/api/orders/${orderA}`, b.session.cookie);

    expect(foreign.statusCode).toBe(404);
    expect(foreign.text).not.toContain('reprint_notice');
    expect(await detailNotice(b, orderB)).toBeUndefined();
    expect(await detailNotice(a, orderA)).toMatchObject({ reason: 'amount' });
  });
});
