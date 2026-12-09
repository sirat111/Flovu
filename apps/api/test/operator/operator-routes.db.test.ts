import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOperatorAccount,
  disableOperatorAccount,
  resetOperatorPassword,
} from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import {
  OPERATOR_SIGN_IN_FAILURE_CAP,
  OPERATOR_SIGN_IN_PER_SOURCE_LIMIT,
} from '../../src/operator/sign-in-limits.js';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';

// Wege des Betreiber-Bereichs `/api/operator/*` (ADR 0070 Punkt 1, 2 und 4). Sie antworten nur unter dem
// Betreiber-Rechnernamen (rohe `Host`-Kopfzeile), sonst 404 wie ein unbekannter Weg; unter dem Betreiber-Namen gibt
// es umgekehrt keinen Restaurant-Weg. Ändernde Anfragen brauchen genau die erwartete Herkunft (Schema, Name, Port),
// kein `Sec-Fetch-Site` außer `same-origin` und JSON. Die Sitzung steckt nur im Cookie `__Host-flovu_operator`.
// Jeder Fehlversuch bekommt dieselbe Antwort. Vor der Anmeldung bremsen eine Stufe je Herkunft und ein Deckel über
// alle Fehlversuche, der beim Erreichen eine Meldung an den Wächter schickt. Gegen echtes PostgreSQL; Namen unter
// `.test` und Adressen aus den Dokumentationsbereichen sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const COOKIE_NAME = '__Host-flovu_operator';
const SOURCE = '198.51.100.7';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 01';
const WRONG_PASSWORD = 'falsches erfundenes Passwort 02';
const START = new Date('2026-12-09T10:00:00.000Z');
const STEP_MS = 30 * 1000;
const MINUTE = 60 * 1000;

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly reports: ErrorReport[];
  readonly logLines: string[];
}

function harness(
  operator: Partial<NonNullable<BuildAppOptions['operator']>> | null = {},
  extra: Partial<BuildAppOptions> = {},
): Harness {
  const clock = movableClock(START);
  const reports: ErrorReport[] = [];
  const logLines: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    ...(operator === null
      ? {}
      : { operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, ...operator } }),
    ...extra,
  });
  return { app, clock, reports, logLines };
}

async function createAccount(clock: MovableClock): Promise<Account> {
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const result = await createOperatorAccount(
    {
      login,
      password: TEST_PASSWORD,
      secret,
      code: totpCodeAt(secret, totpStepAt(clock.deps.now())),
    },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!result.ok) throw new Error(`test account not created: ${result.reason}`);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(STEP_MS * 2);
  return { accountId: result.accountId, login, secret };
}

function codeOf(account: Account, clock: MovableClock, offset = 0): string {
  return totpCodeAt(account.secret, totpStepAt(clock.deps.now()) + offset);
}

function wrongCodeOf(account: Account, clock: MovableClock): string {
  return String((Number(codeOf(account, clock)) + 1) % 1_000_000).padStart(6, '0');
}

interface SignInOptions {
  readonly host?: string;
  readonly headers?: Record<string, string>;
  readonly remoteAddress?: string;
  readonly login?: string;
  readonly password?: string;
  readonly code?: string;
  readonly payload?: string;
}

function signIn(
  h: Harness,
  account: Account,
  options: SignInOptions = {},
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: options.remoteAddress ?? SOURCE,
    headers: {
      host: options.host ?? OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      ...options.headers,
    },
    payload:
      options.payload ??
      JSON.stringify({
        login: options.login ?? account.login,
        password: options.password ?? TEST_PASSWORD,
        code: options.code ?? codeOf(account, h.clock),
      }),
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

function sessionCookie(res: LightMyRequestResponse): string {
  const cookie = setCookies(res).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return cookie.split(';', 1)[0] ?? '';
}

function sessionState(
  h: Harness,
  cookie: string | undefined,
  host = OPERATOR_HOST,
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host, ...(cookie === undefined ? {} : { cookie }) },
  });
}

function signOut(
  h: Harness,
  cookie: string,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      cookie,
      ...headers,
    },
    payload: '{}',
  });
}

async function auditActions(accountId: string): Promise<string[]> {
  const result = await withOperator((tx) =>
    tx.execute<{ action: string }>(
      sql`select action from operator_audit_log where account_id = ${accountId} order by seq`,
    ),
  );
  return result.rows.map((row) => row.action);
}

