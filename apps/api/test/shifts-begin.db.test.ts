import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `POST /shifts` → beginShift. `user_id` und `actor` kommen aus der SITZUNG, nicht aus
// dem Body — der Body ist deshalb leer-strict. Pflichttests: (1) Q40 → 400 (jedes Feld, auch `user_id`,
// ist ein Fremdfeld). (2) Zwei-Tenant: beginShift hat keine Fremd-Ressource mit ID — statt „404 auf B"
// wird die ISOLATION geprueft: die eroeffnete Schicht gehoert der Sitzungs-Person und ist fuer einen
// anderen Tenant unsichtbar (RLS). Kein Rollen-Gate (Annahme und Inhaber duerfen eine Schicht eroeffnen).
// KEIN FA-19-T2: beginShift schreibt KEIN `order_events`-Ereignis (shift.ts) — stattdessen wird geprueft,
// dass die Schicht der Sitzungs-Person zugeordnet ist.

// Route stillgelegt nach ADR 0033 (2026-10-18, AP-040): fluvo kassiert im Piloten nicht. Der Kern-Befehl
// beginShift bleibt durch packages/core/test/begin-shift.db.test.ts gedeckt. Reaktivierung = Route in
// apps/api/src/app.ts wieder registrieren und das `.skip` hier entfernen.
describe.skip('POST /shifts — beginShift behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying user_id/actor/role is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      for (const extra of [
        { user_id: randomUUID() },
        { actor: `user:${randomUUID()}` },
        { role: 'owner' },
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/shifts',
          headers: { cookie: session.cookie },
          payload: extra,
        });
        expect(res.statusCode).toBe(400);
      }
    } finally {
      await app.close();
    }
  });

  it('opens a shift for the session user; another tenant never sees it (isolation)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const other = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/shifts',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { shift_id: string };
      expect(typeof json.shift_id).toBe('string');

      // Die Schicht gehoert der Sitzungs-Person.
      const mine = await runAsTenant(migrator, session.tenantId, async () => {
        const r = await migrator.query<{ user_id: string }>(
          `select user_id from staff_shifts where id = $1`,
          [json.shift_id],
        );
        return r.rows[0]?.user_id;
      });
      expect(mine).toBe(session.userId);

      // Der andere Tenant sieht die Schicht nicht (RLS).
      const seenByOther = await runAsTenant(migrator, other.tenantId, async () => {
        const r = await migrator.query<{ id: string }>(
          `select id from staff_shifts where id = $1`,
          [json.shift_id],
        );
        return r.rows.length;
      });
      expect(seenByOther).toBe(0);
    } finally {
      await app.close();
    }
  });
});
