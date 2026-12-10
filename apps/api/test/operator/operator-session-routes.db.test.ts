import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createOperatorAccount, resetOperatorPassword } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { closeQuietly, connectMigrator } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';

// Sitzungswechsel, Abmelden und Meldungen der Betreiber-Anmeldung (ADR 0071 Punkt 2 und 4): Eine neue Anmeldung
// beendet die Sitzung, die der Browser schon mitbringt; das Abmelden braucht keinen Inhalt; der Eintritt der harten
// Sperre und ein Schluessel, der das Geheimnis nicht oeffnet, gehen an den Meldepunkt, ohne dass sich die Antwort an
// den Browser unterscheidet. Gegen echtes PostgreSQL; Namen unter `.test` und Adressen aus den
// Dokumentationsbereichen sind erfunden.

const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const COOKIE_NAME = '__Host-flovu_operator';
const SOURCE = '198.51.100.7';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 01';
const OTHER_TEST_PASSWORD = 'anderes erfundenes Passwort 02';
const START = new Date('2026-12-09T10:00:00.000Z');
const STEP_MS = 30 * 1000;

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly reports: ErrorReport[];
  readonly logs: string[];
}

function harness(operator: Partial<NonNullable<BuildAppOptions['operator']>> = {}): Harness {
  const clock = movableClock(START);
  const reports: ErrorReport[] = [];
  const logs: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'warn', stream: { write: (line: string) => void logs.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY, ...operator },
  });
  return { app, clock, reports, logs };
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
  return { accountId: result.accountId, login, secret };
}

function codeOf(account: Pick<Account, 'secret'>, clock: MovableClock, offset = 0): string {
  return totpCodeAt(account.secret, totpStepAt(clock.deps.now()) + offset);
}

function wrongCodeOf(account: Pick<Account, 'secret'>, clock: MovableClock): string {
  return String((Number(codeOf(account, clock)) + 1) % 1_000_000).padStart(6, '0');
}

function signIn(
  h: Harness,
  account: Pick<Account, 'login' | 'secret'>,
  options: { code?: string; cookie?: string; remoteAddress?: string } = {},
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: options.remoteAddress ?? SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
    },
    payload: JSON.stringify({
      login: account.login,
      password: TEST_PASSWORD,
      code: options.code ?? codeOf(account, h.clock),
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

function sessionState(h: Harness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, cookie },
  });
}

function signOut(h: Harness, cookie: string, payload?: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json', cookie },
    ...(payload === undefined ? {} : { payload }),
  });
}

describe('a new operator sign-in', () => {
  it('ends the session the browser already brings along', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const first = sessionCookie(await signIn(h, account));
      const second = await signIn(h, account, { code: codeOf(account, h.clock, 1), cookie: first });
      expect(second.statusCode).toBe(204);
      expect((await sessionState(h, first)).statusCode).toBe(401);
      expect((await sessionState(h, sessionCookie(second))).statusCode).toBe(200);
    } finally {
      await h.app.close();
    }
  });
});

describe('operator sign-out', () => {
  it.each([
    ['an empty body', ''],
    ['no body at all', undefined],
    ['an empty object', '{}'],
  ])('ends the session with %s', async (_label, payload) => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const cookie = sessionCookie(await signIn(h, account));
      expect((await signOut(h, cookie, payload)).statusCode).toBe(204);
      expect((await sessionState(h, cookie)).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });
});

