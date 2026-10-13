import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildReceivedOrder, buildTerminalOrder } from './helpers/state-fixture.js';

// AP-026, Plan B5 · `POST /orders/:id/cancel` → cancelOrder. order_id im PFAD; Body
// `{ reason, note?, idempotency_key? }` strict. Pflichttests: (1) Q40 → 400, (2) Zwei-Tenant → 404,
// (3) Rollen-Gate: Storno aus einem Endzustand als `annahme` → 403 (`forbidden`), als `owner` erlaubt.
// Dazu FA-19-T2: das Storno-Ereignis traegt den Sitzungs-Akteur.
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

describe('POST /orders/:id/cancel — cancelOrder behind the session', () => {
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
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt', role: 'owner', actor: `user:${randomUUID()}` },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A cancelling B's order returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderA = await buildReceivedOrder(migrator, sessionA.tenantId);
    const orderB = await buildReceivedOrder(migrator, sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle (rot-zuerst, nicht durch fehlende Route): A kann die EIGENE Bestellung stornieren.
      const own = await app.inject({
        method: 'POST',
        url: `/orders/${orderA}/cancel`,
        headers: { cookie: sessionA.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderB}/cancel`,
        headers: { cookie: sessionA.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('role gate: cancelling from a terminal state is 403 for annahme, allowed for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const orderId = await buildTerminalOrder(migrator, annahme.tenantId);
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: annahme.cookie },
        payload: { reason: 'reklamation' },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: owner.cookie },
        payload: { reason: 'reklamation' },
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the cancel event carries the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(res.statusCode).toBe(200);
      expect(await latestEventActor(migrator, session.tenantId, orderId)).toBe(session.actor);
    } finally {
      await app.close();
    }
  });
});
