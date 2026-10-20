import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildOpenShift } from './helpers/state-fixture.js';

// `POST /shifts/:id/settle` → settleShift. shift_id im PFAD; `reported_by` und `actor`
// aus der SITZUNG; Body `{ reported_cash_cents, comment? }` strict. Pflichttests: (1) Q40 → 400,
// (2) Zwei-Tenant → 404 (A auf die Schicht von B). Kein Rollen-Gate (settleShift ist nicht Inhaber-only).
// KEIN FA-19-T2 ueber `order_events`: settleShift schreibt kein Bestell-Ereignis — stattdessen wird
// geprueft, dass `reported_by` serverseitig die Sitzungs-Person ist.

// Route stillgelegt nach ADR 0033 (2026-10-18, AP-040): fluvo kassiert im Piloten nicht. Der Kern-Befehl
// settleShift bleibt durch packages/core/test/settle-shift.db.test.ts gedeckt. Reaktivierung = Route in
// apps/api/src/app.ts wieder registrieren und das `.skip` hier entfernen.
describe.skip('POST /shifts/:id/settle — settleShift behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying reported_by/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/shifts/${shiftId}/settle`,
        headers: { cookie: session.cookie },
        payload: { reported_cash_cents: 0, reported_by: session.userId, actor: session.actor },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('settles the session own shift (200) and stamps reported_by from the session', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/shifts/${shiftId}/settle`,
        headers: { cookie: session.cookie },
        payload: { reported_cash_cents: 0 },
      });
      expect(res.statusCode).toBe(200);

      const reportedBy = await runAsTenant(migrator, session.tenantId, async () => {
        const r = await migrator.query<{ reported_by: string }>(
          `select reported_by from cash_settlements where shift_id = $1`,
          [shiftId],
        );
        return r.rows[0]?.reported_by;
      });
      expect(reportedBy).toBe(session.userId);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A settling B's shift (and a non-existent one) returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftA = await buildOpenShift(sessionA.tenantId, sessionA.userId, sessionA.actor);
    const shiftB = await buildOpenShift(sessionB.tenantId, sessionB.userId, sessionB.actor);
    const app = buildApp();
    try {
      // Positivkontrolle: A schliesst die EIGENE Schicht ab.
      const own = await app.inject({
        method: 'POST',
        url: `/api/shifts/${shiftA}/settle`,
        headers: { cookie: sessionA.cookie },
        payload: { reported_cash_cents: 0 },
      });
      expect(own.statusCode).toBe(200);

      // Fremde Schicht und nicht existierende Schicht sehen gleich aus: beide 404.
      for (const id of [shiftB, randomUUID()]) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/shifts/${id}/settle`,
          headers: { cookie: sessionA.cookie },
          payload: { reported_cash_cents: 0 },
        });
        expect(res.statusCode).toBe(404);
      }
    } finally {
      await app.close();
    }
  });
});
