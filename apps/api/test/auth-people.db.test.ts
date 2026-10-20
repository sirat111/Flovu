import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedTenant,
  freshToken,
  seedDevice,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// `POST /api/auth/people`, Body `{ device_token }` strict (ADR 0025/0036). VOR der
// Anmeldung: ein registriertes Geraet erfaehrt die aktiven Personen SEINES Restaurants
// (user_id, display_name, role) — nie die eines anderen. Drei Ausgaenge:
//   200 `{ people: [...] }` · 200 `{ people: [] }` · 401 generisch `{ error: 'unauthorized' }`.
// Unbekanntes, widerrufenes und Drucker-Geraet sind nach aussen gleich (401 ohne Details).
// Das Geraete-Token taucht in keiner Antwort auf; ein Fremdfeld / fehlendes Token → 400.

interface PersonRow {
  readonly user_id: string;
  readonly display_name: string;
  readonly role: string;
}

describe('POST /api/auth/people — active people of the device tenant before sign-in', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function deviceToken(
    tenantId: string,
    opts: { readonly kind?: 'annahme_tablet' | 'printer'; readonly revoked?: boolean } = {},
  ): Promise<string> {
    const token = freshToken();
    await seedDevice(migrator, tenantId, {
      kind: opts.kind ?? 'annahme_tablet',
      tokenHash: sha256Hex(token),
      revokedAt: opts.revoked ? new Date('2026-10-12T00:00:00.000Z') : null,
    });
    return token;
  }

  it('returns the active people (user_id, display_name, role) of the device tenant', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id);
    const annahme = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Anna Annahme (erfunden)',
    });

    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as { people: PersonRow[] };
      expect(json.people).toContainEqual({
        user_id: annahme,
        display_name: 'Anna Annahme (erfunden)',
        role: 'annahme',
      });
      // Das Geraete-Token darf in keiner Antwort stehen.
      expect(res.body).not.toContain(token);
    } finally {
      await app.close();
    }
  });

  it('excludes a deactivated person', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id);
    const active = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null, active: false });

    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as { people: PersonRow[] };
      expect(json.people.map((p) => p.user_id)).toEqual([active]);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: a device of A never returns people of B', async () => {
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    const tokenA = await deviceToken(tenantA.id);
    const aUser = await seedUser(migrator, tenantA.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Anna A (erfunden)',
    });
    const bUser = await seedUser(migrator, tenantB.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Bodo B (erfunden)',
    });

    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: tokenA },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as { people: PersonRow[] };
      const ids = json.people.map((p) => p.user_id);
      expect(ids).toContain(aUser);
      expect(ids).not.toContain(bUser);
      expect(res.body).not.toContain('Bodo B (erfunden)');
    } finally {
      await app.close();
    }
  });

  it('returns 200 with an empty list for a registered device without active people', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ people: [] });
    } finally {
      await app.close();
    }
  });

  it('returns a generic 401 for an unknown device token (no details)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: freshToken() },
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).toBe(JSON.stringify({ error: 'unauthorized' }));
    } finally {
      await app.close();
    }
  });

  it('returns 401 for a revoked device (indistinguishable from unknown)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id, { revoked: true });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token },
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain(token);
    } finally {
      await app.close();
    }
  });

  it('returns 401 for a printer device (not a sign-in device)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id, { kind: 'printer' });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects a body with an unknown field as 400 (strict)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const token = await deviceToken(tenant.id);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: token, role: 'owner' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('rejects a body without a device_token as 400', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
