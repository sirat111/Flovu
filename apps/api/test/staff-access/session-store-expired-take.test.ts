import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Eine Sitzung, die beim Herausnehmen schon abgelaufen war (Leerlauf oder absoluter Deckel, aber noch nicht
// aufgeräumt), endet immer mit `expired`, gleich welcher Weg sie herausnimmt (ADR 0075 Punkt 2 und 4). Der Speicher
// kennt die Grenzen und sagt es dem Aufrufer mit `expired: true`; einer laufenden Sitzung fehlt die Angabe. Das
// Herunterfahren bekommt keine Uhr und urteilt nicht: Dort bleibt es beim Grund `shutdown`.
//
// Erfundene Kennungen mit dem Präfix 7e57e57e.

const START = new Date('2026-12-18T08:00:00.000Z');
const at = (ms: number): Date => new Date(START.getTime() + ms);

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const MARK = '2026-12-18 07:00:00.123456+00';

const ACCESS_A = { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START };
const EXPIRED_A = { ...ACCESS_A, expired: true };

const newStore = (): StaffAccessStore =>
  createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });

function enter(store: StaffAccessStore, tenantId: string = RESTAURANT_A, now: Date = START) {
  const ticket = store.issueTicket({ accountId: ACCOUNT, tenantId, credentialsMark: MARK }, now);
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('test setup: fresh ticket not redeemed');
  return redeemed.session;
}

describe('endSession', () => {
  it('marks a session that ran idle before it was taken', () => {
    const store = newStore();
    const session = enter(store);
    expect(store.endSession(session, at(STAFF_ACCESS_IDLE_MS))).toEqual(EXPIRED_A);
  });

  it('marks a session past its absolute limit', () => {
    const store = newStore();
    const session = enter(store);
    const step = 10 * 60 * 1000;
    for (let elapsed = step; elapsed < STAFF_ACCESS_ABSOLUTE_MS; elapsed += step) {
      expect(store.resolve(session, at(elapsed))).not.toBeNull();
    }
    expect(store.endSession(session, at(STAFF_ACCESS_ABSOLUTE_MS))).toEqual(EXPIRED_A);
  });

  it('does not mark a running session', () => {
    const store = newStore();
    const session = enter(store);
    expect(store.endSession(session, at(STAFF_ACCESS_IDLE_MS - 1))).toEqual(ACCESS_A);
  });
});

describe('endForAccount', () => {
  it('marks a session that ran idle before the operator session ended', () => {
    const store = newStore();
    enter(store);
    expect(store.endForAccount(ACCOUNT, at(STAFF_ACCESS_IDLE_MS))).toEqual(EXPIRED_A);
  });

  it('does not mark a running session', () => {
    const store = newStore();
    enter(store);
    expect(store.endForAccount(ACCOUNT, START)).toEqual(ACCESS_A);
  });
});

describe('endByHandle', () => {
  it('marks a session that ran idle while its account was being checked', () => {
    const store = newStore();
    enter(store);
    const [open] = store.openSessions(START);
    if (open === undefined) throw new Error('test setup: no open session');
    expect(store.endByHandle(open.handle, at(STAFF_ACCESS_IDLE_MS))).toEqual(EXPIRED_A);
  });

  it('does not mark a running session', () => {
    const store = newStore();
    enter(store);
    const [open] = store.openSessions(START);
    if (open === undefined) throw new Error('test setup: no open session');
    expect(store.endByHandle(open.handle, START)).toEqual(ACCESS_A);
  });
});

describe('a session displaced by a new ticket', () => {
  it('is marked when it had already run idle', () => {
    const store = newStore();
    enter(store, RESTAURANT_A);
    const later = at(STAFF_ACCESS_IDLE_MS);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      later,
    );
    expect(store.reserveTicket(ticket, later)?.ended).toEqual(EXPIRED_A);
  });

  it('is not marked while it still runs', () => {
    const store = newStore();
    enter(store, RESTAURANT_A);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      START,
    );
    expect(store.reserveTicket(ticket, START)?.ended).toEqual(ACCESS_A);
  });
});

describe('endAll on shutdown', () => {
  it('hands out an expired session without a mark: shutdown has no clock and keeps its own reason', () => {
    const store = newStore();
    enter(store);
    expect(store.endAll()).toEqual([ACCESS_A]);
  });
});
