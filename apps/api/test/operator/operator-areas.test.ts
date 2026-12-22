import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { billingDetailsArea } from '../../src/operator/areas/billing-details.js';
import { contractArea } from '../../src/operator/areas/contract.js';
import { customersArea } from '../../src/operator/areas/customers.js';
import { priceListArea } from '../../src/operator/areas/price-list.js';
import { OPERATOR_AREAS } from '../../src/operator/routes.js';

// Verdrahtung der Bereiche des Betreiber-Teils: Kunden, Preisliste, Rechnungsdaten und Vertrag liegen je in eigener
// Datei und hängen über `OPERATOR_AREAS` im geschützten Teil der Wege. Die Bereiche sind hier am eigenen Modul durch
// Probe-Bereiche mit je zwei Wegen ersetzt; geprüft wird, dass die echte Liste sie einhängt und dass ihre Wege hinter
// Rechnername, Herkunft und Sitzung liegen. Wie der Schutz im Einzelnen wirkt, prüft operator-area-guard.test.ts.
// Namen und Kennungen sind erfunden.

const { probeArea, ownHookCalls } = vi.hoisted(() => ({
  ownHookCalls: [] as string[],
  probeArea:
    (name: string) =>
    async (area: FastifyInstance): Promise<void> => {
      area.get(`/probe-${name}`, async () => ({ ok: true }));
      area.post(`/probe-${name}`, async () => ({ ok: true }));
    },
}));

// Der Probe-Bereich der Kunden haengt zusaetzlich einen Teil mit eigenem Praefix und eigenem `onRequest` ein.
const { probeWithOwnHook } = vi.hoisted(() => ({
  probeWithOwnHook:
    (inner: (area: FastifyInstance) => Promise<void>) =>
    async (area: FastifyInstance): Promise<void> => {
      await inner(area);
      await area.register(
        async (own) => {
          own.addHook('onRequest', async (request) => {
            ownHookCalls.push(request.url);
          });
          own.get('/eigen', async () => ({ ok: true }));
        },
        { prefix: '/probe-praefix' },
      );
    },
}));

vi.mock('../../src/operator/areas/customers.js', () => ({
  customersArea: probeWithOwnHook(probeArea('customers')),
}));
vi.mock('../../src/operator/areas/price-list.js', () => ({
  priceListArea: probeArea('price-list'),
}));
vi.mock('../../src/operator/areas/billing-details.js', () => ({
  billingDetailsArea: probeArea('billing-details'),
}));
vi.mock('../../src/operator/areas/contract.js', () => ({
  contractArea: probeArea('contract'),
}));

const TOTP_KEY = Buffer.alloc(32, 0x5a);
const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const PREFIX = '/api/operator';
const PROBES = ['customers', 'price-list', 'billing-details', 'contract'] as const;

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

async function wholeApp(): Promise<{ app: FastifyInstance; routes: string[] }> {
  const built = buildApp({ operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY } });
  app = built;
  const routes: string[] = [];
  built.addHook('onRoute', (route) => {
    if (!route.url.startsWith(PREFIX)) return;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) routes.push(`${method} ${route.url}`);
  });
  await built.ready();
  return { app: built, routes };
}

describe('areas of the operator routes', () => {
  it('are customers, price list, billing details and contract, each once and from its own file', () => {
    for (const area of [customersArea, priceListArea, billingDetailsArea, contractArea]) {
      expect(OPERATOR_AREAS.filter((candidate) => candidate === area)).toHaveLength(1);
    }
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(OPERATOR_AREAS)).toBe(true);
  });

  it('put a route with its own prefix and hook behind the session, before that hook', async () => {
    ownHookCalls.length = 0;
    const h = await wholeApp();

    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe-praefix/eigen`,
      headers: requestHeaders(),
    });

    expect(res.statusCode).toBe(401);
    expect(ownHookCalls).toEqual([]);
  });

  it('answer a route with its own prefix and hook like an unknown route under a foreign host name', async () => {
    ownHookCalls.length = 0;
    const h = await wholeApp();

    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe-praefix/eigen`,
      headers: { ...requestHeaders(), host: 'app.flovu.test' },
    });

    expect(res.statusCode).toBe(404);
    expect(ownHookCalls).toEqual([]);
  });

  it('are hooked into the whole app without the test option', async () => {
    const h = await wholeApp();

    expect(h.routes).toEqual(
      expect.arrayContaining(PROBES.map((name) => `GET ${PREFIX}/probe-${name}`)),
    );
  });

  it.each(PROBES)('put a route of %s behind the session', async (name) => {
    const h = await wholeApp();

    const res = await h.app.inject({
      method: 'GET',
      url: `${PREFIX}/probe-${name}`,
      headers: {
        ...requestHeaders(),
        cookie: `__Host-flovu_operator=${randomBytes(32).toString('base64url')}`,
      },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });

  it.each(PROBES)('put a write of %s behind the origin check, before the session', async (name) => {
    const h = await wholeApp();

    const res = await h.app.inject({
      method: 'POST',
      url: `${PREFIX}/probe-${name}`,
      headers: { ...requestHeaders(), origin: 'https://fremd-erfunden.example' },
      payload: '{}',
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
  });

  it.each(PROBES)(
    'answer a route of %s like an unknown route under a foreign host name',
    async (name) => {
      const h = await wholeApp();

      const res = await h.app.inject({
        method: 'GET',
        url: `${PREFIX}/probe-${name}`,
        headers: { ...requestHeaders(), host: 'app.flovu.test' },
      });

      expect(res.statusCode).toBe(404);
    },
  );
});
