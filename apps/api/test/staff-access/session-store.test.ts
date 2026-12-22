import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
  STAFF_ACCESS_TICKET_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Neutraler Speicher für den Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Punkt 1 und 2,
// Nachtrag 2026-12-14 Punkt 5): Einmal-Ticket und Zugriffs-Sitzung nur im Arbeitsspeicher und nur als Hash. Er kennt
// nur Kennungen (Konto, Restaurant), keine Datenbank und keinen Betreiber-Code. Uhr und Zufall werden hereingereicht.
//
// Ticket: 32 Zufallsbytes, gebunden an ein Konto und genau ein Restaurant, einmal einlösbar, gültig 60 Sekunden.
// Sitzung: Leerlauf 15 Minuten, absolut 60 Minuten. Grenzen: Genau an der Grenze ist abgelaufen (`>=`), eine
// Millisekunde davor noch gültig — wie bei den Sitzungen des Betreiber-Bereichs.
//
// Ein Restaurant gleichzeitig je Konto (ADR 0075 Punkt 8.5): Das Einlösen eines neuen Tickets beendet die laufende
// Sitzung des Kontos, nicht schon das Anlegen. Ein angelegtes, aber nie eingelöstes Ticket (Formular nicht
// abgeschickt, Fenster geschlossen) soll keinen laufenden Zugriff abbrechen; eine zweite Sitzung entsteht trotzdem
// nie, weil Sitzungen nur aus dem Einlösen entstehen. Ein neues Ticket macht dagegen ein älteres, noch offenes
// desselben Kontos ungültig, damit nie zwei einlösbare Tickets für verschiedene Restaurants nebeneinander liegen.

const START = new Date('2026-12-14T08:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const at = (ms: number): Date => new Date(START.getTime() + ms);

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
// Erfundener Stand der Zugangsdaten.
const MARK = '2026-12-14 07:00:00.123456+00';

const deps = { randomBytes: (size: number) => randomBytes(size) };
const sha256 = (value: string): string => createHash('sha256').update(value).digest('base64url');

// Liefert bei jedem Aufruf andere, vorhersagbare Bytes (1, 2, 3, …), damit Ticket und Sitzung sich unterscheiden und
// der Test die Werte kennt.
function countingRandom() {
  const sizes: number[] = [];
  let fill = 0;
  return {
    sizes,
    randomBytes: (size: number) => {
      sizes.push(size);
      fill += 1;
      return Buffer.alloc(size, fill);
    },
  };
}

function enter(store: StaffAccessStore, accountId: string, tenantId: string, now: Date): string {
  const ticket = store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, now);
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('Testaufbau: frisches Ticket ließ sich nicht einlösen.');
  return redeemed.session;
}

describe('staff access times', () => {
  it('are 60 seconds for a ticket, 15 minutes idle and 60 minutes in all for a session', () => {
    expect(STAFF_ACCESS_TICKET_MS).toBe(60 * SECOND);
    expect(STAFF_ACCESS_IDLE_MS).toBe(15 * MINUTE);
    expect(STAFF_ACCESS_ABSOLUTE_MS).toBe(60 * MINUTE);
  });
});

describe('issueTicket', () => {
  it('returns 32 random bytes as base64url', () => {
    const random = countingRandom();
    const store = createStaffAccessStore(random);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(random.sizes).toEqual([32]);
    expect(ticket).toBe(Buffer.alloc(32, 1).toString('base64url'));
  });

  it('keeps only the hash of the ticket', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const keys = store.storedKeys();
    expect(keys).toEqual([sha256(ticket)]);
    expect(keys.some((key) => key.includes(ticket))).toBe(false);
  });
});

