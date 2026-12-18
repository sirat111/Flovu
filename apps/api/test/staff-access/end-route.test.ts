import { randomBytes } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import type { StaffAccessAuditEntry } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import type { IpThrottleConfig } from '../../src/throttle.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// `POST /api/staff-access/end`: Der Betreiber beendet seinen Zugriff auf den Betrieb eines Restaurants selbst (ADR 0075
// Punkt 2, Nachtrag 2026-12-14 Punkt 2: die einzige ändernde Anfrage, die seine Zugriffs-Sitzung stellen darf). Die
// Sitzung endet im Speicher, ihr Ende steht einmal im Betreiber-Protokoll, und beide Cookies verschwinden im Browser.
// Ohne Datenbank: Kontoprüfung und Schreiben ins Protokoll sind am Rand ersetzt; die Personen-Sitzung und das echte
// Protokoll zeigt `test/operator/customer-access-end.db.test.ts`.
//
// Erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const RESTAURANT_ORIGIN = `https://${RESTAURANT_HOST}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const START = new Date('2026-12-14T09:00:00.000Z');
const SOURCE = '198.51.100.23';
const END = '/api/staff-access/end';
const MARK_COOKIE = '__Host-flovu_staff_access_mark';

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const MARK = '2026-12-14 08:00:00.123456+00';

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly written: StaffAccessAuditEntry[];
  readonly logLines: string[];
  readonly reports: ErrorReport[];
}

interface HarnessOptions {
  readonly customerAccess?: boolean;
  readonly endFails?: boolean;
  // Antwort der ersetzten Kontoprüfung; ohne Angabe gilt das Konto.
  readonly accountHolds?: boolean;
  readonly endIpThrottle?: IpThrottleConfig;
}

let open: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of open) await app.close();
  open = [];
});

function harness(options: HarnessOptions = {}): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const written: StaffAccessAuditEntry[] = [];
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'trace', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      checkSession: async () => options.accountHolds ?? true,
      ...(options.customerAccess === false
        ? {}
        : {
            customerAccess: {
              restaurantOrigin: RESTAURANT_ORIGIN,
              store,
              ...(options.endIpThrottle === undefined
                ? {}
                : { endIpThrottle: options.endIpThrottle }),
              audit: async (entry) => {
                if (options.endFails === true && entry.event === 'ended') {
                  throw new Error('erfundene Stoerung des Protokolls');
                }
                written.push(entry);
              },
            },
          }),
    },
  });
  open.push(app);
  return { app, clock, store, written, logLines, reports };
}

function openAccess(h: Harness): string {
  const ticket = h.store.issueTicket(
    { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
    h.clock.deps.now(),
  );
  const session = redeemTicket(h.store, ticket, h.clock.deps.now())?.session;
  if (session === undefined) throw new Error('test setup: ticket not redeemed');
  return session;
}

interface EndRequest {
  readonly cookie?: string;
  readonly origin?: string;
  readonly url?: string;
  readonly source?: string;
}

function end(h: Harness, request: EndRequest = {}): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: request.url ?? END,
    remoteAddress: request.source ?? SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      'sec-fetch-site': 'same-origin',
      origin: request.origin ?? RESTAURANT_ORIGIN,
      ...(request.cookie === undefined ? {} : { cookie: request.cookie }),
    },
  });
}

const cookiesOf = (session: string): string =>
  `${STAFF_ACCESS_COOKIE_NAME}=${session}; ${MARK_COOKIE}=1`;

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

function clearedCookie(res: LightMyRequestResponse, name: string): string[] {
  const cookie = setCookies(res).find((c) => c.startsWith(`${name}=`));
  if (cookie === undefined) throw new Error(`cookie ${name} not cleared`);
  expect(cookie.startsWith(`${name}=;`)).toBe(true);
  expect(cookie.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
  return cookie
    .split(';')
    .slice(1)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => !part.startsWith('max-age') && !part.startsWith('expires'))
    .sort();
}

describe('end switched off', () => {
  it('answers like an unknown route', async () => {
    const h = harness({ customerAccess: false });
    const res = await end(h, { cookie: cookiesOf(randomBytes(32).toString('base64url')) });
    const unknown = await end(h, { url: '/api/staff-access/not-a-route' });
    expect(res.statusCode).toBe(404);
    expect({ status: res.statusCode, body: res.body }).toEqual({
      status: unknown.statusCode,
      body: unknown.body,
    });
    expect(setCookies(res)).toEqual([]);
  });
});

