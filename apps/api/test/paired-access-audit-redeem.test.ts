import { randomBytes } from 'node:crypto';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../src/plugins/auth.js';
import { pairedAccessAudit, RestaurantAccessLogWriteFailed } from '../src/restaurant-access-log.js';
import type {
  StaffAccessAuditEntry,
  StaffAccessAuditWrite,
} from '../src/staff-access/access-audit.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Der Beginn eines Betreiber-Zugriffs steht in zwei Protokollen (ADR 0075 Punkt 4). Scheitert das Event-Log des
// Restaurants, nachdem das Betreiber-Protokoll den Beginn schon hat, entsteht kein Zugriff: Die ganze App antwortet
// 500 ohne Cookie, die Sitzung ist beendet, das Betreiber-Protokoll bekommt ein Ende zum Beginn, und der Meldeweg
// erfährt die Störung samt SQLSTATE. Ohne Datenbank: Beide Schreiber sind am Rand ersetzt, der des Restaurants
// scheitert so, wie es `writeRestaurantAccessLog` bei einem Fehler der Datenbank tut. Erfundene Namen unter `.test`,
// Adressen aus den Dokumentationsbereichen, Kennungen mit dem Präfix 7e57e57e.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const START = new Date('2026-12-14T09:00:00.000Z');
const SOURCE = '198.51.100.51';
const REDEEM = '/api/staff-access/redeem';

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000c1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000d1';
const MARK = '2026-12-14 08:00:00.123456+00';
// Fremdschlüssel verletzt: so scheitert das Event-Log an einem Restaurant, das es nicht (mehr) gibt.
const SQLSTATE = '23503';
// Steht im Fehler der Datenbank; darf in keiner Logzeile und keiner Meldung auftauchen.
const FAILURE_TEXT = 'erfundene Stoerung im Event-Log 0477';

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  // Was das Betreiber-Protokoll bekam; es schreibt immer.
  readonly operatorLog: StaffAccessAuditEntry[];
  // Was das Event-Log des Restaurants bekam; es scheitert immer.
  readonly restaurantLog: StaffAccessAuditEntry[];
  // Der Wert jeder Sitzung, die der Speicher beim Einlösen herausgab.
  readonly sessions: string[];
  readonly logLines: string[];
  readonly reports: ErrorReport[];
}

let open: FastifyInstance[] = [];

afterEach(async () => {
  for (const app of open) await app.close();
  open = [];
});

// Der Ausfall des Betreiber-Protokolls beim ausgleichenden Ende; eigene Klasse, damit die Logzeile sie nennen kann.
class InventedOperatorLogOutage extends Error {
  override readonly name = 'InventedOperatorLogOutage';
}

// `compensationFails`: Auch das ausgleichende Ende im Betreiber-Protokoll scheitert; dann steht dort ein Beginn ohne Ende.
function harness(options: { readonly compensationFails?: boolean } = {}): Harness {
  const clock = movableClock(START);
  const base = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const sessions: string[] = [];
  const store: StaffAccessStore = {
    ...base,
    reserveTicket: (ticket, now) => {
      const reserved = base.reserveTicket(ticket, now);
      if (reserved !== null) sessions.push(reserved.session);
      return reserved;
    },
  };
  const operatorLog: StaffAccessAuditEntry[] = [];
  const restaurantLog: StaffAccessAuditEntry[] = [];
  const writeOperator: StaffAccessAuditWrite = async (entry) => {
    if (entry.event === 'ended' && options.compensationFails === true) {
      throw new InventedOperatorLogOutage(FAILURE_TEXT);
    }
    operatorLog.push(entry);
  };
  const writeRestaurant: StaffAccessAuditWrite = async (entry) => {
    restaurantLog.push(entry);
    throw new RestaurantAccessLogWriteFailed(
      new Error(FAILURE_TEXT, {
        cause: Object.assign(new Error(FAILURE_TEXT), { code: SQLSTATE }),
      }),
    );
  };
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      checkSession: async () => true,
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        audit: pairedAccessAudit(writeOperator, writeRestaurant),
        sweep: { ticker: manualTicker().ticker },
      },
    },
  });
  open.push(app);
  return { app, clock, store, operatorLog, restaurantLog, sessions, logLines, reports };
}

