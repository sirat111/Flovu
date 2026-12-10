import { randomBytes } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import { createOperatorSessions, type OperatorSessions } from '@fluvo/core/operator-auth';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OPERATOR_COOKIE_NAME,
  operatorSessionOf,
  requireOperatorSession,
} from '../../src/operator/session-guard.js';

// Sitzungspruefung des Betreiber-Bereichs als eigener Baustein (ADR 0071 Punkt 2): Ein Bereich registriert seine
// Wege in einer eigenen Datei und haengt die Pruefung davor. Ohne gueltige Sitzung antwortet sie 401 und der Weg laeuft
// nicht; mit Sitzung, deren Konto noch gilt, laeuft er und kennt das Konto. Gilt das Konto nicht mehr (abgeschaltet,
// gesperrt, Zugang neu gesetzt), faellt die Sitzung aus dem Speicher. Die Kontopruefung wird hier ersetzt; den Weg ueber
// die Datenbank belegen die Tests der Anmelde-Wege. Konto-Kennungen sind erfunden.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const MARK = '2026-12-10T09:00:00.000Z';
const NOW = new Date('2026-12-10T10:00:00.000Z');

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

interface Harness {
  readonly app: FastifyInstance;
  readonly sessions: OperatorSessions;
  readonly reached: string[];
}

async function harness(accountUsable: boolean): Promise<Harness> {
  const sessions = createOperatorSessions({ randomBytes });
  const reached: string[] = [];
  const instance = fastify();
  await instance.register(fastifyCookie);
  // Ein Bereich in eigener Datei: nur Pruefung und Weg.
  await instance.register(async (area) => {
    area.addHook(
      'onRequest',
      requireOperatorSession({
        sessions,
        now: () => NOW,
        checkSession: () => Promise.resolve(accountUsable),
      }),
    );
    area.get('/customers', async (request) => {
      const session = operatorSessionOf(request);
      reached.push(session.accountId);
      return { ok: true };
    });
  });
  app = instance;
  return { app: instance, sessions, reached };
}

function get(h: Harness, cookie?: string) {
  return h.app.inject({
    method: 'GET',
    url: '/customers',
    ...(cookie === undefined ? {} : { headers: { cookie } }),
  });
}

describe('requireOperatorSession', () => {
  it('answers 401 without a cookie and does not reach the route', async () => {
    const h = await harness(true);
    const res = await get(h);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(h.reached).toEqual([]);
  });

  it('answers 401 for an empty cookie', async () => {
    const h = await harness(true);
    const res = await get(h, `${OPERATOR_COOKIE_NAME}=`);
    expect(res.statusCode).toBe(401);
    expect(h.reached).toEqual([]);
  });

  it('answers 401 for an unknown token', async () => {
    const h = await harness(true);
    const res = await get(h, `${OPERATOR_COOKIE_NAME}=${randomBytes(32).toString('base64url')}`);
    expect(res.statusCode).toBe(401);
    expect(h.reached).toEqual([]);
  });

  it('lets a live session through and hands the account to the route', async () => {
    const h = await harness(true);
    const token = h.sessions.start({ accountId: ACCOUNT_ID, credentialsMark: MARK }, NOW);
    const res = await get(h, `${OPERATOR_COOKIE_NAME}=${token}`);
    expect(res.statusCode).toBe(200);
    expect(h.reached).toEqual([ACCOUNT_ID]);
  });

  it('ends a session whose account no longer holds and answers 401', async () => {
    const h = await harness(false);
    const token = h.sessions.start({ accountId: ACCOUNT_ID, credentialsMark: MARK }, NOW);
    const res = await get(h, `${OPERATOR_COOKIE_NAME}=${token}`);
    expect(res.statusCode).toBe(401);
    expect(h.reached).toEqual([]);
    expect(h.sessions.size()).toBe(0);
  });
});

describe('operatorSessionOf', () => {
  it('throws on a route without the guard', async () => {
    const instance = fastify();
    instance.get('/unguarded', async (request) => {
      operatorSessionOf(request);
      return { ok: true };
    });
    app = instance;
    const res = await instance.inject({ method: 'GET', url: '/unguarded' });
    expect(res.statusCode).toBe(500);
  });
});
