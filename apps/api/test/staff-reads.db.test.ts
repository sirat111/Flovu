import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { StaffDevicesResponseSchema, StaffPeopleResponseSchema } from '@fluvo/schemas';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// `GET /api/users` und `GET /api/devices`: Lesewege der Inhaber-Verwaltung (ADR 0025, ADR 0026). Nur hinter einer
// owner-Sitzung, Tenant aus der Sitzung. Die Antwort traegt nie PIN, PIN-Hash, Token oder Token-Hash und ist vor dem
// Senden gegen das Lese-Schema geprueft. Zwei-Tenant auf Routenebene. Erfundene Testdaten.

const ROUTES = ['/api/users', '/api/devices'] as const;

describe('GET /api/users and /api/devices — owner reads', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(ROUTES)('%s without a session is 401', async (url) => {
    const app = buildApp();
    try {
      const none = await app.inject({ method: 'GET', url });
      expect(none.statusCode).toBe(401);
      const unknown = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: unknownSessionCookie() },
      });
      expect(unknown.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it.each(ROUTES)('role gate: %s is 403 for annahme, 200 for owner', async (url) => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: annahme.cookie },
      });
      expect(asAnnahme.statusCode).toBe(403);
      const asOwner = await app.inject({ method: 'GET', url, headers: { cookie: owner.cookie } });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('lists the people of the own restaurant without any PIN material', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const pinned = await seedUser(migrator, owner.tenantId, {
      role: 'annahme',
      pinHash: 'scrypt$erfunden-route',
      displayName: 'Jana (erfunden)',
    });
    const off = await seedUser(migrator, owner.tenantId, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Lea (erfunden)',
      active: false,
    });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/users',
        headers: { cookie: owner.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = StaffPeopleResponseSchema.parse(res.json());
      expect(body.people.map((p) => p.id)).toEqual([owner.userId, pinned, off]);
      expect(body.people.find((p) => p.id === pinned)).toEqual({
        id: pinned,
        display_name: 'Jana (erfunden)',
        role: 'annahme',
        active: true,
        has_pin: true,
      });
      expect(body.people.find((p) => p.id === off)?.active).toBe(false);
      expect(res.body).not.toContain('scrypt$');
      expect(res.body).not.toContain('pin_hash');
    } finally {
      await app.close();
    }
  });

  it('lists the devices of the own restaurant, marks the asking device, never a token', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const token = freshToken();
    const other = await seedDevice(migrator, owner.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(token),
      label: 'Tablet Tresen (erfunden)',
    });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/devices',
        headers: { cookie: owner.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = StaffDevicesResponseSchema.parse(res.json());
      expect(body.devices.map((d) => d.id).sort()).toEqual([owner.deviceId, other].sort());
      expect(body.devices.find((d) => d.id === owner.deviceId)?.current).toBe(true);
      expect(body.devices.find((d) => d.id === other)).toMatchObject({
        kind: 'annahme_tablet',
        label: 'Tablet Tresen (erfunden)',
        revoked_at: null,
        current: false,
      });
      expect(res.body).not.toContain(token);
      expect(res.body).not.toContain(sha256Hex(token));
      expect(res.body).not.toContain('token');
    } finally {
      await app.close();
    }
  });

  it('two-tenant: owner A never sees the people or devices of B (B sees its own)', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const personB = await seedUser(migrator, ownerB.tenantId, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Testperson (erfunden)',
    });
    const app = buildApp();
    try {
      const peopleA = StaffPeopleResponseSchema.parse(
        (
          await app.inject({ method: 'GET', url: '/api/users', headers: { cookie: ownerA.cookie } })
        ).json(),
      );
      expect(peopleA.people.map((p) => p.id)).toEqual([ownerA.userId]);
      const devicesA = StaffDevicesResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: '/api/devices',
            headers: { cookie: ownerA.cookie },
          })
        ).json(),
      );
      expect(devicesA.devices.map((d) => d.id)).toEqual([ownerA.deviceId]);

      // Gegenprobe: B sieht B.
      const peopleB = StaffPeopleResponseSchema.parse(
        (
          await app.inject({ method: 'GET', url: '/api/users', headers: { cookie: ownerB.cookie } })
        ).json(),
      );
      expect(peopleB.people.map((p) => p.id)).toEqual([ownerB.userId, personB]);
    } finally {
      await app.close();
    }
  });
});
