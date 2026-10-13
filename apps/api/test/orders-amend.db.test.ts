import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildReceivedOrder, buildReceivedOrderWithItem } from './helpers/state-fixture.js';

// AP-026, Plan B5 · `POST /orders/:id/amend` → amendOrder. order_id im PFAD; Body
// `{ items?, order_type?, delivery_address?, idempotency_key }` strict. Pflichttests: (1) Q40 → 400,
// (2) Zwei-Tenant → 404, dazu FA-19-T2 (das Aenderungs-Ereignis traegt den Sitzungs-Akteur). amendOrder
// kennt KEIN Rollen-Gate (`mayAmend` unterscheidet keine Rollen) → kein 403-Test.
//
// ROT AUS DEM RICHTIGEN GRUND: Route nicht registriert (→ 404); Auth-Tabellen fehlen (Phase 3).

async function latestEventActor(
  migrator: Awaited<ReturnType<typeof connectOrFail>>,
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
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying role/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const order = await buildReceivedOrderWithItem(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/orders/${order.orderId}/amend`,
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
      // Positivkontrolle (rot-zuerst, nicht durch fehlende Route): A kann die EIGENE Bestellung aendern.
      const own = await app.inject({
        method: 'POST',
        url: `/orders/${orderA.orderId}/amend`,
        headers: { cookie: sessionA.cookie },
        payload: {
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: orderA.itemId, variant_id: orderA.variantId, quantity: 2 }],
        },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderB}/amend`,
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
        url: `/orders/${order.orderId}/amend`,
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
});
