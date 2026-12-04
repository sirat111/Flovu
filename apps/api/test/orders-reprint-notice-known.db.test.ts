import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { POSTAL } from './helpers/printing-fixture.js';
import {
  printedOrder,
  read,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Woran der Pflicht-Hinweis misst (ADR 0022 Punkt 9): Nach „Fahrer anders informiert“ kennt der Fahrer den Stand dieser
// Wahl — ihren Betrag und die Adresse bis dahin. Spätere Änderungen messen daran, nicht mehr am Papier, und der Grund
// nennt nur, was sich seitdem geändert hat. Nach „Drucken“ bleibt das Papier die Grundlage. Gelesen als `fluvo_app`
// unter RLS. Erfundene Testdaten.

const FIRST_MOVE = { street: 'Umzugsweg (erfunden)', house_number: '9D' };
const SECOND_MOVE = { street: 'Zweitweg (erfunden)', house_number: '4B' };

describe('after „Fahrer anders informiert“ the notice measures against what the driver knows', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function json(answer: Answer): Record<string, unknown> {
    if (typeof answer.json !== 'object' || answer.json === null) throw new Error('no json');
    return { ...answer.json };
  }

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    quantity: number,
    move?: { readonly street: string; readonly house_number: string },
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `known-amend-${randomUUID()}`,
        items: [{ item_id: f.restaurant.itemId, variant_id: f.restaurant.variantId, quantity }],
        ...(move === undefined
          ? {}
          : { order_type: 'delivery', delivery_address: { ...move, postal_code: POSTAL } }),
      },
    });
  }

  async function informed(f: ReprintRestaurant, orderId: string, notice: unknown): Promise<void> {
    if (typeof notice !== 'object' || notice === null) throw new Error('test: no notice');
    const answer = await send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: {
        decision: 'driver_informed',
        notice_seq: Reflect.get(notice, 'notice_seq'),
        idempotency_key: `known-decide-${randomUUID()}`,
      },
    });
    expect(answer.json).toEqual({ ok: true });
  }

  async function detailNotice(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    expect(detail.statusCode).toBe(200);
    return json(detail).reprint_notice;
  }

  it('paper 18 €, changed to 33 €, driver informed, changed back to 18 €: the notice says 33 € → 18 €', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await informed(f, orderId, json(await amend(f, orderId, 2)).reprint_notice);

    const back = await amend(f, orderId, 1);

    const expected = { reason: 'amount', from_total_cents: 3300, to_total_cents: 1800 };
    expect(json(back).reprint_notice).toMatchObject(expected);
    expect(await detailNotice(f, orderId)).toMatchObject(expected);
  });

  it('a new address after the driver heard of the last one names the address only', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await informed(f, orderId, json(await amend(f, orderId, 1, FIRST_MOVE)).reprint_notice);

    const moved = await amend(f, orderId, 1, SECOND_MOVE);

    expect(json(moved).reprint_notice).toMatchObject({
      reason: 'address',
      from_total_cents: 1800,
      to_total_cents: 1800,
    });
  });

  it('a new amount after the driver heard of the new address names the amount only', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await informed(f, orderId, json(await amend(f, orderId, 1, FIRST_MOVE)).reprint_notice);

    const more = await amend(f, orderId, 2);

    expect(json(more).reprint_notice).toMatchObject({
      reason: 'amount',
      from_total_cents: 1800,
      to_total_cents: 3300,
    });
  });

  it('a new address after the driver heard of the new amount names the address only', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await informed(f, orderId, json(await amend(f, orderId, 2)).reprint_notice);

    const moved = await amend(f, orderId, 2, FIRST_MOVE);

    expect(json(moved).reprint_notice).toMatchObject({
      reason: 'address',
      from_total_cents: 3300,
      to_total_cents: 3300,
    });
  });

  it('nothing changed since the driver was informed: no notice', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await informed(f, orderId, json(await amend(f, orderId, 2)).reprint_notice);

    expect(await detailNotice(f, orderId)).toBeUndefined();
  });

  it('two restaurants: what the driver of A was told decides nothing for B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    const orderB = await printedOrder(b, 'delivery');
    await informed(a, orderA, json(await amend(a, orderA, 2)).reprint_notice);
    await amend(b, orderB, 2);

    expect(json(await amend(a, orderA, 1)).reprint_notice).toMatchObject({
      from_total_cents: 3300,
    });
    expect(json(await amend(b, orderB, 1)).reprint_notice).toBeUndefined();
  });
});
