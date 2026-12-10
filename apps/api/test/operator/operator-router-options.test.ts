import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

// Die Bereichs-Bedingung der Datei-Routen (ADR 0071 Punkt 1) steht in den Router-Einstellungen von Fastify. Die alte
// Schreibweise auf oberster Ebene meldet Fastify als veraltet (FSTDEP022) und entfernt sie mit Fastify 6; ein Start
// mit eingeschaltetem Bereich soll keine solche Warnung ausloesen.

const TOTP_KEY = Buffer.alloc(32, 0x5a);
const seen: string[] = [];
const listener = (warning: Error & { code?: string }): void => {
  seen.push(warning.code ?? warning.name);
};

afterEach(() => {
  process.off('warning', listener);
  seen.length = 0;
});

describe('router options of the operator area', () => {
  it('starts with the operator area on without a deprecation warning of the router options', async () => {
    process.on('warning', listener);
    const app = buildApp({
      operator: { host: 'betrieb.flovu.test', port: 443, totpKey: TOTP_KEY },
    });
    try {
      await app.ready();
      const res = await app.inject({
        method: 'GET',
        url: '/api/operator/session',
        headers: { host: 'betrieb.flovu.test' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
    // Warnungen kommen ueber `process.nextTick`; einmal abwarten, bevor gezaehlt wird.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(seen).not.toContain('FSTDEP022');
  });
});