describe('redeemTicket', () => {
  it('yields the account, exactly the restaurant of the ticket and a new session', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const redeemed = redeemTicket(store, ticket, at(SECOND));
    expect(redeemed).toEqual({
      session: expect.any(String),
      access: { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: at(SECOND) },
      ended: null,
    });
    expect(redeemed?.session).not.toBe(ticket);
  });

  it('makes the session from 32 fresh random bytes, different from the ticket', () => {
    const random = countingRandom();
    const store = createStaffAccessStore(random);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const redeemed = redeemTicket(store, ticket, START);
    expect(random.sizes).toEqual([32, 32]);
    expect(redeemed?.session).toBe(Buffer.alloc(32, 2).toString('base64url'));
  });

  it('keeps only hashes once the ticket is redeemed', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const session = redeemTicket(store, ticket, START)?.session ?? '';
    const keys = store.storedKeys();
    expect(keys).toEqual([sha256(session)]);
    for (const value of [ticket, session]) {
      expect(keys.some((key) => key.includes(value))).toBe(false);
    }
  });

  it('works exactly once', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(redeemTicket(store, ticket, START)).not.toBeNull();
    expect(redeemTicket(store, ticket, at(SECOND))).toBeNull();
  });

  it('works just before 60 seconds', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(redeemTicket(store, ticket, at(60 * SECOND - 1))).not.toBeNull();
  });

  it('fails at exactly 60 seconds', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(redeemTicket(store, ticket, at(60 * SECOND))).toBeNull();
  });

  it('fails for an unknown value', () => {
    const store = createStaffAccessStore(deps);
    store.issueTicket({ accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK }, START);
    expect(redeemTicket(store, 'unbekannt', START)).toBeNull();
  });

  it('does not accept a session value as a ticket', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(redeemTicket(store, session, START)).toBeNull();
  });

  it('binds each ticket to its own account and restaurant', () => {
    const store = createStaffAccessStore(deps);
    const forA = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const forB = store.issueTicket(
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      START,
    );
    expect(redeemTicket(store, forB, START)?.access).toMatchObject({
      accountId: OTHER_ACCOUNT,
      tenantId: RESTAURANT_B,
    });
    expect(redeemTicket(store, forA, START)?.access).toMatchObject({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
    });
  });
});

describe('resolve', () => {
  it('yields account, restaurant and start of the session', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(MINUTE))).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
  });

  it('knows no unknown value and no ticket', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(store.resolve('unbekannt', START)).toBeNull();
    expect(store.resolve(ticket, START)).toBeNull();
  });

  it('is still valid just before 15 minutes without a request', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(15 * MINUTE - 1))).not.toBeNull();
  });

  it('ends at exactly 15 minutes without a request', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(15 * MINUTE))).toBeNull();
  });

  it('stays ended once it has run idle', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(15 * MINUTE))).toBeNull();
    expect(store.resolve(session, at(15 * MINUTE))).toBeNull();
  });

  it('lets every successful request extend the idle time', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(10 * MINUTE))).not.toBeNull();
    expect(store.resolve(session, at(24 * MINUTE))).not.toBeNull();
    expect(store.resolve(session, at(39 * MINUTE - 1))).not.toBeNull();
  });

  it('measures the idle time from the last successful request', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(10 * MINUTE))).not.toBeNull();
    expect(store.resolve(session, at(25 * MINUTE))).toBeNull();
  });

  it('is still valid just before 60 minutes when used all the time', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    for (let minute = 10; minute < 60; minute += 10) {
      expect(store.resolve(session, at(minute * MINUTE))).not.toBeNull();
    }
    expect(store.resolve(session, at(60 * MINUTE - 1))).not.toBeNull();
  });

  it('ends at exactly 60 minutes even when used all the time', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    for (let minute = 10; minute < 60; minute += 10) {
      expect(store.resolve(session, at(minute * MINUTE))).not.toBeNull();
    }
    expect(store.resolve(session, at(60 * MINUTE))).toBeNull();
  });

  it('counts the 60 minutes from redeeming, not from issuing the ticket', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const session = redeemTicket(store, ticket, at(30 * SECOND))?.session ?? '';
    for (let minute = 10; minute < 60; minute += 10) {
      expect(store.resolve(session, at(minute * MINUTE))).not.toBeNull();
    }
    expect(store.resolve(session, at(60 * MINUTE + 30 * SECOND - 1))).not.toBeNull();
    expect(store.resolve(session, at(60 * MINUTE + 30 * SECOND))).toBeNull();
  });

  // Ein `Date` ist veränderlich: Weder der herausgegebene Beginn noch die hereingereichte Uhrzeit dürfen der Wert
  // sein, an dem der Speicher die 60 Minuten misst.
  it('keeps the 60 minutes when a caller changes the start it was given', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const redeemed = redeemTicket(store, ticket, new Date(START));
    redeemed?.access.startedAt.setTime(at(50 * MINUTE).getTime());
    const session = redeemed?.session ?? '';
    for (let minute = 10; minute < 60; minute += 10) {
      store.resolve(session, at(minute * MINUTE))?.startedAt.setTime(at(50 * MINUTE).getTime());
    }
    expect(store.resolve(session, at(60 * MINUTE))).toBeNull();
  });

  it('keeps the 60 minutes when the caller changes the time it redeemed with', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const redeemedAt = new Date(START);
    const session = redeemTicket(store, ticket, redeemedAt)?.session ?? '';
    redeemedAt.setTime(at(50 * MINUTE).getTime());
    for (let minute = 10; minute < 60; minute += 10) {
      expect(store.resolve(session, at(minute * MINUTE))?.startedAt).toEqual(START);
    }
    expect(store.resolve(session, at(60 * MINUTE))).toBeNull();
  });
});

