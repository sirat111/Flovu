import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../../src/app.js';

// Randlagen der Aufteilung nach Rechnername (ADR 0071 Punkt 1), die sicher scheitern muessen: Ist der Bereich aus,
// gibt es unter keinem Namen Betreiber-App oder Betreiber-Wege. Ist er an, aber ohne gebaute App, bekommt der
// Betreiber-Name 404 und nie die Restaurant-Huelle. Ein Name mit abschliessendem Punkt ist fuer das Programm nicht der
// Betreiber-Name: Darunter antworten weder Betreiber-App noch Betreiber-Wege. Ueber fastify.inject ohne Netz und ohne
// Datenbank; Namen unter `.test` sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const TOTP_KEY = Buffer.alloc(32, 0x5a);

const restaurantDir = fileURLToPath(new URL('../__fixtures__/web-dist', import.meta.url));
const operatorDir = fileURLToPath(new URL('../__fixtures__/operator-dist', import.meta.url));
const restaurantIndex = readFileSync(`${restaurantDir}/index.html`, 'utf8');
const operatorIndex = readFileSync(`${operatorDir}/index.html`, 'utf8');

const RESTAURANT_MARKER = 'fluvo Test-Fixture';
const OPERATOR_MARKER = 'flovu Betreiber Test-Fixture';
const OPERATOR_ASSET_MARKER = 'flovuOperatorTestFixture';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function build(options: BuildAppOptions): FastifyInstance {
  app = buildApp(options);
  return app;
}

async function get(a: FastifyInstance, host: string, url: string): Promise<LightMyRequestResponse> {
  return a.inject({ method: 'GET', url, headers: { host } });
}

async function signIn(a: FastifyInstance, host: string): Promise<LightMyRequestResponse> {
  return a.inject({
    method: 'POST',
    url: '/api/operator/session',
    headers: {
      host,
      origin: `https://${host}`,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    },
    payload: { login: 'op.erfunden', password: 'erfundenes Passwort lang genug', code: '123456' },
  });
}

function expectPlainNotFound(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(404);
  expect(res.json()).toEqual({ error: 'not_found' });
  expect(res.body).not.toContain(RESTAURANT_MARKER);
  expect(res.body).not.toContain(OPERATOR_MARKER);
}

describe('operator area off, request for an operator-like host name', () => {
  const offApp = (): FastifyInstance => build({ staticDir: restaurantDir });

  it('serves the restaurant app as usual, never an operator app', async () => {
    const a = offApp();
    for (const url of ['/', '/kunden/liste']) {
      const res = await get(a, OPERATOR_HOST, url);
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(restaurantIndex);
      expect(res.body).not.toContain(OPERATOR_MARKER);
    }
  });

  it('answers the operator routes with 404', async () => {
    const a = offApp();
    expectPlainNotFound(await get(a, OPERATOR_HOST, '/api/operator/session'));
    expectPlainNotFound(await signIn(a, OPERATOR_HOST));
  });
});

describe('operator area on without a built operator app', () => {
  const noOperatorApp = (): FastifyInstance =>
    build({
      staticDir: restaurantDir,
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
    });

  it.each([
    ['/', '/'],
    ['a deep page', '/kunden/liste'],
    ['index.html', '/index.html'],
  ])(
    'answers %s under the operator host name with 404, never the restaurant shell',
    async (_label, url) => {
      expectPlainNotFound(await get(noOperatorApp(), OPERATOR_HOST, url));
    },
  );

  it('still serves the restaurant app under another name', async () => {
    const res = await get(noOperatorApp(), 'app.flovu.test', '/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(restaurantIndex);
  });
});

describe('operator host name with a trailing dot', () => {
  const DOTTED = `${OPERATOR_HOST}.`;
  const onApp = (): FastifyInstance =>
    build({
      staticDir: restaurantDir,
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, staticDir: operatorDir },
    });

  it('serves no operator app under it', async () => {
    const a = onApp();
    for (const url of ['/', '/kunden/liste']) {
      const res = await get(a, DOTTED, url);
      expect(res.body).not.toBe(operatorIndex);
      expect(res.body).not.toContain(OPERATOR_MARKER);
    }
    const asset = await get(a, DOTTED, '/assets/operator.js');
    expect(asset.statusCode).toBe(404);
    expect(asset.body).not.toContain(OPERATOR_ASSET_MARKER);
  });

  it('answers the operator routes under it with 404', async () => {
    const a = onApp();
    expectPlainNotFound(await get(a, DOTTED, '/api/operator/session'));
    expectPlainNotFound(await signIn(a, DOTTED));
  });

  it('is refused behind the proxy like any foreign name', async () => {
    const a = build({
      staticDir: restaurantDir,
      trustedProxy: '10.154.0.2',
      publicHost: 'app.flovu.test',
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, staticDir: operatorDir },
    });
    const res = await a.inject({
      method: 'GET',
      url: '/api/operator/session',
      remoteAddress: '10.154.0.2',
      headers: { host: DOTTED, 'x-forwarded-for': '203.0.113.7' },
    });
    expect(res.statusCode).toBe(421);
    expect(res.body).not.toContain(OPERATOR_MARKER);
  });
});

