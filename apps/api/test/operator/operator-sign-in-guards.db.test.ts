import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createOperatorAccount, unlockOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt, verifyOperatorPassword } from '@fluvo/core/operator-auth';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';

// Schutz der Betreiber-Anmeldung jenseits der Bremsen (ADR 0070 Punkt 1 bis 4): hoechstens eine Passwortpruefung
// gleichzeitig, die Sicherheits-Kopfzeilen des Betreiber-Namens ohne CORS, und eine Sitzung, die eine harte Sperre
// beendet hat, lebt durch das Freigeben nicht wieder auf. Gegen echtes PostgreSQL; Namen unter `.test` und Adressen
// aus den Dokumentationsbereichen sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_ORIGIN = 'https://app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const COOKIE_NAME = '__Host-flovu_operator';
const SOURCE = '198.51.100.7';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 01';
const START = new Date('2026-12-09T10:00:00.000Z');
const STEP_MS = 30 * 1000;
const MINUTE = 60 * 1000;

interface Account {
  readonly login: string;
  readonly secret: Buffer;
}

function app(
  clock: MovableClock,
  operator: Partial<NonNullable<BuildAppOptions['operator']>> = {},
  extra: Partial<BuildAppOptions> = {},
): FastifyInstance {
  return buildApp({
    deps: clock.deps,
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, ...operator },
    ...extra,
  });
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
  clock.advance(STEP_MS * 2);
  return { login, secret };
}

function codeOf(account: Account, clock: MovableClock): string {
  return totpCodeAt(account.secret, totpStepAt(clock.deps.now()));
}

function wrongCodeOf(account: Account, clock: MovableClock): string {
  return String((Number(codeOf(account, clock)) + 1) % 1_000_000).padStart(6, '0');
}

function signIn(
  server: FastifyInstance,
  clock: MovableClock,
  account: Account,
  options: { readonly code?: string; readonly remoteAddress?: string } = {},
): Promise<LightMyRequestResponse> {
  return server.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: options.remoteAddress ?? SOURCE,
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({
      login: account.login,
      password: TEST_PASSWORD,
      code: options.code ?? codeOf(account, clock),
    }),
  });
}

function sessionCookie(res: LightMyRequestResponse): string {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const cookie = cookies.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return cookie.split(';', 1)[0] ?? '';
}

function sessionState(server: FastifyInstance, cookie: string): Promise<LightMyRequestResponse> {
  return server.inject({
    method: 'GET',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, cookie },
  });
}

// Eine Passwortpruefung, die der Test anhaelt: Sie meldet ihren Beginn und rechnet erst nach `release` die echte
// Pruefung.
function heldPasswordCheck() {
  let calls = 0;
  let entered: () => void = () => undefined;
  let release: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    verifyPassword: async (password: string, stored: string): Promise<boolean> => {
      calls += 1;
      entered();
      await gate;
      return verifyOperatorPassword(password, stored);
    },
    started,
    release: () => release(),
    calls: () => calls,
  };
}

describe('at most one password check at a time', () => {
  it('answers 429 to a second sign-in while a check runs and starts no second check', async () => {
    const clock = movableClock(START);
    const held = heldPasswordCheck();
    const server = app(clock, { verifyPassword: held.verifyPassword });
    try {
      const account = await createAccount(clock);
      const first = signIn(server, clock, account);
      await held.started;
      const second = await signIn(server, clock, account, { remoteAddress: '198.51.100.8' });
      expect(second.statusCode).toBe(429);
      expect(held.calls()).toBe(1);
      held.release();
      expect((await first).statusCode).toBe(204);
      // Danach ist der Platz wieder frei.
      clock.advance(STEP_MS);
      const third = await signIn(server, clock, account, { remoteAddress: '198.51.100.9' });
      expect(third.statusCode).toBe(204);
      expect(held.calls()).toBe(2);
    } finally {
      held.release();
      await server.close();
    }
  });
});

