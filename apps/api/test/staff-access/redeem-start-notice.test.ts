import { randomBytes } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import { WatcherMessageSchema, type ErrorReport } from '@fluvo/schemas';
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createWatcherReporter } from '../../src/error-report/watcher-reporter.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  STAFF_ACCESS_PREFIX,
  staffAccessRedeemRoute,
  type StaffAccessRedeemOptions,
} from '../../src/staff-access/redeem-route.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';
import { createIpThrottle } from '../../src/throttle.js';
import { movableClock } from '../helpers/clock.js';
import {
  ACCOUNT,
  accessValueOf,
  closeOpenedApps,
  deferred,
  endingHarness,
  expectNoSecretsIn,
  FAILURE_TEXT,
  issue,
  MARK,
  OPERATOR_HOST,
  OPERATOR_ORIGIN,
  OTHER_ACCOUNT,
  oneTurn,
  redeem,
  RESTAURANT_A,
  RESTAURANT_B,
  RESTAURANT_HOST,
  SOURCE,
  START,
  TOTP_KEY,
  type AuditEntry,
  type EndingHarness,
} from './ending-support.js';

// Hinweis an den Waechter bei jedem Beginn eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 6): genau
// eine Meldung je Zugriff, der wirklich beginnt, also nach dem geschriebenen Beginn und nach dem Anlegen der Sitzung.
// Keine Meldung bei abgewiesenem Ticket, gescheitertem Beginn oder einem Zugriff, der waehrend seines Beginns endete.
// Die Logzeile nennt das Restaurant, nie das Konto; die Nachricht an den Waechter weder Restaurant noch Konto.
// Scheitert die Meldung, beginnt der Zugriff trotzdem; Beleg ist das Betreiber-Protokoll.

const STARTED_KIND = 'server.operator_customer_access_started';

afterEach(closeOpenedApps);

const startReports = (reports: readonly ErrorReport[]): ErrorReport[] =>
  reports.filter((report) => report.kind === STARTED_KIND);

const isStart = (entry: AuditEntry): boolean => entry.event === 'started';

function accessCookieIn(res: LightMyRequestResponse): string | undefined {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  return cookies.find((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
}

async function untilStartAttempted(h: EndingHarness): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) {
    if (h.audit.attempted.some(isStart)) return;
    await oneTurn();
  }
  throw new Error('test setup: the start was never attempted');
}

describe('report of a started customer access', () => {
  it('reports each access that starts exactly once, with the restaurant and without the account', async () => {
    const h = endingHarness();
    const ticket = issue(h);
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(303);

    expect(startReports(h.reports)).toEqual([
      expect.objectContaining({
        source: 'server',
        kind: STARTED_KIND,
        error_type: 'customer_access_started',
        route: 'none',
        tenant_id: RESTAURANT_A,
      }),
    ]);
    expect(h.reports).toHaveLength(1);
    expectNoSecretsIn(h, [ticket, accessValueOf(res)]);
  });

  it('reports a second start right after the first as its own report', async () => {
    const h = endingHarness();
    expect((await redeem(h, issue(h, RESTAURANT_A))).statusCode).toBe(303);
    expect((await redeem(h, issue(h, RESTAURANT_B, OTHER_ACCOUNT))).statusCode).toBe(303);

    expect(startReports(h.reports).map((report) => report.tenant_id)).toEqual([
      RESTAURANT_A,
      RESTAURANT_B,
    ]);
  });

  it('reports nothing for a refused ticket', async () => {
    const h = endingHarness();
    const ticket = issue(h);
    expect((await redeem(h, ticket)).statusCode).toBe(303);
    expect((await redeem(h, ticket)).statusCode).toBe(401);
    expect((await redeem(h, 'x'.repeat(43))).statusCode).toBe(401);

    expect(startReports(h.reports)).toHaveLength(1);
  });

  it('reports no start when the start cannot be written', async () => {
    const h = endingHarness();
    h.audit.failWhen(isStart);
    const res = await redeem(h, issue(h));
    expect(res.statusCode).toBe(500);

    expect(startReports(h.reports)).toEqual([]);
  });

  it('reports no start when the access ended while its start was being written', async () => {
    const h = endingHarness();
    const gate = deferred<void>();
    h.audit.holdWhen(isStart, gate.promise);
    const answer = redeem(h, issue(h));
    await untilStartAttempted(h);
    expect(h.store.endForAccount(ACCOUNT, h.clock.deps.now())).toBeNull();
    gate.resolve();
    const res = await answer;
    // Ein erwartbarer Wettlauf: dieselbe Abweisung wie fuer ein unbrauchbares Ticket.
    expect(res.statusCode).toBe(401);
    expect(accessCookieIn(res)).toBeUndefined();

    expect(startReports(h.reports)).toEqual([]);
  });
});