// Der Router entschlüsselt die Prozent-Schreibweise eines Pfads, bevor er den Weg sucht, und nimmt auch eine ganze
// Adresse statt eines Pfads an. Die Aufteilung nach Rechnername sieht deshalb denselben Weg wie der Router, gleich wie
// die Adresse geschrieben ist.
describe('paths written differently', () => {
  const RESTAURANT_HOST = 'app.flovu.test';
  const onApp = (): FastifyInstance =>
    build({
      staticDir: restaurantDir,
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, staticDir: operatorDir },
    });

  const RESTAURANT_PATHS = [
    '/%61pi/orders',
    '/%61pi/session',
    '/api/%6frders',
    '/%61%70%69/auth/people?x=1',
    '/%61pi/health',
    '/%61pi',
    '/%61pi/not-a-route',
  ];

  it.each(RESTAURANT_PATHS)('answers GET %s under the operator host name with 404', async (url) => {
    expectPlainNotFound(await get(onApp(), OPERATOR_HOST, url));
  });

  it.each(['/%61pi/orders', '/%61pi/auth/login', '/api/%61uth/login', '/%61pi/staff-access/end'])(
    'answers POST %s under the operator host name with 404',
    async (url) => {
      const res = await onApp().inject({
        method: 'POST',
        url,
        headers: { host: OPERATOR_HOST, origin: `https://${OPERATOR_HOST}` },
        payload: {},
      });
      expectPlainNotFound(res);
    },
  );

  it.each(['/%61pi/operator/session', '/api/%6fperator/session', '/api/oper%61tor/customers'])(
    'answers %s under the restaurant host name with 404',
    async (url) => {
      expectPlainNotFound(await get(onApp(), RESTAURANT_HOST, url));
    },
  );

  // Gegenprobe: Dieselben Schreibweisen erreichen unter dem richtigen Namen ihren Weg.
  it('reaches the same route under its own host name', async () => {
    const a = onApp();
    expect((await get(a, RESTAURANT_HOST, '/%61pi/orders')).statusCode).toBe(401);
    expect((await get(a, OPERATOR_HOST, '/%61pi/operator/session')).statusCode).toBe(401);
  });

  it('answers an unknown api path with 404 under both names, never with an app', async () => {
    const a = onApp();
    for (const host of [RESTAURANT_HOST, OPERATOR_HOST]) {
      expectPlainNotFound(await get(a, host, '/%61pi/not-a-route'));
    }
  });

  it('still serves pages whose path carries encoded characters', async () => {
    const a = onApp();
    const operatorPage = await get(a, OPERATOR_HOST, '/kunden/%61');
    expect(operatorPage.statusCode).toBe(200);
    expect(operatorPage.body).toBe(operatorIndex);
    const restaurantPage = await get(a, RESTAURANT_HOST, '/%C3%BCbersicht');
    expect(restaurantPage.statusCode).toBe(200);
    expect(restaurantPage.body).toBe(restaurantIndex);
  });

  it('sees through a request that names a whole address instead of a path', async () => {
    const a = onApp();
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (address === null || typeof address === 'string') throw new Error('test setup: no port');
    const statusOf = (path: string, host: string): Promise<number | undefined> =>
      new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: address.port, path, headers: { host } });
        req.on('response', (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end();
      });
    expect(await statusOf(`http://${OPERATOR_HOST}/api/orders`, OPERATOR_HOST)).toBe(404);
    expect(await statusOf(`http://${RESTAURANT_HOST}/api/operator/session`, RESTAURANT_HOST)).toBe(
      404,
    );
    // Gegenprobe: Unter dem Restaurant-Namen antwortet der Weg.
    expect(await statusOf(`http://${RESTAURANT_HOST}/api/orders`, RESTAURANT_HOST)).toBe(401);
  });
});
