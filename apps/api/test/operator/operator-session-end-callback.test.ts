import { randomBytes } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import { createOperatorSessions } from '@fluvo/core/operator-auth';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { OPERATOR_COOKIE_NAME, requireOperatorSession } from '../../src/operator/session-guard.js';

// Der Rückruf zum Ende einer Betreiber-Sitzung (ADR 0075 Punkt 2) gehört nicht zur Sitzungsprüfung: Wirft er, bleibt
// die Antwort der Prüfung dieselbe, und der Fehler steht im Protokoll. Die Kontoprüfung ist ersetzt; Konto-Kennungen
// sind erfunden.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const MARK = '2026-12-10T09:00:00.000Z';
const NOW = new Date('2026-12-10T10:00:00.000Z');

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('requireOperatorSession with a failing end-of-session callback', () => {
  it('still answers 401, drops the session and logs the failure without token or account', async () => {
    const sessions = createOperatorSessions({ randomBytes });
    const logLines: string[] = [];
    const called: string[] = [];
    const instance = fastify({
      logger: { level: 'warn', stream: { write: (line: string) => void logLines.push(line) } },
    });
    app = instance;
    await instance.register(fastifyCookie);
    await instance.register(async (area) => {
      area.addHook(
        'onRequest',
        requireOperatorSession({
          sessions,
          now: () => NOW,
          checkSession: () => Promise.resolve(false),
          onSessionEnded: (accountId) => {
            called.push(accountId);
            throw new Error('erfundener Fehler im Rueckruf');
          },
        }),
      );
      area.get('/customers', async () => ({ ok: true }));
    });
    const token = sessions.start({ accountId: ACCOUNT_ID, credentialsMark: MARK }, NOW);

    const res = await instance.inject({
      method: 'GET',
      url: '/customers',
      headers: { cookie: `${OPERATOR_COOKIE_NAME}=${token}` },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(called).toEqual([ACCOUNT_ID]);
    expect(sessions.size()).toBe(0);
    const lines = logLines.filter((line) =>
      line.includes('"operator.session_end_callback_failed"'),
    );
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 50,
      event: 'operator.session_end_callback_failed',
    });
    const text = logLines.join('\n');
    for (const secret of [token, ACCOUNT_ID]) expect(text).not.toContain(secret);
  });
});
