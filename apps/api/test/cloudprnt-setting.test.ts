import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// Ein Star-Drucker fragt beim Start `/cloudprnt-setting.json` an der Wurzel ab (Einstellungen vom Server). fluvo
// liefert keine; der Drucker bekommt 404 — auch wenn der Server die Staff-App ausliefert und jeder andere unbekannte
// GET den SPA-Rueckfall auf index.html bekaeme (ADR 0035 D2). Sonst laese der Drucker HTML als Einstellungen.

const staticDir = fileURLToPath(new URL('./__fixtures__/web-dist', import.meta.url));

describe('cloudprnt-setting.json', () => {
  it.each([
    ['with the staff app served', { staticDir }],
    ['without the staff app', {}],
  ])('GET /cloudprnt-setting.json answers 404 JSON %s', async (_label, options) => {
    const app = buildApp(options);
    try {
      const res = await app.inject({ method: 'GET', url: '/cloudprnt-setting.json' });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      expect(res.body).not.toContain('fluvo Test-Fixture');
    } finally {
      await app.close();
    }
  });

  it('the SPA fallback still answers other unknown paths', async () => {
    const app = buildApp({ staticDir });
    try {
      const res = await app.inject({ method: 'GET', url: '/irgendwas.json' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('fluvo Test-Fixture');
    } finally {
      await app.close();
    }
  });
});