function redeem(h: Harness, ticket: string): Promise<LightMyRequestResponse> {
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

// Eine Anfrage mit dem Wert der Sitzung, die beim Einlösen entstand: 401 heißt, der Server kennt sie nicht (mehr).
function useAccess(h: Harness, value: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/orders',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie: `${STAFF_ACCESS_COOKIE_NAME}=${value}` },
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

const STARTED: StaffAccessAuditEntry = {
  event: 'started',
  accountId: ACCOUNT,
  tenantId: RESTAURANT,
};
// Das ausgleichende Ende nennt, warum es steht: Der Beginn kam im Protokoll des Restaurants nicht an.
const ENDED_NOT_RECORDED: StaffAccessAuditEntry = {
  ...STARTED,
  event: 'ended',
  reason: 'start_not_recorded',
};

describe('a start the restaurant log cannot write, through the whole app', () => {
  it('answers 500 without cookie, ends the session, closes the operator log and reports the SQLSTATE', async () => {
    const h = harness();
    const ticket = h.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: MARK },
      h.clock.deps.now(),
    );

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal_error' });
    expect(
      setCookies(res).filter((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`)),
    ).toEqual([]);
    expect(res.headers.location).toBeUndefined();

    // Die Sitzung war im Speicher vorgemerkt und ist wieder weg: Ihr Wert öffnet nichts.
    expect(h.sessions).toHaveLength(1);
    expect(h.store.storedKeys()).toEqual([]);
    for (const value of h.sessions) {
      expect(h.store.resolve(value, h.clock.deps.now())).toBeNull();
      expect((await useAccess(h, value)).statusCode).toBe(401);
    }

    // Kein Beginn bleibt allein im Betreiber-Protokoll stehen.
    expect(h.operatorLog).toEqual([STARTED, ENDED_NOT_RECORDED]);
    expect(h.restaurantLog).toEqual([STARTED]);

    expect(h.reports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'server',
          error_type: 'StaffAccessStartNotRecorded',
          error_code: SQLSTATE,
        }),
      ]),
    );
    const visible = h.logLines.join('\n') + JSON.stringify(h.reports);
    for (const secret of [FAILURE_TEXT, ticket, ACCOUNT, ...h.sessions]) {
      expect(visible, `enthaelt ${secret}`).not.toContain(secret);
    }
  });

  it('names no gap in the operator log when the compensating end was written', async () => {
    const h = harness();
    const ticket = h.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: MARK },
      h.clock.deps.now(),
    );

    expect((await redeem(h, ticket)).statusCode).toBe(500);

    expect(h.reports.filter((report) => report.kind === 'server.operator_audit_failed')).toEqual(
      [],
    );
    expect(h.logLines.join('\n')).not.toContain('"event":"staff_access.start_left_open"');
  });
});

// Scheitert nach dem Beginn im Betreiber-Protokoll das Protokoll des Restaurants und dazu das ausgleichende Ende, steht
// im Betreiber-Protokoll ein Beginn ohne Ende. Das ist eine Lücke und wird als solche benannt: eine eigene Logzeile mit
// dem Restaurant und den Klassen der Ursachen, eine eigene Meldung unter `server.operator_audit_failed`.
describe('a start left open in the operator log, through the whole app', () => {
  it('logs and reports the gap with the restaurant, the causes and the SQLSTATE, without account or text', async () => {
    const h = harness({ compensationFails: true });
    const ticket = h.store.issueTicket(
      { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: MARK },
      h.clock.deps.now(),
    );

    const res = await redeem(h, ticket);

    expect(res.statusCode).toBe(500);
    expect(
      setCookies(res).filter((cookie) => cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`)),
    ).toEqual([]);
    expect(h.store.storedKeys()).toEqual([]);
    expect(h.operatorLog).toEqual([STARTED]);

    const gapLines = h.logLines.filter((line) =>
      line.includes('"event":"staff_access.start_left_open"'),
    );
    expect(gapLines).toHaveLength(1);
    expect(JSON.parse(gapLines[0] ?? 'null')).toMatchObject({
      level: 50,
      tenant_id: RESTAURANT,
      cause_classes: ['RestaurantAccessLogWriteFailed', 'InventedOperatorLogOutage'],
    });
    expect(h.reports.filter((report) => report.kind === 'server.operator_audit_failed')).toEqual([
      expect.objectContaining({
        source: 'server',
        error_type: 'customer_access_start_left_open',
        error_code: SQLSTATE,
        route: 'none',
        tenant_id: RESTAURANT,
      }),
    ]);
    const visible = h.logLines.join('\n') + JSON.stringify(h.reports);
    for (const secret of [FAILURE_TEXT, ticket, ACCOUNT, ...h.sessions]) {
      expect(visible, `enthaelt ${secret}`).not.toContain(secret);
    }
  });
});
