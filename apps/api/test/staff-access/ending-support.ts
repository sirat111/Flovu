import { randomBytes } from 'node:crypto';
import type { CustomerAccessEndReason, ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { manualTicker, type ManualTicker } from '../helpers/manual-ticker.js';

// Gemeinsamer Aufbau der Tests zum Ende eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 2 und 4):
// ganze App ohne Datenbank, Uhr und Takt von Hand, Schreiben ins Betreiber-Protokoll und Kontoprüfung am Rand ersetzt,
// Log-Mitschnitt ab Stufe info. Kommt ein Pflichtfeld in `operator.customerAccess` dazu, wird es nur hier nachgezogen.
//
// Erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen, Kennungen mit dem Präfix 7e57e57e.

export const OPERATOR_HOST = 'betrieb.flovu.test';
export const RESTAURANT_HOST = 'app.flovu.test';
export const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
export const TOTP_KEY = Buffer.alloc(32, 0x5a);
export const START = new Date('2026-12-16T09:00:00.000Z');
export const SOURCE = '198.51.100.42';
export const REDEEM = '/api/staff-access/redeem';

export const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
export const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a2';
export const RESTAURANT_A = '7e57e57e-0000-4000-8000-0000000000b1';
export const RESTAURANT_B = '7e57e57e-0000-4000-8000-0000000000b2';
export const MARK = '2026-12-16 08:00:00.123456+00';
// Steht in jedem Fehler der ersetzten Funktionen; darf in keiner Logzeile und keiner Meldung auftauchen.
export const FAILURE_TEXT = 'erfundene Stoerung beim Beenden 0417';

// Ein Ende nennt seinen Grund, ein Beginn nie (ADR 0075 Punkt 4, Migration 0072).
export type AuditEntry =
  | { readonly event: 'started'; readonly accountId: string; readonly tenantId: string }
  | {
      readonly event: 'ended';
      readonly accountId: string;
      readonly tenantId: string;
      readonly reason: CustomerAccessEndReason;
    };

export type AuditWrite = (entry: AuditEntry) => Promise<void>;

export interface AuditRecorder {
  // Jeder Aufruf, auch einer, der scheitert oder hängt.
  readonly attempted: AuditEntry[];
  // Nur die Aufrufe, die durchgingen.
  readonly written: AuditEntry[];
  failWhen(predicate: (entry: AuditEntry) => boolean): void;
  // Ersetzt das Verhalten eines Aufrufs ganz, etwa durch ein Schreiben, das erst auf ein Zeichen des Tests endet.
  holdWhen(predicate: (entry: AuditEntry) => boolean, until: Promise<void>): void;
  readonly write: AuditWrite;
}

export function auditRecorder(): AuditRecorder {
  const attempted: AuditEntry[] = [];
  const written: AuditEntry[] = [];
  let fails: (entry: AuditEntry) => boolean = () => false;
  let holds: { readonly when: (entry: AuditEntry) => boolean; readonly until: Promise<void> } = {
    when: () => false,
    until: Promise.resolve(),
  };
  return {
    attempted,
    written,
    failWhen(predicate) {
      fails = predicate;
    },
    holdWhen(predicate, until) {
      holds = { when: predicate, until };
    },
    write: async (entry) => {
      attempted.push(entry);
      if (holds.when(entry)) await holds.until;
      if (fails(entry)) throw new Error(FAILURE_TEXT);
      written.push(entry);
    },
  };
}

export const started = (tenantId: string, accountId: string = ACCOUNT): AuditEntry => ({
  event: 'started',
  accountId,
  tenantId,
});

export const ended = (
  tenantId: string,
  reason: CustomerAccessEndReason,
  accountId: string = ACCOUNT,
): AuditEntry => ({
  event: 'ended',
  accountId,
  tenantId,
  reason,
});

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

export function deferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value) => settle(value) };
}

export interface AccountCheckCall {
  readonly accountId: string;
  readonly credentialsMark: string;
}

export type AccountCheck = (accountId: string, credentialsMark: string) => Promise<boolean>;

export interface EndingHarness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly audit: AuditRecorder;
  readonly ticks: ManualTicker;
  readonly logLines: string[];
  readonly reports: ErrorReport[];
  // Antwort der ersetzten Kontoprüfung; `broken` lässt sie werfen wie bei einer Störung der Datenbank.
  readonly account: { usable: boolean; broken: boolean };
  // Jeder Aufruf der Kontoprüfung, je Anfrage wie im Aufräum-Takt.
  readonly checks: AccountCheckCall[];
}

export interface EndingHarnessOptions {
  readonly store?: StaffAccessStore;
  // Ersetzt die Antwort der Kontoprüfung ganz; der Aufruf steht trotzdem in `checks`.
  readonly checkSession?: AccountCheck;
  readonly closeTimeoutMs?: number;
}

const opened: FastifyInstance[] = [];

// In `afterEach` jeder Datei, die den Aufbau nutzt. Ein zweites `close` auf eine schon geschlossene App schadet nicht.
export async function closeOpenedApps(): Promise<void> {
  for (const app of opened.splice(0)) await app.close();
}

export function baseStore(): StaffAccessStore {
  return createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
}

