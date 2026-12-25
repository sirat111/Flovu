import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { CONTENT_SECURITY_POLICY } from '../../src/plugins/security-headers.js';

// Auslieferung je Rechnername (ADR 0071 Punkt 1, Tabelle „Anfrage an“): Dasselbe Programm liefert unter dem
// Betreiber-Namen (rohe `Host`-Kopfzeile) nur die gebaute Betreiber-App und `/api/operator/*` aus, unter jedem anderen
// Namen nur die Restaurant-App wie bisher. Der Rückfall auf die App-Hülle hängt am Namen: Der Betreiber-Name bekommt
// nie die Restaurant-App, der Restaurant-Name nie die Betreiber-App. Unter dem Betreiber-Namen gibt es keinen Service
// Worker und kein Manifest, dazu eigene Sicherheits-Kopfzeilen und nie CORS.
//
// Über fastify.inject ohne Netz und ohne Datenbank: Kein Weg hier erreicht eine Abfrage. Namen unter `.test` sind
// erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const UNKNOWN_HOST = 'fremd.flovu.test';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const ALLOWED_ORIGIN = 'https://pwa-erfunden.example';

const restaurantDir = fileURLToPath(new URL('../__fixtures__/web-dist', import.meta.url));
const operatorDir = fileURLToPath(new URL('../__fixtures__/operator-dist', import.meta.url));
const restaurantIndex = readFileSync(`${restaurantDir}/index.html`, 'utf8');
const operatorIndex = readFileSync(`${operatorDir}/index.html`, 'utf8');

const RESTAURANT_MARKER = 'fluvo Test-Fixture';
const OPERATOR_MARKER = 'flovu Betreiber Test-Fixture';
const RESTAURANT_ASSET_MARKER = 'fluvoTestFixture';
const OPERATOR_ASSET_MARKER = 'flovuOperatorTestFixture';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Eine App je Test, auch wenn ein Test mehrere Anfragen schickt.
function operatorApp(): FastifyInstance {
  app ??= buildApp({
    staticDir: restaurantDir,
    corsOrigins: new Set([ALLOWED_ORIGIN]),
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, staticDir: operatorDir },
  });
  return app;
}

async function get(host: string, url: string): Promise<LightMyRequestResponse> {
  return operatorApp().inject({ method: 'GET', url, headers: { host } });
}

function expectNotFound(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(404);
  expect(res.json()).toEqual({ error: 'not_found' });
  expect(res.body).not.toContain(RESTAURANT_MARKER);
  expect(res.body).not.toContain(OPERATOR_MARKER);
}

describe('operator host name serves only the operator app', () => {
  it('answers / with the index.html of the operator app', async () => {
    const res = await get(OPERATOR_HOST, '/');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.body).toBe(operatorIndex);
  });

  it('answers a deep path without file extension with the index.html of the operator app', async () => {
    const res = await get(OPERATOR_HOST, '/kunden/liste');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.body).toBe(operatorIndex);
  });

  it('serves the operator app also when the Host header carries a port', async () => {
    const res = await get(`${OPERATOR_HOST}:443`, '/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(operatorIndex);
  });

  it('serves an asset file of the operator app', async () => {
    const res = await get(OPERATOR_HOST, '/assets/operator.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.body).toContain(OPERATOR_ASSET_MARKER);
  });

  it.each([
    ['the service worker', '/sw.js'],
    ['the web manifest', '/manifest.webmanifest'],
    ['the printer settings', '/cloudprnt-setting.json'],
    ['an asset of the restaurant app', '/assets/app.js'],
    ['an unknown asset', '/assets/gibtsnicht.js'],
    ['the health check', '/api/health'],
    ['a restaurant API route', '/api/orders'],
    ['an unknown operator API route', '/api/operator/gibtsnicht'],
    ['an unknown API route', '/api/gibtsnicht'],
  ])('answers 404 for %s', async (_label, url) => {
    expectNotFound(await get(OPERATOR_HOST, url));
  });

  it.each([
    ['a restaurant sign-in', '/api/auth/login'],
    ['a page path', '/kunden/liste'],
  ])('answers a POST to %s with 404', async (_label, url) => {
    const res = await operatorApp().inject({
      method: 'POST',
      url,
      headers: { host: OPERATOR_HOST, 'content-type': 'application/json' },
      payload: {},
    });
    expectNotFound(res);
  });
});

