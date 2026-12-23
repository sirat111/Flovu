import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetOperatorPassword } from '@fluvo/core/operator-account-admin';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { writeCustomerAccessAudit } from '../../src/operator/customer-access-audit.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { pairedAccessAudit, writeRestaurantAccessLog } from '../../src/restaurant-access-log.js';
import type { StaffAccessAuditWrite } from '../../src/staff-access/access-audit.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_IDLE_MS,
} from '../../src/staff-access/session-store.js';
import { movableClock } from '../helpers/clock.js';
import { manualTicker } from '../helpers/manual-ticker.js';
import { deferred } from '../staff-access/ending-support.js';
import {
  adminDeps,
  closeOpenedApps,
  createAccount,
  dbHarness,
  enter,
  issueTicket,
  OPERATOR_HOST,
  ORIGIN,
  OTHER_TEST_PASSWORD,
  readSession,
  RESTAURANT_HOST,
  signIn,
  signOut,
  SOURCE,
  TOTP_KEY,
  type Account,
  type DbHarness,
} from './customer-access-ending-support.js';

// Der Grund jedes Endes steht dauerhaft im Betreiber-Protokoll (ADR 0075 Punkt 4, Migration 0072), geschrieben als
// `fluvo_operator`: je Ende genau eine Zeile mit `end_reason`, dazu genau ein `operator.left` im Protokoll des
// Restaurants, das selbst keinen Grund nennt. Ein Ende in A schreibt nichts nach B. Scheitert das Protokoll des
// Restaurants beim Ende, steht das Ende im Betreiber-Protokoll trotzdem; scheitert es beim Beginn, steht dort ein
// ausgleichendes Ende mit `start_not_recorded`.
//
// Gegen echtes PostgreSQL mit echter Anmeldung; Uhr und Takt von Hand. Erfundene Restaurants A und B.

let migrator: DbClient;
let reader: DbClient;
let tenantA: string;
let tenantB: string;
const extraApps: FastifyInstance[] = [];

beforeAll(async () => {
  migrator = await connectMigrator();
  reader = await connectApp();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Endgrund A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Endgrund B (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  for (const app of extraApps) await app.close();
  await closeQuietly(reader);
  await closeQuietly(migrator);
});

interface ReasonRow {
  readonly action: string;
  readonly customer_tenant_id: string;
  readonly end_reason: string | null;
}

// Beginn und Ende eines Kontos samt Grund, in der Reihenfolge des Protokolls, gelesen als Betreiber-Rolle.
async function reasonRowsOf(accountId: string): Promise<ReasonRow[]> {
  const result = await withOperator((tx) =>
    tx.execute<ReasonRow>(
      sql`select action, customer_tenant_id::text as customer_tenant_id, end_reason from operator_audit_log
           where account_id = ${accountId}
             and action in ('operator.customer_access_started', 'operator.customer_access_ended')
           order by seq`,
    ),
  );
  return result.rows;
}

const started = (tenantId: string): ReasonRow => ({
  action: 'operator.customer_access_started',
  customer_tenant_id: tenantId,
  end_reason: null,
});

const ended = (tenantId: string, reason: string): ReasonRow => ({
  action: 'operator.customer_access_ended',
  customer_tenant_id: tenantId,
  end_reason: reason,
});

interface AccessEvent {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
}

// Beginn und Ende eines Kontos im Protokoll des Restaurants, gelesen mit der Laufzeitrolle unter dem Tenant.
async function restaurantEntriesOf(tenantId: string, account: Account): Promise<AccessEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<AccessEvent>(
      `select type, actor, payload from order_events
        where type in ('operator.entered', 'operator.left') and actor = $1
        order by occurred_at, id`,
      [`operator:${account.accountId}`],
    );
    return res.rows;
  });
}

// Ohne Payload, also auch ohne Grund.
const restaurantEntry = (type: 'operator.entered' | 'operator.left', account: Account) => ({
  type,
  actor: `operator:${account.accountId}`,
  payload: null,
});

function leave(h: { readonly app: FastifyInstance }, cookie: string) {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/end',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      'sec-fetch-site': 'same-origin',
      origin: `https://${RESTAURANT_HOST}`,
      cookie,
    },
  });
}

function redeem(h: { readonly app: FastifyInstance }, ticket: string) {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/redeem',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: ORIGIN,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
}

