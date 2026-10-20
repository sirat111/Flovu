import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  freshToken,
  seedDevice,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `POST /devices/:id/revoke` → revokeDevice, NUR hinter einer owner-Sitzung (ADR 0026
// Teilentscheidung 5). `device_id` im PFAD; `role_of_caller`/`actor`/`tenant` aus `request.auth`. Body
// `{}` strict. Erfolg → 200 `{ device_id, changed }`. Fremdes/unbekanntes Gerät → 404. `annahme` → 403.
// Doppelter Widerruf → `changed:false`. Ereignis `device.revoked` traegt den Akteur der Sitzung.
//
// Pflichttests: Q40, Rollen-Gate, Zwei-Tenant mit Positivkontrolle. Dazu: doppelt → changed:false.

async function seedTablet(migrator: DbClient, tenantId: string): Promise<string> {
  return seedDevice(migrator, tenantId, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(freshToken()),
  });
}

describe('POST /devices/:id/revoke — revokeDevice behind the owner session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying role_of_caller/actor is rejected with 400 (strict)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const device = await seedTablet(migrator, owner.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: owner.cookie },
        payload: { role_of_caller: 'owner', actor: owner.actor },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('role gate: revoking is 403 for annahme, allowed (200) for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const device = await seedTablet(migrator, annahme.tenantId);
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: annahme.cookie },
        payload: {},
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: owner A revoking B's device returns 404 (own device: 200)", async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const deviceA = await seedTablet(migrator, ownerA.tenantId);
    const deviceB = await seedTablet(migrator, ownerB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A widerruft das EIGENE Gerät → 200.
      const own = await app.inject({
        method: 'POST',
        url: `/api/devices/${deviceA}/revoke`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(own.statusCode).toBe(200);

      // Negativfall: A nennt die device_id von B → 404 (RLS: fremd == unbekannt).
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${deviceB}/revoke`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  // Hinweis: ein eigener Test „unbekannte device_id → 404" ist bewusst WEGGELASSEN. Ohne
  // Positivkontrolle koennte das 404 auch vom Not-Found-Handler kommen und bewiese nichts.
  // Der 404-Pfad fuer fremde/unbekannte Geraete wird im Zwei-Tenant-Test MIT Positivkontrolle geprueft.

  it('is idempotent: revoking an already-revoked device returns 200 with changed:false', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const device = await seedTablet(migrator, owner.tenantId);
    const app = buildApp();
    try {
      const first = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(first.statusCode).toBe(200);
      expect((first.json() as { changed: boolean }).changed).toBe(true);

      const second = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(second.statusCode).toBe(200);
      expect((second.json() as { changed: boolean }).changed).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the device.revoked event carries the actor from the session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const device = await seedTablet(migrator, owner.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${device}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(200);

      const actors = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ actor: string }>(
          `select actor from order_events where type = 'device.revoked'`,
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
