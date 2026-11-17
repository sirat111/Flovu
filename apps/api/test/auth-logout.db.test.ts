import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// `POST /auth/logout` (ADR 0025 Punkt 5). Beendet die aktive Sitzung: 204, Cookie
// geloescht, Sitzung danach UNGUELTIG (die naechste geschuetzte Anfrage mit demselben Cookie → 401).
// Reihenfolge: erst serverseitig beenden (`signOut`), dann das Cookie loeschen. Bei ok:true wie ok:false
// ist das Cookie danach geloescht (richtiges Aufraeumen eines ungueltigen Cookies); nur ein WURF in
// `signOut` liesse das Cookie stehen (nicht ohne tiefes DB-Mocking testbar).

function setCookieString(value: string | string[] | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join('\n') : value;
}

describe('POST /auth/logout — ends the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('logs out (204), clears the cookie and invalidates the session', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const out = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(out.statusCode).toBe(204);

      // Cookie wird geloescht (abgelaufen / Max-Age=0) — genau das Sitzungs-Cookie, mit den Attributen, die
      // der Browser für ein __Host-Cookie verlangt, sonst bliebe es stehen.
      const cleared = setCookieString(out.headers['set-cookie']);
      expect(cleared.startsWith('__Host-fluvo_session=')).toBe(true);
      expect(cleared.split('\n')).toHaveLength(1);
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);
      expect(cleared).toContain('Secure');
      expect(cleared).toContain('Path=/');
      expect(cleared.toLowerCase()).not.toContain('domain=');

      // Die Sitzung ist danach ungueltig: eine geschuetzte Anfrage mit demselben Cookie → 401.
      const after = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(after.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Ohne Cookie → 401, das Cookie wird TROTZDEM geloescht (der Browser bleibt
  // sauber); ein zweites Logout mit demselben, inzwischen beendeten Cookie → 401 (nicht nochmal 204).
  it('logout without a cookie: 401 and the cookie is cleared anyway', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
      expect(res.statusCode).toBe(401);
      const cleared = setCookieString(res.headers['set-cookie']);
      expect(cleared).toContain('__Host-fluvo_session=');
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);
    } finally {
      await app.close();
    }
  });

  // signOut scheitert (unbekannte bzw. bereits beendete Sitzung → 401): serverseitig lebt keine Sitzung
  // mehr, also wird das ungueltige Cookie trotzdem geloescht — richtiges Aufraeumen.
  it('logout with an unknown session cookie: 401 and the cookie is cleared', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: unknownSessionCookie() },
      });
      expect(res.statusCode).toBe(401);
      const cleared = setCookieString(res.headers['set-cookie']);
      expect(cleared).toContain('__Host-fluvo_session=');
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=/);
    } finally {
      await app.close();
    }
  });

  it('logout with an already ended session cookie: 401 and the cookie is cleared', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', ended: true });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(401);
      const cleared = setCookieString(res.headers['set-cookie']);
      expect(cleared).toContain('__Host-fluvo_session=');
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
        url: '/api/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(first.statusCode).toBe(204);
      const second = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: session.cookie },
      });
      expect(second.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
