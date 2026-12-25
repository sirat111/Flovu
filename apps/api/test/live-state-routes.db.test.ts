import { randomBytes, randomUUID } from 'node:crypto';
import {
  acknowledgeOrder,
  attachOrderToCallbackTicket,
  changeOrderNote,
  openCallbackTicket,
  resolveCallbackTicket,
} from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { LiveStateSchema, type LiveState } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { endOrder, orderInput, placeOrder, POSTAL, STAFF } from './helpers/printing-fixture.js';
import {
  CUSTOMER_TEXTS,
  deps,
  NOW,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';
import { accessNameHeader } from './helpers/staff-access-name.js';
import { redeemTicket } from './helpers/staff-access-redeem.js';

// `GET /api/live/state` (ADR 0076): Das Annahme-Tablet fragt alle paar Sekunden, ob sich etwas geaendert hat, was klingelt
// und welche Rueckruf-Zettel offen sind. Die Kennungen sind undurchsichtig, geprueft wird nur gleich oder anders.
// Restaurant nur aus der Sitzung; die Antwort traegt keine Personendaten. Echte Kern-Befehle, erfundene Daten.

const URL = '/api/live/state';
const PHONE = '+49 30 23125 781';
const NAME = 'Testkunde Livestand (erfunden)';
const STREET = 'Rueckrufgasse (erfunden)';

describe('GET /api/live/state', () => {
  let migrator: DbClient;
  let app: FastifyInstance;
  let shop: ReprintRestaurant;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(async () => {
    app = buildApp({ deps });
    shop = await seedReprintRestaurant(migrator, { printer: false });
  });

  afterEach(async () => {
    await app.close();
  });

  const get = (cookie: string | undefined, from: FastifyInstance = app) =>
    from.inject({ method: 'GET', url: URL, ...(cookie ? { headers: { cookie } } : {}) });

  async function stateOf(of: ReprintRestaurant = shop): Promise<LiveState> {
    const answer = await get(of.session.cookie);
    expect(answer.statusCode).toBe(200);
    return LiveStateSchema.parse(answer.json());
  }

  const voiceOrder = (of: ReprintRestaurant = shop) =>
    placeOrder(of.restaurant, orderInput(of.restaurant, 'delivery', { channel: 'voice' }), NOW);

  async function acknowledgeIn(tx: Tx, orderId: string): Promise<void> {
    const input = { order_id: orderId, role: 'annahme', actor: STAFF } as const;
    expect(await acknowledgeOrder(tx, input, deps)).toMatchObject({ ok: true, changed: true });
  }

  const acknowledge = (orderId: string) =>
    withTenant(shop.tenantId, (tx) => acknowledgeIn(tx, orderId));

  async function ticketIn(
    tx: Tx,
    conversation: string,
    phone: string | undefined,
  ): Promise<{ readonly ticket_id: string; readonly number_added: boolean }> {
    const opened = await openCallbackTicket(
      tx,
      {
        conversation_ref: conversation,
        reason: 'allergy',
        ...(phone === undefined ? {} : { callback_phone: phone }),
        draft: { contact_name: NAME, delivery_address: { street: STREET } },
      },
      deps,
    );
    if (!opened.ok) throw new Error('Testaufbau: Zettel abgelehnt');
    return opened;
  }

  const ticket = (of: ReprintRestaurant = shop, phone?: string, conversation = randomUUID()) =>
    withTenant(of.tenantId, (tx) => ticketIn(tx, conversation, phone));

  describe('orders', () => {
    it('an empty restaurant rings for nothing and names the time of the server', async () => {
      expect(await stateOf()).toMatchObject({
        ringing_count: 0,
        open_callback_ids: [],
        open_callback_count: 0,
        checked_at: NOW.toISOString(),
      });
    });

    it('rings for every open order nobody acknowledged, not for manual or ended ones', async () => {
      await voiceOrder();
      await voiceOrder();
      const cancelled = await voiceOrder();
      const delivered = await voiceOrder();
      await endOrder(shop.restaurant, cancelled, 'cancelled', NOW);
      await endOrder(shop.restaurant, delivered, 'delivered', NOW);
      const manual = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: shop.session.cookie },
        payload: {
          order_type: 'takeaway',
          idempotency_key: `live-${randomUUID()}`,
          items: [
            { item_id: shop.restaurant.itemId, variant_id: shop.restaurant.variantId, quantity: 1 },
          ],
        },
      });
      expect(manual.statusCode).toBe(201);

      expect((await stateOf()).ringing_count).toBe(2);
    });

    it('a new, an acknowledged and an ended order each give another revision', async () => {
      const revisions = [(await stateOf()).orders_revision];
      const orderId = await voiceOrder();
      const ringing = await stateOf();
      expect(ringing.ringing_count).toBe(1);
      revisions.push(ringing.orders_revision);

      await acknowledge(orderId);
      const quiet = await stateOf();
      expect(quiet.ringing_count).toBe(0);
      revisions.push(quiet.orders_revision);

      const noted = await withTenant(shop.tenantId, (tx) =>
        changeOrderNote(
          tx,
          {
            order_id: orderId,
            note: 'Bitte klingeln',
            role: 'annahme',
            actor: STAFF,
            idempotency_key: randomUUID(),
          },
          deps,
        ),
      );
      expect(noted).toMatchObject({ ok: true, changed: true });
      revisions.push((await stateOf()).orders_revision);
      expect(new Set(revisions).size).toBe(4);

      await endOrder(shop.restaurant, orderId, 'delivered', NOW);
      // Wieder keine offene Bestellung: derselbe Stand wie am Anfang, aber ein anderer als eben.
      expect((await stateOf()).orders_revision).toBe(revisions[0]);
    });

    it('the emergency print stops the ringing, the order stays unacknowledged', async () => {
      const printed = await voiceOrder();
      await voiceOrder();
      const before = await stateOf();
      expect(before.ringing_count).toBe(2);

      await withTenant(shop.tenantId, (tx) =>
        tx.execute(sql`
          insert into order_events (tenant_id, seq, order_id, type, actor)
          select tenant_id, max(seq) + 1, order_id, 'order.printed_unacknowledged', 'system'
            from order_events where order_id = ${printed} group by tenant_id, order_id`),
      );

      const after = await stateOf();
      expect(after.ringing_count).toBe(1);
      expect(after.orders_revision).not.toBe(before.orders_revision);
      const kept = await withTenant(shop.tenantId, (tx) =>
        tx.execute<{ acknowledged: boolean }>(
          sql`select acknowledged from orders where id = ${printed}`,
        ),
      );
      expect(kept.rows).toEqual([{ acknowledged: false }]);
    });

    it('one acknowledged while another arrives: same count, another revision', async () => {
      const first = await voiceOrder();
      const before = await stateOf();
      await acknowledge(first);
      await voiceOrder();
      const after = await stateOf();
      expect([before.ringing_count, after.ringing_count]).toEqual([1, 1]);
      expect(after.orders_revision).not.toBe(before.orders_revision);
    });

    it('without a change both revisions stay the same', async () => {
      await voiceOrder();
      await voiceOrder();
      await ticket(shop, PHONE);
      await ticket();
      const first = await stateOf();
      for (let i = 0; i < 3; i += 1) expect(await stateOf()).toEqual(first);
    });

    it('a change that began earlier and commits later is seen after its commit', async () => {
      const waiting = await voiceOrder();
      const other = await voiceOrder();
      let commit: () => void = () => undefined;
      const mayCommit = new Promise<void>((resolve) => {
        commit = resolve;
      });
      let wrote: () => void = () => undefined;
      const hasWritten = new Promise<void>((resolve) => {
        wrote = resolve;
      });
      const before = await stateOf();
      const slow = withTenant(shop.tenantId, async (tx) => {
        await acknowledgeIn(tx, waiting);
        await ticketIn(tx, randomUUID(), undefined);
        wrote();
        await mayCommit;
      });
      try {
        // Scheitert der Aufbau, faellt sein Fehler auf, statt dass der Test haengt.
        await Promise.race([hasWritten, slow]);
        expect(await stateOf()).toEqual(before);
        // Eine spaeter begonnene Aenderung ist schon gespeichert und gelesen, bevor die fruehere dazukommt.
        await acknowledge(other);
        await ticket();
        const between = await stateOf();
        expect(between).toMatchObject({ ringing_count: 1, open_callback_count: 1 });

        commit();
        await slow;
        const after = await stateOf();
        expect(after).toMatchObject({ ringing_count: 0, open_callback_count: 2 });
        expect(after.orders_revision).not.toBe(between.orders_revision);
        expect(after.callbacks_revision).not.toBe(between.callbacks_revision);
      } finally {
        commit();
        await slow;
      }
    });
  });

  describe('callback tickets', () => {
    it('every step of a ticket gives another revision and leaves the one of the orders alone', async () => {
      const conversation = randomUUID();
      const orderId = await voiceOrder();
      const start = await stateOf();
      const revisions = [start.callbacks_revision];
      const step = async (): Promise<LiveState> => {
        const state = await stateOf();
        expect(state.orders_revision).toBe(start.orders_revision);
        revisions.push(state.callbacks_revision);
        return state;
      };

      const { ticket_id: id } = await ticket(shop, undefined, conversation);
      expect(await step()).toMatchObject({ open_callback_ids: [id], open_callback_count: 1 });

      const again = await ticket(shop, PHONE, conversation);
      expect(again).toMatchObject({ ticket_id: id, number_added: true });
      await step();

      const attached = await withTenant(shop.tenantId, (tx) =>
        attachOrderToCallbackTicket(tx, { conversation_ref: conversation, order_id: orderId }),
      );
      expect(attached).toBe(true);
      await step();
      expect(new Set(revisions).size).toBe(4);

      const resolved = await withTenant(shop.tenantId, (tx) =>
        resolveCallbackTicket(tx, { ticket_id: id, actor: STAFF }, deps),
      );
      expect(resolved).toEqual({ ok: true, changed: true });
      expect(await step()).toMatchObject({ open_callback_ids: [], open_callback_count: 0 });
      expect(revisions[4]).not.toBe(revisions[3]);
    });

    it('a deleted ticket gives another revision', async () => {
      const { ticket_id: kept } = await ticket();
      const { ticket_id: gone } = await ticket();
      const before = await stateOf();
      await withTenant(shop.tenantId, (tx) =>
        tx.execute(sql`delete from callback_tickets where id = ${gone}`),
      );
      const after = await stateOf();
      expect(after).toMatchObject({ open_callback_ids: [kept], open_callback_count: 1 });
      expect(after.callbacks_revision).not.toBe(before.callbacks_revision);
    });
  });

  it('changes of B change nothing for A, and A sees no id of B', async () => {
    const b = await seedReprintRestaurant(migrator, { printer: false });
    await voiceOrder();
    const { ticket_id: ofA } = await ticket();
    const before = await stateOf();

    const orderOfB = await voiceOrder(b);
    const { ticket_id: ofB } = await ticket(b, PHONE);

    const answer = await get(shop.session.cookie);
    expect(LiveStateSchema.parse(answer.json())).toEqual(before);
    expect(before.open_callback_ids).toEqual([ofA]);
    for (const foreign of [ofB, orderOfB, b.tenantId]) expect(answer.body).not.toContain(foreign);
    expect(await stateOf(b)).toMatchObject({ ringing_count: 1, open_callback_ids: [ofB] });
  });

  it('carries neither number nor name nor address, not in the answer and not in the log', async () => {
    await voiceOrder();
    await ticket(shop, PHONE);
    const written: string[] = [];
    const logging = buildApp({
      deps,
      log: { level: 'info', stream: { write: (line) => void written.push(line) } },
    });
    try {
      const answer = await get(shop.session.cookie, logging);
      expect(LiveStateSchema.parse(answer.json())).toMatchObject({
        ringing_count: 1,
        open_callback_count: 1,
      });
      expect(written.length).toBeGreaterThan(0);
      const secrets = [
        ...[PHONE, '23125 781', '3023125781', NAME, STREET],
        ...[...CUSTOMER_TEXTS, 'Probeweg (erfunden)', POSTAL],
      ];
      for (const secret of secrets) {
        expect(answer.body).not.toContain(secret);
        expect(written.join('\n')).not.toContain(secret);
      }
    } finally {
      await logging.close();
    }
  });

  it.each([
    ['no cookie', undefined],
    ['an unknown session', unknownSessionCookie()],
  ])('answers 401 with %s', async (_label, cookie) => {
    const answer = await get(cookie);
    expect([answer.statusCode, answer.json()]).toEqual([401, { error: 'unauthorized' }]);
  });

  it('the owner may ask as well', async () => {
    const owner = await seedReprintRestaurant(migrator, { role: 'owner', printer: false });
    expect((await stateOf(owner)).ringing_count).toBe(0);
  });

  it('refuses the access session of the operator, which may read the other lists', async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const operator: NonNullable<BuildAppOptions['operator']> = {
      host: 'betrieb.flovu.test',
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      customerAccess: {
        store,
        audit: async () => undefined,
        restaurantOrigin: 'https://app.flovu.test',
      },
    };
    const issued = store.issueTicket(
      {
        accountId: '7e57e57e-0000-4000-8000-0000000000a1',
        tenantId: shop.tenantId,
        credentialsMark: '2026-12-14 08:00:00.123456+00',
      },
      NOW,
    );
    const session = redeemTicket(store, issued, NOW)?.session ?? '';
    const cookie = `${STAFF_ACCESS_COOKIE_NAME}=${session}`;
    const withOperatorArea = buildApp({ deps, operator });
    try {
      const other = await withOperatorArea.inject({
        method: 'GET',
        url: '/api/callback-tickets',
        headers: { cookie, ...accessNameHeader(shop.tenantId, NOW) },
      });
      expect(other.statusCode).toBe(200);
      const answer = await withOperatorArea.inject({
        method: 'GET',
        url: URL,
        headers: { cookie, ...accessNameHeader(shop.tenantId, NOW) },
      });
      expect([answer.statusCode, answer.json()]).toEqual([403, { error: 'forbidden' }]);
    } finally {
      await withOperatorArea.close();
    }
  });

  it('counts into the read budget of the device', async () => {
    const clock = movableClock(NOW);
    const throttled = buildApp({
      deps: clock.deps,
      orderReadThrottle: { limit: 2, windowMs: 60_000, maxKeys: 10, globalLimit: 100 },
    });
    try {
      expect((await get(shop.session.cookie, throttled)).statusCode).toBe(200);
      const list = await throttled.inject({
        method: 'GET',
        url: '/api/callback-tickets',
        headers: { cookie: shop.session.cookie },
      });
      expect(list.statusCode).toBe(200);
      expect((await get(shop.session.cookie, throttled)).statusCode).toBe(429);
      clock.advance(60_000);
      expect((await get(shop.session.cookie, throttled)).statusCode).toBe(200);
    } finally {
      await throttled.close();
    }
  });
});