async function signedIn(h: Harness): Promise<{ account: Account; cookie: string }> {
  const account = await createAccount(h.clock);
  const res = await signIn(h, account);
  expect(res.statusCode).toBe(204);
  return { account, cookie: sessionCookie(res) };
}

describe('operator routes answer only under the operator host name', () => {
  it('signs in under the operator host name', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account);
      expect(res.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  });

  it('accepts the operator host name with the HTTPS port', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, { host: `${OPERATOR_HOST}:443` });
      expect(res.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  });

  it.each([RESTAURANT_HOST, `${OPERATOR_HOST}.angreifer.test`, `x${OPERATOR_HOST}`, 'localhost'])(
    'answers 404 like an unknown way under %s and signs nobody in',
    async (host) => {
      const h = harness();
      try {
        const account = await createAccount(h.clock);
        const unknown = await h.app.inject({
          method: 'GET',
          url: '/api/gibt-es-nicht',
          headers: { host },
        });
        const res = await signIn(h, account, { host });
        expect(res.statusCode).toBe(404);
        expect(res.body).toBe(unknown.body);
        expect(setCookies(res)).toEqual([]);
        expect(await auditActions(account.accountId)).toEqual(['operator.account_created']);
      } finally {
        await h.app.close();
      }
    },
  );

  it('never takes X-Forwarded-Host for the operator host name', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, {
        host: RESTAURANT_HOST,
        headers: { 'x-forwarded-host': OPERATOR_HOST },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await h.app.close();
    }
  });

  it.each([
    ['GET', '/api/health'],
    ['GET', '/api/orders'],
    ['POST', '/api/auth/login'],
    ['GET', '/api/gibt-es-nicht'],
  ])('offers no restaurant way under the operator host name: %s %s', async (method, url) => {
    const h = harness();
    try {
      const res = await h.app.inject({
        method: method === 'POST' ? 'POST' : 'GET',
        url,
        headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
        ...(method === 'POST' ? { payload: '{}' } : {}),
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await h.app.close();
    }
  });

  it('has no operator ways at all while the operator area is off', async () => {
    const h = harness(null);
    try {
      const res = await sessionState(h, undefined, OPERATOR_HOST);
      expect(res.statusCode).toBe(404);
    } finally {
      await h.app.close();
    }
  });

  // Hinter dem Türsteher kennt die Prüfung des Rechnernamens zwei Namen (ADR 0064 Nachtrag, ADR 0070 Punkt 1).
  it('lets the operator host name through the host check behind the proxy', async () => {
    const proxy = '10.154.0.2';
    const h = harness({}, { trustedProxy: proxy, publicHost: RESTAURANT_HOST });
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, {
        remoteAddress: proxy,
        headers: { 'x-forwarded-for': SOURCE },
      });
      expect(res.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  });
});

// Gleiche Site: Eine Seite auf dem Restaurant-Namen könnte Anfragen an den Betreiber-Namen schicken. Die Herkunft
// wird deshalb streng und als Ganzes verglichen (ADR 0070 Punkt 2 „CSRF“, Risiken „Gleiche Site“).
describe('state-changing operator requests need exactly the expected origin', () => {
  it.each([
    ['a missing Origin', { origin: '' }],
    ['the Origin of the restaurant host name', { origin: `https://${RESTAURANT_HOST}` }],
    ['an Origin with a wrong port', { origin: `${ORIGIN}:8443` }],
    ['an Origin with the default port written out', { origin: `${ORIGIN}:443` }],
    ['an Origin over http', { origin: `http://${OPERATOR_HOST}` }],
    ['Sec-Fetch-Site same-site', { 'sec-fetch-site': 'same-site' }],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses a sign-in with %s (403) before any check', async (_label, headers) => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const cleaned = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== ''));
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/operator/session',
        remoteAddress: SOURCE,
        headers: {
          host: OPERATOR_HOST,
          'content-type': 'application/json',
          ...('origin' in headers ? {} : { origin: ORIGIN }),
          ...cleaned,
        },
        payload: JSON.stringify({
          login: account.login,
          password: TEST_PASSWORD,
          code: codeOf(account, h.clock),
        }),
      });
      expect(res.statusCode).toBe(403);
      expect(setCookies(res)).toEqual([]);
      expect(await auditActions(account.accountId)).toEqual(['operator.account_created']);
    } finally {
      await h.app.close();
    }
  });

  it('accepts Sec-Fetch-Site same-origin with the expected Origin', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, { headers: { 'sec-fetch-site': 'same-origin' } });
      expect(res.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  });

  it('refuses a sign-in that is not JSON', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, {
        headers: { 'content-type': 'text/plain' },
        payload: `login=${account.login}`,
      });
      expect(res.statusCode).toBe(415);
      expect(await auditActions(account.accountId)).toEqual(['operator.account_created']);
    } finally {
      await h.app.close();
    }
  });

  it('expects the port in the Origin when the operator area runs on another HTTPS port', async () => {
    const h = harness({ port: 8443 });
    try {
      const account = await createAccount(h.clock);
      const withoutPort = await signIn(h, account);
      expect(withoutPort.statusCode).toBe(403);
      const withPort = await signIn(h, account, { headers: { origin: `${ORIGIN}:8443` } });
      expect(withPort.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  });

  it('refuses a sign-out without the expected Origin and keeps the session', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      const res = await signOut(h, cookie, { origin: `https://${RESTAURANT_HOST}` });
      expect(res.statusCode).toBe(403);
      expect((await sessionState(h, cookie)).statusCode).toBe(200);
    } finally {
      await h.app.close();
    }
  });
});