describe('one restaurant at a time', () => {
  it('ends the running session of the account when a new ticket is redeemed', () => {
    const store = createStaffAccessStore(deps);
    const first = enter(store, ACCOUNT, RESTAURANT_A, START);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      at(MINUTE),
    );
    const redeemed = redeemTicket(store, ticket, at(MINUTE));
    expect(redeemed?.ended).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.resolve(first, at(MINUTE))).toBeNull();
    expect(store.resolve(redeemed?.session ?? '', at(MINUTE))).toMatchObject({
      tenantId: RESTAURANT_B,
    });
  });

  it('keeps the running session while a new ticket is only issued', () => {
    const store = createStaffAccessStore(deps);
    const first = enter(store, ACCOUNT, RESTAURANT_A, START);
    store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      at(MINUTE),
    );
    expect(store.resolve(first, at(MINUTE))).toMatchObject({ tenantId: RESTAURANT_A });
  });

  it('makes an older open ticket of the account invalid when a new one is issued', () => {
    const store = createStaffAccessStore(deps);
    const older = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    const newer = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      at(SECOND),
    );
    expect(redeemTicket(store, older, at(SECOND))).toBeNull();
    expect(redeemTicket(store, newer, at(SECOND))?.access).toMatchObject({
      tenantId: RESTAURANT_B,
    });
  });

  it('reports nothing as ended when the account had no running session', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(redeemTicket(store, ticket, START)?.ended).toBeNull();
  });

  it('leaves the session and the ticket of another account alone', () => {
    const store = createStaffAccessStore(deps);
    const others = enter(store, OTHER_ACCOUNT, RESTAURANT_A, START);
    const othersTicket = store.issueTicket(
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      START,
    );
    enter(store, ACCOUNT, RESTAURANT_A, START);
    enter(store, ACCOUNT, RESTAURANT_B, at(SECOND));
    expect(store.resolve(others, at(SECOND))).toMatchObject({ accountId: OTHER_ACCOUNT });
    expect(redeemTicket(store, othersTicket, at(SECOND))).not.toBeNull();
  });
});

describe('endSession', () => {
  it('ends the session and reports which one ended', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.endSession(session, START)).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.resolve(session, START)).toBeNull();
  });

  it('reports nothing for an unknown or already ended session', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    store.endSession(session, START);
    expect(store.endSession(session, START)).toBeNull();
    expect(store.endSession('unbekannt', START)).toBeNull();
  });

  it('leaves the session of another account alone', () => {
    const store = createStaffAccessStore(deps);
    const others = enter(store, OTHER_ACCOUNT, RESTAURANT_B, START);
    store.endSession(enter(store, ACCOUNT, RESTAURANT_A, START), START);
    expect(store.resolve(others, START)).not.toBeNull();
  });
});