describe('reports of the operator sign-in', () => {
  it('report the beginning of the hard lock once, without account and source', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const answers: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await signIn(h, account, {
          code: wrongCodeOf(account, h.clock),
          remoteAddress: `198.51.100.${80 + i}`,
        });
        answers.push(`${res.statusCode} ${res.body}`);
        expect(h.reports.filter((r) => r.kind === 'server.operator_locked')).toHaveLength(
          i === 4 ? 1 : 0,
        );
      }
      expect(new Set(answers).size).toBe(1);
      const locked = h.reports.filter((r) => r.kind === 'server.operator_locked');
      expect(locked[0]).toMatchObject({ error_type: 'hard_lock_entered' });
      const text = JSON.stringify(locked);
      for (const secret of [account.login, account.accountId, '198.51.100.84']) {
        expect(text).not.toContain(secret);
      }
    } finally {
      await h.app.close();
    }
  });

  it('answer a key that does not open the secret like any failed attempt and report it by its own error type', async () => {
    const account = await createAccount(movableClock(START));
    const h = harness({ totpKey: Buffer.alloc(32, 0x11) });
    try {
      h.clock.advance(STEP_MS * 2);
      const mismatch = await signIn(h, account);
      const unknown = await signIn(
        h,
        { login: `op.${randomUUID().slice(0, 8)}`, secret: account.secret },
        { remoteAddress: '198.51.100.8' },
      );
      expect(mismatch.statusCode).toBe(401);
      expect(`${mismatch.statusCode} ${mismatch.body}`).toBe(
        `${unknown.statusCode} ${unknown.body}`,
      );
      expect(h.reports).toEqual([
        expect.objectContaining({
          kind: 'server.unexpected',
          error_type: 'OperatorTotpKeyMismatch',
        }),
      ]);
      expect(h.logs.filter((line) => line.includes('operator.totp_key_mismatch'))).toHaveLength(1);
      const text = JSON.stringify(h.reports) + h.logs.join('');
      for (const secret of [account.login, account.accountId, SOURCE]) {
        expect(text).not.toContain(secret);
      }
    } finally {
      await h.app.close();
    }
  });
});

// Ein Neusetzen des Zugangs, das nach der Anmeldung fertig wird, beendet die Sitzung, auch wenn seine Uhr nicht nach
// ihrem Beginn liegt: Der Befehl nimmt seine Zeit, bevor er auf die Kontozeile wartet.
describe('a credentials reset that lands right after the sign-in', () => {
  it('ends the session when it lands at the very moment the session begins', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const res = await signIn(h, account);
      expect(res.statusCode).toBe(204);
      const reset = await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      );
      expect(reset).toEqual({ ok: true });
      expect((await sessionState(h, sessionCookie(res))).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });

  it('ends the session when the command took its time before the sign-in began', async () => {
    const h = harness();
    try {
      const account = await createAccount(h.clock);
      const commandClock = movableClock(START);
      commandClock.advance(STEP_MS);
      const res = await signIn(h, account);
      expect(res.statusCode).toBe(204);
      const reset = await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        { ...commandClock.deps, totpKey: TOTP_KEY },
      );
      expect(reset).toEqual({ ok: true });
      expect((await sessionState(h, sessionCookie(res))).statusCode).toBe(401);
    } finally {
      await h.app.close();
    }
  });
});

// Der eigene Leser fuer leere JSON-Inhalte gilt nur unter `/api/operator`. Ist der Bereich an, antwortet ein
// Restaurant-Weg auf einen leeren JSON-Inhalt genau wie ohne ihn.
describe('an empty JSON body on a restaurant route with the operator area switched on', () => {
  it('gets the same answer as without the operator area', async () => {
    const migrator = await connectMigrator();
    const plain = buildApp({ log: { level: 'warn', stream: { write: () => undefined } } });
    const h = harness();
    try {
      const session = await seedSignedInSession(migrator, { role: 'annahme' });
      const send = (app: FastifyInstance): Promise<LightMyRequestResponse> =>
        app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie, 'content-type': 'application/json' },
          payload: '',
        });
      const before = await send(plain);
      const after = await send(h.app);
      expect(before.statusCode).toBe(400);
      expect({ status: after.statusCode, body: after.json<unknown>() }).toEqual({
        status: before.statusCode,
        body: before.json<unknown>(),
      });
    } finally {
      await plain.close();
      await h.app.close();
      await closeQuietly(migrator);
    }
  });
});