describe('operator session cookie', () => {
  it('is a host-only session cookie that is HttpOnly, Secure and SameSite=Strict', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account);
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      const cookies = setCookies(res);
      expect(cookies).toHaveLength(1);
      const [pair = '', ...attributes] = (cookies[0] ?? '').split(';').map((p) => p.trim());
      const [name, value = ''] = pair.split('=');
      expect(name).toBe(COOKIE_NAME);
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const lower = attributes.map((a) => a.toLowerCase());
      expect(lower).toEqual(
        expect.arrayContaining(['path=/', 'httponly', 'secure', 'samesite=strict']),
      );
      expect(lower.some((a) => a.startsWith('domain='))).toBe(false);
      expect(lower.some((a) => a.startsWith('max-age='))).toBe(false);
      expect(lower.some((a) => a.startsWith('expires='))).toBe(false);
    } finally {
      await h.app.close();
    }
  });

  it('is the only way to the session: the token is in no body', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      const token = cookie.split('=')[1] ?? '';
      const state = await sessionState(h, cookie);
      expect(state.statusCode).toBe(200);
      expect(state.body).not.toContain(token);
    } finally {
      await h.app.close();
    }
  });
});

describe('operator session lifetime', () => {
  it('answers 401 without a session', async () => {
    const h = harness();
    try {
      expect((await sessionState(h, undefined)).statusCode).toBe(401);
      expect((await sessionState(h, `${COOKIE_NAME}=${'a'.repeat(43)}`)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends after 30 minutes without a request', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      h.clock.advance(29 * MINUTE);
      expect((await sessionState(h, cookie)).statusCode).toBe(200);
      h.clock.advance(30 * MINUTE);
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends after 8 hours even with regular requests', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      for (let minutes = 20; minutes < 8 * 60; minutes += 20) {
        h.clock.advance(20 * MINUTE);
        expect((await sessionState(h, cookie)).statusCode).toBe(200);
      }
      h.clock.advance(20 * MINUTE);
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends on sign-out, clears the cookie with the same attributes and writes signed_out', async () => {
    const h = harness();
    try {
      const { account, cookie } = await signedIn(h);
      const res = await signOut(h, cookie);
      expect(res.statusCode).toBe(204);
      const cleared = setCookies(res).find((c) => c.startsWith(`${COOKIE_NAME}=`)) ?? '';
      const lower = cleared.toLowerCase();
      expect(lower.startsWith(`${COOKIE_NAME.toLowerCase()}=;`)).toBe(true);
      for (const attribute of ['path=/', 'httponly', 'secure', 'samesite=strict']) {
        expect(lower).toContain(attribute);
      }
      expect(lower).not.toContain('domain=');
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
      expect((await auditActions(account.accountId)).at(-1)).toBe('operator.signed_out');
    } finally {
      await h.app.close();
    }
  });

  it('offers no sign-out over GET', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/operator/session/end',
        headers: { host: OPERATOR_HOST, cookie },
      });
      expect(res.statusCode).toBe(404);
      expect((await sessionState(h, cookie)).statusCode).toBe(200);
    } finally {
      await h.app.close();
    }
  });

  // Der Befehl läuft als eigener Prozess und erreicht den Arbeitsspeicher nicht; die Sitzung endet über die
  // Kontozeile, die jede Anfrage liest.
  it('ends when the password is reset by the command', async () => {
    const h = harness();
    try {
      const { account, cookie } = await signedIn(h);
      h.clock.advance(MINUTE);
      await resetOperatorPassword(
        { login: account.login, password: WRONG_PASSWORD },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      );
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends when the account is disabled by the command', async () => {
    const h = harness();
    try {
      const { account, cookie } = await signedIn(h);
      h.clock.advance(MINUTE);
      await disableOperatorAccount(
        { login: account.login },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      );
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends when the account is hard-locked', async () => {
    const h = harness();
    try {
      const { account, cookie } = await signedIn(h);
      for (let i = 0; i < 5; i += 1) {
        const res = await signIn(h, account, {
          code: wrongCodeOf(account, h.clock),
          remoteAddress: `198.51.100.${20 + i}`,
        });
        expect(res.statusCode).toBe(401);
      }
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });
});

describe('operator and restaurant sessions stay apart', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('a restaurant session does not reach the operator session', async () => {
    const h = harness();
    try {
      const restaurant = await seedSignedInSession(migrator, { role: 'owner' });
      expect((await sessionState(h, restaurant.cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('an operator session does not reach restaurant ways under the restaurant host name', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/orders',
        headers: { host: RESTAURANT_HOST, cookie },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('an operator session does not reach restaurant ways under the operator host name', async () => {
    const h = harness();
    try {
      const { cookie } = await signedIn(h);
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/orders',
        headers: { host: OPERATOR_HOST, cookie },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await h.app.close();
    }
  });

  it('a restaurant session does not reach operator ways under the restaurant host name', async () => {
    const h = harness();
    try {
      const restaurant = await seedSignedInSession(migrator, { role: 'owner' });
      expect((await sessionState(h, restaurant.cookie, RESTAURANT_HOST)).statusCode).toBe(404);
    } finally {
      await h.app.close();
    }
  });
});

// Wer von außen probiert, erfährt aus der Antwort nicht, welcher Teil gestimmt hat (ADR 0070 Punkt 4).
describe('every failed operator sign-in gets the same answer', () => {
  it('for unknown name, wrong password, wrong code, disabled, hard lock and pause', async () => {
    const h = harness();
    try {
      const responses: LightMyRequestResponse[] = [];
      const plain = await createAccount(h.clock);
      responses.push(await signIn(h, plain, { login: `op.${randomUUID().slice(0, 8)}` }));
      responses.push(await signIn(h, plain, { password: WRONG_PASSWORD }));
      responses.push(await signIn(h, plain, { code: wrongCodeOf(plain, h.clock) }));

      const disabled = await createAccount(h.clock);
      await disableOperatorAccount(
        { login: disabled.login },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      );
      responses.push(await signIn(h, disabled, { remoteAddress: '198.51.100.30' }));

      const locked = await createAccount(h.clock);
      for (let i = 0; i < 5; i += 1) {
        await signIn(h, locked, {
          code: wrongCodeOf(locked, h.clock),
          remoteAddress: `198.51.100.${40 + i}`,
        });
      }
      responses.push(await signIn(h, locked, { remoteAddress: '198.51.100.50' }));

      const paused = await createAccount(h.clock);
      for (let i = 0; i < 10; i += 1) {
        await signIn(h, paused, { password: WRONG_PASSWORD, remoteAddress: '198.51.100.60' });
      }
      h.clock.advance(MINUTE + 1);
      responses.push(await signIn(h, paused, { remoteAddress: '198.51.100.60' }));

      for (const res of responses) {
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'sign_in_failed' });
        expect(setCookies(res)).toEqual([]);
      }
      expect(new Set(responses.map((res) => res.body)).size).toBe(1);
    } finally {
      await h.app.close();
    }
  }, 60_000);

  it('refuses a malformed body with 400 and writes nothing', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account, {
        payload: JSON.stringify({ login: account.login, password: TEST_PASSWORD, extra: 1 }),
      });
      expect(res.statusCode).toBe(400);
      expect(await auditActions(account.accountId)).toEqual(['operator.account_created']);
    } finally {
      await h.app.close();
    }
  });
});

describe('brakes in front of the operator sign-in', () => {
  it('use the numbers of ADR 0070', () => {
    expect(OPERATOR_SIGN_IN_PER_SOURCE_LIMIT).toBe(10);
    expect(OPERATOR_SIGN_IN_FAILURE_CAP).toBe(30);
  });

  it('answer 429 after ten requests a minute from one source, without an audit line', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      for (let i = 0; i < OPERATOR_SIGN_IN_PER_SOURCE_LIMIT; i += 1) {
        await signIn(h, account, { password: WRONG_PASSWORD });
      }
      const before = await auditActions(account.accountId);
      const res = await signIn(h, account);
      expect(res.statusCode).toBe(429);
      expect(await auditActions(account.accountId)).toEqual(before);
      // Eine andere Herkunft hat ihr eigenes Budget und ist auch nicht pausiert.
      const other = await signIn(h, account, { remoteAddress: '198.51.100.99' });
      expect(other.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  }, 60_000);

  // Herkunft bei IPv6 ist das /64-Netz: Ein Anschluss kann sonst mit jeder Anfrage eine neue Adresse nehmen.
  it('pause a whole IPv6 /64 after ten wrong passwords, but not the neighbouring /64', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      for (let i = 0; i < 10; i += 1) {
        await signIn(h, account, {
          password: WRONG_PASSWORD,
          remoteAddress: `2001:db8:1:2::${(i + 1).toString(16)}`,
        });
      }
      h.clock.advance(MINUTE + 1);
      const sameNet = await signIn(h, account, { remoteAddress: '2001:db8:1:2:ffff::1' });
      expect(sameNet.statusCode).toBe(401);
      expect((await auditActions(account.accountId)).at(-1)).toBe('operator.sign_in_paused');
      const otherNet = await signIn(h, account, { remoteAddress: '2001:db8:1:3::1' });
      expect(otherNet.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  }, 60_000);

  it('count only failures for the shared cap, then answer 429 to all and report once', async () => {
    const h = harness({ signInLimits: { failureCap: 3 } });
    try {
      const account = await createAccount(h.clock);
      expect((await signIn(h, account, { password: WRONG_PASSWORD })).statusCode).toBe(401);
      expect(
        (await signIn(h, account, { password: WRONG_PASSWORD, remoteAddress: '198.51.100.71' }))
          .statusCode,
      ).toBe(401);
      // Zwei Erfolge zählen nicht zum Deckel.
      expect(
        (
          await signIn(h, account, {
            remoteAddress: '198.51.100.72',
            code: codeOf(account, h.clock),
          })
        ).statusCode,
      ).toBe(204);
      expect(
        (
          await signIn(h, account, {
            remoteAddress: '198.51.100.73',
            code: codeOf(account, h.clock, 1),
          })
        ).statusCode,
      ).toBe(204);
      expect(h.reports).toEqual([]);
      expect(
        (await signIn(h, account, { password: WRONG_PASSWORD, remoteAddress: '198.51.100.74' }))
          .statusCode,
      ).toBe(401);

      const before = await auditActions(account.accountId);
      const capped = await signIn(h, account, { remoteAddress: '198.51.100.75' });
      expect(capped.statusCode).toBe(429);
      await signIn(h, account, { remoteAddress: '198.51.100.76' });
      expect(await auditActions(account.accountId)).toEqual(before);

      const capReports = h.reports.filter((r) => r.kind === 'server.operator_sign_in_cap');
      expect(capReports).toHaveLength(1);
      const reportText = JSON.stringify(capReports);
      for (const secret of [account.login, account.accountId, SOURCE, '198.51.100.74']) {
        expect(reportText).not.toContain(secret);
      }

      h.clock.advance(MINUTE);
      const nextMinute = await signIn(h, account, { remoteAddress: '198.51.100.77' });
      expect(nextMinute.statusCode).toBe(204);
    } finally {
      await h.app.close();
    }
  }, 60_000);
});

describe('logs of the operator ways', () => {
  it('carry neither name, password, code, token nor source address', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const wrongCode = wrongCodeOf(account, h.clock);
      await signIn(h, account, { password: WRONG_PASSWORD });
      await signIn(h, account, { code: wrongCode });
      const code = codeOf(account, h.clock);
      const ok = await signIn(h, account, { code });
      const cookie = sessionCookie(ok);
      await sessionState(h, cookie);
      await signOut(h, cookie);
      expect(h.logLines.length).toBeGreaterThan(0);
      // Zeitstempel und Antwortdauer sind Zufallsziffern und könnten einen Code zufällig enthalten.
      const text = h.logLines
        .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
        .join('\n');
      for (const secret of [
        account.login,
        TEST_PASSWORD,
        WRONG_PASSWORD,
        code,
        wrongCode,
        cookie.split('=')[1] ?? '',
        SOURCE,
      ]) {
        expect(text).not.toContain(secret);
      }
    } finally {
      await h.app.close();
    }
  });
});
