import { describe, expect, it } from 'vitest';

// ADR 0035 D1: Alle API-Routen liegen unter dem Praefix `/api`. Das trennt den API-Verkehr
// von der statischen App-Auslieferung (D2) und spiegelt die SW-Denylist `/^\/api\//` (ADR 0034).
// `GET /api/health` ist die Betriebssonde; `GET /health` (ohne Praefix) gibt es nicht mehr -> 404 JSON.
// `POST /api/orders` ohne Sitzung -> 401 (die Auth-Grenze gilt unveraendert, nur unter dem Praefix).
//
// Ueber fastify.inject, ohne Netz, ohne DB. Rot heute, weil die Routen noch OHNE `/api` registriert sind.
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Ohne DB: die Mini-Abfrage der Erreichbarkeitspruefung `/api/health` wird am Adapter ersetzt.
const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

describe('apps/api route prefix /api', () => {
  it('GET /api/health -> 200 { ok: true }', async () => {
    const app = buildApp({ deps: reachableDatabase });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('GET /health (ohne Praefix) -> 404 JSON { error: not_found }', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('POST /api/orders ohne Sitzung -> 401', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/api/orders', payload: {} });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
