import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createOperatorSessions,
  OPERATOR_SESSION_ABSOLUTE_MS,
  OPERATOR_SESSION_IDLE_MS,
} from '@fluvo/core/operator-auth';

// Sitzungen des Betreiber-Bereichs (ADR 0070 Punkt 2): 32 Zufallsbytes als base64url, nur im Arbeitsspeicher und nur
// als Hash. Leerlauf 30 Minuten, absolut 8 Stunden ab Anmeldung; jede Nutzung verlängert den Leerlauf, nie den Deckel.
// Höchstens 5 Sitzungen je Konto (die älteste fällt weg), höchstens 50 insgesamt. Die Uhr wird hereingereicht.

const START = new Date('2026-12-09T08:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-000000000001';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-000000000002';
// Stand der Zugangsdaten bei der Anmeldung, wie ihn `signInOperator` liefert.
const MARK = '2026-12-09 07:00:00+00';
const signedIn = (accountId: string) => ({ accountId, credentialsMark: MARK });
const MINUTE = 60 * 1000;
const at = (ms: number): Date => new Date(START.getTime() + ms);
const deps = { randomBytes: (size: number) => randomBytes(size) };

describe('createOperatorSessions', () => {
  it('uses the times of ADR 0070', () => {
    expect(OPERATOR_SESSION_IDLE_MS).toBe(30 * MINUTE);
    expect(OPERATOR_SESSION_ABSOLUTE_MS).toBe(8 * 60 * MINUTE);
  });

  it('starts a session with 32 random bytes in base64url', () => {
    const sizes: number[] = [];
    const sessions = createOperatorSessions({
      randomBytes: (size) => {
        sizes.push(size);
        return Buffer.alloc(size, 9);
      },
    });
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(sizes).toEqual([32]);
    expect(token).toBe(Buffer.alloc(32, 9).toString('base64url'));
  });

  it('resolves a started session to its account and its credentials mark', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(sessions.resolve(token, at(MINUTE))).toEqual({
      accountId: ACCOUNT,
      credentialsMark: MARK,
    });
  });

  it('knows no unknown token', () => {
    const sessions = createOperatorSessions(deps);
    sessions.start(signedIn(ACCOUNT), START);
    expect(sessions.resolve('unbekannt', START)).toBeNull();
  });

  it('keeps only a hash of the token', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    const keys = sessions.storedKeys();
    expect(keys).toHaveLength(1);
    expect(keys.some((key) => key.includes(token))).toBe(false);
    expect(keys).toContain(createHash('sha256').update(token).digest('base64url'));
  });

  it('ends after 30 minutes without a request', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(sessions.resolve(token, at(30 * MINUTE))).toBeNull();
  });

  it('is still valid just before 30 minutes without a request', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(sessions.resolve(token, at(30 * MINUTE - 1))).not.toBeNull();
  });

  it('lets every request extend the idle time', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(sessions.resolve(token, at(20 * MINUTE))).not.toBeNull();
    expect(sessions.resolve(token, at(45 * MINUTE))).not.toBeNull();
  });

  it('ends after 8 hours even when used all the time', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    for (let minute = 20; minute < 8 * 60; minute += 20) {
      expect(sessions.resolve(token, at(minute * MINUTE))).not.toBeNull();
    }
    expect(sessions.resolve(token, at(8 * 60 * MINUTE))).toBeNull();
  });

  it('forgets an expired session', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    sessions.resolve(token, at(31 * MINUTE));
    expect(sessions.size()).toBe(0);
  });

  it('ends a session on sign-out', () => {
    const sessions = createOperatorSessions(deps);
    const token = sessions.start(signedIn(ACCOUNT), START);
    sessions.end(token);
    expect(sessions.resolve(token, START)).toBeNull();
  });

  it('drops the oldest of more than five sessions of one account', () => {
    const sessions = createOperatorSessions(deps);
    const tokens = [0, 1, 2, 3, 4, 5].map((i) => sessions.start(signedIn(ACCOUNT), at(i * MINUTE)));
    const now = at(6 * MINUTE);
    expect(sessions.resolve(tokens[0] ?? '', now)).toBeNull();
    for (const token of tokens.slice(1)) expect(sessions.resolve(token, now)).not.toBeNull();
  });

  it('keeps sessions of another account when one account reaches five', () => {
    const sessions = createOperatorSessions(deps);
    const other = sessions.start(signedIn(OTHER_ACCOUNT), START);
    for (let i = 1; i <= 6; i += 1) sessions.start(signedIn(ACCOUNT), at(i * MINUTE));
    expect(sessions.resolve(other, at(7 * MINUTE))).not.toBeNull();
  });

  it('holds no more than 50 sessions in all', () => {
    const sessions = createOperatorSessions(deps);
    for (let i = 0; i < 60; i += 1) {
      sessions.start(
        signedIn(`7e57e57e-0000-4000-8000-${i.toString(16).padStart(12, '0')}`),
        START,
      );
    }
    expect(sessions.size()).toBe(50);
  });
});
