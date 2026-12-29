import { randomBytes } from 'node:crypto';
import { resolveSession, resolveTenantByHost, withTenant } from '@fluvo/db';
import { ErrorReportSchema, type ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import { GUEST_ADDRESS_HEADER, SITE_KEY_HEADER } from '../src/site-key.js';

// Der Bereich der Website in der App (ADR 0081 Punkt 2): `/api/public/site/*` gibt es nur mit Dienst-Schluesseln. Ohne
// sie antwortet jeder Weg dort wie jeder unbekannte Weg der App. Mit ihnen weist die Tuer jeden Weg des Bereichs ohne
// richtigen Schluessel ab, auch einen, den es nicht gibt: So kann kein spaeterer Weg die Pruefung vergessen. Der Rest
// der App bleibt ohne Schluessel erreichbar. Ohne Datenbank; ihre Zugaenge sind gezaehlt, damit eine Ablehnung
// nachweislich keine Abfrage ausloest. Schluessel entstehen im Test, Adressen stammen aus den Dokumentationsbereichen.

vi.mock('@fluvo/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluvo/db')>();
  return {
    ...original,
    withTenant: vi.fn(original.withTenant),
    resolveTenantByHost: vi.fn(original.resolveTenantByHost),
    resolveSession: vi.fn(original.resolveSession),
  };
});

const KEY_A = randomBytes(24).toString('base64url');
const KEY_B = randomBytes(32).toString('base64url');
const WRONG_KEY = randomBytes(24).toString('base64url');
const SITE_SERVER = '198.51.100.30';
const GUEST = '203.0.113.17';

const AREA_PATHS = [
  '/api/public/site/',
  '/api/public/site/preview',
  '/api/public/site/orders',
  '/api/public/site/gibt/es/nicht?host=pizza.example',
] as const;
const METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const;
const UNKNOWN_PATH = '/api/gibt-es-nicht';

const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

const apps: FastifyInstance[] = [];

function app(options: BuildAppOptions = {}): FastifyInstance {
  const built = buildApp({ deps: reachableDatabase, ...options });
  apps.push(built);
  return built;
}

beforeEach(() => {
  vi.mocked(withTenant).mockClear();
  vi.mocked(resolveTenantByHost).mockClear();
  vi.mocked(resolveSession).mockClear();
});

afterEach(async () => {
  for (const built of apps.splice(0)) await built.close();
});

interface Call {
  readonly method?: (typeof METHODS)[number];
  readonly url: string;
  readonly key?: string;
  readonly guest?: string;
  readonly sender?: string;
}

function send(target: FastifyInstance, call: Call): Promise<LightMyRequestResponse> {
  const method = call.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (call.key !== undefined) headers[SITE_KEY_HEADER] = call.key;
  if (call.guest !== undefined) headers[GUEST_ADDRESS_HEADER] = call.guest;
  return target.inject({
    method,
    url: call.url,
    remoteAddress: call.sender ?? SITE_SERVER,
    headers,
    ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
  });
}

function visible(response: LightMyRequestResponse) {
  const { date: _date, ...headers } = response.headers;
  return { status: response.statusCode, body: response.body, headers };
}

function databaseCalls(): number {
  return (
    vi.mocked(withTenant).mock.calls.length +
    vi.mocked(resolveTenantByHost).mock.calls.length +
    vi.mocked(resolveSession).mock.calls.length
  );
}

describe('website area without keys', () => {
  it.each<[string, BuildAppOptions]>([
    ['without the site option', {}],
    ['with an empty list of keys', { site: { keys: [] } }],
  ])('answers every path there like an unknown path, %s, even with a key', async (_, options) => {
    const target = app(options);
    for (const method of METHODS) {
      const unknown = visible(await send(target, { method, url: UNKNOWN_PATH }));
      expect(unknown.status).toBe(404);
      expect(unknown.body).toBe(JSON.stringify({ error: 'not_found' }));
      for (const url of AREA_PATHS) {
        for (const key of [undefined, KEY_A]) {
          const response = await send(target, {
            method,
            url,
            ...(key === undefined ? {} : { key, guest: GUEST }),
          });
          expect(visible(response), `${method} ${url}`).toEqual(unknown);
        }
      }
    }
  });
});

