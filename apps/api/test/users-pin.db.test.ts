import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { seedUser } from '../../../packages/db/test/helpers/seed-auth.js';

// AP-027, Plan B4 · `POST /users/:id/pin` → setStaffPin, NUR hinter einer owner-Sitzung (ADR 0026
// Teilentscheidung 5). `user_id` im PFAD; `role_of_caller`/`actor`/`tenant` aus `request.auth`. Body
// `{ pin }` strict. Erfolg → 200. Fremde/unbekannte Person (RLS) → 404. `annahme` → 403. Ereignis
// `staff.pin_set` traegt den Akteur der Sitzung. Der PIN taucht in keiner Antwort/keinem Ereignis auf.
//
// Pflichttests: Q40, Rollen-Gate, Zwei-Tenant mit Positivkontrolle.
//
// ROT AUS DEM RICHTIGEN GRUND: `/users/:id/pin` ist in Phase 2 NICHT registriert → 404. `setStaffPin`
// ist ein Stub (Phase 3).

const NEW_PIN = '2468';

describe('POST /users/:id/pin — setStaffPin behind the owner session', () => {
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
        url: `/users/${target}/pin`,
        headers: { cookie: owner.cookie },
        payload: { pin: NEW_PIN, role_of_caller: 'owner', actor: owner.actor },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  // ADR 0025 Punkt 3 (Review-Runde 2): beim Setzen 4–6 Ziffern — "12"/"abcd" → 400, pin_hash bleibt.
  it('PIN rule when setting: "12" or "abcd" is rejected with 400 and pin_hash stays unchanged', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const target = await seedUser(migrator, owner.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      for (const badPin of ['12', 'abcd']) {
        const res = await app.inject({
          method: 'POST',
          url: `/users/${target}/pin`,
          headers: { cookie: owner.cookie },
          payload: { pin: badPin },
        });
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain(badPin);
      }
      const pinHash = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ pin_hash: string | null }>(
          `select pin_hash from users where id = $1`,
          [target],
        );
        return r.rows[0]?.pin_hash ?? null;
      });
      expect(pinHash).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('role gate: setting a PIN is 403 for annahme, allowed (200) for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const target = await seedUser(migrator, annahme.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/users/${target}/pin`,
        headers: { cookie: annahme.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/users/${target}/pin`,
        headers: { cookie: owner.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(asOwner.statusCode).toBe(200);
      // Der PIN taucht in der Antwort nicht auf.
      expect(asOwner.body).not.toContain(NEW_PIN);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: owner A setting a PIN on B's user returns 404 (own user: 200)", async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const targetA = await seedUser(migrator, ownerA.tenantId, { role: 'annahme', pinHash: null });
    const targetB = await seedUser(migrator, ownerB.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      // Positivkontrolle (rot-zuerst): A setzt den PIN der EIGENEN Person → 200.
      const own = await app.inject({
        method: 'POST',
        url: `/users/${targetA}/pin`,
        headers: { cookie: ownerA.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(own.statusCode).toBe(200);

      // Negativfall: A nennt die user_id von B → 404 (RLS: fremd == unbekannt).
      const res = await app.inject({
        method: 'POST',
        url: `/users/${targetB}/pin`,
        headers: { cookie: ownerA.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  // Sirat 2026-10-13: ein Inhaber je Restaurant — sein Code wird nur ueber die Betreiber-Einladung
  // `owner_reset` gesetzt, nie ueber diese Route (auch nicht der eigene) → 403.
  it('the owner cannot set the owner code via /users/:id/pin (own id): 403, pin_hash unchanged', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${owner.userId}/pin`,
        headers: { cookie: owner.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(res.statusCode).toBe(403);
      const pinHash = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ pin_hash: string | null }>(
          `select pin_hash from users where id = $1`,
          [owner.userId],
        );
        return r.rows[0]?.pin_hash;
      });
      expect(pinHash).toBeNull();
    } finally {
      await app.close();
    }
  });

  // Hinweis: ein eigener Test „unbekannte user_id → 404" ist bewusst WEGGELASSEN. Solange die Route
  // fehlt, waere er schon gruen (404 vom Not-Found-Handler) und bewiese nichts (Regel „zuerst rot").
  // Der 404-Pfad fuer fremde/unbekannte Personen wird im Zwei-Tenant-Test MIT Positivkontrolle geprueft.

  it('FA-19-T2: the staff.pin_set event carries the actor from the session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const target = await seedUser(migrator, owner.tenantId, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${target}/pin`,
        headers: { cookie: owner.cookie },
        payload: { pin: NEW_PIN },
      });
      expect(res.statusCode).toBe(200);

      const rows = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ actor: string; payload: unknown }>(
          `select actor, payload from order_events where type = 'staff.pin_set'`,
        );
        return r.rows;
      });
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.actor).toBe(owner.actor);
        // Der PIN steht in keinem Ereignis-Payload.
        expect(JSON.stringify(row.payload)).not.toContain(NEW_PIN);
      }
    } finally {
      await app.close();
    }
  });
});