// ADR 0070 Punkt 1 „Sicherheits-Header auf dem Betreiber-Namen“: dieselbe CSP, dazu COOP, CORP und `X-Robots-Tag`;
// `FLOVU_CORS_ORIGINS` gilt dort nicht, es gibt nie `Access-Control-Allow-*`.
describe('security headers under the operator host name', () => {
  function expectOperatorHeaders(res: LightMyRequestResponse): void {
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(String(res.headers['content-security-policy'])).toContain("default-src 'self'");
    expect(Object.keys(res.headers).filter((name) => name.startsWith('access-control-'))).toEqual(
      [],
    );
  }

  it('are set on every answer and never allow CORS, even for an allowed origin', async () => {
    const clock = movableClock(START);
    const server = app(clock, {}, { corsOrigins: new Set([ORIGIN, RESTAURANT_ORIGIN]) });
    try {
      const account = await createAccount(clock);
      const signedIn = await signIn(server, clock, account);
      expect(signedIn.statusCode).toBe(204);
      expectOperatorHeaders(signedIn);

      const state = await server.inject({
        method: 'GET',
        url: '/api/operator/session',
        headers: { host: OPERATOR_HOST, origin: RESTAURANT_ORIGIN },
      });
      expect(state.statusCode).toBe(401);
      expectOperatorHeaders(state);

      const preflight = await server.inject({
        method: 'OPTIONS',
        url: '/api/operator/session',
        headers: {
          host: OPERATOR_HOST,
          origin: RESTAURANT_ORIGIN,
          'access-control-request-method': 'POST',
        },
      });
      expect(preflight.statusCode).not.toBe(204);
      expectOperatorHeaders(preflight);

      const unknown = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: OPERATOR_HOST },
      });
      expect(unknown.statusCode).toBe(404);
      expectOperatorHeaders(unknown);
    } finally {
      await server.close();
    }
  });

  it('stay off the restaurant host name, which keeps its CORS', async () => {
    const clock = movableClock(START);
    const server = app(clock, {}, { corsOrigins: new Set([RESTAURANT_ORIGIN]) });
    try {
      const res = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: 'app.flovu.test', origin: RESTAURANT_ORIGIN },
      });
      expect(res.headers['access-control-allow-origin']).toBe(RESTAURANT_ORIGIN);
      expect(res.headers['x-robots-tag']).toBeUndefined();
      expect(res.headers['cross-origin-opener-policy']).toBeUndefined();
    } finally {
      await server.close();
    }
  });
});

// Die harte Sperre beendet laufende Sitzungen. Das Freigeben per Befehl hebt nur die Sperre auf; eine Sitzung von
// vorher bleibt tot, der Betreiber meldet sich neu an.
describe('unlocking after a hard lock', () => {
  async function lockedWithSession(clock: MovableClock, server: FastifyInstance) {
    const account = await createAccount(clock);
    const res = await signIn(server, clock, account);
    expect(res.statusCode).toBe(204);
    const cookie = sessionCookie(res);
    for (let i = 0; i < 5; i += 1) {
      const wrong = await signIn(server, clock, account, {
        code: wrongCodeOf(account, clock),
        remoteAddress: `198.51.100.${20 + i}`,
      });
      expect(wrong.statusCode).toBe(401);
    }
    return { account, cookie };
  }

  it('does not revive a session that the lock ended and that was seen as ended', async () => {
    const clock = movableClock(START);
    const server = app(clock);
    try {
      const { account, cookie } = await lockedWithSession(clock, server);
      expect((await sessionState(server, cookie)).statusCode).toBe(401);
      clock.advance(MINUTE);
      const unlocked = await unlockOperatorAccount(
        { login: account.login },
        { ...clock.deps, totpKey: TOTP_KEY },
      );
      expect(unlocked).toEqual({ ok: true });
      expect((await sessionState(server, cookie)).statusCode).toBe(401);
      // Neu anmelden geht.
      clock.advance(STEP_MS);
      expect(
        (await signIn(server, clock, account, { remoteAddress: '198.51.100.40' })).statusCode,
      ).toBe(204);
    } finally {
      await server.close();
    }
  });

  it('does not revive a session that made no request between lock and unlock', async () => {
    const clock = movableClock(START);
    const server = app(clock);
    try {
      const { account, cookie } = await lockedWithSession(clock, server);
      clock.advance(MINUTE);
      await unlockOperatorAccount({ login: account.login }, { ...clock.deps, totpKey: TOTP_KEY });
      expect((await sessionState(server, cookie)).statusCode).toBe(401);
    } finally {
      await server.close();
    }
  });
});
