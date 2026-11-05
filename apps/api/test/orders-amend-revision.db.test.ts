import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `POST /api/orders/:id/amend` mit der erwarteten Fassung: Passt sie nicht, antwortet die Route mit 409 und dem
// Code, damit die Annahme neu laden kann. Eine fremde Bestellung bleibt 404. Fehlt das Feld, gilt das alte
// Verhalten.

const NOW = new Date('2026-10-06T10:00:00.000Z');

interface Fixture {
  readonly session: SessionFixture;
  readonly itemId: string;
  readonly variantId: string;
}

describe('POST /api/orders/:id/amend with expected_revision', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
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

  async function createOrder(f: Fixture): Promise<string> {
    const res = await post(f, '/api/orders', {
      order_type: 'pickup',
      idempotency_key: `route-revision-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
    });
    expect(res.statusCode).toBe(201);
    const id: unknown = Reflect.get(Object(res.json), 'order_id');
    if (typeof id !== 'string') throw new Error('Antwort ohne Bestell-ID');
    return id;
  }

  function amend(f: Fixture, orderId: string, quantity: number, extra: Record<string, unknown>) {
    return post(f, `/api/orders/${orderId}/amend`, {
      idempotency_key: `route-revision-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity }],
      ...extra,
    });
  }

  it('a matching revision answers 200', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await amend(f, id, 2, { expected_revision: 1 });

    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ ok: true, revision: 2, changed: true });
  });

  it('an outdated revision answers 409 revision_changed', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await amend(f, id, 2, { expected_revision: 1 });

    const res = await amend(f, id, 3, { expected_revision: 1 });

    expect(res.statusCode).toBe(409);
    expect(res.json).toEqual({ ok: false, error: 'revision_changed' });
  });

  it('without the field the amendment goes through as before', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await amend(f, id, 2, {});

    expect((await amend(f, id, 3, {})).statusCode).toBe(200);
  });

  it.each([[0], [-1], [1.5], ['1'], [null]])('%j as a revision answers 400', async (value) => {
    const f = await seedFixture();
    const id = await createOrder(f);

    expect((await amend(f, id, 2, { expected_revision: value })).statusCode).toBe(400);
  });

  it('a foreign order answers 404, also with a revision that would match there', async () => {
    const a = await seedFixture();
    const b = await seedFixture();
    const orderB = await createOrder(b);

    const res = await amend(a, orderB, 2, { expected_revision: 1 });

    expect(res.statusCode).toBe(404);
    expect((await amend(b, orderB, 2, { expected_revision: 1 })).statusCode).toBe(200);
  });
});
