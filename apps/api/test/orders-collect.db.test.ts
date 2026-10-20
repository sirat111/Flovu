import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildOpenShift, buildReceivedOrder } from './helpers/state-fixture.js';

// `POST /orders/:id/collect` → recordCollection. order_id im PFAD; `collected_by` und
// `actor` kommen aus der SITZUNG, der Body ist die Projektion `{ shift_id, cash_cents, voucher_cents,
// collected_late?, occurred_at? }` strict. Pflichttests: (1) Q40 → 400, (2) Zwei-Tenant → 404
// (recordCollection prueft die Bestellung zuerst → fremd == unbekannt). Kein Rollen-Gate. FA-19-T2: das
// `order.handed_over`-Ereignis traegt den Sitzungs-Akteur.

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

// Route stillgelegt nach ADR 0033 (2026-10-18, AP-040): fluvo kassiert im Piloten nicht. Der Kern-Befehl
// recordCollection bleibt durch packages/core/test/record-collection.db.test.ts gedeckt. Reaktivierung =
// Route in apps/api/src/app.ts wieder registrieren und das `.skip` hier entfernen.
describe.skip('POST /orders/:id/collect — recordCollection behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying actor/collected_by is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/collect`,
        headers: { cookie: session.cookie },
        payload: {
          shift_id: shiftId,
          cash_cents: 500,
          voucher_cents: 0,
          collected_by: session.userId,
          actor: session.actor,
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A collecting B's order returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftA = await buildOpenShift(sessionA.tenantId, sessionA.userId, sessionA.actor);
    const orderA = await buildReceivedOrder(migrator, sessionA.tenantId);
    const orderB = await buildReceivedOrder(migrator, sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A kassiert die EIGENE Bestellung.
      const own = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderA}/collect`,
        headers: { cookie: sessionA.cookie },
        payload: { shift_id: shiftA, cash_cents: 500, voucher_cents: 0 },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderB}/collect`,
        headers: { cookie: sessionA.cookie },
        payload: { shift_id: randomUUID(), cash_cents: 500, voucher_cents: 0 },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the collection event carries the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/collect`,
        headers: { cookie: session.cookie },
        payload: { shift_id: shiftId, cash_cents: 500, voucher_cents: 0 },
      });
      expect(res.statusCode).toBe(200);
      expect(await latestEventActor(migrator, session.tenantId, orderId)).toBe(session.actor);
    } finally {
      await app.close();
    }
  });
});
