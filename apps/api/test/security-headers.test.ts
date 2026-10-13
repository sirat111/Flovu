import { describe, expect, it } from 'vitest';

// AP-026, Plan B4 (ADR 0025 Punkt 6, security.md): Sicherheits-Header und enge CORS-Grundlage gehoeren
// in den Fastify-Rumpf AB DER ERSTEN ROUTE. Getestet ueber fastify.inject (ohne Netz, ohne DB) am
// bestehenden /health-Endpunkt — die Header muessen auf JEDER Antwort stehen.
//
// ROT AUS DEM RICHTIGEN GRUND: `buildApp` setzt heute keine Sicherheits-Header und keine CORS-Grundlage
// (der security-headers-Plugin-Stub ist noch nicht eingehaengt) → die Erwartungen schlagen fehl.
import { buildApp } from '../src/app.js';
import { corsOriginsFromEnv } from '../src/plugins/security-headers.js';

const ALLOWED = 'https://pwa-erfunden.example';

describe('apps/api security headers and CORS (B4)', () => {
  // Review AP-026 R1 (T7): der POSITIVE CORS-Pfad — eine erlaubte Herkunft (Allowlist ueber `buildApp`)
  // wird exakt gespiegelt, darf Cookies senden und traegt `Vary: Origin`; ihr Preflight endet mit 204.
  it('mirrors an allowed origin with credentials and Vary: Origin', async () => {
    const app = buildApp({ corsOrigins: new Set([ALLOWED]) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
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
        url: '/orders',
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
        url: '/orders',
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

  // Ein einziger Test: die Header-Erwartungen sind HEUTE rot (buildApp setzt sie nicht). Die
  // CORS-Guards (kein `*`, keine Spiegelung des fremden Origin) stehen BEWUSST im selben, roten Test —
  // als alleinstehender Test waeren sie ohne Umsetzung schon gruen (die Header fehlen schlicht) und
  // wuerden nichts beweisen (testing.md). Erst wenn Phase 3 die Sicherheits-Header setzt, wird der Test
  // gruen — und bleibt rot, falls dabei versehentlich ein CORS-Freibrief erteilt wird.
  it('sets strict security headers and never a wildcard CORS allowance (even for a foreign origin)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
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
