import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildOpenShift } from './helpers/state-fixture.js';

// AP-026, Plan B5 · `POST /shifts/:id/settle` → settleShift. shift_id im PFAD; `reported_by` und `actor`
// aus der SITZUNG; Body `{ reported_cash_cents, comment? }` strict. Pflichttests: (1) Q40 → 400,
// (2) Zwei-Tenant → 404 (A auf die Schicht von B). Kein Rollen-Gate (settleShift ist nicht Inhaber-only).
// KEIN FA-19-T2 ueber `order_events`: settleShift schreibt kein Bestell-Ereignis — stattdessen wird
// geprueft, dass `reported_by` serverseitig die Sitzungs-Person ist.
//
// ROT AUS DEM RICHTIGEN GRUND: Route nicht registriert (→ 404); Auth-Tabellen fehlen (Phase 3).

describe('POST /shifts/:id/settle — settleShift behind the session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying reported_by/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/shifts/${shiftId}/settle`,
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
        url: `/shifts/${shiftId}/settle`,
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
      // Positivkontrolle (rot-zuerst, nicht durch fehlende Route): A schliesst die EIGENE Schicht ab.
      const own = await app.inject({
        method: 'POST',
        url: `/shifts/${shiftA}/settle`,
        headers: { cookie: sessionA.cookie },
        payload: { reported_cash_cents: 0 },
      });
      expect(own.statusCode).toBe(200);

      // Fremde Schicht und nicht existierende Schicht sehen gleich aus: beide 404.
      for (const id of [shiftB, randomUUID()]) {
        const res = await app.inject({
          method: 'POST',
          url: `/shifts/${id}/settle`,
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
