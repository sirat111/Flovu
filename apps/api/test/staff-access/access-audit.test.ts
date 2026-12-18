import { randomBytes } from 'node:crypto';
import type { CustomerAccessEndReason, ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_IDLE_MS,
  STAFF_ACCESS_TICKET_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { manualTicker, type ManualTicker } from '../helpers/manual-ticker.js';

// Beginn und Ende des Zugriffs auf den Betrieb eines Restaurants im Betreiber-Protokoll (ADR 0075 Punkt 4, Nachtrag
// 2026-12-14 Punkt 5), ohne Datenbank: Das Schreiben ist Betreiber-Code und kommt von der Einhängestelle als Funktion
// herein; hier ist es am Rand ersetzt, ebenso die Kontoprüfung je Anfrage. Ob die Einträge wirklich im Protokoll
// stehen, zeigt `apps/api/test/operator/customer-access-audit.db.test.ts`.
//
// Vorgeschlagene Formen, die diese Tests festlegen:
// - `operator.customerAccess.audit`: `(entry: { event: 'started' | 'ended'; accountId: string; tenantId: string })
//   => Promise<void>`, nur für Tests ohne Datenbank; ohne Angabe schreibt der Betreiber-Ordner über `withOperator`.
//   Keine Zeit im Eintrag: `occurred_at` setzt die Datenbank, die Rolle darf die Spalte nicht schreiben.
// - `operator.customerAccess.sweep`: `{ ticker?: Ticker; intervalMs?: number; closeTimeoutMs?: number }`. Der
//   Aufräum-Takt gehört zum Schalter: Er läuft immer, wenn der Zugriff an ist (Standard höchstens eine Minute), und
//   nie, wenn er aus ist. Uhr ist die der App.
// - Scheitert das Schreiben eines Endes: Logzeile `staff_access.audit_failed` (Stufe error) mit `audit_event` und
//   `tenant_id`, Meldung `server.operator_audit_failed` mit festem `error_type`. Scheitert ein Durchlauf des Takts:
//   Logzeile `staff_access.sweep_failed`. Nie Ticket, Sitzungswert oder Text aus dem Fehler.
//
// Erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen, Kennungen mit dem Präfix 7e57e57e.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const START = new Date('2026-12-14T09:00:00.000Z');
const SOURCE = '198.51.100.41';
const REDEEM = '/api/staff-access/redeem';

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
const MARK = '2026-12-14 08:00:00.123456+00';
// Steht in jedem Fehler der ersetzten Funktionen; darf in keiner Logzeile und keiner Meldung auftauchen.
const FAILURE_TEXT = 'erfundene Stoerung im Protokoll 0301';
// Obergrenze des Standard-Takts: Ein abgelaufener Zugriff steht spätestens nach einer Minute im Protokoll.
const MAX_SWEEP_INTERVAL_MS = 60_000;

// Ein Ende nennt seinen Grund, ein Beginn nie (ADR 0075 Punkt 4, Migration 0070).
type AuditEntry =
  | { readonly event: 'started'; readonly accountId: string; readonly tenantId: string }
  | {
      readonly event: 'ended';
      readonly accountId: string;
      readonly tenantId: string;
      readonly reason: CustomerAccessEndReason;
    };

interface AuditRecorder {
  // Jeder Aufruf, auch einer, der scheitert.
  readonly attempted: unknown[];
  // Nur die Aufrufe, die durchgingen.
  readonly written: unknown[];
  failWhen(predicate: (entry: AuditEntry) => boolean): void;
  readonly write: (entry: AuditEntry) => Promise<void>;
}

function auditRecorder(): AuditRecorder {
  const attempted: unknown[] = [];
  const written: unknown[] = [];
  let fails: (entry: AuditEntry) => boolean = () => false;
  return {
    attempted,
    written,
    failWhen(predicate) {
      fails = predicate;
    },
    write: async (entry) => {
      attempted.push(entry);
      if (fails(entry)) throw new Error(FAILURE_TEXT);
      written.push(entry);
    },
  };
}

const started = (tenantId: string, accountId: string = ACCOUNT): AuditEntry => ({
  event: 'started',
  accountId,
  tenantId,
});
const ended = (
  tenantId: string,
  reason: CustomerAccessEndReason,
  accountId: string = ACCOUNT,
): AuditEntry => ({
  event: 'ended',
  accountId,
  tenantId,
  reason,
});

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly audit: AuditRecorder;
  readonly ticks: ManualTicker;
  readonly logLines: string[];
  readonly reports: ErrorReport[];
  // Antwort der ersetzten Kontoprüfung; `broken` lässt sie werfen wie bei einer Störung der Datenbank.
  readonly account: { usable: boolean; broken: boolean };
}

