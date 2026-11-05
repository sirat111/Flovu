import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateOrderResultSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  OrderPreviewResponseSchema,
  OrderTimeOptionsSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  seedClosure,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Zeit ueber die HTTP-Grenze: `POST /api/orders` nimmt Dauer oder Wunschzeit, `GET` und `POST
// /api/orders/:id/time` zeigen und stellen um. Rolle und Akteur kommen aus der Sitzung, der Body ist strict.
// Fremd, unbekannt und ungueltige ID antworten gleich.

// Mittwoch 2026-11-04, 18:40 Europe/Berlin.
const NOW = new Date('2026-11-04T17:40:00.000Z');
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

interface Fixture {
  readonly session: SessionFixture;
  readonly itemId: string;
  readonly variantId: string;
}

interface Answer {
  readonly statusCode: number;
  readonly json: unknown;
}

describe('the time of an order over HTTP', () => {
  let migrator: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedFixture();
    b = await seedFixture();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    // Die Sitzung bringt taeglich durchgehend geoeffnet mit; der Donnerstag hat eigene Zeiten.
    await seedClosure(migrator, session.tenantId, {
      kind: 'sonderzeit',
      dateFrom: '2026-11-05',
      dateTo: '2026-11-05',
      specialOpen: '17:00',
      specialClose: '23:00',
    });
    await seedClosure(migrator, session.tenantId, {
      kind: 'urlaub',
      dateFrom: '2026-11-11',
      dateTo: '2026-11-11',
    });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: 1500 },
    );
    return { session, itemId, variantId };
  }

  async function request(
    f: Fixture,
    method: 'GET' | 'POST',
    url: string,
    payload?: Record<string, unknown>,
    now = NOW,
  ): Promise<Answer> {
    const app = buildApp({ deps: { ...deps, now: () => now } });
    try {
      const res = await app.inject({
        method,
        url,
        headers: { cookie: f.session.cookie },
        ...(payload === undefined ? {} : { payload }),
      });
      let json: unknown = null;
      try {
        json = res.json();
      } catch {
        // Eine Antwort ohne JSON bleibt `null`; der Test prueft dann den Status.
        json = null;
      }
      return { statusCode: res.statusCode, json };
    } finally {
      await app.close();
    }
  }

  const items = (f: Fixture) => [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }];

  async function createOrder(f: Fixture, extra: Record<string, unknown>): Promise<string> {
    const res = await request(f, 'POST', '/api/orders', {
      order_type: 'pickup',
      idempotency_key: `route-time-${randomUUID()}`,
      items: items(f),
      ...extra,
    });
    expect(res.statusCode).toBe(201);
    const parsed = CreateOrderResultSchema.parse(res.json);
    if (!parsed.ok) throw new Error(`Bestellung nicht angelegt: ${parsed.error}`);
    return parsed.order_id;
  }

  const body = (extra: Record<string, unknown>) => ({
    idempotency_key: `route-time-${randomUUID()}`,
    ...extra,
  });

  describe('POST /api/orders', () => {
    it('takes a duration and delivers the due time in list and detail', async () => {
      const id = await createOrder(a, { confirmed_minutes: 40 });
      const due = '2026-11-04T18:20:00.000Z';
      const detail = await request(a, 'GET', `/api/orders/${id}`);
      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        due_at: due,
        confirmed_minutes: 40,
      });
      const list = await request(a, 'GET', '/api/orders?view=open');
      const parsed = OpenOrdersResponseSchema.parse(list.json);
      expect(parsed.orders.find((o) => o.id === id)).toMatchObject({ due_at: due });
      expect(parsed).toMatchObject({
        server_time: NOW.toISOString(),
        preorder_highlight_minutes: 30,
      });
    });

    it('rejects a value off the raster with 400', async () => {
      const res = await request(a, 'POST', '/api/orders', {
        order_type: 'pickup',
        idempotency_key: `route-time-${randomUUID()}`,
        items: items(a),
        confirmed_minutes: 37,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json).toEqual({ error: 'invalid_input' });
    });

    it('rejects a duration together with a requested time with the field path', async () => {
      const res = await request(a, 'POST', '/api/orders', {
        order_type: 'pickup',
        idempotency_key: `route-time-${randomUUID()}`,
        items: items(a),
        confirmed_minutes: 40,
        requested_time: { date: '2026-11-05', time: '19:00' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ issues: [{ path: 'requested_time' }] });
    });

    it('takes a requested time; its business day is the day of the requested time', async () => {
      const id = await createOrder(a, { requested_time: { date: '2026-11-05', time: '19:00' } });
      const detail = await request(a, 'GET', `/api/orders/${id}`);
      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        is_preorder: true,
        business_date: '2026-11-05',
        due_at: '2026-11-05T18:00:00.000Z',
      });
    });

    it.each([
      ['closed at that time', { date: '2026-11-05', time: '15:00' }, 'closed'],
      ['a vacation day', { date: '2026-11-11', time: '19:00' }, 'closed'],
      ['a time in the past', { date: '2026-11-04', time: '18:00' }, 'requested_time_past'],
    ])('rejects %s with 409 and the code', async (_label, requested, error) => {
      const res = await request(a, 'POST', '/api/orders', {
        order_type: 'pickup',
        idempotency_key: `route-time-${randomUUID()}`,
        items: items(a),
        requested_time: requested,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error });
    });
  });

  describe('POST /api/orders/preview', () => {
    it('names the raster, and the state of a requested time', async () => {
      const res = await request(a, 'POST', '/api/orders/preview', {
        order_type: 'pickup',
        items: items(a),
        requested_time: { date: '2026-11-05', time: null },
      });
      expect(res.statusCode).toBe(200);
      expect(OrderPreviewResponseSchema.parse(res.json)).toMatchObject({
        verdict: { ok: false, incomplete: 'requested_time_missing' },
        time: {
          now: { open: true },
          raster_minutes: [10, 20, 30, 40, 50, 60],
          preselected_minutes: 20,
          requested: { state: 'time_missing', hours: [{ open: '17:00', close: '23:00' }] },
        },
      });
    });

    it('takes no chosen duration: it changes no amount', async () => {
      const res = await request(a, 'POST', '/api/orders/preview', {
        order_type: 'pickup',
        items: items(a),
        confirmed_minutes: 40,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /api/orders/:id/time', () => {
    it('lists what can be chosen, with the due times of the server', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      const res = await request(a, 'GET', `/api/orders/${id}/time`);
      expect(res.statusCode).toBe(200);
      expect(OrderTimeOptionsSchema.parse(res.json)).toMatchObject({
        kind: 'minutes',
        confirmed_minutes: 20,
        options: expect.arrayContaining([{ minutes: 20, due_at: '2026-11-04T18:00:00.000Z' }]),
      });
    });

    it('answers the same 404 for foreign, unknown and invalid ids', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      for (const url of [id, randomUUID(), 'keine-id']) {
        const res = await request(b, 'GET', `/api/orders/${url}/time`);
        expect(res.statusCode).toBe(404);
        expect(res.json).toEqual({ error: 'not_found' });
      }
    });

    it('answers 409 with the code for an order that cannot be changed any more', async () => {
      const id = await createOrder(a, { requested_time: { date: '2026-11-05', time: '19:00' } });
      const res = await request(a, 'GET', `/api/orders/${id}/time`);
      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ error: 'not_today' });
    });
  });

  describe('POST /api/orders/:id/time', () => {
    it('changes the time, the event stands in the history without a value', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      const res = await request(
        a,
        'POST',
        `/api/orders/${id}/time`,
        body({ confirmed_minutes: 40 }),
      );
      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual({ ok: true, changed: true });
      const history = OrderHistoryResponseSchema.parse(
        (await request(a, 'GET', `/api/orders/${id}/history`)).json,
      );
      expect(history.entries.map((entry) => entry.type)).toEqual([
        'order.created',
        'order.time_changed',
      ]);
      expect(history.entries[1]).toEqual({
        type: 'order.time_changed',
        occurred_at: expect.any(String),
        actor_kind: 'staff',
        reason_code: null,
      });
    });

    it('moves a pre-order by its clock', async () => {
      const id = await createOrder(a, { requested_time: { date: '2026-11-04', time: '20:00' } });
      const res = await request(
        a,
        'POST',
        `/api/orders/${id}/time`,
        body({ requested_clock: '21:00' }),
      );
      expect(res.json).toEqual({ ok: true, changed: true });
      const detail = OrderDetailSchema.parse((await request(a, 'GET', `/api/orders/${id}`)).json);
      expect(detail.due_at).toBe('2026-11-04T20:00:00.000Z');
    });

    it.each([
      [{ confirmed_minutes: 40, role: 'owner' }],
      [{ confirmed_minutes: 40, actor: 'voice' }],
      [{ confirmed_minutes: 40, requested_clock: '21:00' }],
      [{}],
    ])('rejects the body %j with 400', async (extra) => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      const res = await request(a, 'POST', `/api/orders/${id}/time`, body(extra));
      expect(res.statusCode).toBe(400);
    });

    it('answers 400 for a value off the raster', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      const res = await request(
        a,
        'POST',
        `/api/orders/${id}/time`,
        body({ confirmed_minutes: 37 }),
      );
      expect(res.statusCode).toBe(400);
    });

    it('answers 409 with the code for a time in the past', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      const res = await request(
        a,
        'POST',
        `/api/orders/${id}/time`,
        body({ confirmed_minutes: 10 }),
        new Date(NOW.getTime() + 15 * 60_000),
      );
      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'time_past' });
    });

    it('answers the same 404 for foreign, unknown and invalid ids, and A stays', async () => {
      const id = await createOrder(a, { confirmed_minutes: 20 });
      for (const url of [id, randomUUID(), 'keine-id']) {
        const res = await request(
          b,
          'POST',
          `/api/orders/${url}/time`,
          body({ confirmed_minutes: 40 }),
        );
        expect(res.statusCode).toBe(404);
        expect(res.json).toEqual({ error: 'not_found' });
      }
      const detail = OrderDetailSchema.parse((await request(a, 'GET', `/api/orders/${id}`)).json);
      expect(detail.confirmed_minutes).toBe(20);
    });

    it('needs a session', async () => {
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'POST',
          url: `/api/orders/${randomUUID()}/time`,
          payload: body({ confirmed_minutes: 40 }),
        });
        expect(res.statusCode).toBe(401);
      } finally {
        await app.close();
      }
    });
  });
});