// Jeder Weg, der einen Zugriff in A beendet; `displaced` braucht B als zweites Restaurant.
const ENDINGS: readonly (readonly [string, (h: DbHarness, account: Account) => Promise<void>])[] = [
  [
    'left',
    async (h, account) => {
      const access = await enter(h, account, tenantA);
      expect((await leave(h, access.cookie)).statusCode).toBe(204);
    },
  ],
  [
    'displaced',
    async (h, account) => {
      await enter(h, account, tenantA);
      await enter(h, account, tenantB);
    },
  ],
  [
    'expired',
    async (h, account) => {
      await enter(h, account, tenantA);
      await h.app.ready();
      h.clock.advance(STAFF_ACCESS_IDLE_MS);
      await h.ticks.fire();
      await h.ticks.fire();
    },
  ],
  [
    'operator_session_ended',
    async (h, account) => {
      const operatorCookie = await signIn(h, account);
      await enter(h, account, tenantA);
      expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    },
  ],
  [
    'account_invalid',
    async (h, account) => {
      const access = await enter(h, account, tenantA);
      await h.app.ready();
      expect(
        await resetOperatorPassword(
          { login: account.login, password: OTHER_TEST_PASSWORD },
          adminDeps(h),
        ),
      ).toEqual({ ok: true });
      expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    },
  ],
  [
    'shutdown',
    async (h, account) => {
      await enter(h, account, tenantA);
      await h.app.close();
    },
  ],
];

describe('the reason of an end in the operator log', () => {
  it.each(ENDINGS)(
    'is %s in exactly one row, next to exactly one operator.left without a reason',
    async (reason, endAccess) => {
      const h = dbHarness();
      const account = await createAccount(h.clock);
      await endAccess(h, account);
      const rows = await reasonRowsOf(account.accountId);
      expect(rows.filter((row) => row.action === 'operator.customer_access_ended')).toEqual([
        ended(tenantA, reason),
      ]);
      expect(rows[0]).toEqual(started(tenantA));
      expect(await restaurantEntriesOf(tenantA, account)).toEqual([
        restaurantEntry('operator.entered', account),
        restaurantEntry('operator.left', account),
      ]);
    },
  );
});

describe('two restaurants and the reason of an end', () => {
  it('an end in A writes nothing about the access into B', async () => {
    const h = dbHarness();
    const inA = await createAccount(h.clock);
    const inB = await createAccount(h.clock);
    const accessA = await enter(h, inA, tenantA);
    await enter(h, inB, tenantB);
    expect((await leave(h, accessA.cookie)).statusCode).toBe(204);
    expect(await reasonRowsOf(inA.accountId)).toEqual([started(tenantA), ended(tenantA, 'left')]);
    expect(await reasonRowsOf(inB.accountId)).toEqual([started(tenantB)]);
    expect(await restaurantEntriesOf(tenantB, inA)).toEqual([]);
    expect(await restaurantEntriesOf(tenantB, inB)).toEqual([
      restaurantEntry('operator.entered', inB),
    ]);
  });

  it('a displaced access in A ends only in A, and B holds just the start of the new access', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await enter(h, account, tenantA);
    await enter(h, account, tenantB);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      started(tenantA),
      ended(tenantA, 'displaced'),
      started(tenantB),
    ]);
    expect(await restaurantEntriesOf(tenantA, account)).toEqual([
      restaurantEntry('operator.entered', account),
      restaurantEntry('operator.left', account),
    ]);
    expect(await restaurantEntriesOf(tenantB, account)).toEqual([
      restaurantEntry('operator.entered', account),
    ]);
  });

  // Laeuft ein Zugriff in A und wird ein Ticket fuer B eingeloest, endet A als verdraengt. Endet die Betreiber-Sitzung,
  // waehrend der Beginn in B geschrieben wird, endet auch B, mit dem Ende der Betreiber-Sitzung als Grund. Jedes
  // Restaurant sieht nur Beginn und Ende des eigenen Zugriffs.
  it('an operator session ending while the start in B is written leaves A and B each in their own log only', async () => {
    const reachedStartInB = deferred<void>();
    const releaseStartInB = deferred<void>();
    const paired = pairedAccessAudit(writeCustomerAccessAudit, writeRestaurantAccessLog);
    const h = auditedHarness(async (entry) => {
      if (entry.event === 'started' && entry.tenantId === tenantB) {
        reachedStartInB.resolve();
        await releaseStartInB.promise;
      }
      await paired(entry);
    });
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    await enter(h, account, tenantA);
    const answer = redeem(h, await issueTicket(h, account, tenantB));
    await reachedStartInB.promise;
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    releaseStartInB.resolve();
    const res = await answer;
    expect(res.statusCode).toBe(401);
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain(`${STAFF_ACCESS_COOKIE_NAME}=`);

    expect(await reasonRowsOf(account.accountId)).toEqual([
      started(tenantA),
      ended(tenantA, 'displaced'),
      started(tenantB),
      ended(tenantB, 'operator_session_ended'),
    ]);
    const bothEntries = [
      restaurantEntry('operator.entered', account),
      restaurantEntry('operator.left', account),
    ];
    expect(await restaurantEntriesOf(tenantA, account)).toEqual(bothEntries);
    expect(await restaurantEntriesOf(tenantB, account)).toEqual(bothEntries);
  });
});

