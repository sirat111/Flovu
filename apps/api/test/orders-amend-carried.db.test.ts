import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `POST /api/orders/:id/amend` und `POST /api/orders/preview` mit uebernommenen Positionen (ADR 0022): Ein Verweis
// auf eine Position der genannten Fassung wird angenommen und kopiert die eingefrorene Zeile. Er traegt keinen
// Inhalt, ein Fremdfeld daran ist 400. Eine fremde Bestellung bleibt 404. Erfundene Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');

interface Fixture {
  readonly session: SessionFixture;
  readonly itemId: string;
  readonly variantId: string;
}

describe('amend routes with carried positions', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    await seedAlwaysOpen(migrator, session.tenantId);
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { name: 'Pizza Route (erfunden)', priceCents: 900 },
    );
    return { session, itemId, variantId };
  }

  async function post(f: Fixture, url: string, payload: Record<string, unknown>) {
    const app = buildApp({
      deps: { now: () => NOW, newId: () => randomUUID(), randomBytes: (n) => Buffer.alloc(n, 7) },
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { cookie: f.session.cookie },
        payload,
      });
      return { statusCode: res.statusCode, json: res.json<unknown>() };
    } finally {
      await app.close();
    }
  }

  function full(f: Fixture, quantity: number) {
    return { item_id: f.itemId, variant_id: f.variantId, quantity };
  }

  async function createOrder(f: Fixture): Promise<string> {
    const res = await post(f, '/api/orders', {
      order_type: 'pickup',
      idempotency_key: `route-carried-${randomUUID()}`,
      items: [full(f, 2)],
    });
    expect(res.statusCode).toBe(201);
    const id: unknown = Reflect.get(Object(res.json), 'order_id');
    if (typeof id !== 'string') throw new Error('Antwort ohne Bestell-ID');
    return id;
  }

  function amend(f: Fixture, orderId: string, payload: Record<string, unknown>) {
    return post(f, `/api/orders/${orderId}/amend`, {
      idempotency_key: `route-carried-${randomUUID()}`,
      ...payload,
    });
  }

  async function raisePriceAndSellOut(f: Fixture): Promise<void> {
    await runAsTenant(migrator, f.session.tenantId, async () => {
      await migrator.query(`update menu_item_variants set price_cents = 1100 where id = $1`, [
        f.variantId,
      ]);
      await migrator.query(`update menu_items set available = false where id = $1`, [f.itemId]);
    });
  }

  async function totalOf(f: Fixture, orderId: string): Promise<number> {
    return runAsTenant(migrator, f.session.tenantId, async () => {
      const res = await migrator.query<{ total_cents: number }>(
        `select total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return row.total_cents;
    });
  }

  it('a body with a reference is accepted and keeps the frozen price', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await raisePriceAndSellOut(f);

    const res = await amend(f, id, {
      expected_revision: 1,
      items: [{ from_position_no: 1, quantity: 2, note: 'gut durch' }],
    });

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ ok: true, revision: 2, changed: true });
    expect(await totalOf(f, id)).toBe(1800);
  });

  it.each([
    ['item_id', randomUUID()],
    ['variant_id', randomUUID()],
    ['option_ids', []],
    ['unit_price_cents', 1],
  ])('the field %s at a reference answers 400', async (field, value) => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await amend(f, id, {
      expected_revision: 1,
      items: [{ from_position_no: 1, quantity: 2, [field]: value }],
    });

    expect(res.statusCode).toBe(400);
    expect(await totalOf(f, id)).toBe(1800);
  });

  it('a reference without expected_revision answers 400', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await amend(f, id, { items: [{ from_position_no: 1, quantity: 2 }] });

    expect(res.statusCode).toBe(400);
  });

  it('a reference to a position the revision does not have answers 400', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await amend(f, id, {
      expected_revision: 1,
      items: [{ from_position_no: 3, quantity: 1 }],
    });

    expect(res.statusCode).toBe(400);
    expect(res.json).toEqual({ error: 'invalid_input' });
  });

  it("a reference into another restaurant's order answers 404 and changes nothing there", async () => {
    const a = await seedFixture();
    const b = await seedFixture();
    const orderB = await createOrder(b);

    const res = await amend(a, orderB, {
      expected_revision: 1,
      items: [{ from_position_no: 1, quantity: 1 }],
    });

    expect(res.statusCode).toBe(404);
    expect(await totalOf(b, orderB)).toBe(1800);
  });

  it('the preview with the amend context prices the carried position from the order', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await raisePriceAndSellOut(f);

    const res = await post(f, '/api/orders/preview', {
      order_type: 'pickup',
      items: [full(f, 2)],
      amend: {
        order_id: id,
        expected_revision: 1,
        carried: [{ item_index: 0, from_position_no: 1 }],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      verdict: { ok: true },
      quote: { charge: { computed_total_cents: 1800 } },
    });
  });

  it('the preview without the amend context still rejects the sold-out dish', async () => {
    const f = await seedFixture();
    await createOrder(f);
    await raisePriceAndSellOut(f);

    const res = await post(f, '/api/orders/preview', { order_type: 'pickup', items: [full(f, 2)] });

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ verdict: { ok: false, error: 'item_unavailable' } });
  });

  it.each([
    ['an unknown field in the amend context', { price_cents: 1 }, 400],
    ['an index beyond the positions', { carried: [{ item_index: 5, from_position_no: 1 }] }, 400],
    [
      'a position the revision does not have',
      { carried: [{ item_index: 0, from_position_no: 9 }] },
      400,
    ],
    ['an outdated revision', { expected_revision: 2 }, 409],
  ])('the preview answers %s with its status', async (_label, change, status) => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await post(f, '/api/orders/preview', {
      order_type: 'pickup',
      items: [full(f, 2)],
      amend: {
        order_id: id,
        expected_revision: 1,
        carried: [{ item_index: 0, from_position_no: 1 }],
        ...change,
      },
    });

    expect(res.statusCode).toBe(status);
  });

  it("the preview of another restaurant's order answers 404", async () => {
    const a = await seedFixture();
    const b = await seedFixture();
    const orderB = await createOrder(b);

    const res = await post(a, '/api/orders/preview', {
      order_type: 'pickup',
      items: [full(a, 1)],
      amend: {
        order_id: orderB,
        expected_revision: 1,
        carried: [{ item_index: 0, from_position_no: 1 }],
      },
    });

    expect(res.statusCode).toBe(404);
  });
});
