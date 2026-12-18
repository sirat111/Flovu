import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';

// Kopfzeilen des Betreiber-Namens, wenn der Zugriff auf den Betrieb eines Restaurants an ist (ADR 0075 Punkt 1): Die
// Betreiber-App schickt das Einmal-Ticket als Formular an den Restaurant-Namen. Dafür braucht `form-action` genau diese
// eine fremde Herkunft, und das Formular muss seine eigene Herkunft nennen: Mit `no-referrer` schickte der Browser
// `Origin: null`, und der Einlöse-Weg wiese es ab. `strict-origin` gibt nur die Herkunft preis, nie Pfad oder Kennung.
// Ohne Datenbank: nur Antworten, die davor entstehen. Namen unter `.test` sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const RESTAURANT_ORIGIN = `https://${RESTAURANT_HOST}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const restaurantDir = fileURLToPath(new URL('../__fixtures__/web-dist', import.meta.url));
const operatorDir = fileURLToPath(new URL('../__fixtures__/operator-dist', import.meta.url));

// Wörtlich statt aus dem Programm übernommen: Jede andere Änderung der Richtlinie soll hier auffallen.
const policy = (installable: "'self'" | "'none'", formAction: string): string =>
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  `font-src 'self'; connect-src 'self'; manifest-src ${installable}; worker-src ${installable}; ` +
  `object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action ${formAction}`;

let open: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of open) await app.close();
  open = [];
});

// `null`: der Schalter ist aus.
function appWith(restaurantOrigin: string | null): FastifyInstance {
  const app = buildApp({
    staticDir: restaurantDir,
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      staticDir: operatorDir,
      ...(restaurantOrigin === null
        ? {}
        : {
            customerAccess: {
              restaurantOrigin,
              store: createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) }),
              audit: async () => undefined,
            },
          }),
    },
  });
  open.push(app);
  return app;
}

const get = (app: FastifyInstance, host: string, url: string): Promise<LightMyRequestResponse> =>
  app.inject({ method: 'GET', url, headers: { host } });

function securityHeadersOf(res: LightMyRequestResponse): Record<string, unknown> {
  return {
    policy: res.headers['content-security-policy'],
    referrer: res.headers['referrer-policy'],
    opener: res.headers['cross-origin-opener-policy'],
    resource: res.headers['cross-origin-resource-policy'],
    robots: res.headers['x-robots-tag'],
    sniff: res.headers['x-content-type-options'],
    frame: res.headers['x-frame-options'],
    cache: res.headers['cache-control'],
  };
}

const COMMON = { sniff: 'nosniff', frame: 'DENY', cache: 'no-store' };
const OPERATOR_SWITCHED_OFF = {
  ...COMMON,
  policy: policy("'none'", "'self'"),
  referrer: 'no-referrer',
  opener: 'same-origin',
  resource: 'same-origin',
  robots: 'noindex',
};
const RESTAURANT = {
  ...COMMON,
  policy: policy("'self'", "'self'"),
  referrer: 'no-referrer',
  opener: undefined,
  resource: undefined,
  robots: undefined,
};

describe('headers under the operator host name', () => {
  it.each([
    ['the app shell', '/'],
    ['the page of a customer', '/kunden/7e57e57e-0000-4000-8000-0000000000a1'],
    ['an operator API answer', '/api/operator/session'],
    ['a 404', '/sw.js'],
  ])(
    'allow a form to exactly the restaurant origin on %s, only while the access is on',
    async (_label, url) => {
      for (const origin of [RESTAURANT_ORIGIN, 'http://127.0.0.1:3000']) {
        const on = await get(appWith(origin), OPERATOR_HOST, url);
        expect(securityHeadersOf(on)).toEqual({
          ...OPERATOR_SWITCHED_OFF,
          policy: policy("'none'", `'self' ${origin}`),
          referrer: 'strict-origin',
        });
      }
      const off = await get(appWith(null), OPERATOR_HOST, url);
      expect(securityHeadersOf(off)).toEqual(OPERATOR_SWITCHED_OFF);
    },
  );
});

describe('headers under the restaurant host name', () => {
  it('stay as they are while the operator host name changes its own', async () => {
    const app = appWith(RESTAURANT_ORIGIN);
    expect((await get(app, OPERATOR_HOST, '/')).headers['referrer-policy']).toBe('strict-origin');
    for (const url of ['/', '/api/session', '/api/operator/session', '/assets/gibt-es-nicht.js']) {
      expect(securityHeadersOf(await get(app, RESTAURANT_HOST, url))).toEqual(RESTAURANT);
    }
  });
});
