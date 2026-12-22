import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Kontoprüfung im Aufräum-Takt (ADR 0075 Punkt 2): Der Takt fragt den Speicher nach den laufenden Sitzungen, prüft je
// Sitzung das Konto mit dem Stand der Zugangsdaten ihres Tickets und beendet sie gezielt, wenn es nicht mehr gilt.
//
// Festgelegte Form:
// - `openSessions(now)`: jede laufende, nicht abgelaufene Sitzung als `{ handle, access, credentialsMark }`. Das
//   Nachsehen ist keine Nutzung und verlängert den Leerlauf nicht. Abgelaufene bleiben liegen, bis `sweep` sie meldet.
// - `handle` ist der gespeicherte Schlüssel (Hash), nie der Sitzungswert; mit einem Sitzungswert als `handle` endet
//   nichts.
// - `endByHandle(handle)`: nimmt genau diese Sitzung heraus und gibt sie zurück, sonst `null`. Hat inzwischen eine neue
//   Sitzung desselben Kontos die alte verdrängt, endet die neue nicht mit.
//
// Erfundene Kennungen mit dem Präfix 7e57e57e.

const START = new Date('2026-12-16T08:00:00.000Z');
const MINUTE = 60 * 1000;
const at = (ms: number): Date => new Date(START.getTime() + ms);

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const MARK = '2026-12-16 07:00:00.123456+00';
const OTHER_MARK = '2026-12-16 07:30:00.654321+00';

const deps = { randomBytes: (size: number) => randomBytes(size) };

function enter(
  store: StaffAccessStore,
  accountId: string,
  tenantId: string,
  now: Date,
  credentialsMark: string = MARK,
): string {
  const ticket = store.issueTicket({ accountId, tenantId, credentialsMark }, now);
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('Testaufbau: frisches Ticket ließ sich nicht einlösen.');
  return redeemed.session;
}

// Das einzige offene Handle eines Kontos; fehlt es, scheitert der Test hier.
function handleOf(store: StaffAccessStore, accountId: string, now: Date): string {
  const found = store.openSessions(now).find((open) => open.access.accountId === accountId);
  if (found === undefined) throw new Error('Testaufbau: keine offene Sitzung des Kontos.');
  return found.handle;
}

describe('openSessions', () => {
  it('lists every running session with account, restaurant, start and the mark of its ticket', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START, MARK);
    enter(store, OTHER_ACCOUNT, RESTAURANT_B, at(MINUTE), OTHER_MARK);
    const open = store
      .openSessions(at(2 * MINUTE))
      .map(({ access, credentialsMark }) => ({ access, credentialsMark }))
      .sort((left, right) => left.access.tenantId.localeCompare(right.access.tenantId));
    expect(open).toEqual([
      {
        access: { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
        credentialsMark: MARK,
      },
      {
        access: { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, startedAt: at(MINUTE) },
        credentialsMark: OTHER_MARK,
      },
    ]);
  });

  it('names each session by its stored key, never by the session value', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    const open = store.openSessions(START);
    expect(open).toHaveLength(1);
    const handle = open[0]?.handle ?? '';
    expect(store.storedKeys()).toContain(handle);
    expect(handle).not.toBe(session);
    expect(handle).not.toContain(session);
    expect(JSON.stringify(open)).not.toContain(session);
  });

  it('lists no tickets', () => {
    const store = createStaffAccessStore(deps);
    store.issueTicket({ accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK }, START);
    expect(store.openSessions(START)).toEqual([]);
  });

  it('leaves out sessions that ran idle or reached the absolute limit, and keeps them for the sweep', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    const used = enter(store, OTHER_ACCOUNT, RESTAURANT_B, START);
    for (let minute = 10; minute < 60; minute += 10) store.resolve(used, at(minute * MINUTE));
    expect(store.openSessions(at(STAFF_ACCESS_IDLE_MS)).map((open) => open.access)).toEqual([
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, startedAt: START },
    ]);
    expect(store.openSessions(at(STAFF_ACCESS_ABSOLUTE_MS))).toEqual([]);
    expect(store.sweep(at(STAFF_ACCESS_ABSOLUTE_MS))).toHaveLength(2);
  });

  it('includes a session one millisecond before it runs idle', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.openSessions(at(STAFF_ACCESS_IDLE_MS - 1))).toHaveLength(1);
    expect(store.openSessions(at(STAFF_ACCESS_IDLE_MS))).toEqual([]);
  });

  // Ein Takt ist keine Nutzung: Ohne Anfrage läuft der Zugriff nach 15 Minuten Leerlauf ab, auch wenn dazwischen
  // geprüft wurde.
  it('does not extend the idle time', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    for (let minute = 1; minute < 15; minute += 1) store.openSessions(at(minute * MINUTE));
    expect(store.resolve(session, at(STAFF_ACCESS_IDLE_MS))).toBeNull();
    expect(store.sweep(at(STAFF_ACCESS_IDLE_MS))).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
  });
});