describe('restaurant host name never serves the operator app', () => {
  it.each([
    ['the restaurant host name', RESTAURANT_HOST],
    ['an unknown host name', UNKNOWN_HOST],
  ])('answers / under %s with the index.html of the restaurant app', async (_label, host) => {
    const res = await get(host, '/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(restaurantIndex);
    expect(res.body).not.toContain(OPERATOR_MARKER);
  });

  it.each([
    ['the restaurant host name', RESTAURANT_HOST],
    ['an unknown host name', UNKNOWN_HOST],
  ])('answers a deep page path under %s with the restaurant app', async (_label, host) => {
    const res = await get(host, '/kunden/liste');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(restaurantIndex);
  });

  it.each([
    ['the restaurant host name', RESTAURANT_HOST],
    ['an unknown host name', UNKNOWN_HOST],
  ])('answers 404 for an asset of the operator app under %s', async (_label, host) => {
    const res = await get(host, '/assets/operator.js');
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(OPERATOR_ASSET_MARKER);
    expect(res.body).not.toContain(OPERATOR_MARKER);
  });

  // Zeichen, die in einem Routen-Muster etwas bedeuten, sind in einer Adresse nur Zeichen.
  it.each(['/:a(', '/*x', '/kunden/:id(', '/%3Aa('])(
    'answers %s like any unknown page path',
    async (url) => {
      const res = await get(RESTAURANT_HOST, url);
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(restaurantIndex);
    },
  );

  it('still serves the files of the restaurant app under the restaurant host name', async () => {
    const asset = await get(RESTAURANT_HOST, '/assets/app.js');
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toContain(RESTAURANT_ASSET_MARKER);
    const worker = await get(RESTAURANT_HOST, '/sw.js');
    expect(worker.statusCode).toBe(200);
    expect(worker.body).toContain('fluvoTestFixtureWorker');
    const manifest = await get(RESTAURANT_HOST, '/manifest.webmanifest');
    expect(manifest.statusCode).toBe(200);
    expect(manifest.body).toContain('fluvoTestFixtureManifest');
  });
});

describe('security headers under the operator host name', () => {
  const OPERATOR_RESPONSES = [
    ['the app shell', 'GET', '/'],
    ['the SPA fallback', 'GET', '/kunden/liste'],
    ['an asset', 'GET', '/assets/operator.js'],
    ['a 404', 'GET', '/sw.js'],
    ['an operator API answer', 'GET', '/api/operator/session'],
    ['a preflight', 'OPTIONS', '/api/operator/session'],
  ] as const;

  it.each(OPERATOR_RESPONSES)('puts the operator headers on %s', async (_label, method, url) => {
    const res = await operatorApp().inject({
      method,
      url,
      headers: {
        host: OPERATOR_HOST,
        origin: ALLOWED_ORIGIN,
        'access-control-request-method': 'POST',
      },
    });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("worker-src 'none'");
    expect(csp).toContain("manifest-src 'none'");
    expect(csp).not.toContain("worker-src 'self'");
    expect(csp).not.toContain("manifest-src 'self'");
    const corsHeaders = Object.keys(res.headers).filter((name) =>
      name.toLowerCase().startsWith('access-control-'),
    );
    expect(corsHeaders).toEqual([]);
  });

  it('keeps the restaurant headers and CORS under the restaurant host name', async () => {
    const res = await operatorApp().inject({
      method: 'GET',
      url: '/',
      headers: { host: RESTAURANT_HOST, origin: ALLOWED_ORIGIN },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['cross-origin-opener-policy']).toBeUndefined();
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });
});
