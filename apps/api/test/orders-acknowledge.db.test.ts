import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildTerminalOrder } from './helpers/state-fixture.js';

// `POST /orders/:id/acknowledge` → acknowledgeOrder. order_id steht im PFAD; der Body ist strict und
// kennt nur ein optionales `idempotency_key`. Rolle und Akteur kommen aus der Sitzung (Q40).
// Fremd, unbekannt und ungueltige ID antworten identisch mit 404 (kein Orakel). Eine beendete
// Bestellung ist ein typisierter Konflikt (409, K3-T18). Die Herkunftspruefung (ADR 0037) greift wie bei
// den uebrigen Befehlsrouten. Beide Rollen duerfen quittieren, deshalb kein 403-Rollen-Test.

const SEED_NOW = new Date('2026-10-13T10:00:00.000Z');
const seedDeps = { now: () => SEED_NOW, newId: (): string => randomUUID() };

const OWN_HOST = 'tablet.erfunden';
const OWN_ORIGIN = `https://${OWN_HOST}`;
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';

interface OrderState {
  readonly acknowledged: boolean;
  readonly status: string;
  readonly ackEvents: ReadonlyArray<{ actor: string; payload: unknown }>;
}

describe('POST /orders/:id/acknowledge — acknowledgeOrder behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine noch nicht quittierte KI-Bestellung ueber den echten Eingang anlegen.
  async function buildVoiceOrder(tenantId: string): Promise<string> {
    const tree = await seedMenuTree(migrator, tenantId);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId);
    const res = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `ack-route-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
        seedDeps,
      ),
    );
    if (!res.ok) throw new Error(`buildVoiceOrder: createOrder failed (${res.error})`);
    return res.order_id;
  }

  async function stateOf(tenantId: string, orderId: string): Promise<OrderState> {
    return runAsTenant(migrator, tenantId, async () => {
      const head = await migrator.query<{ acknowledged: boolean; status: string }>(
        `select acknowledged, status from orders where id = $1`,
        [orderId],
      );
      const events = await migrator.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events
          where order_id = $1 and type = 'order.acknowledged' order by seq`,
        [orderId],
      );
      const row = head.rows[0];
      if (row === undefined) throw new Error('order missing');
      return { acknowledged: row.acknowledged, status: row.status, ackEvents: events.rows };
    });
  }

  it('200 changed:true on the first tap, then 200 changed:false; one event with the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildVoiceOrder(session.tenantId);
    const app = buildApp();
    try {
      const first = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ ok: true, acknowledged: true, changed: true });

      const second = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual({ ok: true, acknowledged: true, changed: false });

      const state = await stateOf(session.tenantId, orderId);
      expect(state.acknowledged).toBe(true);
      expect(state.status).toBe('received');
      expect(state.ackEvents).toEqual([{ actor: session.actor, payload: {} }]);
    } finally {
      await app.close();
    }
  });

  it('a key already used for a note answers 409 idempotency_key_reused; the flag stays unset', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildVoiceOrder(session.tenantId);
    const key = `ack-route-reused-${randomUUID()}`;
    const app = buildApp();
    try {
      const noted = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/note`,
        headers: { cookie: session.cookie },
        payload: { idempotency_key: key, note: 'Schluessel vergeben (erfunden)' },
      });
      expect(noted.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: { idempotency_key: key },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
      const state = await stateOf(session.tenantId, orderId);
      expect(state.acknowledged).toBe(false);
      expect(state.ackEvents).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('the owner may acknowledge as well, and an idempotency_key in the body is accepted', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const orderId = await buildVoiceOrder(owner.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: owner.cookie },
        payload: { idempotency_key: `ack-key-${randomUUID()}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, acknowledged: true, changed: true });
    } finally {
      await app.close();
    }
  });

  it('404 is identical for a foreign, an unknown and a malformed id; the foreign order is untouched', async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderA = await buildVoiceOrder(sessionA.tenantId);
    const orderB = await buildVoiceOrder(sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A quittiert die EIGENE Bestellung.
      const own = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderA}/acknowledge`,
        headers: { cookie: sessionA.cookie },
        payload: {},
      });
      expect(own.statusCode).toBe(200);

      const responses = [];
      for (const id of [orderB, randomUUID(), 'not-a-uuid']) {
        responses.push(
          await app.inject({
            method: 'POST',
            url: `/api/orders/${id}/acknowledge`,
            headers: { cookie: sessionA.cookie },
            payload: {},
          }),
        );
      }
      for (const res of responses) expect(res.statusCode).toBe(404);
      const bodies = responses.map((res) => res.body);
      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).not.toContain(orderB);

      expect(await stateOf(sessionB.tenantId, orderB)).toEqual({
        acknowledged: false,
        status: 'received',
        ackEvents: [],
      });
    } finally {
      await app.close();
    }
  });

  it('409 not_open for an ended order (K3-T18); the flag stays unset', async () => {
    const session = await seedSignedInSession(migrator, { role: 'owner' });
    const orderId = await buildTerminalOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ ok: false, error: 'not_open' });
      const state = await stateOf(session.tenantId, orderId);
      expect(state.acknowledged).toBe(false);
      expect(state.ackEvents).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('Q40: a body with acknowledged/tenant_id/role/actor/confirmed_minutes/unknown is 400 and changes nothing', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildVoiceOrder(session.tenantId);
    const foreignBodies: ReadonlyArray<Record<string, unknown>> = [
      { acknowledged: true },
      { tenant_id: randomUUID() },
      { role: 'owner' },
      { actor: `user:${randomUUID()}` },
      { confirmed_minutes: 20 },
      { surprise: 1 },
    ];
    const app = buildApp();
    try {
      for (const payload of foreignBodies) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/orders/${orderId}/acknowledge`,
          headers: { cookie: session.cookie },
          payload,
        });
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
      const unchanged = await stateOf(session.tenantId, orderId);
      expect(unchanged.acknowledged).toBe(false);
      expect(unchanged.ackEvents).toHaveLength(0);

      // Positivkontrolle: derselbe Aufruf mit leerem Body quittiert.
      const ok = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(ok.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('401 without a session; the order stays unacknowledged', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildVoiceOrder(session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        payload: {},
      });
      expect(res.statusCode).toBe(401);
      expect((await stateOf(session.tenantId, orderId)).acknowledged).toBe(false);

      // Positivkontrolle: mit Sitzung quittiert dieselbe Anfrage.
      const ok = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(ok.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('ADR 0037: a foreign Origin or Sec-Fetch-Site cross-site is 403 even with a valid session; same origin passes', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildVoiceOrder(session.tenantId);
    const app = buildApp();
    try {
      const foreignOrigin = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN, cookie: session.cookie },
        payload: {},
      });
      expect(foreignOrigin.statusCode).toBe(403);

      const crossSite = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { host: OWN_HOST, 'sec-fetch-site': 'cross-site', cookie: session.cookie },
        payload: {},
      });
      expect(crossSite.statusCode).toBe(403);
      expect((await stateOf(session.tenantId, orderId)).acknowledged).toBe(false);

      const sameOrigin = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { host: OWN_HOST, origin: OWN_ORIGIN, cookie: session.cookie },
        payload: {},
      });
      expect(sameOrigin.statusCode).toBe(200);
      expect((await stateOf(session.tenantId, orderId)).acknowledged).toBe(true);
    } finally {
      await app.close();
    }
  });
});
