import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Herunterfahren des Speichers der Zugriffs-Sitzungen (ADR 0075 Punkt 2 und 4): `endAll` nimmt jede Sitzung genau
// einmal heraus, damit der Aufrufer ihr Ende ins Betreiber-Protokoll schreibt, bevor der Prozess endet; offene Tickets
// verfallen ohne Meldung. Abgelaufene, noch nicht aufgeräumte Sitzungen gehören dazu: Ihr Ende steht noch nirgends.
// Was schon einmal herausgegeben wurde (Aufräumen, gezieltes Ende, Verdrängen), kommt nicht noch einmal.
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

const deps = { randomBytes: (size: number) => randomBytes(size) };

function enter(store: StaffAccessStore, accountId: string, tenantId: string, now: Date): string {
  const ticket = store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, now);
  const redeemed = redeemTicket(store, ticket, now);
  if (redeemed === null) throw new Error('Testaufbau: frisches Ticket ließ sich nicht einlösen.');
  return redeemed.session;
}

const byTenant = (left: { tenantId: string }, right: { tenantId: string }): number =>
  left.tenantId.localeCompare(right.tenantId);

describe('endAll', () => {
  it('hands out every running session once, with account, restaurant and start only', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    enter(store, OTHER_ACCOUNT, RESTAURANT_B, at(MINUTE));
    expect(store.endAll().sort(byTenant)).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
      { accountId: OTHER_ACCOUNT, tenantId: RESTAURANT_B, startedAt: at(MINUTE) },
    ]);
  });

  it('leaves nothing behind: no session resolves, nothing is stored, a second call hands out nothing', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    store.endAll();
    expect(store.resolve(session, START)).toBeNull();
    expect(store.storedKeys()).toEqual([]);
    expect(store.endAll()).toEqual([]);
  });

  it('drops open tickets without handing them out', () => {
    const store = createStaffAccessStore(deps);
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      START,
    );
    expect(store.endAll()).toEqual([]);
    expect(redeemTicket(store, ticket, START)).toBeNull();
    expect(store.storedKeys()).toEqual([]);
  });

  it('hands out a session that ran idle but was not swept yet, and the sweep then reports nothing', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.endAll()).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
    expect(store.sweep(at(STAFF_ACCESS_IDLE_MS))).toEqual([]);
  });

  it('hands out a session past its absolute limit that a request already refused', () => {
    const store = createStaffAccessStore(deps);
    const session = enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.resolve(session, at(STAFF_ACCESS_ABSOLUTE_MS))).toBeNull();
    expect(store.endAll()).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, startedAt: START },
    ]);
  });

  it('does not hand out a session the sweep already reported', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    expect(store.sweep(at(STAFF_ACCESS_IDLE_MS))).toHaveLength(1);
    expect(store.endAll()).toEqual([]);
  });

  it('does not hand out sessions that were ended on purpose or replaced', () => {
    const store = createStaffAccessStore(deps);
    store.endSession(enter(store, ACCOUNT, RESTAURANT_A, START), START);
    enter(store, OTHER_ACCOUNT, RESTAURANT_A, START);
    store.endForAccount(OTHER_ACCOUNT, START);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    enter(store, ACCOUNT, RESTAURANT_B, at(MINUTE));
    expect(store.endAll()).toEqual([
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, startedAt: at(MINUTE) },
    ]);
  });

  // Nach dem Herunterfahren entsteht kein Zugriff mehr, dessen Ende nie im Protokoll stünde.
  it('accepts no new session afterwards, not even from a ticket issued later', () => {
    const store = createStaffAccessStore(deps);
    enter(store, ACCOUNT, RESTAURANT_A, START);
    store.endAll();
    const later = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_B, credentialsMark: MARK },
      at(MINUTE),
    );
    expect(typeof later).toBe('string');
    expect(redeemTicket(store, later, at(MINUTE))).toBeNull();
    expect(store.openSessions(at(MINUTE))).toEqual([]);
    expect(store.endAll()).toEqual([]);
  });
});
