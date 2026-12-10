import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ADR 0035 D2: Der Server liefert die gebaute App same-origin aus. `buildApp({ staticDir })`
// bedient GET/HEAD ausserhalb `/api`; Navigationsanfragen ohne Treffer bekommen den SPA-Rueckfall auf
// index.html. `/api/*` ist NIE ein App-Dokument (dort gilt der 404-JSON-Handler), die App ist nie eine
// API-Antwort. Sicherheits-Header stehen auf JEDER Antwort.
//
// Ueber fastify.inject gegen das Fixture (test/__fixtures__/web-dist). Rot heute, weil `BuildAppOptions`
// `staticDir` noch nicht kennt und die App unter `/` daher nichts ausliefert (404).
import { buildApp } from '../src/app.js';

const staticDir = fileURLToPath(new URL('./__fixtures__/web-dist', import.meta.url));
const indexHtml = readFileSync(
  fileURLToPath(new URL('./__fixtures__/web-dist/index.html', import.meta.url)),
  'utf8',
);

// Dieselben Faelle laufen zweimal: ohne und mit eingeschaltetem Betreiber-Bereich (ADR 0071 Punkt 1). Die Anfragen
// gehen an den Standard-Namen von inject, also an den Restaurant-Namen; dort darf sich mit dem Bereich nichts aendern.
const operatorDir = fileURLToPath(new URL('./__fixtures__/operator-dist', import.meta.url));
const AREAS = [
  ['operator area off', {}],
  [
    'operator area on',
    {
      operator: {
        host: 'betrieb.flovu.test',
        port: 443,
        totpKey: Buffer.alloc(32, 0x5a),
        staticDir: operatorDir,
      },
    },
  ],
] as const;

describe.each(AREAS)('apps/api static app serving (%s)', (_area, area) => {
  it('GET / -> 200 text/html mit dem Inhalt der index.html', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toContain('fluvo Test-Fixture');
      expect(res.body).toBe(indexHtml);
    } finally {
      await app.close();
    }
  });

  it('GET /assets/app.js -> 200 JavaScript', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/assets/app.js' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/javascript/);
      expect(res.body).toContain('fluvoTestFixture');
    } finally {
      await app.close();
    }
  });

  it('unbekannter GET tief im Pfad -> SPA-Rueckfall auf index.html', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/irgendwas/tief/drin' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toBe(indexHtml);
    } finally {
      await app.close();
    }
  });

  it('GET /api/gibtsnicht -> 404 JSON, NIE die index.html', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/gibtsnicht' });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      expect(res.body).not.toContain('fluvo Test-Fixture');
    } finally {
      await app.close();
    }
  });

  it('POST /gibtsnicht -> 404 JSON (kein SPA-Rueckfall ausserhalb GET/HEAD)', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'POST', url: '/gibtsnicht', payload: {} });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('Auslieferungs-Antworten tragen weiterhin die Sicherheits-Header', async () => {
    const app = buildApp({ staticDir, ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/' });
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['content-security-policy']).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it('ohne staticDir bleibt GET / ein 404-JSON wie bisher', async () => {
    const app = buildApp({ ...area });
    try {
      const res = await app.inject({ method: 'GET', url: '/' });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });
});
