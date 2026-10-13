import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildReceivedOrder } from './helpers/state-fixture.js';

// AP-026, Plan B5 · `POST /orders/:id/advance` → advanceOrder. order_id steht im PFAD; der Body ist die
// engere Projektion `{ to, reason?, note?, idempotency_key? }` strict (ohne role/actor/tenant).
// Pflichttests: (1) Q40 → 400, (2) Zwei-Tenant → 404, dazu FA-19-T2 (Ereignis traegt den Sitzungs-Akteur).
// advanceOrder ist NICHT rollen-gated (jeder Endzustand aus `received` steht Annahme und Inhaber offen),
// deshalb hier KEIN 403-Gate-Test.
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

describe('POST /orders/:id/advance — advanceOrder behind the session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying role/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderId}/advance`,
        headers: { cookie: session.cookie },
        payload: { to: 'handed_over', role: 'owner', actor: `user:${randomUUID()}` },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A advancing B's order returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderA = await buildReceivedOrder(migrator, sessionA.tenantId);
    const orderB = await buildReceivedOrder(migrator, sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle (rot-zuerst, nicht durch fehlende Route): A kann die EIGENE Bestellung weiterschalten.
      const own = await app.inject({
        method: 'POST',
        url: `/orders/${orderA}/advance`,
        headers: { cookie: sessionA.cookie },
        payload: { to: 'handed_over' },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderB}/advance`,
        headers: { cookie: sessionA.cookie },
        payload: { to: 'handed_over' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the advance event carries the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderId}/advance`,
        headers: { cookie: session.cookie },
        payload: { to: 'handed_over' },
      });
      expect(res.statusCode).toBe(200);
      expect(await latestEventActor(migrator, session.tenantId, orderId)).toBe(session.actor);
    } finally {
      await app.close();
    }
  });
});
