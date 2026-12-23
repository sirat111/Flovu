import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Einlösen in zwei Schritten (ADR 0075 Punkt 2 und 4): `reserveTicket` verbraucht das Ticket und merkt die Sitzung nur
// vor; erst `commit`, nach dem geschriebenen Beginn, legt sie an. Solange sie vorgemerkt ist, sieht sie kein anderer Weg
// (Anfrage, Aufräum-Takt, Kontoprüfung), und keiner gibt sie zum Beenden heraus: Ihr Ende stünde sonst vor ihrem Beginn
// im Protokoll. Streicht das Ende der Betreiber-Sitzung oder das Herunterfahren eine vorgemerkte Sitzung, merkt der
// Speicher sich den Grund und nennt ihn beim `commit`; der Aufrufer schreibt das Ende dann nach dem Beginn.
//
// Erfundene Kennungen mit dem Präfix 7e57e57e.

const START = new Date('2026-12-18T08:00:00.000Z');
const at = (ms: number): Date => new Date(START.getTime() + ms);

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const MARK = '2026-12-18 07:00:00.123456+00';

const newStore = (): StaffAccessStore =>
  createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });

function ticketFor(
  store: StaffAccessStore,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
  now: Date = START,
): string {
  return store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, now);
}

function reserve(store: StaffAccessStore, ticket: string, now: Date = START) {
  const pending = store.reserveTicket(ticket, now);
  if (pending === null) throw new Error('test setup: fresh ticket not reserved');
  return pending;
}

describe('a reserved session before its commit', () => {
  it('spends the ticket at once', () => {
    const store = newStore();
    const ticket = ticketFor(store);
    reserve(store, ticket);
    expect(store.reserveTicket(ticket, START)).toBeNull();
    expect(redeemTicket(store, ticket, START)).toBeNull();
  });

  it('is invisible to requests, the sweep and the account check, and nothing hands it out', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    expect(store.resolve(pending.session, START)).toBeNull();
    expect(store.resolveForAccountCheck(pending.session, START)).toBeNull();
    expect(store.isStored(pending.session)).toBe(false);
    expect(store.openSessions(START)).toEqual([]);
    expect(store.sweep(at(STAFF_ACCESS_IDLE_MS))).toEqual([]);
    expect(store.endSession(pending.session, START)).toBeNull();
    expect(store.endForAccount(ACCOUNT, START)).toBeNull();
  });

  it('opens the session with commit, for account and restaurant of the ticket', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    expect(store.commit(pending)).toEqual({ ok: true });
    expect(store.resolve(pending.session, START)).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.openSessions(START)).toHaveLength(1);
  });

  it('leaves nothing behind when abandoned', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    store.abandon(pending);
    expect(store.storedKeys()).toEqual([]);
    expect(store.resolve(pending.session, START)).toBeNull();
    expect(store.endAll()).toEqual([]);
  });

  it('keeps only hashes in the store while reserved', () => {
    const store = newStore();
    const ticket = ticketFor(store);
    const pending = reserve(store, ticket);
    const keys = store.storedKeys();
    expect(keys).toHaveLength(1);
    expect(keys).not.toContain(pending.session);
    expect(keys).not.toContain(ticket);
  });
});

describe('a reserved session struck before its commit', () => {
  it('names operator_session_ended when the operator session of the account ends', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    expect(store.endForAccount(ACCOUNT, START)).toBeNull();
    expect(store.commit(pending)).toEqual({ ok: false, reason: 'operator_session_ended' });
    expect(store.resolve(pending.session, START)).toBeNull();
    expect(store.storedKeys()).toEqual([]);
  });

  it('names shutdown when the store shuts down, and hands nothing out for it', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    expect(store.endAll()).toEqual([]);
    expect(store.commit(pending)).toEqual({ ok: false, reason: 'shutdown' });
    expect(store.resolve(pending.session, START)).toBeNull();
    expect(store.storedKeys()).toEqual([]);
  });

  it('names displaced when a newer ticket of the same account is reserved meanwhile', () => {
    const store = newStore();
    const first = reserve(store, ticketFor(store, RESTAURANT_A));
    const second = reserve(store, ticketFor(store, RESTAURANT_B));
    // Je Konto höchstens ein vorgemerkter Eintrag: Der ältere ist gestrichen, nicht herausgegeben.
    expect(second.ended).toBeNull();
    expect(store.commit(first)).toEqual({ ok: false, reason: 'displaced' });
    expect(store.commit(second)).toEqual({ ok: true });
    expect(store.resolve(first.session, START)).toBeNull();
    expect(store.resolve(second.session, START)).not.toBeNull();
  });

  it('strikes only the account whose operator session ended', () => {
    const store = newStore();
    const mine = reserve(store, ticketFor(store, RESTAURANT_A, ACCOUNT));
    const other = reserve(store, ticketFor(store, RESTAURANT_B, OTHER_ACCOUNT));
    store.endForAccount(ACCOUNT, START);
    expect(store.commit(other)).toEqual({ ok: true });
    expect(store.commit(mine)).toEqual({ ok: false, reason: 'operator_session_ended' });
  });

  it('forgets the reason once abandoned, so a failed start ends nothing', () => {
    const store = newStore();
    const pending = reserve(store, ticketFor(store));
    store.endForAccount(ACCOUNT, START);
    store.abandon(pending);
    expect(store.storedKeys()).toEqual([]);
    expect(store.endAll()).toEqual([]);
  });

  it('opens no session after shutdown, not even from a ticket issued later', () => {
    const store = newStore();
    reserve(store, ticketFor(store));
    store.endAll();
    const later = ticketFor(store, RESTAURANT_B);
    expect(store.reserveTicket(later, START)).toBeNull();
  });
});

describe('a running session displaced by a reservation', () => {
  it('is handed out at once with the reservation, so its end comes before the new start', () => {
    const store = newStore();
    const running = redeemTicket(store, ticketFor(store, RESTAURANT_A), START);
    if (running === null) throw new Error('test setup: ticket not redeemed');
    const pending = reserve(store, ticketFor(store, RESTAURANT_B));
    expect(pending.ended).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.resolve(running.session, START)).toBeNull();
  });
});
