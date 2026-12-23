import { OPERATOR_SESSION_IDLE_MS } from '@fluvo/core/operator-auth';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import { createStaffAccessSweepLoop } from '../../src/staff-access/sweep-loop.js';
import { manualTicker } from '../helpers/manual-ticker.js';
import {
  ACCOUNT,
  deferred,
  ended,
  oneTurn,
  OTHER_ACCOUNT,
  RESTAURANT_A,
  RESTAURANT_B,
  started,
  type AuditEntry,
} from '../staff-access/ending-support.js';
import {
  accessCookieOf,
  enter,
  issueTicket,
  lapseHarness,
  linesWith,
  probe,
  redeem,
  signInOperator,
  type LapseHarness,
} from './operator-session-lapse-support.js';

// Eine Betreiber-Sitzung, die still ablaeuft (Leerlauf, Deckel), beendet den Zugriff ihres Kontos schon bei der
// naechsten Anfrage im Zugriff und macht ein offenes Ticket des Kontos sofort unbrauchbar, nicht erst beim naechsten
// Aufraeum-Takt (ADR 0075 Punkt 2). Der Zugriff haelt die Betreiber-Sitzung nicht wach. Kein Takt laeuft in diesen
// Tests; die Uhr wird von Hand vorgestellt.

const MINUTE = 60 * 1000;

const opened: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

async function harness(): Promise<LapseHarness> {
  const h = await lapseHarness();
  opened.push(h.app);
  return h;
}

const endsOf = (h: LapseHarness): AuditEntry[] =>
  h.audit.attempted.filter((entry) => entry.event === 'ended');

const startsOf = (h: LapseHarness): AuditEntry[] =>
  h.audit.attempted.filter((entry) => entry.event === 'started');

// Benutzt die Zugriffe alle 10 Minuten, ohne den Betreiber-Bereich anzufassen, damit sie selbst nicht ablaufen.
async function keepBusy(h: LapseHarness, sessions: readonly string[], steps = 2): Promise<void> {
  for (let step = 0; step < steps; step += 1) {
    h.clock.advance(10 * MINUTE);
    for (const session of sessions) expect((await probe(h, session)).statusCode).toBe(200);
  }
}

describe('a ticket of an account whose operator session ran out', () => {
  it('is refused like an unusable ticket, without a start and without a cookie', async () => {
    const h = await harness();
    signInOperator(h);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 30_000);
    const ticket = issueTicket(h);
    h.clock.advance(30_000);

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(accessCookieOf(res)).toBeUndefined();
    expect(startsOf(h)).toEqual([]);
    expect(endsOf(h)).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
    expect(linesWith(h, 'staff_access.redeem_refused')).toHaveLength(1);
  });
});

describe('a running access whose operator session ran out', () => {
  it('is refused at the next request and ends once with operator_session_ended', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    await keepBusy(h, [session]);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 20 * MINUTE);

    expect((await probe(h, session)).statusCode).toBe(401);
    expect((await probe(h, session)).statusCode).toBe(401);
    await h.ending.settled();

    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'operator_session_ended')]);
    expect(h.store.storedKeys()).toEqual([]);
  });

  it('leaves the access of another account with a living operator session alone', async () => {
    const h = await harness();
    signInOperator(h, ACCOUNT);
    const session = await enter(h, RESTAURANT_A, ACCOUNT);
    h.clock.advance(10 * MINUTE);
    expect((await probe(h, session)).statusCode).toBe(200);
    signInOperator(h, OTHER_ACCOUNT);
    const other = await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    await keepBusy(h, [session, other], 1);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 20 * MINUTE);

    expect((await probe(h, other)).statusCode).toBe(200);
    expect((await probe(h, session)).statusCode).toBe(401);
    expect((await probe(h, other)).json()).toEqual({ tenantId: RESTAURANT_B });
    await h.ending.settled();

    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'operator_session_ended', ACCOUNT)]);
  });
});

