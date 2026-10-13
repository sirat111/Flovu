import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// AP-026, Plan B4 · Auth-`preHandler`-Hook (ADR 0025 Punkt 1/6). Ohne/ungueltiges Cookie → 401, die Route
// wird nie erreicht. Mit gueltiger Sitzung setzt der Hook `request.auth = { tenantId, userId, role,
// deviceId }` serverseitig — indirekt geprueft: eine geschuetzte Route (`/orders`) wird dann ERREICHT
// (ein leerer Body scheitert an der Zod-Validierung mit 400, NICHT mehr an der Sitzung mit 401).
//
// ROT AUS DEM RICHTIGEN GRUND: `/orders` und der Hook sind in Phase 2 nicht registriert (→ 404 statt
// 401/400); die Auth-Tabellen fehlen (Migration erst Phase 3).

describe('auth preHandler hook — session is required and set server-side', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('rejects a protected route without a cookie as 401', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/orders', payload: {} });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects an unknown session cookie as 401', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: unknownSessionCookie() },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects an expired session (24-h cap exceeded) as 401', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', expired: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects an already ended session as 401', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', ended: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Review AP-026 R1 (T4): Die Sitzungszeile ist intakt, aber das Geraet ist widerrufen bzw. die Person
  // deaktiviert — `resolveSession` liest beides unter dem Tenant nach und lehnt sofort ab.
  it('rejects a valid cookie whose device has been revoked as 401', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', deviceRevoked: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects a valid cookie whose person is deactivated (active=false) as 401', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', userInactive: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('accepts a valid session and reaches the route (empty body → 400, not 401)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      // Die Sitzung ist akzeptiert (Hook hat request.auth gesetzt) → die Route validiert den Body selbst.
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
