import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Ohne DB: die Mini-Abfrage der Erreichbarkeitspruefung `/api/health` wird am Adapter ersetzt.
const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

// Herkunftsprüfung für zustandsändernde POSTs (ADR 0037 D4), Tiefenstaffelung über SameSite=Strict.
// 403 NUR bei positivem Fremdherkunfts-Signal: `Origin` ≠ eigene Herkunft (Host-Abgleich oder
// FLOVU_CORS_ORIGINS), oder `Sec-Fetch-Site: cross-site`. Fehlt das Signal ganz, wird NICHT abgelehnt
// (Betreiber-Bootstrap/Seed senden keinen Origin). GET/HEAD/OPTIONS sind ausgenommen. Ohne Netz/DB:
// der 403 greift vor der Verarbeitung; ohne Fremdsignal bleibt es beim 401 der Sitzungsprüfung.

const OWN_HOST = 'tablet.erfunden';
const OWN_ORIGIN = `https://${OWN_HOST}`;
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';

describe('apps/api origin check on state-changing POSTs', () => {
  it('rejects a POST with a foreign Origin as 403', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN },
        payload: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('rejects a POST with Sec-Fetch-Site: cross-site as 403', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: OWN_HOST, 'sec-fetch-site': 'cross-site' },
        payload: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('lets a same-origin POST through (Origin matches Host) — no 403', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: OWN_HOST, origin: OWN_ORIGIN },
        payload: {},
      });
      // Durchgelassen: scheitert erst an der Sitzung (401), nicht an der Herkunft.
      expect(res.statusCode).not.toBe(403);
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('lets a POST without Origin and without Sec-Fetch-Site through (bootstrap/seed) — no 403', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: OWN_HOST },
        payload: {},
      });
      expect(res.statusCode).not.toBe(403);
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('lets a configured FLOVU_CORS_ORIGINS origin through — no 403', async () => {
    const app = buildApp({ corsOrigins: new Set(['https://pwa-erfunden.example']) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: OWN_HOST, origin: 'https://pwa-erfunden.example' },
        payload: {},
      });
      expect(res.statusCode).not.toBe(403);
    } finally {
      await app.close();
    }
  });

  it('does not apply to GET (a foreign Origin on a GET is unaffected)', async () => {
    const app = buildApp({ deps: reachableDatabase });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('does not reject an OPTIONS preflight with 403', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'OPTIONS',
        url: '/api/orders',
        headers: {
          host: OWN_HOST,
          origin: FOREIGN_ORIGIN,
          'access-control-request-method': 'POST',
        },
      });
      expect(res.statusCode).not.toBe(403);
    } finally {
      await app.close();
    }
  });
});

// Test- und Produktions-Adresse unter derselben Domain sind für den Browser dieselbe Site: SameSite=Strict
// und `Sec-Fetch-Site: same-site` trennen sie nicht. Die Herkunft muss zum Host passen, sonst 403 — auch
// zwischen Nachbar-Adressen. Namen unter `.test` sind erfunden.
describe('origin check between neighbour hosts of the same domain', () => {
  const TEST_HOST = 'test.flovu.test';
  const NEIGHBOUR_ORIGIN = 'https://app.flovu.test';

  it.each([
    { label: 'without Sec-Fetch-Site', extra: {} },
    { label: 'with Sec-Fetch-Site: same-site', extra: { 'sec-fetch-site': 'same-site' } },
  ])('rejects a POST from the neighbour origin $label as 403', async ({ extra }) => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: TEST_HOST, origin: NEIGHBOUR_ORIGIN, ...extra },
        payload: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('rejects the neighbour origin behind the proxy as 403, too', async () => {
    const app = buildApp({ trustedProxy: '10.154.0.2', publicHost: TEST_HOST });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        remoteAddress: '10.154.0.2',
        headers: {
          host: TEST_HOST,
          origin: NEIGHBOUR_ORIGIN,
          'sec-fetch-site': 'same-site',
          'x-forwarded-for': '198.51.100.7',
        },
        payload: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('lets the own origin through behind the proxy — no 403', async () => {
    const app = buildApp({ trustedProxy: '10.154.0.2', publicHost: TEST_HOST });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        remoteAddress: '10.154.0.2',
        headers: {
          host: TEST_HOST,
          origin: `https://${TEST_HOST}`,
          'sec-fetch-site': 'same-origin',
          'x-forwarded-for': '198.51.100.7',
        },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
