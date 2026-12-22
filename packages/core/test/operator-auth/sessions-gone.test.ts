import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createOperatorSessions,
  OPERATOR_SESSION_ABSOLUTE_MS,
  OPERATOR_SESSION_IDLE_MS,
} from '@fluvo/core/operator-auth';

// Eine Betreiber-Sitzung, die nicht ueber `end(token)` endet, meldet ihr Ende dem Rueckruf `onSessionGone` (ADR 0075
// Punkt 2, Nachtrag 2026-12-16 „Ende eines Zugriffs“ Punkt 2): bei Ablauf (Leerlauf 30 Minuten, absolut 8 Stunden),
// wenn eine weitere Anmeldung sie verdraengt (fuenf je Konto, fuenfzig insgesamt) und im Aufraeumen `sweep`. Jede
// Sitzung genau einmal, mit nichts als der Konto-ID: kein Token, kein Hash. `end(token)` meldet nicht; wer abmeldet,
// meldet das Ende selbst. Die Uhr wird hereingereicht.

const START = new Date('2026-12-18T08:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000c1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000c2';
const MARK = '2026-12-18 07:00:00+00';
const MINUTE = 60 * 1000;
const at = (ms: number): Date => new Date(START.getTime() + ms);
const signedIn = (accountId: string) => ({ accountId, credentialsMark: MARK });
const accountNo = (i: number): string =>
  `7e57e57e-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;

// Jeder Aufruf mit allen Argumenten, damit ein Test auch sieht, dass nichts ausser der Konto-ID mitkommt.
function withGoneLog() {
  const gone: unknown[][] = [];
  const sessions = createOperatorSessions({
    randomBytes: (size) => randomBytes(size),
    onSessionGone: (...args: unknown[]) => void gone.push(args),
  });
  return { sessions, gone };
}

describe('the end of an operator session that nobody signed out', () => {
  it('reports an idle session once, with only the account id', () => {
    const { sessions, gone } = withGoneLog();
    const token = sessions.start(signedIn(ACCOUNT), START);
    expect(gone).toEqual([]);
    expect(sessions.resolve(token, at(OPERATOR_SESSION_IDLE_MS))).toBeNull();
    expect(gone).toEqual([[ACCOUNT]]);
    expect(sessions.resolve(token, at(OPERATOR_SESSION_IDLE_MS + MINUTE))).toBeNull();
    sessions.sweep(at(OPERATOR_SESSION_IDLE_MS + 2 * MINUTE));
    expect(gone).toEqual([[ACCOUNT]]);
  });

  it('reports a session at its 8 hour cap even when used all the time', () => {
    const { sessions, gone } = withGoneLog();
    const token = sessions.start(signedIn(ACCOUNT), START);
    for (let minute = 20; minute < 8 * 60; minute += 20) {
      expect(sessions.resolve(token, at(minute * MINUTE))).not.toBeNull();
    }
    expect(gone).toEqual([]);
    expect(sessions.resolve(token, at(OPERATOR_SESSION_ABSOLUTE_MS))).toBeNull();
    expect(gone).toEqual([[ACCOUNT]]);
  });

  it('reports the oldest session of an account when a sixth sign-in displaces it', () => {
    const { sessions, gone } = withGoneLog();
    for (let i = 0; i < 5; i += 1) sessions.start(signedIn(ACCOUNT), at(i * MINUTE));
    sessions.start(signedIn(OTHER_ACCOUNT), at(5 * MINUTE));
    expect(gone).toEqual([]);
    sessions.start(signedIn(ACCOUNT), at(6 * MINUTE));
    expect(gone).toEqual([[ACCOUNT]]);
    expect(sessions.size()).toBe(6);
  });

  it('reports the account whose session the cap of 50 in all displaces', () => {
    const { sessions, gone } = withGoneLog();
    for (let i = 0; i < 50; i += 1) sessions.start(signedIn(accountNo(i)), at(i));
    expect(gone).toEqual([]);
    sessions.start(signedIn(ACCOUNT), at(50));
    expect(gone).toEqual([[accountNo(0)]]);
    expect(sessions.size()).toBe(50);
  });

  it('reports expired sessions that a new sign-in clears away', () => {
    const { sessions, gone } = withGoneLog();
    sessions.start(signedIn(OTHER_ACCOUNT), START);
    sessions.start(signedIn(ACCOUNT), at(OPERATOR_SESSION_IDLE_MS));
    expect(gone).toEqual([[OTHER_ACCOUNT]]);
    expect(sessions.size()).toBe(1);
  });

  it('sweeps every expired session exactly once and leaves the live ones', () => {
    const { sessions, gone } = withGoneLog();
    sessions.start(signedIn(ACCOUNT), START);
    sessions.start(signedIn(OTHER_ACCOUNT), at(MINUTE));
    const live = sessions.start(signedIn(accountNo(7)), at(10 * MINUTE));
    sessions.sweep(at(OPERATOR_SESSION_IDLE_MS + MINUTE));
    expect(gone).toEqual([[ACCOUNT], [OTHER_ACCOUNT]]);
    sessions.sweep(at(OPERATOR_SESSION_IDLE_MS + 2 * MINUTE));
    expect(gone).toEqual([[ACCOUNT], [OTHER_ACCOUNT]]);
    expect(sessions.size()).toBe(1);
    expect(sessions.resolve(live, at(OPERATOR_SESSION_IDLE_MS + 2 * MINUTE))).not.toBeNull();
  });

  it('does not report a sign-out through end(token)', () => {
    const { sessions, gone } = withGoneLog();
    const token = sessions.start(signedIn(ACCOUNT), START);
    sessions.end(token);
    sessions.sweep(at(OPERATOR_SESSION_ABSOLUTE_MS));
    expect(gone).toEqual([]);
  });

  it('keeps working without a callback', () => {
    const sessions = createOperatorSessions({ randomBytes: (size) => randomBytes(size) });
    const token = sessions.start(signedIn(ACCOUNT), START);
    sessions.sweep(at(OPERATOR_SESSION_IDLE_MS));
    expect(sessions.size()).toBe(0);
    expect(sessions.resolve(token, at(OPERATOR_SESSION_IDLE_MS))).toBeNull();
  });
});