export function endingHarness(options: EndingHarnessOptions = {}): EndingHarness {
  const clock = movableClock(START);
  const store = options.store ?? baseStore();
  const audit = auditRecorder();
  const ticks = manualTicker();
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const account = { usable: true, broken: false };
  const checks: AccountCheckCall[] = [];
  const replacement = options.checkSession;
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      checkSession: async (accountId, credentialsMark) => {
        checks.push({ accountId, credentialsMark });
        if (replacement !== undefined) return replacement(accountId, credentialsMark);
        if (account.broken) throw new Error(FAILURE_TEXT);
        return account.usable;
      },
      customerAccess: {
        restaurantOrigin: 'https://app.flovu.test',
        store,
        audit: audit.write,
        sweep: {
          ticker: ticks.ticker,
          ...(options.closeTimeoutMs === undefined
            ? {}
            : { closeTimeoutMs: options.closeTimeoutMs }),
        },
      },
    },
  });
  opened.push(app);
  return { app, clock, store, audit, ticks, logLines, reports, account, checks };
}

export function issue(
  h: EndingHarness,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
): string {
  return h.store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, h.clock.deps.now());
}

export function redeem(h: EndingHarness, ticket: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: REDEEM,
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: OPERATOR_ORIGIN,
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

// Der Wert des neuen Zugriffs-Cookies; fehlt er, scheitert der Test hier.
export function accessValueOf(res: LightMyRequestResponse): string {
  const cookie = setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  return decodeURIComponent(
    (cookie.split(';', 1)[0] ?? '').slice(STAFF_ACCESS_COOKIE_NAME.length + 1),
  );
}

export interface Entered {
  readonly ticket: string;
  readonly session: string;
}

// Löst ein frisches Ticket ein und gibt Ticket und Sitzungswert zurück, damit ein Test beide in Logzeilen sucht.
export async function enter(
  h: EndingHarness,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
): Promise<Entered> {
  const ticket = issue(h, tenantId, accountId);
  const res = await redeem(h, ticket);
  expect(res.statusCode).toBe(303);
  return { ticket, session: accessValueOf(res) };
}

// Eine Anfrage der Zugriffs-Sitzung ohne Datenbank, an einen Weg, der dem Betreiber gesperrt bleibt (Personen anlegen,
// ADR 0075 Nachtrag 2026-12-16, zweite Scheibe): 403 heißt erkannt und abgewiesen, 401 nicht (mehr) angemeldet.
export function useAccess(h: EndingHarness, session: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/users',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      'content-type': 'application/json',
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}`,
    },
    payload: '{}',
  });
}

export const endedEntries = (h: EndingHarness): AuditEntry[] =>
  h.audit.written.filter((entry) => entry.event === 'ended');

export const linesWith = (h: EndingHarness, event: string): string[] =>
  h.logLines.filter((line) => line.includes(`"event":"${event}"`));

export interface LoggedEnd {
  readonly level: unknown;
  readonly reason: unknown;
  readonly tenant_id: unknown;
}

// Die Logzeilen `staff_access.ended` in ihrer Reihenfolge, auf Stufe, Grund und Restaurant verkürzt.
export function loggedEnds(h: EndingHarness): LoggedEnd[] {
  return linesWith(h, 'staff_access.ended').map((line) => {
    const parsed: unknown = JSON.parse(line);
    const record = Object(parsed);
    const level: unknown = Reflect.get(record, 'level');
    const reason: unknown = Reflect.get(record, 'reason');
    const tenantId: unknown = Reflect.get(record, 'tenant_id');
    return { level, reason, tenant_id: tenantId };
  });
}

export const loggedEnd = (reason: string, tenantId: string): LoggedEnd => ({
  level: 30,
  reason,
  tenant_id: tenantId,
});

// Kein Ticket, kein Sitzungswert, keine Konto-ID und kein Text eines ausgelösten Fehlers in Logzeilen und Meldungen.
export function expectNoSecretsIn(h: EndingHarness, secrets: readonly string[]): void {
  const text = h.logLines.join('\n') + JSON.stringify(h.reports);
  for (const secret of [...secrets, ACCOUNT, OTHER_ACCOUNT, FAILURE_TEXT]) {
    expect(text, `enthaelt ${secret}`).not.toContain(secret);
  }
}

// Meldungen an den Meldepunkt mit genau diesem festen Fehlertyp.
export const reportsOf = (h: EndingHarness, errorType: string): ErrorReport[] =>
  h.reports.filter((report) => report.error_type === errorType);

// Die Meldung, die der Recorder des Betreiber-Protokolls für ein gescheitertes Ende schickt.
export const auditFailureReport = (tenantId: string) =>
  expect.objectContaining({
    source: 'server',
    kind: 'server.operator_audit_failed',
    error_type: 'customer_access_ended',
    tenant_id: tenantId,
  });

// Die Meldung, die jeder Zugriff bei seinem Beginn schickt (ADR 0075 Punkt 6): mit dem Restaurant, ohne Konto.
export const startReport = (tenantId: string) =>
  expect.objectContaining({
    source: 'server',
    kind: 'server.operator_customer_access_started',
    error_type: 'customer_access_started',
    route: 'none',
    tenant_id: tenantId,
  });

// Eine Runde der Ereignisschleife, keine Wartezeit: Was nicht auf ein gehaltenes Schreiben wartet, wäre jetzt fertig.
export const oneTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
