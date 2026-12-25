import { randomBytes } from 'node:crypto';
import { createOperatorSessions, type OperatorSessions } from '@fluvo/core/operator-auth';
import { STAFF_ACCESS_MARK_COOKIE_NAME, type ServerErrorKind } from '@fluvo/schemas';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type LightMyRequestResponse,
} from 'fastify';
import { expect } from 'vitest';
import type { ServerErrorContext } from '../../src/error-report/point.js';
import { authOf, authPlugin, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { createStaffAccessEndWriter } from '../../src/staff-access/access-audit.js';
import { STAFF_ACCESS_END_PATH, staffAccessEndRoute } from '../../src/staff-access/end-route.js';
import {
  createStaffAccessEnding,
  type StaffAccessEnding,
  type StaffAccessReportPoint,
} from '../../src/staff-access/end-of-access.js';
import { liveStaffAccess } from '../../src/staff-access/live-access.js';
import { createOperatorSessionGoneEnd } from '../../src/staff-access/operator-session-gone.js';
import {
  STAFF_ACCESS_PREFIX,
  staffAccessRedeemRoute,
  type StaffAccessStarted,
} from '../../src/staff-access/redeem-route.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { createIpThrottle } from '../../src/throttle.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import {
  ACCOUNT,
  auditRecorder,
  MARK,
  OPERATOR_ORIGIN,
  RESTAURANT_A,
  RESTAURANT_HOST,
  SOURCE,
  START,
  type AuditRecorder,
} from '../staff-access/ending-support.js';

// Aufbau ohne Datenbank fuer die Kopplung des Zugriffs an die Betreiber-Sitzung seines Kontos (ADR 0075 Punkt 2): echter
// Speicher der Betreiber-Sitzungen mit dem Ende des Zugriffs als Rueckruf, echter Speicher der Zugriffe, Einloese-Weg
// Sitzungs-Hook und „Zugriff beenden“ wie in der App verbunden. Was vor jeder Pruefung eines Zugriffs laeuft, reicht der Test herein;
// ohne Angabe raeumt es die abgelaufenen Betreiber-Sitzungen auf, wie die Einhaengestelle es tut. Kein Takt laeuft.
// Schreiben ins Protokoll und Kontopruefung sind am Rand ersetzt.

export interface ReportedProblem {
  readonly kind: ServerErrorKind;
  readonly context: ServerErrorContext | undefined;
}

export interface LapseParts {
  readonly sessions: OperatorSessions;
  readonly log: FastifyBaseLogger;
  readonly report: StaffAccessReportPoint;
}

export type BeforeAccessCheckFactory = (parts: LapseParts) => (now: Date) => void;

export interface LapseHarness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly sessions: OperatorSessions;
  readonly ending: StaffAccessEnding;
  readonly audit: AuditRecorder;
  readonly logLines: string[];
  readonly reports: ReportedProblem[];
  // Jede Meldung eines begonnenen Zugriffs.
  readonly startNotices: StaffAccessStarted[];
}

const sweepOperatorSessions: BeforeAccessCheckFactory =
  ({ sessions }) =>
  (now) =>
    sessions.sweep(now);

export async function lapseHarness(
  beforeAccessCheck: BeforeAccessCheckFactory = sweepOperatorSessions,
): Promise<LapseHarness> {
  const clock = movableClock(START);
  const now = (): Date => clock.deps.now();
  const logLines: string[] = [];
  const reports: ReportedProblem[] = [];
  const startNotices: StaffAccessStarted[] = [];
  const app = Fastify({
    logger: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
  });
  const report: StaffAccessReportPoint = {
    server: (kind, _error, context) => void reports.push({ kind, context }),
  };
  const store = createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });
  const audit = auditRecorder();
  const recordEnd = createStaffAccessEndWriter({
    write: audit.write,
    log: app.log,
    onFailure: () => undefined,
  });
  const ending = createStaffAccessEnding({ sinks: [recordEnd], log: app.log, report });
  const sessions = createOperatorSessions({
    randomBytes: (size) => randomBytes(size),
    onSessionGone: createOperatorSessionGoneEnd({ store, ending, now, log: app.log, report }),
  });
  const check = beforeAccessCheck({ sessions, log: app.log, report });

  await app.register(authPlugin, {
    now,
    resolveStaffAccess: liveStaffAccess({
      store,
      checkAccount: async () => true,
      recordEnd: ending.recorderFor('account_invalid'),
      now,
      beforeAccessCheck: check,
    }),
  });
  // Wie die Sitzungsabfrage ohne Angabe lesbar: Hier geht es um das Leben der Sitzung.
  app.get(
    '/probe',
    { preHandler: [app.requireSession], config: { readableWithoutAccessName: true } },
    async (request) => ({ tenantId: authOf(request).tenantId }),
  );
  await app.register(staffAccessRedeemRoute, {
    prefix: STAFF_ACCESS_PREFIX,
    store,
    operatorOrigin: OPERATOR_ORIGIN,
    throttle: createIpThrottle({ limit: 100, windowMs: 60_000, maxKeys: 100 }),
    now,
    warnForbiddenOrigin: () => undefined,
    audit: audit.write,
    ending,
    reportFailure: () => undefined,
    onStarted: (notice) => void startNotices.push(notice),
    beforeAccessCheck: check,
  });
  await app.register(staffAccessEndRoute, {
    prefix: STAFF_ACCESS_PREFIX,
    store,
    ending,
    throttle: createIpThrottle({ limit: 100, windowMs: 60_000, maxKeys: 100 }),
    now,
    beforeAccessCheck: check,
  });
  await app.ready();
  return { app, clock, store, sessions, ending, audit, logLines, reports, startNotices };
}

export function signInOperator(h: LapseHarness, accountId: string = ACCOUNT): string {
  return h.sessions.start({ accountId, credentialsMark: MARK }, h.clock.deps.now());
}

export function issueTicket(
  h: LapseHarness,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
): string {
  return h.store.issueTicket({ accountId, tenantId, credentialsMark: MARK }, h.clock.deps.now());
}

export function redeem(h: LapseHarness, ticket: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: `${STAFF_ACCESS_PREFIX}/redeem`,
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: OPERATOR_ORIGIN,
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
}

export function accessCookieOf(res: LightMyRequestResponse): string | undefined {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const line = cookies.find((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (line === undefined) return undefined;
  return decodeURIComponent(
    (line.split(';', 1)[0] ?? '').slice(STAFF_ACCESS_COOKIE_NAME.length + 1),
  );
}

// Loest ein frisches Ticket ein und gibt den Sitzungswert zurueck.
export async function enter(
  h: LapseHarness,
  tenantId: string = RESTAURANT_A,
  accountId: string = ACCOUNT,
): Promise<string> {
  const res = await redeem(h, issueTicket(h, tenantId, accountId));
  expect(res.statusCode).toBe(303);
  const session = accessCookieOf(res);
  if (session === undefined) throw new Error('test setup: no access cookie set');
  return session;
}

export function probe(h: LapseHarness, session: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/probe',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}` },
  });
}

// „Zugriff beenden“ aus der Restaurant-App, mit Zugriffs-Cookie und Merker.
export function endAccess(h: LapseHarness, session: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: `${STAFF_ACCESS_PREFIX}${STAFF_ACCESS_END_PATH}`,
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}; ${STAFF_ACCESS_MARK_COOKIE_NAME}=1`,
    },
  });
}

export const linesWith = (h: LapseHarness, event: string): string[] =>
  h.logLines.filter((line) => line.includes(`"event":"${event}"`));
