import { randomBytes } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import { fastify, type FastifyInstance, type HTTPMethods, type RouteOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { operatorSessionOf } from '../../src/operator/session-guard.js';
import { operatorRoutes, type OperatorArea } from '../../src/operator/routes.js';
import { DEFAULT_OPERATOR_SIGN_IN_LIMITS } from '../../src/operator/sign-in-limits.js';

// Jeder Weg des Betreiber-Bereichs ausser Anmelden und Abmelden verlangt eine Sitzung (ADR 0071 Punkt 2), ohne dass
// ein Weg selbst daran denken muss: Die Pruefung haengt am geschuetzten Teil der Wege, und jeder Bereich haengt sich
// dort ein. Vor ihr gelten Rechnername und Herkunft. Ohne Cookie erreicht keine Anfrage hier die Datenbank. Namen und
// Kennungen sind erfunden.

const TOTP_KEY = Buffer.alloc(32, 0x5a);
const NOW = new Date('2026-12-10T10:00:00.000Z');
const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const PREFIX = '/api/operator';

// Methoden, die der Test schicken kann. Ein Weg mit einer anderen Methode faellt unten als „not injectable“ auf.
const INJECTABLE = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

// Die beiden Wege, die ohne Sitzung erreichbar sein muessen.
const OPEN_ROUTES = ['POST /api/operator/session', 'POST /api/operator/session/end'];

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function requestHeaders(): Record<string, string> {
  return {
    host: OPERATOR_HOST,
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
  };
}

interface RegisteredRoute {
  readonly method: HTTPMethods;
  readonly url: string;
}

function methodsOf(route: RouteOptions): HTTPMethods[] {
  return Array.isArray(route.method) ? [...route.method] : [route.method];
}

const label = (route: RegisteredRoute): string => `${route.method} ${route.url}`;

describe('operator routes of the whole app', () => {
  it('answer 401 without a session on every registered route except sign-in and sign-out', async () => {
    // Mit den Rechnungsdaten, die erst ihr Schalter anbietet.
    const built = buildApp({
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, billingDetails: true },
    });
    app = built;
    const routes: RegisteredRoute[] = [];
    // Vor `ready` angehaengt: Die Betreiber-Wege entstehen erst beim Laden ihres Plugins.
    built.addHook('onRoute', (route) => {
      if (!route.url.startsWith(PREFIX)) return;
      for (const method of methodsOf(route)) routes.push({ method, url: route.url });
    });
    await built.ready();

    expect(routes.map(label)).toEqual(
      expect.arrayContaining([
        ...OPEN_ROUTES,
        'GET /api/operator/session',
        'GET /api/operator/customers/:tenantId/billing-details',
        'PUT /api/operator/customers/:tenantId/billing-details',
      ]),
    );
    const guarded = routes.filter((route) => !OPEN_ROUTES.includes(label(route)));
    expect(guarded.length).toBeGreaterThan(0);
    // Ohne Cookie und mit einem zufälligen Cookie, das keine Sitzung ist.
    const cookies: readonly (string | undefined)[] = [
      undefined,
      `__Host-flovu_operator=${randomBytes(32).toString('base64url')}`,
    ];
    const answers: string[] = [];
    const expected: string[] = [];
    for (const cookie of cookies) {
      const variant = cookie === undefined ? 'no cookie' : 'unknown cookie';
      for (const route of guarded) {
        expected.push(`${label(route)} (${variant}) -> 401`);
        const method = INJECTABLE.find((m) => m === route.method);
        if (method === undefined) {
          answers.push(`${label(route)} (${variant}) -> not injectable`);
          continue;
        }
        const res = await built.inject({
          method,
          url: route.url.replace(/:[^/]+/g, 'probe'),
          headers: cookie === undefined ? requestHeaders() : { ...requestHeaders(), cookie },
          ...(method === 'GET' || method === 'HEAD' ? {} : { payload: '{}' }),
        });
        answers.push(`${label(route)} (${variant}) -> ${res.statusCode}`);
      }
    }
    expect(answers).toEqual(expected);
  });
});

describe('an area hooked into the operator routes', () => {
  async function harness(): Promise<{ app: FastifyInstance; reached: string[] }> {
    const reached: string[] = [];
    // Ein Bereich in eigener Datei: nur seine Wege, keine eigene Pruefung.
    const probeArea: OperatorArea = async (area) => {
      area.get('/probe', async (request) => {
        reached.push(operatorSessionOf(request).accountId);
        return { ok: true };
      });
      area.post('/probe', async (request) => {
        reached.push(operatorSessionOf(request).accountId);
        return { ok: true };
      });
      area.post(
        '/probe-with-body',
        {
          schema: {
            body: {
              type: 'object',
              required: ['amount_cents'],
              properties: { amount_cents: { type: 'integer' } },
              additionalProperties: false,
            },
          },
        },
        async (request) => {
          reached.push(operatorSessionOf(request).accountId);
          return { ok: true };
        },
      );
    };
    const instance = fastify();
    await instance.register(fastifyCookie);
    await instance.register(operatorRoutes, {
      prefix: PREFIX,
      host: OPERATOR_HOST,
      origin: ORIGIN,
      totpKey: TOTP_KEY,
      now: () => NOW,
      randomBytes,
      limits: DEFAULT_OPERATOR_SIGN_IN_LIMITS,
      report: { server: () => undefined, client: () => undefined },
      areas: [probeArea],
    });
    app = instance;
    return { app: instance, reached };
  }

  it('is guarded without doing anything itself', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe`,
      headers: requestHeaders(),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(h.reached).toEqual([]);
  });

  it('checks an unknown session cookie as well', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe`,
      headers: {
        ...requestHeaders(),
        cookie: `__Host-flovu_operator=${randomBytes(32).toString('base64url')}`,
      },
    });
    expect(res.statusCode).toBe(401);
    expect(h.reached).toEqual([]);
  });

  // Reihenfolge: Rechnername, dann Herkunft, dann Sitzung.
  it('answers like an unknown route under a foreign host name, before the session', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe`,
      headers: { ...requestHeaders(), host: 'app.flovu.test' },
    });
    expect(res.statusCode).toBe(404);
    expect(h.reached).toEqual([]);
  });

  it('refuses a write from a foreign origin before the session', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'POST',
      url: `${PREFIX}/probe`,
      headers: { ...requestHeaders(), origin: 'https://fremd-erfunden.example' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
    expect(h.reached).toEqual([]);
  });

  // Ohne Sitzung wird kein Body gelesen und geprüft: Eine Schema-Meldung mit Feldnamen vor dem 401 verriete den Aufbau
  // der Wege an jeden, der keine Sitzung hat.
  it('answers 401, not a schema error, for an invalid body without a session', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'POST',
      url: `${PREFIX}/probe-with-body`,
      headers: requestHeaders(),
      payload: '{"unknown_field":"x"}',
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(h.reached).toEqual([]);
  });

  it('answers a write from the right origin without a session with 401', async () => {
    const h = await harness();
    const res = await h.app.inject({
      method: 'POST',
      url: `${PREFIX}/probe`,
      headers: requestHeaders(),
      payload: '{}',
    });
    expect(res.statusCode).toBe(401);
    expect(h.reached).toEqual([]);
  });
});