interface HarnessOptions {
  readonly store?: StaffAccessStore;
}

let open: FastifyInstance[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const app of open) await app.close();
  open = [];
});

function baseStore(): StaffAccessStore {
  return createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
}

function harness(options: HarnessOptions = {}): Harness {
  const clock = movableClock(START);
  const store = options.store ?? baseStore();
  const audit = auditRecorder();
  const ticks = manualTicker();
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const account = { usable: true, broken: false };
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      checkSession: async () => {
        if (account.broken) throw new Error(FAILURE_TEXT);
        return account.usable;
      },
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        audit: audit.write,
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  open.push(app);
  return { app, clock, store, audit, ticks, logLines, reports, account };
}

function issue(h: Harness, tenantId: string = RESTAURANT_A, accountId: string = ACCOUNT): string {
  return h.store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, h.clock.deps.now());
}

function redeem(
  h: Harness,
  ticket: string,
  origin: string = OPERATOR_ORIGIN,
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: REDEEM,
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

const accessCookieIn = (res: LightMyRequestResponse): string | undefined =>
  setCookies(res).find((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));

// Der Wert des neuen Zugriffs-Cookies; fehlt er, scheitert der Test hier.
function accessValueOf(res: LightMyRequestResponse): string {
  const cookie = accessCookieIn(res);
  if (cookie === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  return decodeURIComponent(
    (cookie.split(';', 1)[0] ?? '').slice(STAFF_ACCESS_COOKIE_NAME.length + 1),
  );
}

async function enter(
  h: Harness,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
): Promise<string> {
  const res = await redeem(h, issue(h, tenantId, accountId));
  expect(res.statusCode).toBe(303);
  return accessValueOf(res);
}

// Eine Anfrage der Zugriffs-Sitzung ohne Datenbank an eine Route, die für den Betreiber gesperrt bleibt (Person
// anlegen, ADR 0075 Punkt 3): 403 heißt erkannt, 401 nicht (mehr) angemeldet.
function useAccess(h: Harness, value: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/users',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      'content-type': 'application/json',
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${value}`,
    },
    payload: '{}',
  });
}

const endedEntries = (h: Harness): unknown[] =>
  h.audit.written.filter((entry) => Reflect.get(Object(entry), 'event') === 'ended');

const linesWith = (h: Harness, event: string): string[] =>
  h.logLines.filter((line) => line.includes(`"event":"${event}"`));

function expectNoSecretsIn(text: string, secrets: readonly string[]): void {
  for (const secret of [...secrets, FAILURE_TEXT]) {
    expect(text, `enthaelt ${secret}`).not.toContain(secret);
  }
}

describe('the start of an operator access in the operator log', () => {
  it('writes exactly one started entry with account and restaurant on a redeemed ticket', async () => {
    const h = harness();
    await enter(h);
    // Genau diese Felder: kein Ticket, kein Sitzungswert, keine Adresse des Anfragenden, keine Gästedaten.
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
  });

  it('names the restaurant and the account of the ticket, for two accounts in two restaurants', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A, ACCOUNT),
      started(RESTAURANT_B, OTHER_ACCOUNT),
    ]);
  });

  it('is written once, and later requests of the session write nothing more', async () => {
    const h = harness();
    const value = await enter(h);
    expect(h.audit.written).toHaveLength(1);
    for (let i = 0; i < 3; i += 1) expect((await useAccess(h, value)).statusCode).toBe(403);
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
  });

  it('writes nothing for an unknown, expired, reused or foreign-origin redeem', async () => {
    const h = harness();
    expect((await redeem(h, randomBytes(32).toString('base64url'))).statusCode).toBe(401);
    const expired = issue(h);
    h.clock.advance(STAFF_ACCESS_TICKET_MS);
    expect((await redeem(h, expired)).statusCode).toBe(401);
    const foreign = issue(h);
    expect((await redeem(h, foreign, 'https://fremd-erfunden.example')).statusCode).toBe(403);
    expect(h.audit.attempted).toEqual([]);
    // Ein eingelöstes Ticket schreibt beim zweiten Mal nichts mehr.
    const once = issue(h);
    expect((await redeem(h, once)).statusCode).toBe(303);
    expect((await redeem(h, once)).statusCode).toBe(401);
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
  });
});

// Kein Zugriff ohne Protokoll: Lässt sich der Beginn nicht schreiben, entsteht keine nutzbare Sitzung. Die Antwort ist
// ein Serverfehler, nicht das einheitliche 401, damit die Störung im Betrieb auffällt.
describe('a start entry that cannot be written', () => {
  it('answers 500 without an access cookie and leaves no session in the store', async () => {
    const h = harness();
    h.audit.failWhen((entry) => entry.event === 'started');
    const ticket = issue(h);
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal_error' });
    expect(accessCookieIn(res)).toBeUndefined();
    expect(res.headers.location).toBeUndefined();
    // Kein Ticket und keine Sitzung mehr im Speicher: Das Ticket ist verbraucht, die Sitzung nie entstanden.
    expect(h.store.storedKeys()).toEqual([]);
    expect(h.audit.written).toEqual([]);
    // Eine Sitzung, die nie begonnen hat, endet auch nicht im Protokoll.
    h.clock.advance(STAFF_ACCESS_ABSOLUTE_MS);
    await h.ticks.fire();
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
  });

  it('logs and reports the failure loudly, without ticket or text from the error', async () => {
    const h = harness();
    h.audit.failWhen((entry) => entry.event === 'started');
    const ticket = issue(h);
    expect((await redeem(h, ticket)).statusCode).toBe(500);
    const errors = h.logLines.filter((line) => line.includes('"level":50'));
    expect(errors.length).toBeGreaterThan(0);
    expect(h.reports.length).toBeGreaterThan(0);
    expectNoSecretsIn(h.logLines.join('\n') + JSON.stringify(h.reports), [ticket]);
  });

  // Der Wechsel des Restaurants scheitert am Beginn: Der alte Zugriff ist beendet und steht so im Protokoll, der neue
  // ist nie entstanden.
  it('leaves the account without any access when the start fails after an old session was displaced', async () => {
    const h = harness();
    const old = await enter(h, RESTAURANT_A);
    h.audit.failWhen((entry) => entry.event === 'started');
    const res = await redeem(h, issue(h, RESTAURANT_B));
    expect(res.statusCode).toBe(500);
    expect(accessCookieIn(res)).toBeUndefined();
    expect(h.audit.written).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'displaced')]);
    expect(h.store.storedKeys()).toEqual([]);
    expect((await useAccess(h, old)).statusCode).toBe(401);
    h.clock.advance(STAFF_ACCESS_ABSOLUTE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'displaced')]);
  });

  it('opens access again once the log can be written', async () => {
    const h = harness();
    h.audit.failWhen(() => true);
    expect((await redeem(h, issue(h))).statusCode).toBe(500);
    h.audit.failWhen(() => false);
    const value = await enter(h);
    expect((await useAccess(h, value)).statusCode).toBe(403);
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
  });
});

describe('the end of an operator access in the operator log', () => {
  // Ein Restaurant gleichzeitig (ADR 0075 Punkt 8.5): Ein neues Ticket desselben Kontos verdrängt die alte Sitzung.
  it('writes the end of the old session before the start of the new one when a new ticket is redeemed', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A);
    await enter(h, RESTAURANT_B);
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'displaced'),
      started(RESTAURANT_B),
    ]);
  });

  it('writes no end while a new ticket is only issued', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A);
    issue(h, RESTAURANT_B);
    await h.ticks.fire();
    expect(h.audit.written).toEqual([started(RESTAURANT_A)]);
  });

  it('writes no end for another account when a ticket is redeemed', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A, OTHER_ACCOUNT);
    await enter(h, RESTAURANT_B, ACCOUNT);
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A, OTHER_ACCOUNT),
      started(RESTAURANT_B, ACCOUNT),
    ]);
  });

  it('writes one end when the account check of the access session fails, and none on the next request', async () => {
    const h = harness();
    const value = await enter(h);
    h.account.usable = false;
    expect((await useAccess(h, value)).statusCode).toBe(401);
    expect((await useAccess(h, value)).statusCode).toBe(401);
    expect(h.audit.written).toEqual([
      started(RESTAURANT_A),
      ended(RESTAURANT_A, 'account_invalid'),
    ]);
  });

  // Eine Störung der Kontoprüfung ist kein Urteil über das Konto: Die Sitzung bleibt, also kein Ende.
  it('writes no end when the account check throws', async () => {
    const h = harness();
    const value = await enter(h);
    h.account.broken = true;
    expect((await useAccess(h, value)).statusCode).toBe(500);
    expect(h.audit.attempted).toEqual([started(RESTAURANT_A)]);
  });
});

describe('the sweep of expired operator access sessions', () => {
  it('runs only after ready, at most a minute apart, and stops when the app closes', async () => {
    const h = harness();
    expect(h.ticks.scheduled()).toEqual([]);
    await h.app.ready();
    expect(h.ticks.scheduled()).toHaveLength(1);
    for (const delay of h.ticks.scheduled())
      expect(delay).toBeLessThanOrEqual(MAX_SWEEP_INTERVAL_MS);
    await h.ticks.fire();
    expect(h.ticks.scheduled()).toHaveLength(1);
    for (const delay of h.ticks.scheduled())
      expect(delay).toBeLessThanOrEqual(MAX_SWEEP_INTERVAL_MS);
    await h.app.close();
    expect(h.ticks.scheduled()).toEqual([]);
  });

  it('calls the store with the clock of the app', async () => {
    const base = baseStore();
    const seen: Date[] = [];
    const store: StaffAccessStore = {
      ...base,
      sweep: (now) => {
        seen.push(new Date(now.getTime()));
        return base.sweep(now);
      },
    };
    const h = harness({ store });
    await h.app.ready();
    h.clock.advance(5 * 60 * 1000);
    await h.ticks.fire();
    expect(seen).toEqual([h.clock.deps.now()]);
  });

  it('writes one end for a session that ran idle, and nothing on later passes', async () => {
    const h = harness();
    await enter(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(h.audit.written).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'expired')]);
    await h.ticks.fire();
    h.clock.advance(STAFF_ACCESS_ABSOLUTE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
  });

  it('writes one end for a session at its absolute limit while in use', async () => {
    const h = harness();
    const value = await enter(h);
    const step = 10 * 60 * 1000;
    for (let elapsed = step; elapsed < STAFF_ACCESS_ABSOLUTE_MS; elapsed += step) {
      h.clock.advance(step);
      expect((await useAccess(h, value)).statusCode).toBe(403);
      await h.ticks.fire();
    }
    expect(endedEntries(h)).toEqual([]);
    h.clock.advance(step);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
  });

  // Eine Anfrage auf eine abgelaufene Sitzung beendet nichts im Protokoll; das Ende meldet der Takt, genau einmal.
  it('leaves the end of a session refused as expired to the sweep, once', async () => {
    const h = harness();
    const value = await enter(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    expect((await useAccess(h, value)).statusCode).toBe(401);
    expect(endedEntries(h)).toEqual([]);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
  });

  it('writes the ends of several expired sessions, each once', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual(
      expect.arrayContaining([
        ended(RESTAURANT_A, 'expired', ACCOUNT),
        ended(RESTAURANT_B, 'expired', OTHER_ACCOUNT),
      ]),
    );
    expect(endedEntries(h)).toHaveLength(2);
  });

  it('keeps running after a pass that throws, and logs it without text from the error', async () => {
    const base = baseStore();
    let throwNext = true;
    const store: StaffAccessStore = {
      ...base,
      sweep: (now) => {
        if (throwNext) {
          throwNext = false;
          throw new Error(FAILURE_TEXT);
        }
        return base.sweep(now);
      },
    };
    const h = harness({ store });
    await enter(h);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(h.ticks.scheduled()).toHaveLength(1);
    const failed = linesWith(h, 'staff_access.sweep_failed');
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0] ?? '')).toMatchObject({ level: 50 });
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    expectNoSecretsIn(h.logLines.join('\n') + JSON.stringify(h.reports), []);
  });
});

// Zwei Wege treffen dieselbe Sitzung: Es bleibt bei einem Ende im Protokoll.
describe('one end per session', () => {
  it('when the account check ended it before it would have expired', async () => {
    const h = harness();
    const value = await enter(h);
    h.account.usable = false;
    expect((await useAccess(h, value)).statusCode).toBe(401);
    h.clock.advance(STAFF_ACCESS_ABSOLUTE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'account_invalid')]);
  });

  it('when a new ticket replaced a session that had already expired unswept', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await enter(h, RESTAURANT_B);
    await h.ticks.fire();
    // Eine schon abgelaufene Sitzung endet immer mit `expired`, auch wenn ein neues Ticket sie herausnimmt.
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_A, 'expired')]);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([
      ended(RESTAURANT_A, 'expired'),
      ended(RESTAURANT_B, 'expired'),
    ]);
  });
});

// Sicherheit vor Protokoll: Lässt sich ein Ende nicht schreiben, ist der Zugriff trotzdem beendet, und die auslösende
// Anfrage scheitert nicht daran. Der Fehler fällt laut auf.
describe('an end entry that cannot be written', () => {
  function expectAuditFailureReported(h: Harness, tenantId: string): void {
    const lines = linesWith(h, 'staff_access.audit_failed');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 50,
      audit_event: 'ended',
      tenant_id: tenantId,
    });
    expect(h.reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'server',
          kind: 'server.operator_audit_failed',
          error_type: 'customer_access_ended',
        }),
      ]),
    );
  }

  it('still replaces the old session on a new ticket, and the new one starts', async () => {
    const h = harness();
    const old = await enter(h, RESTAURANT_A);
    h.audit.failWhen((entry) => entry.event === 'ended');
    const res = await redeem(h, issue(h, RESTAURANT_B));
    expect(res.statusCode).toBe(303);
    const fresh = accessValueOf(res);
    expect(h.store.resolve(old, h.clock.deps.now())).toBeNull();
    expect((await useAccess(h, old)).statusCode).toBe(401);
    expect((await useAccess(h, fresh)).statusCode).toBe(403);
    expect(h.audit.written).toEqual([started(RESTAURANT_A), started(RESTAURANT_B)]);
    expectAuditFailureReported(h, RESTAURANT_A);
    expectNoSecretsIn(h.logLines.join('\n') + JSON.stringify(h.reports), [old, fresh]);
  });

  it('still ends the session when the account check fails, with the usual 401', async () => {
    const h = harness();
    const value = await enter(h);
    h.audit.failWhen((entry) => entry.event === 'ended');
    h.account.usable = false;
    const res = await useAccess(h, value);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    h.account.usable = true;
    expect(h.store.resolve(value, h.clock.deps.now())).toBeNull();
    expect((await useAccess(h, value)).statusCode).toBe(401);
    expectAuditFailureReported(h, RESTAURANT_A);
    expectNoSecretsIn(h.logLines.join('\n') + JSON.stringify(h.reports), [value]);
  });

  it('still forgets the expired session in the sweep, writes the other ends and keeps running', async () => {
    const h = harness();
    await enter(h, RESTAURANT_A, ACCOUNT);
    await enter(h, RESTAURANT_B, OTHER_ACCOUNT);
    h.audit.failWhen((entry) => entry.event === 'ended' && entry.tenantId === RESTAURANT_A);
    h.clock.advance(STAFF_ACCESS_IDLE_MS);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_B, 'expired', OTHER_ACCOUNT)]);
    expect(h.store.storedKeys()).toEqual([]);
    expect(h.ticks.scheduled()).toHaveLength(1);
    expectAuditFailureReported(h, RESTAURANT_A);
    // Kein zweiter Versuch für dieselbe Sitzung im nächsten Durchlauf.
    h.audit.failWhen(() => false);
    await h.ticks.fire();
    expect(endedEntries(h)).toEqual([ended(RESTAURANT_B, 'expired', OTHER_ACCOUNT)]);
  });
});

// Der Takt gehört zum Schalter: an mit dem Zugriff, auch ohne eigene Angabe, und aus ohne ihn.
describe('the sweep and the switch', () => {
  const operatorArea = {
    host: OPERATOR_HOST,
    port: 443,
    totpKey: TOTP_KEY,
    checkSession: async () => true,
  };

  // Zeitgeber, die eine App mit `ready` anlegt, und die nach `close` noch übrig sind.
  async function timersOf(
    options: BuildAppOptions,
  ): Promise<{ readonly running: number; readonly afterClose: number }> {
    const before = vi.getTimerCount();
    const app = buildApp(options);
    await app.ready();
    const running = vi.getTimerCount() - before;
    await app.close();
    return { running, afterClose: vi.getTimerCount() - before };
  }

  it('adds exactly one timer with the switch on, none with it off, and none after close', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const deps = movableClock(START).deps;
    const off = await timersOf({ deps, operator: operatorArea });
    const on = await timersOf({
      deps,
      operator: {
        ...operatorArea,
        customerAccess: {
          restaurantOrigin: `https://${RESTAURANT_HOST}`,
          audit: auditRecorder().write,
        },
      },
    });
    expect(on.running).toBe(off.running + 1);
    expect(on.afterClose).toBe(off.afterClose);
  });

  it('writes the end of an expired session within a minute without a ticker of its own', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const clock = movableClock(START);
    const store = baseStore();
    const audit = auditRecorder();
    const app = buildApp({
      deps: clock.deps,
      operator: {
        ...operatorArea,
        customerAccess: {
          restaurantOrigin: `https://${RESTAURANT_HOST}`,
          store,
          audit: audit.write,
        },
      },
    });
    open.push(app);
    await app.ready();
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      clock.deps.now(),
    );
    const res = await app.inject({
      method: 'POST',
      url: REDEEM,
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        origin: OPERATOR_ORIGIN,
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: `ticket=${encodeURIComponent(ticket)}`,
    });
    expect(res.statusCode).toBe(303);
    clock.advance(STAFF_ACCESS_IDLE_MS);
    await vi.advanceTimersByTimeAsync(MAX_SWEEP_INTERVAL_MS);
    expect(audit.written).toEqual([started(RESTAURANT_A), ended(RESTAURANT_A, 'expired')]);
  });
});
