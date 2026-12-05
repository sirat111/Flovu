import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { deliverPendingEvents, endOrder, POSTAL } from './helpers/printing-fixture.js';
import { printNextJob, tapReprint } from './helpers/reprint-fixture.js';
import {
  NOW,
  printedOrder,
  read,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// Wofür der Pflicht-Hinweis gilt (ADR 0022 Punkt 9): Grundlage ist das Exemplar des Fahrers, nicht ein Nachdruck der
// Küche; eine Wahl gilt nur dem Hinweis, den die Person gesehen hat (`notice_seq`), und zwei Wahlen zugleich ergeben
// eine; eine stornierte oder beendete Bestellung hat keinen Hinweis mehr. Gelesen als `fluvo_app` unter RLS.
// Erfundene Testdaten.

const MOVE = { street: 'Umzugsweg (erfunden)', house_number: '9D' };

describe('what the reprint notice stands for', () => {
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

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  function amend(
    f: ReprintRestaurant,
    orderId: string,
    change: { readonly quantity?: number; readonly address?: boolean } = {},
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/amend`, {
      headers: { cookie: f.session.cookie },
      payload: {
        idempotency_key: `guard-amend-${randomUUID()}`,
        items: [
          {
            item_id: f.restaurant.itemId,
            variant_id: f.restaurant.variantId,
            quantity: change.quantity ?? 1,
          },
        ],
        ...(change.address === true
          ? {
              order_type: 'delivery',
              delivery_address: { ...MOVE, postal_code: POSTAL },
            }
          : {}),
      },
    });
  }

  function decide(
    f: ReprintRestaurant,
    orderId: string,
    seen: unknown,
    decision: 'printed' | 'driver_informed' = 'driver_informed',
  ): Promise<Answer> {
    return send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: { decision, notice_seq: seen, idempotency_key: `guard-decide-${randomUUID()}` },
    });
  }

  async function detailNotice(f: ReprintRestaurant, orderId: string): Promise<unknown> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    expect(detail.statusCode).toBe(200);
    return json(detail).reprint_notice;
  }

  function seqOf(notice: unknown): number {
    if (typeof notice !== 'object' || notice === null) throw new Error('test: no notice');
    const seq: unknown = Reflect.get(notice, 'notice_seq');
    if (typeof seq !== 'number') throw new Error('test: notice without notice_seq');
    return seq;
  }

  it('the notice names the event it stands for', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');

    const amended = await amend(f, orderId, { quantity: 2 });

    const notice = json(amended).reprint_notice;
    expect(seqOf(notice)).toBeGreaterThan(0);
    expect(await detailNotice(f, orderId)).toEqual(notice);
  });

  it('a reprint of the kitchen copy leaves the notice open', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const notice = json(await amend(f, orderId, { quantity: 2 })).reprint_notice;

    await tapReprint(f.tenantId, orderId, 'station', NOW);
    await deliverPendingEvents(f.tenantId, NOW);
    await printNextJob(f.tenantId, printerOf(f), NOW);

    expect(await detailNotice(f, orderId)).toEqual(notice);
  });

  it('a choice for a notice that has changed since is refused with the new notice', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const seen = json(await amend(f, orderId, { quantity: 2 })).reprint_notice;
    const changed = json(await amend(f, orderId, { quantity: 2, address: true })).reprint_notice;

    const answer = await decide(f, orderId, seqOf(seen));

    expect(answer.statusCode).toBe(409);
    expect(answer.json).toEqual({ ok: false, error: 'notice_changed', reprint_notice: changed });
    expect(await detailNotice(f, orderId)).toEqual(changed);
    expect(json(await decide(f, orderId, seqOf(changed)))).toEqual({ ok: true });
  });

  it('a choice racing an amendment never closes a notice nobody saw', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const seen = json(await amend(f, orderId, { quantity: 2 })).reprint_notice;

    const [moved, chosen] = await Promise.all([
      amend(f, orderId, { quantity: 2, address: true }),
      decide(f, orderId, seqOf(seen)),
    ]);

    expect(moved.statusCode).toBe(200);
    const open = await detailNotice(f, orderId);
    // Gleich in welcher Reihenfolge: Die Adress-Änderung hat keiner gesehen, ihr Hinweis bleibt offen. Kam die Wahl
    // zuerst, kennt der Fahrer den neuen Betrag schon; offen ist dann nur die Adresse.
    if (chosen.statusCode === 409) {
      expect(open).toMatchObject({ reason: 'amount_and_address' });
      expect(chosen.json).toEqual({ ok: false, error: 'notice_changed', reprint_notice: open });
    } else {
      expect(open).toMatchObject({ reason: 'address' });
      expect(json(chosen)).toEqual({ ok: true });
    }
  });

  it('two choices at once with different keys: one is recorded, the other has nothing to decide', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const seen = json(await amend(f, orderId, { quantity: 2 })).reprint_notice;

    const answers = await Promise.all([
      decide(f, orderId, seqOf(seen)),
      decide(f, orderId, seqOf(seen)),
    ]);

    const bodies = answers.map((answer) => answer.json);
    expect(bodies).toContainEqual({ ok: true });
    expect(bodies).toContainEqual({ ok: false, error: 'nothing_to_decide' });
    const decisions = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events
          where order_id = $1 and type = 'order.reprint_decision'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    expect(decisions).toBe(1);
  });

  it('a choice without the seen notice is invalid', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    await amend(f, orderId, { quantity: 2 });

    const answer = await send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: { decision: 'driver_informed', idempotency_key: `guard-none-${randomUUID()}` },
    });

    expect(answer.statusCode).toBe(400);
  });

  it('a cancelled order has no notice, and a choice is refused as order_cancelled', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedOrder(f, 'delivery');
    const seen = json(await amend(f, orderId, { quantity: 2 })).reprint_notice;

    await endOrder(f.restaurant, orderId, 'cancelled', NOW);

    expect(await detailNotice(f, orderId)).toBeUndefined();
    const answer = await decide(f, orderId, seqOf(seen));
    expect(answer.json).toEqual({ ok: false, error: 'order_cancelled' });
  });

  it('two restaurants: the seen notice of A decides nothing for B', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedOrder(a, 'delivery');
    const seen = json(await amend(a, orderA, { quantity: 2 })).reprint_notice;

    const foreign = await decide(b, orderA, seqOf(seen));

    expect(foreign.statusCode).toBe(404);
    expect(await detailNotice(a, orderA)).toEqual(seen);
  });
});