describe('message to the watcher for a started customer access', () => {
  const opened: FastifyInstance[] = [];
  afterEach(async () => {
    for (const app of opened.splice(0)) await app.close();
  });

  interface WatcherApp {
    readonly app: FastifyInstance;
    readonly bodies: string[];
    readonly logLines: string[];
    readonly store: ReturnType<typeof createStaffAccessStore>;
    readonly clock: ReturnType<typeof movableClock>;
    readonly idle: () => Promise<void>;
  }

  // Ganze App mit dem echten Waechter-Melder; nur der Versand ist ersetzt.
  function watcherApp(options: { readonly reporterThrows?: boolean } = {}): WatcherApp {
    const clock = movableClock(START);
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const bodies: string[] = [];
    const logLines: string[] = [];
    let idle: () => Promise<void> = () => Promise.resolve();
    const app = buildApp({
      deps: clock.deps,
      log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
      errorReporter: (log) => {
        const reporter = createWatcherReporter({
          log,
          now: () => clock.deps.now(),
          send: async (body) => {
            bodies.push(body);
            return true;
          },
        });
        idle = () => reporter.idle();
        if (options.reporterThrows !== true) return reporter;
        return {
          report: () => {
            throw new Error(FAILURE_TEXT);
          },
          flush: () => reporter.flush(),
          idle: () => reporter.idle(),
        };
      },
      operator: {
        host: OPERATOR_HOST,
        port: 443,
        totpKey: TOTP_KEY,
        checkSession: async () => true,
        customerAccess: {
          restaurantOrigin: `https://${RESTAURANT_HOST}`,
          store,
          audit: async () => undefined,
        },
      },
    });
    opened.push(app);
    return { app, bodies, logLines, store, clock, idle: () => idle() };
  }

  function redeemIn(w: WatcherApp, tenantId: string): Promise<LightMyRequestResponse> {
    const ticket = w.store.issueTicket(
      { accountId: ACCOUNT, tenantId, credentialsMark: MARK },
      w.clock.deps.now(),
    );
    return w.app.inject({
      method: 'POST',
      url: '/api/staff-access/redeem',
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

  it('carries neither restaurant nor account, and two starts arrive as two messages at once', async () => {
    const w = watcherApp();
    expect((await redeemIn(w, RESTAURANT_A)).statusCode).toBe(303);
    expect((await redeemIn(w, RESTAURANT_B)).statusCode).toBe(303);
    await w.idle();

    const messages = w.bodies.map((body) => WatcherMessageSchema.parse(JSON.parse(body)));
    expect(messages).toEqual([
      expect.objectContaining({ kind: STARTED_KIND, message: 'error', count: 1 }),
      expect.objectContaining({ kind: STARTED_KIND, message: 'error', count: 1 }),
    ]);
    const sent = w.bodies.join('\n');
    for (const secret of [RESTAURANT_A, RESTAURANT_B, ACCOUNT]) {
      expect(sent, `enthaelt ${secret}`).not.toContain(secret);
    }
    const logged = w.logLines.join('\n');
    expect(logged).not.toContain(ACCOUNT);
    expect(logged).toContain(RESTAURANT_A);
  });

  it('lets the access start when the report fails', async () => {
    const w = watcherApp({ reporterThrows: true });
    const res = await redeemIn(w, RESTAURANT_A);

    expect(res.statusCode).toBe(303);
    expect(accessCookieIn(res)).toBeDefined();
    expect(w.logLines.join('\n')).not.toContain(FAILURE_TEXT);
    expect(w.logLines.join('\n')).not.toContain(ACCOUNT);
  });
});

describe('redeem route with a throwing start callback', () => {
  const opened: FastifyInstance[] = [];
  afterEach(async () => {
    for (const app of opened.splice(0)) await app.close();
  });

  it('answers and sets the cookie as usual, and logs the failure without its text', async () => {
    const clock = movableClock(START);
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    const logLines: string[] = [];
    const calls: { readonly tenantId: string }[] = [];
    const app = Fastify({
      logger: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    });
    opened.push(app);
    await app.register(fastifyCookie);
    const options: StaffAccessRedeemOptions = {
      store,
      operatorOrigin: OPERATOR_ORIGIN,
      throttle: createIpThrottle({ limit: 100, windowMs: 60_000, maxKeys: 100 }),
      now: () => clock.deps.now(),
      warnForbiddenOrigin: () => undefined,
      audit: async () => undefined,
      ending: {
        end: async () => undefined,
        whileStarting: (_tenantId, work) => work(async () => undefined),
        startLeftOpen: () => undefined,
      },
      reportFailure: () => undefined,
      onStarted: (started) => {
        calls.push(started);
        throw new Error(FAILURE_TEXT);
      },
    };
    await app.register(staffAccessRedeemRoute, { ...options, prefix: STAFF_ACCESS_PREFIX });
    const ticket = store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT_A, credentialsMark: MARK },
      clock.deps.now(),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/staff-access/redeem',
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        origin: OPERATOR_ORIGIN,
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: `ticket=${encodeURIComponent(ticket)}`,
    });

    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    expect(accessCookieIn(res)).toBeDefined();
    expect(calls).toEqual([{ tenantId: RESTAURANT_A }]);
    expect(store.openSessions(clock.deps.now())).toHaveLength(1);
    const logged = logLines.join('\n');
    expect(logged).toContain('"event":"staff_access.start_notice_failed"');
    for (const secret of [FAILURE_TEXT, ACCOUNT, ticket]) {
      expect(logged, `enthaelt ${secret}`).not.toContain(secret);
    }
  });
});
