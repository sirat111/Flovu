import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// AP-027, Plan B4 · `POST /users` → createStaffUser, NUR hinter einer owner-Sitzung (ADR 0026
// Teilentscheidung 5). `role_of_caller`/`actor`/`tenant` kommen AUSSCHLIESSLICH aus `request.auth`, nie
// aus dem Body. Body `{ displayName, pin? }` strict (Projektion von CreateStaffUserInput ohne
// `role_of_caller`/`actor`). Erfolg → 201 `{ user_id }`. `annahme` → 403 (vor DB). Ereignis
// `staff.created` traegt den Akteur der Sitzung.
//
// Umformuliert im Review AP-027 (Anforderung geaendert — Sirat 2026-10-13: „Es gibt genau einen Inhaber je
// Restaurant"): der Body traegt KEINE `role` mehr, die neue Person ist immer `annahme`; ein `role` im Body
// ist ein Fremdfeld → 400 (Q40). Vorher: Body `{ role, displayName, pin? }`.
//
// Pflichttests: Q40 (Fremdfeld → 400), Rollen-Gate (`annahme` → 403, `owner` → 201), Zwei-Tenant. Zu
// `POST /users` gibt es keine Pfad-/Body-Referenz auf eine fremde Ressource (die neue Person landet
// immer im Tenant der Sitzung); der Zwei-Tenant-Test prueft daher die ISOLATION des Ergebnisses: die von
// A angelegte Person ist unter Tenant B NICHT sichtbar. Die Positivkontrolle (201) macht den Test rot-
// zuerst, nicht die fehlende Route.
//
// ROT AUS DEM RICHTIGEN GRUND: `/users` ist in Phase 2 NICHT registriert → 404 statt des erwarteten
// Codes. `createStaffUser` ist zudem ein Stub (Phase 3).

describe('POST /users — createStaffUser behind the owner session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('Q40: a body carrying role_of_caller/actor is rejected with 400 (strict)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: owner.cookie },
        payload: {
          displayName: 'Neue Person (erfunden)',
          role_of_caller: 'owner',
          actor: owner.actor,
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  // ADR 0025 Punkt 3 (Review-Runde 2): Start-PIN beim Setzen 4–6 Ziffern — "12"/"abcd" → 400.
  it('PIN rule when setting: a start PIN "12" or "abcd" is rejected with 400', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      for (const badPin of ['12', 'abcd']) {
        const res = await app.inject({
          method: 'POST',
          url: '/users',
          headers: { cookie: owner.cookie },
          payload: { displayName: 'Neue Person (erfunden)', pin: badPin },
        });
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain(badPin);
      }
    } finally {
      await app.close();
    }
  });

  // Sirat 2026-10-13: ein Inhaber je Restaurant — ueber `/users` entsteht nie ein (zweiter) Inhaber.
  it('Q40: a body carrying role (even "annahme") is rejected with 400; "owner" creates no second owner', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      for (const role of ['owner', 'annahme']) {
        const res = await app.inject({
          method: 'POST',
          url: '/users',
          headers: { cookie: owner.cookie },
          payload: { role, displayName: 'Neue Person (erfunden)' },
        });
        expect(res.statusCode).toBe(400);
      }
      const owners = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from users where role = 'owner' and active`,
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(owners).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('the created person is always annahme (role set by the server, not the client)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: owner.cookie },
        payload: { displayName: 'Neue Person (erfunden)' },
      });
      expect(res.statusCode).toBe(201);
      const { user_id } = res.json() as { user_id: string };
      const role = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ role: string }>(`select role from users where id = $1`, [
          user_id,
        ]);
        return r.rows[0]?.role;
      });
      expect(role).toBe('annahme');
    } finally {
      await app.close();
    }
  });

  it('role gate: creating a user is 403 for annahme, allowed (201) for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: annahme.cookie },
        payload: { displayName: 'Neue Person (erfunden)' },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: owner.cookie },
        payload: { displayName: 'Neue Person (erfunden)' },
      });
      expect(asOwner.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: a user created by owner A is not visible under tenant B', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      // Positivkontrolle (rot-zuerst): A legt eine Person an → 201.
      const created = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: ownerA.cookie },
        payload: { displayName: 'A-Person (erfunden)' },
      });
      expect(created.statusCode).toBe(201);
      const { user_id } = created.json() as { user_id: string };

      // Unter Tenant B ist diese Person nicht sichtbar (RLS).
      const seenInB = await runAsTenant(migrator, ownerB.tenantId, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from users where id = $1`,
          [user_id],
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(seenInB).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the staff.created event carries the actor from the session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: owner.cookie },
        payload: { displayName: 'Neue Person (erfunden)' },
      });
      expect(res.statusCode).toBe(201);

      const actors = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ actor: string }>(
          `select actor from order_events where type = 'staff.created'`,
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
