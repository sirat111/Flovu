import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildReceivedOrder, buildReceivedOrderWithItem } from './helpers/state-fixture.js';

// `POST /orders/:id/amend` → amendOrder. order_id im PFAD; Body
// `{ items?, order_type?, delivery_address?, idempotency_key }` strict. Pflichttests: (1) Q40 → 400,
// (2) Zwei-Tenant → 404, dazu FA-19-T2 (das Aenderungs-Ereignis traegt den Sitzungs-Akteur). amendOrder
// kennt KEIN Rollen-Gate (`mayAmend` unterscheidet keine Rollen) → kein 403-Test.

async function latestEventActor(
  migrator: DbClient,
  tenantId: string,
  orderId: string,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const r = await migrator.query<{ actor: string }>(
      `select actor from order_events where order_id = $1 order by seq desc limit 1`,
      [orderId],
    );
    return r.rows[0]?.actor;
  });
}

describe('POST /orders/:id/amend — amendOrder behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying role/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/amend`,
        headers: { cookie: session.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: order.itemId, variant_id: order.variantId, quantity: 2 }],
          role: 'owner',
          actor: `user:${randomUUID()}`,
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A amending B's order returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderA = await buildReceivedOrderWithItem(migrator, sessionA.tenantId);
    const orderB = await buildReceivedOrder(migrator, sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A kann die EIGENE Bestellung aendern.
      const own = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderA.orderId}/amend`,
        headers: { cookie: sessionA.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: orderA.itemId, variant_id: orderA.variantId, quantity: 2 }],
        },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderB}/amend`,
        headers: { cookie: sessionA.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          order_type: 'pickup',
        },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the amend event carries the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/amend`,
        headers: { cookie: session.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: order.itemId, variant_id: order.variantId, quantity: 3 }],
        },
      });
      expect(res.statusCode).toBe(200);
      expect(await latestEventActor(migrator, session.tenantId, order.orderId)).toBe(session.actor);
    } finally {
      await app.close();
    }
  });

  // Ein Nullbyte kann die Datenbank nicht speichern; es muss am Eingang scheitern, nicht als 500.
  it('a null byte in a position note answers 400 and writes nothing', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const app = buildApp();
    try {
      const before = await eventCount(migrator, session.tenantId, order.orderId);
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/amend`,
        headers: { cookie: session.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [
            { item_id: order.itemId, variant_id: order.variantId, quantity: 1 },
            {
              item_id: order.itemId,
              variant_id: order.variantId,
              quantity: 1,
              note: 'scharf\u0000',
            },
          ],
        },
      });
      expect(res.statusCode).toBe(400);
      expect(await eventCount(migrator, session.tenantId, order.orderId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  // Wie bei note und acknowledge: Eine ungueltige ID antwortet wie fremd/unbekannt, damit die Route kein
  // Orakel fuer ID-Formen ist.
  it('a malformed id answers 404 not_found like a foreign or unknown one', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/not-a-uuid/amend',
        headers: { cookie: session.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: order.itemId, variant_id: order.variantId, quantity: 2 }],
        },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('a key already used by another command answers 409 idempotency_key_reused and writes nothing', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const key = `api-cross-${randomUUID()}`;
    const app = buildApp();
    try {
      const noted = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/note`,
        headers: { cookie: session.cookie },
        payload: { idempotency_key: key, note: 'Seiteneingang (erfunden)' },
      });
      expect(noted.statusCode).toBe(200);
      const before = await eventCount(migrator, session.tenantId, order.orderId);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/amend`,
        headers: { cookie: session.cookie },
        payload: {
          idempotency_key: key,
          items: [{ item_id: order.itemId, variant_id: order.variantId, quantity: 2 }],
        },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(await eventCount(migrator, session.tenantId, order.orderId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  it('a repeat naming the order id in capitals answers 200 changed:false with one event', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const payload = {
      idempotency_key: `api-upper-${randomUUID()}`,
      items: [{ item_id: order.itemId, variant_id: order.variantId, quantity: 2 }],
    };
    const app = buildApp();
    try {
      const first = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/amend`,
        headers: { cookie: session.cookie },
        payload,
      });
      expect(first.statusCode).toBe(200);
      const after = await eventCount(migrator, session.tenantId, order.orderId);

      const repeat = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId.toUpperCase()}/amend`,
        headers: { cookie: session.cookie },
        payload,
      });

      expect(repeat.statusCode).toBe(200);
      expect(repeat.json()).toMatchObject({ ok: true, revision: 2, changed: false });
      expect(await eventCount(migrator, session.tenantId, order.orderId)).toBe(after);
    } finally {
      await app.close();
    }
  });
});

async function eventCount(migrator: DbClient, tenantId: string, orderId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const r = await migrator.query<{ n: number }>(
      `select count(*)::int as n from order_events where order_id = $1`,
      [orderId],
    );
    return r.rows[0]?.n ?? 0;
  });
}