// Die Betreiber-Sitzung des Kontos ist zu Ende (Abmelden, Ablauf, gesperrtes Konto): Mit ihr enden Zugriff und
// offenes Ticket des Kontos.
describe('endForAccount', () => {
  it('ends the session of the account and reports which one ended', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.endForAccount(ACCOUNT, START)).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.resolve(session, START)).toBeNull();
  });

  it('makes an open ticket of the account invalid', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(store.endForAccount(ACCOUNT, START)).toBeNull();
    expect(redeemTicket(store, ticket, START)).toBeNull();
  });

  it('leaves another account alone', () => {
    const store = createStaffAccessStore(deps);
    const others = enter(store, OTHER_ACCOUNT, RESTAURANT_B, START);
    const othersTicket = store.issueTicket(
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    enter(store, ACCOUNT, RESTAURANT_A, START);
    store.endForAccount(ACCOUNT, START);
    // Das neue Ticket des anderen Kontos hat dessen Sitzung noch nicht beendet; erst das Einlösen täte es.
    expect(store.resolve(others, START)).not.toBeNull();
    expect(redeemTicket(store, othersTicket, START)).not.toBeNull();
  });
});

// Abgelaufene Sitzungen meldet ein Aufräum-Aufruf, damit der Aufrufer ihr Ende protokollieren kann. Jede Sitzung
// endet genau einmal: Was `endSession`, `endForAccount` oder ein neues Einlösen schon gemeldet hat, meldet das
// Aufräumen nicht noch einmal.
describe('sweep', () => {
  it('reports a session that ran idle and forgets it', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.sweep(at(15 * MINUTE))).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
    expect(store.storedKeys()).toEqual([]);
  });

  it('reports a session that reached 60 minutes', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    for (let minute = 10; minute < 60; minute += 10) store.resolve(session, at(minute * MINUTE));
    expect(store.sweep(at(60 * MINUTE))).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
  });

  it('reports nothing while sessions are valid and keeps them', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.sweep(at(15 * MINUTE - 1))).toEqual([]);
    expect(store.resolve(session, at(15 * MINUTE - 1))).not.toBeNull();
  });

  it('still reports a session that a request found expired', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(20 * MINUTE))).toBeNull();
    expect(store.sweep(at(20 * MINUTE))).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
  });

  it('reports every expired session only once', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    store.sweep(at(15 * MINUTE));
    expect(store.sweep(at(16 * MINUTE))).toEqual([]);
  });

  it('does not report a session that was ended on purpose', () => {
    const store = createStaffAccessStore(deps);
    store.endSession(enter(store, ACCOUNT, RESTAURANT_A, START), START);
    enter(store, OTHER_ACCOUNT, RESTAURANT_B, START);
    store.endForAccount(OTHER_ACCOUNT, START);
    expect(store.sweep(at(60 * MINUTE))).toEqual([]);
  });

  it('does not report a session that a new redemption replaced', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    enter(store, ACCOUNT, RESTAURANT_B, at(MINUTE));
    expect(store.sweep(at(MINUTE + 15 * MINUTE))).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, startedAt: at(MINUTE) },
    ]);
  });

  it('forgets expired tickets without reporting them', () => {
    const store = createStaffAccessStore(deps);
    store.issueTicket({ accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK }, START);
    expect(store.sweep(at(60 * SECOND))).toEqual([]);
    expect(store.storedKeys()).toEqual([]);
  });

  it('keeps a ticket that is still valid', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    store.sweep(at(60 * SECOND - 1));
    expect(redeemTicket(store, ticket, at(60 * SECOND - 1))).not.toBeNull();
  });
});