describe('endByHandle', () => {
  it('ends exactly that session and hands it out once', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    const other = enter(store, OTHER_ACCOUNT, RESTAURANT_B, START);
    const handle = handleOf(store, ACCOUNT, START);
    expect(store.endByHandle(handle, START)).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_A,
      startedAt: START,
    });
    expect(store.resolve(session, START)).toBeNull();
    expect(store.resolve(other, START)).not.toBeNull();
    expect(store.endByHandle(handle, START)).toBeNull();
  });

  it('leaves nothing for the sweep or a later end', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    store.endByHandle(handleOf(store, ACCOUNT, START), START);
    expect(store.sweep(at(STAFF_ACCESS_ABSOLUTE_MS))).toEqual([]);
    expect(store.endSession(session, START)).toBeNull();
    expect(store.endForAccount(ACCOUNT, START)).toBeNull();
  });

  it('hands out nothing for a session that was ended another way in the meantime', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    const handle = handleOf(store, ACCOUNT, START);
    expect(store.endSession(session, START)).not.toBeNull();
    expect(store.endByHandle(handle, START)).toBeNull();
  });

  // Zwischen Prüfung und Ende löst dasselbe Konto ein neues Ticket ein: Die alte Sitzung ist schon verdrängt, die neue
  // hat mit der Prüfung nichts zu tun und bleibt.
  it('does not end the new session of the account when the old one was displaced in the meantime', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    const oldHandle = handleOf(store, ACCOUNT, START);
    const fresh = enter(store, ACCOUNT, RESTAURANT_B, at(MINUTE));
    expect(store.endByHandle(oldHandle, START)).toBeNull();
    expect(store.resolve(fresh, at(MINUTE))).toEqual({
      accountId: ACCOUNT,
      tenantId: RESTAURANT_B,
      startedAt: at(MINUTE),
    });
  });

  it('ends nothing when handed a session value instead of a handle', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.endByHandle(session, START)).toBeNull();
    expect(store.resolve(session, START)).not.toBeNull();
  });

  it('ends nothing for an open ticket handed in as a handle', () => {
    const store = createStaffAccessStore(deps);
    store.issueTicket({ accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK }, START);
    const [ticketKey] = store.storedKeys();
    expect(ticketKey).toBeDefined();
    expect(store.endByHandle(ticketKey ?? '', START)).toBeNull();
    expect(store.storedKeys()).toEqual([ticketKey]);
  });
});

// Nach einer Kontoprüfung, die Zeit braucht, fragt der Aufrufer nach, ob die Sitzung noch im Speicher steht. Das
// Nachfragen ist keine Nutzung und verlängert den Leerlauf nicht.
describe('isStored', () => {
  it('is true for a running session and false once it ended', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.isStored(session)).toBe(true);
    store.endSession(session, START);
    expect(store.isStored(session)).toBe(false);
  });

  it('is false for a ticket and for an unknown value', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(store.isStored(ticket)).toBe(false);
    expect(store.isStored(randomBytes(32).toString('base64url'))).toBe(false);
  });

  it('does not extend the idle time', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    for (let minute = 1; minute < 15; minute += 1) store.isStored(session);
    expect(store.resolve(session, at(STAFF_ACCESS_IDLE_MS))).toBeNull();
  });
});
