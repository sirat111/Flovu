import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  CreateOrderResultSchema,
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// Lese-Routen mit Gesamtpreis von Hand (ADR 0048 §7, Q10), hinter der Sitzung:
//   GET /api/orders/:id          — `total_cents` zahlbar, `manual_total: { computed_total_cents } | null`
//   GET /api/orders?view=…       — offen, erledigt und „Heute": `manual_total: boolean`, kein Betrag
//   GET /api/orders/:id/history  — `order.created` mit `manual_total`, `order.amended` mit
//                                  `manual_total_cleared`; nie ein Betrag
// Jede Antwort entspricht dem Lese-Schema. Zwei Tenants auf Routenebene: A sieht nie B (404, fehlt in
// den Listen).

describe('order read routes — a manually set total', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Lesewege Route A', TUESDAY_NOON_BERLIN);
    b = await seedPreviewFixture(migrator, 'Lesewege Route B', TUESDAY_NOON_BERLIN);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function inject(
    cookie: string,
    method: 'GET' | 'POST',
    url: string,
    payload?: Record<string, unknown>,
    at: Date = TUESDAY_NOON_BERLIN,
  ): Promise<{ readonly statusCode: number; readonly json: unknown; readonly body: string }> {
    const app = buildApp({ deps: clockAt(at) });
    try {
      const res = await app.inject({
        method,
        url,
        headers: { cookie },
        ...(payload === undefined ? {} : { payload }),
      });
      return { statusCode: res.statusCode, json: res.json(), body: res.body };
    } finally {
      await app.close();
    }
  }

  function manualField(manualTotalCents: number | undefined): Record<string, unknown> {
    return manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents };
  }

  // Eine Pizza zu 1200 Cent zum Abholen.
  async function placePickup(f: PreviewFixture, manualTotalCents?: number): Promise<string> {
    return place(f, {
      order_type: 'pickup',
      idempotency_key: `reads-route-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
      ...manualField(manualTotalCents),
    });
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  async function placeDelivery(f: PreviewFixture, manualTotalCents?: number): Promise<string> {
    return place(f, {
      order_type: 'delivery',
      idempotency_key: `reads-route-${randomUUID()}`,
      contact_name: 'Testkunde Route (erfunden)',
      contact_phone: '+49 30 23125 079',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      delivery_address: {
        street: 'Erfundene Gasse',
        house_number: '9',
        postal_code: PREVIEW_POSTAL.centre,
      },
      ...manualField(manualTotalCents),
    });
  }

  async function place(f: PreviewFixture, body: Record<string, unknown>): Promise<string> {
    const res = await inject(f.session.cookie, 'POST', '/api/orders', body);
    expect(res.statusCode).toBe(201);
    const result = CreateOrderResultSchema.parse(res.json);
    if (!result.ok) throw new Error('test: order expected to be created');
    return result.order_id;
  }

  async function amendToTwoPizzas(f: PreviewFixture, orderId: string): Promise<void> {
    const res = await inject(f.session.cookie, 'POST', `/api/orders/${orderId}/amend`, {
      idempotency_key: `reads-route-amend-${randomUUID()}`,
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
    });
    expect(res.statusCode).toBe(200);
  }

  async function cancel(f: PreviewFixture, orderId: string): Promise<Date> {
    const res = await inject(f.session.cookie, 'POST', `/api/orders/${orderId}/cancel`, {
      reason: 'kunde_abgesagt',
    });
    expect(res.statusCode).toBe(200);
    // Die DB stempelt `occurred_at` selbst; „erledigt heute" wird mit dieser Zeit gelesen.
    return runAsTenant(migrator, f.tenantId, async () => {
      const r = await migrator.query<{ occurred_at: Date | string }>(
        `select occurred_at from order_events
          where order_id = $1 and type = 'order.cancelled' order by seq desc limit 1`,
        [orderId],
      );
      const at = r.rows[0]?.occurred_at;
      if (at === undefined) throw new Error('test: cancel event expected');
      return new Date(at);
    });
  }

  async function detail(f: PreviewFixture, orderId: string) {
    return inject(f.session.cookie, 'GET', `/api/orders/${orderId}`);
  }

  async function row(
    f: PreviewFixture,
    view: 'open' | 'done' | 'day',
    orderId: string,
    at: Date = TUESDAY_NOON_BERLIN,
  ): Promise<unknown> {
    // Zu einer anderen Lesezeit als der der Fixture gilt eine eigene, zu dieser Zeit gueltige Sitzung.
    const cookie =
      at === TUESDAY_NOON_BERLIN
        ? f.session.cookie
        : (
            await seedSignedInSession(migrator, {
              role: 'annahme',
              tenant: f.session.tenant,
              now: at,
            })
          ).cookie;
    const res = await inject(cookie, 'GET', `/api/orders?view=${view}`, undefined, at);
    expect(res.statusCode).toBe(200);
    const schema =
      view === 'open'
        ? OpenOrdersResponseSchema
        : view === 'done'
          ? DoneOrdersResponseSchema
          : DayOrdersResponseSchema;
    const page = schema.parse(res.json);
    return page.orders.find((item) => item.id === orderId);
  }

  async function history(f: PreviewFixture, orderId: string) {
    const res = await inject(f.session.cookie, 'GET', `/api/orders/${orderId}/history`);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/_cents/);
    return OrderHistoryResponseSchema.parse(res.json).entries;
  }

  it('detail: payable total and the computed total next to it', async () => {
    const orderId = await placeDelivery(a, 2000);
    const res = await detail(a, orderId);
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      subtotal_cents: 2400,
      total_cents: 2000,
      delivery: { fee_cents: 250 },
      manual_total: { computed_total_cents: 2650 },
    });
    expect(OrderDetailSchema.safeParse(res.json).success).toBe(true);
  });

  it('detail without a set total: manual_total null', async () => {
    const orderId = await placePickup(a);
    const res = await detail(a, orderId);
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ total_cents: 1200, manual_total: null });
  });

  it('open overview and today: the marker, never the computed total', async () => {
    const manual = await placeDelivery(a, 2000);
    const plain = await placeDelivery(a);
    for (const view of ['open', 'day'] as const) {
      const manualRow = await row(a, view, manual);
      expect(manualRow).toMatchObject({ total_cents: 2000, manual_total: true });
      expect(manualRow).not.toHaveProperty('computed_total_cents');
      expect(await row(a, view, plain)).toMatchObject({ total_cents: 2650, manual_total: false });
    }
  });

  it('done overview: a cancelled order with a set total keeps the marker', async () => {
    const orderId = await placePickup(a, 1000);
    const endedAt = await cancel(a, orderId);
    expect(await row(a, 'done', orderId, endedAt)).toMatchObject({
      status: 'cancelled',
      total_cents: 1000,
      manual_total: true,
    });
  });

  it('history: set on creation, cleared on amendment — no amounts', async () => {
    const orderId = await placePickup(a, 1000);
    expect(await history(a, orderId)).toEqual([
      expect.objectContaining({ type: 'order.created', manual_total: true }),
    ]);

    await amendToTwoPizzas(a, orderId);
    expect(await history(a, orderId)).toEqual([
      expect.objectContaining({ type: 'order.created', manual_total: true }),
      expect.objectContaining({ type: 'order.amended', revision: 2, manual_total_cleared: true }),
    ]);
    expect(await detail(a, orderId)).toMatchObject({
      statusCode: 200,
      json: { total_cents: 2400, manual_total: null },
    });
    expect(await row(a, 'open', orderId)).toMatchObject({ manual_total: false });
  });

  it('history with a broken marker in the payload: entry kept, warning without the value', async () => {
    const id = randomUUID();
    const at = '2026-10-06T08:00:00.000Z';
    await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $4, 'pickup', 'received', '2026-10-06'::date, 'voice', 1200, 1200,
                 $3::timestamptz)`,
        [id, a.tenantId, at, id],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.created', $3::jsonb, 'voice', $4::timestamptz)`,
        [
          a.tenantId,
          id,
          JSON.stringify({ channel: 'voice', total_cents: 1200, manual_total: 98765 }),
          at,
        ],
      );
    });

    const lines: string[] = [];
    const app = buildApp({
      deps: clockAt(TUESDAY_NOON_BERLIN),
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${id}/history`,
        headers: { cookie: a.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(OrderHistoryResponseSchema.parse(res.json())).toEqual({
        entries: [expect.objectContaining({ type: 'order.created', manual_total: false })],
        omitted: 0,
      });
      expect(searchableFor(res.body, '98765')).not.toContain('98765');
    } finally {
      await app.close();
    }
    const warnings = lines.filter((line) => line.includes('order history: entry degraded'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"field":"manual_total"');
    expect(searchableFor(lines.join(' '), '98765')).not.toContain('98765');
  });

  describe('two tenants', () => {
    it('A reads its set total; B gets 404 for detail and history and misses it in every list', async () => {
      const atA = await placeDelivery(a, 2000);

      expect((await detail(a, atA)).json).toMatchObject({
        manual_total: { computed_total_cents: 2650 },
      });
      expect(await row(a, 'open', atA)).toMatchObject({ manual_total: true });

      const foreignDetail = await detail(b, atA);
      expect(foreignDetail.statusCode).toBe(404);
      expect(searchableFor(foreignDetail.body, '2650')).not.toContain('2650');
      const foreignHistory = await inject(b.session.cookie, 'GET', `/api/orders/${atA}/history`);
      expect(foreignHistory.statusCode).toBe(404);
      expect(await row(b, 'open', atA)).toBeUndefined();
      expect(await row(b, 'day', atA)).toBeUndefined();
    });

    it('B reads its own set total; A does not see it', async () => {
      const atB = await placePickup(b, 900);
      expect((await detail(b, atB)).json).toMatchObject({
        total_cents: 900,
        manual_total: { computed_total_cents: 1200 },
      });
      expect(await row(b, 'day', atB)).toMatchObject({ manual_total: true });

      expect((await detail(a, atB)).statusCode).toBe(404);
      expect(await row(a, 'open', atB)).toBeUndefined();
      expect(await row(a, 'day', atB)).toBeUndefined();
    });

    it('A asks for detail and history of a set total of B: 404 without the amounts', async () => {
      const atB = await placeDelivery(b, 2000);
      expect(await history(b, atB)).toEqual([
        expect.objectContaining({ type: 'order.created', manual_total: true }),
      ]);

      const foreignDetail = await detail(a, atB);
      expect(foreignDetail.statusCode).toBe(404);
      expect(searchableFor(foreignDetail.body, '2650')).not.toContain('2650');
      const foreignHistory = await inject(a.session.cookie, 'GET', `/api/orders/${atB}/history`);
      expect(foreignHistory.statusCode).toBe(404);
      expect(searchableFor(foreignHistory.body, '2650')).not.toContain('2650');
      expect(foreignHistory.body).not.toContain('manual_total');
    });

    it('a cancelled order of A is not in the done list of B', async () => {
      const atA = await placePickup(a, 1000);
      const endedAt = await cancel(a, atA);
      expect(await row(a, 'done', atA, endedAt)).toMatchObject({ manual_total: true });
      expect(await row(b, 'done', atA, endedAt)).toBeUndefined();
    });
  });
});