describe('website area with keys', () => {
  const site = { site: { keys: [KEY_A, KEY_B] } } satisfies BuildAppOptions;

  it('refuses every path there without the key, also one that does not exist', async () => {
    const target = app(site);
    // Je Weg ein eigener Absender, damit die Bremse abgelehnter Schluessel hier nicht mitspielt.
    let sender = 0;
    for (const method of METHODS) {
      for (const url of AREA_PATHS) {
        sender += 1;
        const response = await send(target, {
          method,
          url,
          guest: GUEST,
          sender: `198.51.100.${100 + sender}`,
        });
        expect(response.statusCode, `${method} ${url}`).toBe(403);
        expect(response.json()).toEqual({ error: 'forbidden' });
      }
    }
  });

  it('answers a missing and a wrong key alike', async () => {
    const target = app(site);
    const missing = visible(await send(target, { url: '/api/public/site/preview' }));
    const wrong = visible(
      await send(target, { url: '/api/public/site/preview', key: WRONG_KEY, guest: GUEST }),
    );
    expect(missing.status).toBe(403);
    expect(wrong).toEqual(missing);
    expect(JSON.stringify(wrong)).not.toContain(WRONG_KEY);
  });

  it('answers an unknown path with not_found once the key is right, for either key', async () => {
    const target = app(site);
    const unknown = visible(await send(target, { url: UNKNOWN_PATH }));
    for (const key of [KEY_A, KEY_B]) {
      for (const method of METHODS) {
        const response = await send(target, {
          method,
          url: '/api/public/site/gibt-es-nicht',
          key,
          guest: GUEST,
        });
        expect(response.statusCode, `${method}`).toBe(404);
        expect(response.json()).toEqual({ error: 'not_found' });
        expect(visible(response).body).toBe(unknown.body);
      }
    }
  });

  it('leaves the rest of the app open without a key', async () => {
    const target = app(site);
    expect((await send(target, { url: '/api/health' })).statusCode).toBe(200);
    // Der Leseweg der Karte antwortet ohne Rechnernamen mit seinem neutralen 404, nicht mit der Tuer des Bereichs.
    const menu = await send(target, { url: '/api/public/menu' });
    expect(menu.statusCode).toBe(404);
    expect(menu.json()).toEqual({ error: 'not_found' });
    for (const url of ['/api/public/sites', '/api/public/site-preview', UNKNOWN_PATH]) {
      const response = await send(target, { url });
      expect(response.statusCode, url).toBe(404);
      expect(response.json()).toEqual({ error: 'not_found' });
    }
  });

  it('keeps the protective headers of the app on 403 and 404', async () => {
    const target = app(site);
    const refused = await send(target, { url: '/api/public/site/preview' });
    const unknown = await send(target, {
      url: '/api/public/site/gibt-es-nicht',
      key: KEY_A,
      guest: GUEST,
    });
    const reference = await send(target, { url: UNKNOWN_PATH });
    expect([refused.statusCode, unknown.statusCode]).toEqual([403, 404]);
    for (const response of [refused, unknown]) {
      for (const name of [
        'x-content-type-options',
        'x-frame-options',
        'referrer-policy',
        'cache-control',
        'content-security-policy',
      ]) {
        expect(response.headers[name], `${response.statusCode} ${name}`).toBe(
          reference.headers[name],
        );
        expect(response.headers[name]).toBeDefined();
      }
    }
  });

  it('slows down a sender after 10 refused keys a minute, but never the right key', async () => {
    const target = app(site);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await send(target, { url: '/api/public/site/preview', key: WRONG_KEY });
      expect(response.statusCode).toBe(403);
    }
    const slowed = await send(target, { url: '/api/public/site/preview', key: WRONG_KEY });
    expect(slowed.statusCode).toBe(429);
    expect(slowed.json()).toEqual({ error: 'too_many_requests' });
    expect(slowed.headers['retry-after']).toMatch(/^\d+$/);

    const right = await send(target, {
      url: '/api/public/site/gibt-es-nicht',
      key: KEY_B,
      guest: GUEST,
    });
    expect(right.statusCode).toBe(404);
  });

  it('asks the database nothing when it refuses', async () => {
    const target = app(site);
    const statuses: number[] = [];
    for (const method of METHODS) {
      for (const call of [
        { url: '/api/public/site/preview' },
        { url: '/api/public/site/orders', key: WRONG_KEY, guest: GUEST },
        { url: '/api/public/site/orders', key: KEY_A },
      ]) {
        statuses.push((await send(target, { method, ...call })).statusCode);
      }
    }
    expect(statuses).toEqual(METHODS.flatMap(() => [403, 403, 400]));
    expect(databaseCalls()).toBe(0);
  });

  it('reports a refused key and an unusable guest address through the error report point', async () => {
    const reports: ErrorReport[] = [];
    const target = app({
      ...site,
      errorReporter: () => ({
        report: (report) => {
          reports.push(report);
        },
      }),
    });
    expect(
      (await send(target, { url: '/api/public/site/preview', key: WRONG_KEY })).statusCode,
    ).toBe(403);
    const unusable = await send(target, {
      url: '/api/public/site/preview',
      key: KEY_A,
      guest: 'unbekannt',
    });
    expect(unusable.statusCode).toBe(400);
    expect(unusable.json()).toEqual({ error: 'invalid_input' });

    expect(reports.map((report) => report.kind)).toEqual([
      'server.site_key_rejected',
      'server.site_guest_address_unusable',
    ]);
    for (const report of reports) expect(ErrorReportSchema.safeParse(report).success).toBe(true);
  });
});

describe('website area: nothing in the log', () => {
  it('names no key and no guest address in any line or answer', async () => {
    const lines: string[] = [];
    const target = app({
      site: { keys: [KEY_A, KEY_B] },
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    const v6Guest = '2001:db8:4711:1::17';
    const answers = [
      await send(target, { url: '/api/public/site/x', key: KEY_A, guest: GUEST }),
      await send(target, { url: '/api/public/site/x', key: KEY_B, guest: v6Guest }),
      await send(target, { url: '/api/public/site/x', key: KEY_A, guest: `${GUEST}, ${v6Guest}` }),
      await send(target, { url: '/api/public/site/x', key: KEY_A }),
    ];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      answers.push(await send(target, { url: '/api/public/site/x', key: WRONG_KEY, guest: GUEST }));
    }
    expect(answers.map((answer) => answer.statusCode)).toEqual([
      404, 404, 400, 400, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 429,
    ]);
    expect(lines.some((line) => line.includes('"event":"site.key_rejected"'))).toBe(true);
    const everything = [...lines, ...answers.map((answer) => JSON.stringify(visible(answer)))].join(
      '\n',
    );
    for (const key of [KEY_A, KEY_B, WRONG_KEY]) {
      expect(everything).not.toContain(key.slice(0, 10));
      expect(everything).not.toContain(key.slice(-10));
    }
    for (const address of [GUEST, '2001:db8:4711']) expect(everything).not.toContain(address);
  });
});