// Die App mit echter Anmeldung und dem hereingereichten Schreiben beider Protokolle.
function auditedHarness(audit: StaffAccessAuditWrite): DbHarness {
  const clock = movableClock(new Date('2026-12-16T10:00:00.000Z'));
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const ticks = manualTicker();
  const logLines: string[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        audit,
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  extraApps.push(app);
  return { app, clock, store, ticks, logLines };
}

interface FailingHarness extends DbHarness {
  readonly reports: ErrorReport[];
}

// Die App mit dem echten Betreiber-Protokoll und einem Protokoll des Restaurants, das bei der genannten Art scheitert.
function failingRestaurantLog(failOn: 'started' | 'ended'): FailingHarness {
  const clock = movableClock(new Date('2026-12-16T10:00:00.000Z'));
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const ticks = manualTicker();
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const restaurantLog: StaffAccessAuditWrite = async (entry) => {
    if (entry.event === failOn) throw new Error('erfundene Stoerung im Event-Log 0701');
    await writeRestaurantAccessLog(entry);
  };
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        audit: pairedAccessAudit(writeCustomerAccessAudit, restaurantLog),
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  extraApps.push(app);
  return { app, clock, store, ticks, logLines, reports };
}

describe('a restaurant log that cannot be written', () => {
  it('at the end leaves the end with its reason in the operator log and one report without the account', async () => {
    const h = failingRestaurantLog('ended');
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    expect((await leave(h, access.cookie)).statusCode).toBe(204);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      started(tenantA),
      ended(tenantA, 'left'),
    ]);
    expect(await restaurantEntriesOf(tenantA, account)).toEqual([
      restaurantEntry('operator.entered', account),
    ]);
    // Ausser der Meldung des Beginns (ADR 0075 Punkt 6) nur die des gescheiterten Endes.
    expect(h.reports).toEqual([
      expect.objectContaining({
        kind: 'server.operator_customer_access_started',
        tenant_id: tenantA,
      }),
      expect.objectContaining({
        source: 'server',
        kind: 'server.operator_audit_failed',
        error_type: 'customer_access_ended',
        tenant_id: tenantA,
      }),
    ]);
    const visible = JSON.stringify(h.reports) + h.logLines.join('\n');
    expect(visible).not.toContain(account.accountId);
    expect(visible).not.toContain(account.login);
  });

  it('at the start ends the start in the operator log with start_not_recorded', async () => {
    const h = failingRestaurantLog('started');
    const account = await createAccount(h.clock);
    const res: LightMyRequestResponse = await redeem(h, await issueTicket(h, account, tenantA));
    expect(res.statusCode).toBe(500);
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain(`${STAFF_ACCESS_COOKIE_NAME}=`);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      started(tenantA),
      ended(tenantA, 'start_not_recorded'),
    ]);
    expect(await restaurantEntriesOf(tenantA, account)).toEqual([]);
  });
});

// Ohne Ersatz: Ein Restaurant, das es nicht gibt, laesst das Protokoll des Restaurants am Beginn scheitern.
describe('a start for a restaurant without a row', () => {
  it('ends with start_not_recorded in the operator log', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const missing = randomUUID();
    expect((await redeem(h, await issueTicket(h, account, missing))).statusCode).toBe(500);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      started(missing),
      ended(missing, 'start_not_recorded'),
    ]);
  });
});
