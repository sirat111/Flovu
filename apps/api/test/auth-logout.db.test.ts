import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// AP-026, Plan B4 · `POST /auth/logout` (ADR 0025 Punkt 5). Beendet die aktive Sitzung: 204, Cookie
// geloescht, Sitzung danach UNGUELTIG (die naechste geschuetzte Anfrage mit demselben Cookie → 401).
//
// ROT AUS DEM RICHTIGEN GRUND: Routen `/auth/logout` und `/orders` noch nicht registriert; `signOut` ist
// ein Stub und die Auth-Tabellen fehlen (Migration erst Phase 3).

function setCookieString(value: string | string[] | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join('\n') : value;
}

describe('POST /auth/logout — ends the session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('logs out (204), clears the cookie and invalidates the session', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const out = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(out.statusCode).toBe(204);

      // Cookie wird geloescht (abgelaufen / Max-Age=0).
      const cleared = setCookieString(out.headers['set-cookie']);
      expect(cleared).toContain('fluvo_session=');
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);

      // Die Sitzung ist danach ungueltig: eine geschuetzte Anfrage mit demselben Cookie → 401.
      const after = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(after.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Review AP-026 R1 (T8): Ohne Cookie → 401, das Cookie wird TROTZDEM geloescht (der Browser bleibt
  // sauber); ein zweites Logout mit demselben, inzwischen beendeten Cookie → 401 (nicht nochmal 204).
  it('logout without a cookie: 401 and the cookie is cleared anyway', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/auth/logout' });
      expect(res.statusCode).toBe(401);
      const cleared = setCookieString(res.headers['set-cookie']);
      expect(cleared).toContain('fluvo_session=');
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);
    } finally {
      await app.close();
    }
  });

  it('a second logout with the same (already ended) cookie is 401', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(first.statusCode).toBe(204);
      const second = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(second.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
