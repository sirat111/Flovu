import { describe, expect, it } from 'vitest';

// ADR 0025 Punkt 6, security.md: Sicherheits-Header und enge CORS-Grundlage gehoeren
// in den Fastify-Rumpf AB DER ERSTEN ROUTE. Getestet ueber fastify.inject (ohne Netz, ohne DB) am
// bestehenden /health-Endpunkt — die Header muessen auf JEDER Antwort stehen.
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Ohne DB: die Mini-Abfrage der Erreichbarkeitspruefung `/api/health` wird am Adapter ersetzt.
const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };
import { corsOriginsFromEnv } from '../src/plugins/security-headers.js';

const ALLOWED = 'https://pwa-erfunden.example';

describe('apps/api security headers and CORS', () => {
  // Der POSITIVE CORS-Pfad — eine erlaubte Herkunft (Allowlist ueber `buildApp`)
  // wird exakt gespiegelt, darf Cookies senden und traegt `Vary: Origin`; ihr Preflight endet mit 204.
  it('mirrors an allowed origin with credentials and Vary: Origin', async () => {
    const app = buildApp({ deps: reachableDatabase, corsOrigins: new Set([ALLOWED]) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { origin: ALLOWED },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['vary']).toBe('Origin');
    } finally {
      await app.close();
    }
  });

  it('answers a preflight of an allowed origin with 204 and the allowed methods/headers', async () => {
    const app = buildApp({ corsOrigins: new Set([ALLOWED]) });
    try {
      const res = await app.inject({
        method: 'OPTIONS',
        url: '/api/orders',
        headers: {
          origin: ALLOWED,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type',
        },
      });
      expect(res.statusCode).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(res.headers['access-control-allow-methods']).toContain('POST');
      expect(res.headers['access-control-allow-headers']).toContain('Content-Type');
      // Sicherheits-Header stehen auch auf dem Preflight.
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    } finally {
      await app.close();
    }
  });

  it('does not answer a preflight of a foreign origin with CORS headers', async () => {
    const app = buildApp({ corsOrigins: new Set([ALLOWED]) });
    try {
      const res = await app.inject({
        method: 'OPTIONS',
        url: '/api/orders',
        headers: { origin: 'https://angreifer.example', 'access-control-request-method': 'POST' },
      });
      expect(res.statusCode).not.toBe(204);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('corsOriginsFromEnv trims whitespace and ignores empty entries (trailing comma)', () => {
    const parsed = corsOriginsFromEnv(' https://a-erfunden.example ,https://b-erfunden.example, ');
    expect([...parsed].sort()).toEqual([
      'https://a-erfunden.example',
      'https://b-erfunden.example',
    ]);
    expect(corsOriginsFromEnv(undefined).size).toBe(0);
    expect(corsOriginsFromEnv('').size).toBe(0);
  });

  // Ein einziger Test: die CORS-Guards (kein `*`, keine Spiegelung des fremden Origin) stehen BEWUSST
  // im selben Test wie die Header-Erwartungen — allein waeren sie auch ohne Sicherheits-Header gruen
  // und bewiesen nichts (testing.md). So schlaegt der Test fehl, falls mit den Headern versehentlich
  // ein CORS-Freibrief erteilt wird.
  it('sets strict security headers and never a wildcard CORS allowance (even for a foreign origin)', async () => {
    const app = buildApp({ deps: reachableDatabase });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { origin: 'https://angreifer.example' },
      });

      // Sicherheits-Header auf jeder Antwort (ADR 0025 Punkt 6, security.md).
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['cache-control']).toBe('no-store');

      // Enge CORS-Grundlage: kein Freibrief — weder `*` noch die fremde Herkunft gespiegelt.
      expect(res.headers['access-control-allow-origin']).not.toBe('*');
      expect(res.headers['access-control-allow-origin']).not.toBe('https://angreifer.example');
    } finally {
      await app.close();
    }
  });
});

// ADR 0035 D6: strenge Content-Security-Policy, nur eigene Quellen, ohne 'unsafe-inline'.
// Sie muss EXAKT so und auf JEDER Antwort stehen — Route, 404 und Fehler. Rot heute, weil das
// Sicherheits-Header-Plugin noch keine CSP setzt.
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; " +
  "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

describe('apps/api Content-Security-Policy', () => {
  it('traegt die exakte CSP auf einer Routen-Antwort (GET /api/health)', async () => {
    const app = buildApp({ deps: reachableDatabase });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-security-policy']).toBe(EXPECTED_CSP);
    } finally {
      await app.close();
    }
  });

  it('traegt die exakte CSP auf einer 404-Antwort', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/gibtsnicht' });
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-security-policy']).toBe(EXPECTED_CSP);
    } finally {
      await app.close();
    }
  });

  it('traegt die exakte CSP auf einer Fehler-Antwort (401 ohne Sitzung)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/api/orders', payload: {} });
      expect(res.statusCode).toBe(401);
      expect(res.headers['content-security-policy']).toBe(EXPECTED_CSP);
    } finally {
      await app.close();
    }
  });
});