describe('a running access while its operator session lives', () => {
  it('goes on unchanged, but does not keep the operator session awake', async () => {
    const h = await harness();
    signInOperator(h);
    const session = await enter(h, RESTAURANT_A);
    await keepBusy(h, [session]);
    h.clock.advance(10 * MINUTE - 1);
    expect((await probe(h, session)).statusCode).toBe(200);
    const fresh = issueTicket(h, RESTAURANT_B);
    const res = await redeem(h, fresh);
    expect(res.statusCode).toBe(303);
    const moved = accessCookieOf(res);
    if (moved === undefined) throw new Error('test setup: no access cookie set');
    expect(h.sessions.size()).toBe(1);
    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'displaced')]);

    h.clock.advance(1);
    expect((await probe(h, moved)).statusCode).toBe(401);
    await h.ending.settled();

    expect(h.sessions.size()).toBe(0);
    expect(endsOf(h)).toEqual([
      ended(RESTAURANT_A, 'displaced'),
      ended(RESTAURANT_B, 'operator_session_ended'),
    ]);
  });
});

// Wartet Runde um Runde der Ereignisschleife, bis der Einloese-Weg den Beginn zu schreiben versucht; keine Wartezeit.
async function untilStartAttempted(h: LapseHarness): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) {
    if (startsOf(h).length > 0) return;
    await oneTurn();
  }
  throw new Error('test setup: the start was never attempted');
}

describe('an operator session that runs out while the start of an access is being written', () => {
  it('ends the access with operator_session_ended after its start, without cookie and without a start notice', async () => {
    const h = await harness();
    signInOperator(h);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 30_000);
    const ticket = issueTicket(h);
    const gate = deferred<void>();
    h.audit.holdWhen((entry) => entry.event === 'started', gate.promise);
    const answer = redeem(h, ticket);
    await untilStartAttempted(h);
    h.clock.advance(30_000);
    gate.resolve();

    const res = await answer;
    await h.ending.settled();

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(accessCookieOf(res)).toBeUndefined();
    expect(h.audit.attempted).toEqual([
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'operator_session_ended'),
    ]);
    expect(h.startNotices).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
    expect(h.sessions.size()).toBe(0);
    expect(linesWith(h, 'staff_access.redeem_ended_during_start')).toHaveLength(1);
    expect(h.reports).toEqual([]);
  });
});

// Laeuft die Betreiber-Sitzung im selben Augenblick ab wie der Zugriff selbst, war der Zugriff beim Herausnehmen schon
// abgelaufen: Im Protokoll steht `expired`, genau einmal, gleich ob eine Anfrage oder der Takt zuerst kommt.
describe('an operator session and its access that run out at the same moment', () => {
  async function bothRunOut(): Promise<{ readonly h: LapseHarness; readonly session: string }> {
    const h = await harness();
    signInOperator(h);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - STAFF_ACCESS_IDLE_MS);
    const session = await enter(h, RESTAURANT_A);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    return { h, session };
  }

  it('end once with expired at the next request', async () => {
    const { h, session } = await bothRunOut();

    expect((await probe(h, session)).statusCode).toBe(401);
    expect((await probe(h, session)).statusCode).toBe(401);
    await h.ending.settled();

    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(h.sessions.size()).toBe(0);
    expect(h.store.storedKeys()).toEqual([]);
  });

  it('end once with expired at the next sweep', async () => {
    const { h, session } = await bothRunOut();
    const ticks = manualTicker();
    const loop = createStaffAccessSweepLoop({
      intervalMs: 30_000,
      store: h.store,
      now: () => h.clock.deps.now(),
      ending: h.ending,
      checkAccount: async () => true,
      log: h.app.log,
      report: { server: () => undefined },
      ticker: ticks.ticker,
      beforePass: (now) => h.sessions.sweep(now),
    });
    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();
    await h.ending.settled();

    expect(endsOf(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expect(h.sessions.size()).toBe(0);
    expect((await probe(h, session)).statusCode).toBe(401);
    await h.ending.settled();
    expect(endsOf(h)).toHaveLength(1);
  });
});
