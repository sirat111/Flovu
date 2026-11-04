import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, seedAlwaysOpen, type DbClient } from '@fluvo/db/testing';
import { OrderPreviewResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Die Oeffnungszeit ueber die Routen (ADR 0040, Nachtrag 2026-11-03): Vorschau und Anlegen sagen fuer alle
// Bestellarten dasselbe. Zwei Tenants zum selben Zeitpunkt: Die Zeiten des einen wirken nie auf den
// anderen, auch nicht ueber die Sitzung. Dienstag 08:00 Berlin; B oeffnet um 11:00, A hat immer offen.

const REOPENS_AT = '2026-10-06T09:00:00.000Z';

describe('orders while closed', () => {
  let migrator: DbClient;
  let open: PreviewFixture;
  let closed: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    open = await seedPreviewFixture(migrator, 'Offen');
    await seedAlwaysOpen(migrator, open.tenantId);
    closed = await seedPreviewFixture(migrator, 'Zu');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const pizza = (f: PreviewFixture) => ({
    item_id: f.pizza.itemId,
    variant_id: f.pizza.variantId,
    quantity: 1,
  });

  async function post(f: PreviewFixture, url: string, payload: Record<string, unknown>) {
    const app = buildApp({ deps: clockAt(TUESDAY_BEFORE_OPEN_BERLIN) });
    try {
      return await app.inject({
        method: 'POST',
        url,
        headers: { cookie: f.session.cookie },
        payload,
      });
    } finally {
      await app.close();
    }
  }

  it.each([['pickup'], ['takeaway']])(
    'the preview of %s answers 200 with its total, closed and the opening',
    async (orderType) => {
      const res = await post(closed, '/api/orders/preview', {
        order_type: orderType,
        items: [pizza(closed)],
      });
      expect(res.statusCode).toBe(200);
      const body = OrderPreviewResponseSchema.parse(res.json());
      expect(body.verdict).toEqual({ ok: false, error: 'closed' });
      expect(body.quote).toMatchObject({
        open: false,
        reopens_at: REOPENS_AT,
        order_type: orderType,
        charge: { kind: 'collect', computed_total_cents: 1200 },
      });
    },
  );

  it('the preview of a delivery names the goods value but no zone', async () => {
    const res = await post(closed, '/api/orders/preview', {
      order_type: 'delivery',
      items: [pizza(closed)],
    });
    expect(res.statusCode).toBe(200);
    const body = OrderPreviewResponseSchema.parse(res.json());
    expect(body.verdict).toEqual({ ok: false, error: 'closed' });
    expect(body.quote).toMatchObject({
      open: false,
      reopens_at: REOPENS_AT,
      goods: { ok: true, subtotal_cents: 1200 },
      charge: null,
    });
    expect(body.quote).not.toHaveProperty('delivery');
  });

  it.each([['pickup'], ['takeaway']])('creating a %s answers 409 closed', async (orderType) => {
    const res = await post(closed, '/api/orders', {
      order_type: orderType,
      idempotency_key: `closed-${randomUUID()}`,
      items: [pizza(closed)],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ ok: false, error: 'closed' });
  });

  it('the same calls at the same moment: A accepts, B answers closed', async () => {
    const created = await post(open, '/api/orders', {
      order_type: 'pickup',
      idempotency_key: `open-${randomUUID()}`,
      items: [pizza(open)],
    });
    expect(created.statusCode).toBe(201);

    const preview = await post(open, '/api/orders/preview', {
      order_type: 'pickup',
      items: [pizza(open)],
    });
    const body = OrderPreviewResponseSchema.parse(preview.json());
    expect(body.verdict).toEqual({ ok: true });
    expect(body.quote).toMatchObject({ open: true });
    expect(body.quote).not.toHaveProperty('reopens_at');

    const rejected = await post(closed, '/api/orders', {
      order_type: 'pickup',
      idempotency_key: `zu-${randomUUID()}`,
      items: [pizza(closed)],
    });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json()).toEqual({ ok: false, error: 'closed' });
  });
});