describe('end an access session', () => {
  it('answers 204, ends the session in the store and writes its end once', async () => {
    const h = harness();
    const session = openAccess(h);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(h.store.resolve(session, h.clock.deps.now())).toBeNull();
    expect(h.written).toEqual([
      { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT_A, reason: 'left' },
    ]);
  });

  it('clears the access cookie and the mark with the attributes they were set with', async () => {
    const h = harness();
    const res = await end(h, { cookie: cookiesOf(openAccess(h)) });
    expect(clearedCookie(res, STAFF_ACCESS_COOKIE_NAME)).toEqual([
      'httponly',
      'path=/',
      'samesite=strict',
      'secure',
    ]);
    expect(clearedCookie(res, MARK_COOKIE)).toEqual(['path=/', 'samesite=strict', 'secure']);
  });

  it('clears the mark even when the browser did not send it', async () => {
    const h = harness();
    const res = await end(h, { cookie: `${STAFF_ACCESS_COOKIE_NAME}=${openAccess(h)}` });
    expect(res.statusCode).toBe(204);
    expect(clearedCookie(res, MARK_COOKIE)).toEqual(['path=/', 'samesite=strict', 'secure']);
  });

  it('takes the empty JSON body the restaurant app sends', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: END,
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        'sec-fetch-site': 'same-origin',
        origin: RESTAURANT_ORIGIN,
        'content-type': 'application/json',
        cookie: cookiesOf(openAccess(h)),
      },
      payload: '{}',
    });
    expect(res.statusCode).toBe(204);
    expect(h.written).toHaveLength(1);
  });

  it('answers a second call 401 without a second end in the log', async () => {
    const h = harness();
    const session = openAccess(h);
    expect((await end(h, { cookie: cookiesOf(session) })).statusCode).toBe(204);
    const again = await end(h, { cookie: cookiesOf(session) });
    expect(again.statusCode).toBe(401);
    expect(again.json()).toEqual({ error: 'unauthorized' });
    expect(h.written).toHaveLength(1);
  });

  // Ein Merker oder ein Zugriffs-Cookie ohne Sitzung am Server liegt im Browser liegen geblieben; die App hielte sich
  // sonst bis zum Beenden des Browsers für einen beendeten Zugriff. Der Weg räumt beide deshalb immer weg.
  it.each([
    ['without a cookie', undefined],
    ['with an unknown session', cookiesOf(randomBytes(32).toString('base64url'))],
    ['with only the mark', `${MARK_COOKIE}=1`],
  ])(
    'answers 401 %s, writes nothing and clears the access cookie and the mark',
    async (_label, cookie) => {
      const h = harness();
      const other = openAccess(h);
      const res = await end(h, cookie === undefined ? {} : { cookie });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'unauthorized' });
      expect(h.written).toEqual([]);
      expect(h.store.resolve(other, h.clock.deps.now())).not.toBeNull();
      expect(clearedCookie(res, STAFF_ACCESS_COOKIE_NAME)).toEqual([
        'httponly',
        'path=/',
        'samesite=strict',
        'secure',
      ]);
      expect(clearedCookie(res, MARK_COOKIE)).toEqual(['path=/', 'samesite=strict', 'secure']);
    },
  );

  it('clears both cookies of an access the server has already swept away, without writing an end', async () => {
    const h = harness();
    const session = openAccess(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    // Der Aufräum-Takt hat die Sitzung schon vergessen und ihr Ende selbst gemeldet.
    expect(h.store.sweep(h.clock.deps.now())).toHaveLength(1);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(h.written).toEqual([]);
    clearedCookie(res, STAFF_ACCESS_COOKIE_NAME);
    clearedCookie(res, MARK_COOKIE);
  });

  it('ends an expired access the sweep has not reached yet exactly once', async () => {
    const h = harness();
    const session = openAccess(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(204);
    clearedCookie(res, STAFF_ACCESS_COOKIE_NAME);
    clearedCookie(res, MARK_COOKIE);
    // Eine schon abgelaufene Sitzung endet immer mit `expired`, auch auf diesem Weg.
    expect(h.written).toEqual([
      { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT_A, reason: 'expired' },
    ]);
    expect(h.store.sweep(h.clock.deps.now())).toEqual([]);
  });

  it('ends the access even when the account no longer holds, and writes the end once', async () => {
    const h = harness({ accountHolds: false });
    const session = openAccess(h);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(204);
    expect(h.store.resolve(session, h.clock.deps.now())).toBeNull();
    expect(h.written).toEqual([
      { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT_A, reason: 'left' },
    ]);
  });

  // Eine Personen-Sitzung beendet keinen Zugriff; ihr Cookie bleibt, nur ein liegen gebliebener Merker geht.
  it('refuses a person cookie without an access cookie with 403 and clears only the mark', async () => {
    const h = harness();
    const other = openAccess(h);
    const res = await end(h, {
      cookie: `${COOKIE_NAME}=erfundene-personen-sitzung; ${MARK_COOKIE}=1`,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(setCookies(res).map((cookie) => cookie.split('=', 1)[0])).toEqual([MARK_COOKIE]);
    clearedCookie(res, MARK_COOKIE);
    expect(h.written).toEqual([]);
    expect(h.store.resolve(other, h.clock.deps.now())).not.toBeNull();
  });

  it('clears nothing for a person cookie without a mark', async () => {
    const h = harness();
    const res = await end(h, { cookie: `${COOKIE_NAME}=erfundene-personen-sitzung` });
    expect(res.statusCode).toBe(403);
    expect(setCookies(res)).toEqual([]);
  });

  // Ohne Sitzungs-Hook nur auf diesem Weg: Jeder andere ändernde Weg bleibt hinter dem Hook, und eine dort nicht
  // freigeschaltete Route weist die Zugriffs-Sitzung weiter ab.
  it('leaves the refusal of the session hook on every other write route', async () => {
    const h = harness();
    const session = openAccess(h);
    const write = await h.app.inject({
      method: 'POST',
      url: '/api/users',
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        'sec-fetch-site': 'same-origin',
        origin: RESTAURANT_ORIGIN,
        'content-type': 'application/json',
        cookie: cookiesOf(session),
      },
      payload: '{}',
    });
    expect(write.statusCode).toBe(403);
    expect(write.json()).toEqual({ error: 'forbidden' });
    expect(h.store.resolve(session, h.clock.deps.now())).not.toBeNull();
    expect(h.written).toEqual([]);
  });

  // Die Anfrage kommt aus der Restaurant-App selbst; eine fremde Seite beendet nichts.
  it('refuses a foreign origin before ending anything', async () => {
    const h = harness();
    const session = openAccess(h);
    const res = await end(h, {
      cookie: cookiesOf(session),
      origin: 'https://fremd-erfunden.example',
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
    expect(h.store.resolve(session, h.clock.deps.now())).not.toBeNull();
    expect(h.written).toEqual([]);
  });

  it('still ends the access and clears both cookies when its end cannot be written', async () => {
    const h = harness({ endFails: true });
    const session = openAccess(h);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(204);
    expect(h.store.resolve(session, h.clock.deps.now())).toBeNull();
    clearedCookie(res, STAFF_ACCESS_COOKIE_NAME);
    clearedCookie(res, MARK_COOKIE);
    expect(h.logLines.some((line) => line.includes('"staff_access.audit_failed"'))).toBe(true);
    expect(h.reports.map((report) => report.kind)).toEqual(['server.operator_audit_failed']);
  });

  it('puts the session value into no log line and no answer', async () => {
    const h = harness();
    const session = openAccess(h);
    const first = await end(h, { cookie: cookiesOf(session) });
    const second = await end(h, { cookie: cookiesOf(session) });
    const visible =
      [first, second].map((res) => JSON.stringify(res.headers) + res.body).join('\n') +
      h.logLines.join('\n');
    expect(visible).not.toContain(session);
  });
});

// Der Weg läuft ohne Sitzungs-Hook und ist damit öffentlich; die Drossel je Quell-Adresse steht vor allem anderen.
describe('end throttle per source address', () => {
  const WINDOW_MS = 60_000;
  const tight = { limit: 2, windowMs: WINDOW_MS, maxKeys: 100 };

  it('answers 429 over the limit without ending, writing or touching a cookie', async () => {
    const h = harness({ endIpThrottle: tight });
    const session = openAccess(h);
    expect((await end(h)).statusCode).toBe(401);
    expect((await end(h)).statusCode).toBe(401);
    const res = await end(h, { cookie: cookiesOf(session) });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: 'too_many_requests' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(setCookies(res)).toEqual([]);
    expect(h.written).toEqual([]);
    expect(h.store.resolve(session, h.clock.deps.now())).not.toBeNull();
  });

  it('counts each source address on its own', async () => {
    const h = harness({ endIpThrottle: tight });
    const session = openAccess(h);
    await end(h);
    await end(h);
    expect((await end(h)).statusCode).toBe(429);
    const res = await end(h, { cookie: cookiesOf(session), source: '198.51.100.24' });
    expect(res.statusCode).toBe(204);
    expect(h.written).toEqual([
      { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT_A, reason: 'left' },
    ]);
  });

  it('lets the source through again in the next window', async () => {
    const h = harness({ endIpThrottle: tight });
    const session = openAccess(h);
    await end(h);
    await end(h);
    expect((await end(h)).statusCode).toBe(429);
    h.clock.advance(WINDOW_MS);
    expect((await end(h, { cookie: cookiesOf(session) })).statusCode).toBe(204);
  });

  // Ein Mensch beendet seinen Zugriff einmal; auch ein hängender Knopf mit Wiederholungen bleibt weit darunter.
  it('never slows down a person with the default limit', async () => {
    const h = harness();
    for (let i = 0; i < 30; i += 1) expect((await end(h)).statusCode).toBe(401);
    expect((await end(h, { cookie: cookiesOf(openAccess(h)) })).statusCode).toBe(204);
  });
});
