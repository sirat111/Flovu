import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { seedUser } from '../../../packages/db/test/helpers/seed-auth.js';

// AP-027, Plan B4 · `POST /users/:id/deactivate` → deactivateUser, NUR hinter einer owner-Sitzung (ADR
// 0026 Teilentscheidung 5). `user_id` im PFAD; `role_of_caller`/`actor`/`tenant` aus `request.auth`.
// Body `{}` strict. Erfolg → 200 `{ user_id, changed }`. Fremde/unbekannte Person → 404. `annahme` →
// 403. GUARD: der Inhaber kann nie deaktiviert werden (Sirat 2026-10-13: genau ein Inhaber je Restaurant,
// er ist immer der letzte) → der Kern-Code `last_owner` (kein 401/403/404-Code in `http-result.ts`) wird
// zu 409. Doppelte Deaktivierung → `changed:false`.
// Ereignis `staff.deactivated` traegt den Akteur der Sitzung.
//
// Pflichttests: Q40, Rollen-Gate, Zwei-Tenant mit Positivkontrolle. Dazu: last_owner → 409, doppelt →
// changed:false.
//
// ROT AUS DEM RICHTIGEN GRUND: `/users/:id/deactivate` ist in Phase 2 NICHT registriert → 404.
// `deactivateUser` ist ein Stub (Phase 3).

describe('POST /users/:id/deactivate — deactivateUser behind the owner session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying role_of_caller/actor is rejected with 400 (strict)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const target = await seedUser(migrator, owner.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: { role_of_caller: 'owner', actor: owner.actor },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('role gate: deactivating is 403 for annahme, allowed (200) for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const target = await seedUser(migrator, annahme.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: annahme.cookie },
        payload: {},
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: owner A deactivating B's user returns 404 (own user: 200)", async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const targetA = await seedUser(migrator, ownerA.tenantId, { role: 'annahme', pinHash: null });
    const targetB = await seedUser(migrator, ownerB.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      // Positivkontrolle (rot-zuerst): A deaktiviert die EIGENE (Nicht-owner-)Person → 200.
      const own = await app.inject({
        method: 'POST',
        url: `/users/${targetA}/deactivate`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(own.statusCode).toBe(200);

      // Negativfall: A nennt die user_id von B → 404 (RLS: fremd == unbekannt).
      const res = await app.inject({
        method: 'POST',
        url: `/users/${targetB}/deactivate`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('is idempotent: deactivating an already-inactive user returns 200 with changed:false', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const target = await seedUser(migrator, owner.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const first = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(first.statusCode).toBe(200);
      expect((first.json() as { changed: boolean }).changed).toBe(true);

      const second = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(second.statusCode).toBe(200);
      expect((second.json() as { changed: boolean }).changed).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('guard: deactivating the owner is rejected with 409 (last_owner)', async () => {
    // Die Sitzung gehoert dem (einzigen) Inhaber des Tenants → sich selbst deaktivieren ist verboten.
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${owner.userId}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(409);
      expect(res.body).toContain('last_owner');
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the staff.deactivated event carries the actor from the session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const target = await seedUser(migrator, owner.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${target}/deactivate`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(200);

      const actors = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ actor: string }>(
          `select actor from order_events where type = 'staff.deactivated'`,
        );
        return r.rows.map((row) => row.actor);
      });
      expect(actors.length).toBeGreaterThan(0);
      for (const actor of actors) expect(actor).toBe(owner.actor);
    } finally {
      await app.close();
    }
  });
});
