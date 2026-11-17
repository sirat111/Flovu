import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  type SeededTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedSession,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `GET /api/session` — „wer ist angemeldet" fuer die laufende Sitzung
// (ADR 0025/0036). Antwort: Person (user_id, display_name, role), `signed_in_at` (= created_at der
// Sitzung), Restaurantname, Zeitzone, Geschaeftstag (YYYY-MM-DD) und Serverzeit (ISO-UTC). Alle
// Zeitwerte sind ueber die hereingereichte Uhr deterministisch. Ohne gueltige Sitzung ein einheitliches
// 401 ohne Details. Zwei-Tenant: A sieht nie B.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin → Geschaeftstag 2026-10-06
const BUSINESS_DAY = '2026-10-06';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SessionInfo {
  readonly tenant_id: string;
  readonly user: { readonly user_id: string; readonly display_name: string; readonly role: string };
  readonly signed_in_at: string;
  readonly restaurant: { readonly name: string };
  readonly timezone: string;
  readonly business_day: string;
  readonly server_time: string;
}

function fixedDeps(now: Date): ApiDeps {
  return {
    now: () => now,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

describe('GET /api/session — who is signed in on the current session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Legt Geraet + Person + aktive Sitzung mit festem `created_at = now` an und liefert den Cookie.
  async function seedActiveSession(opts: {
    readonly tenant?: SeededTenant;
    readonly displayName: string;
    readonly role: 'owner' | 'annahme';
    readonly now: Date;
  }): Promise<{ readonly tenant: SeededTenant; readonly userId: string; readonly cookie: string }> {
    const tenant = opts.tenant ?? (await seedTenant(migrator));
    const deviceTokenValue = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceTokenValue),
    });
    const userId = await seedUser(migrator, tenant.id, {
      role: opts.role,
      pinHash: null,
      displayName: opts.displayName,
    });
    const sessionToken = freshToken();
    await seedSession(migrator, tenant.id, {
      userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: opts.now,
      expiresAt: new Date(opts.now.getTime() + DAY_MS),
    });
    return { tenant, userId, cookie: `__Host-fluvo_session=${sessionToken}` };
  }

  it('returns person, signed_in_at, restaurant, timezone, business day and server time', async () => {
    const tenant = await seedTenant(migrator, {
      name: 'Test-Pizzeria Adria (erfunden)',
      timezone: 'Europe/Berlin',
    });
    const session = await seedActiveSession({
      tenant,
      displayName: 'Anna Annahme (erfunden)',
      role: 'annahme',
      now: FIXED_NOW,
    });
    const app = buildApp({ deps: fixedDeps(FIXED_NOW) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as SessionInfo;
      expect(json.user).toEqual({
        user_id: session.userId,
        display_name: 'Anna Annahme (erfunden)',
        role: 'annahme',
      });
      expect(json.signed_in_at).toBe(FIXED_NOW.toISOString());
      // Der Tenant der Sitzung: daran prüft die App, ob ein Stand für den Ausfall zu ihr gehört.
      expect(json.tenant_id).toBe(tenant.id);
      expect(json.restaurant.name).toBe('Test-Pizzeria Adria (erfunden)');
      expect(json.timezone).toBe('Europe/Berlin');
      expect(json.business_day).toBe(BUSINESS_DAY);
      expect(json.server_time).toBe(FIXED_NOW.toISOString());
    } finally {
      await app.close();
    }
  });

  it('two-tenant: A session never contains B data', async () => {
    const a = await seedActiveSession({
      tenant: await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' }),
      displayName: 'Anna A (erfunden)',
      role: 'annahme',
      now: FIXED_NOW,
    });
    await seedActiveSession({
      tenant: await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' }),
      displayName: 'Bodo B (erfunden)',
      role: 'annahme',
      now: FIXED_NOW,
    });
    const app = buildApp({ deps: fixedDeps(FIXED_NOW) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: a.cookie },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as SessionInfo;
      expect(json.user.user_id).toBe(a.userId);
      expect(json.user.display_name).toBe('Anna A (erfunden)');
      expect(json.restaurant.name).toBe('Test-Pizzeria A (erfunden)');
      expect(res.body).not.toContain('Bodo B (erfunden)');
      expect(res.body).not.toContain('Test-Pizzeria B (erfunden)');
    } finally {
      await app.close();
    }
  });

  it('returns a generic 401 without a cookie', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/session' });
      expect(res.statusCode).toBe(401);
      expect(res.body).toBe(JSON.stringify({ error: 'unauthorized' }));
    } finally {
      await app.close();
    }
  });

  it('returns 401 for an expired session (24-h cap exceeded)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', expired: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns 401 after logout (ended session)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', ended: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns 401 for a revoked device', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', deviceRevoked: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns 401 for a deactivated person', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', userInactive: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
