import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// AP-026, Plan B5 · `POST /business-days/close` → closeBusinessDay. `closed_by`, `role`, `actor` aus der
// SITZUNG; Body `{ business_date }` strict. Pflichttests: (1) Q40 → 400, (3) Rollen-Gate: `annahme` →
// 403, `owner` erlaubt. closeBusinessDay prueft `role !== 'owner'` → forbidden VOR dem DB-Zugriff.
//
// (2) Zwei-Tenant: closeBusinessDay hat keine Fremd-Ressource mit ID (der Geschaeftstag ist ein Datum, je
// Tenant getrennt geschlossen) — statt „404 auf B" wird die ISOLATION geprueft: der Abschluss von Tenant
// A ist fuer B unsichtbar (RLS), und B schliesst denselben Tag mit einer EIGENEN, anderen closing_id.
//
// ROT AUS DEM RICHTIGEN GRUND: Route nicht registriert (→ 404); Auth-Tabellen fehlen (Phase 3).

describe('POST /business-days/close — closeBusinessDay behind the session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying role/actor/closed_by is rejected with 400 (strict)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/business-days/close',
        headers: { cookie: owner.cookie },
        payload: {
          business_date: '2099-01-15',
          role: 'owner',
          actor: owner.actor,
          closed_by: owner.userId,
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('role gate: closing is 403 for annahme, allowed for owner (empty day)', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const businessDate = '2099-02-20';
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: '/business-days/close',
        headers: { cookie: annahme.cookie },
        payload: { business_date: businessDate },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: '/business-days/close',
        headers: { cookie: owner.cookie },
        payload: { business_date: businessDate },
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: the closing of A is invisible to B; B closes the same date with its own closing_id', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    // Datum je Lauf eindeutig, damit ein erneuter Lauf nicht auf eine bestehende Schliessung trifft.
    const suffix = randomUUID().slice(0, 2);
    const businessDate = `2099-03-${suffix === '00' ? '01' : '15'}`;
    const app = buildApp();
    try {
      const a = await app.inject({
        method: 'POST',
        url: '/business-days/close',
        headers: { cookie: ownerA.cookie },
        payload: { business_date: businessDate },
      });
      expect(a.statusCode).toBe(200);
      const closingA = (a.json() as { closing_id: string }).closing_id;

      // B sieht die Schliessung von A nicht (RLS).
      const seenByB = await runAsTenant(migrator, ownerB.tenantId, async () => {
        const r = await migrator.query<{ id: string }>(
          `select id from business_day_closings where id = $1`,
          [closingA],
        );
        return r.rows.length;
      });
      expect(seenByB).toBe(0);

      // B schliesst denselben Tag mit einer eigenen, anderen closing_id.
      const b = await app.inject({
        method: 'POST',
        url: '/business-days/close',
        headers: { cookie: ownerB.cookie },
        payload: { business_date: businessDate },
      });
      expect(b.statusCode).toBe(200);
      const closingB = (b.json() as { closing_id: string }).closing_id;
      expect(closingB).not.toBe(closingA);
    } finally {
      await app.close();
    }
  });
});
