import { randomBytes } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPERATOR_SESSION_IDLE_MS } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';
import { movableClock } from '../helpers/clock.js';
import { manualTicker } from '../helpers/manual-ticker.js';
import {
  auditRecorder,
  deferred,
  ended as recordedEnd,
  oneTurn,
  type AuditRecorder,
} from '../staff-access/ending-support.js';
import {
  closeOpenedApps,
  createAccount,
  dbHarness,
  enter,
  expectNoSecretsIn,
  issueTicket,
  loggedEnds,
  OPERATOR_HOST,
  ORIGIN,
  readSession,
  RESTAURANT_HOST,
  signIn,
  signOut,
  SOURCE,
  STEP_MS,
  TOTP_KEY,
  type Account,
  type DbHarness,
} from './customer-access-ending-support.js';

// Endet die Betreiber-Sitzung auf irgendeinem Weg, endet der Zugriff des Kontos auf den Betrieb eines Restaurants mit
// ihr (ADR 0075 Punkt 2, Nachtrag 2026-12-16 „Ende eines Zugriffs“ Punkt 2), gekoppelt je Konto und mit dem Grund
// `operator_session_ended`: nicht nur beim Abmelden einer lebenden Sitzung, sondern auch nach Leerlauf von 30 Minuten
// (ADR 0071), wenn eine weitere Anmeldung sie verdraengt, und im Aufraeum-Takt ganz ohne Anfrage. Der Zugriff haelt
// die Betreiber-Sitzung nicht wach. Ein offenes Ticket des Kontos ist danach nicht mehr einloesbar. Jedes Ende steht
// genau einmal im Betreiber-Protokoll und im Protokoll des Restaurants, auch wenn Takt und Abmelden zusammenfallen;
// das Schreiben haelt keine Antwort auf, und das Herunterfahren wartet darauf.
//
// Gegen echtes PostgreSQL mit echter Anmeldung; Uhr und Takt von Hand. Erfundene Restaurants A und B.

const MINUTE = 60 * 1000;

let migrator: DbClient;
let reader: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  reader = await connectApp();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Sitzungsende A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Sitzungsende B (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(reader);
  await closeQuietly(migrator);
});

interface ReasonRow {
  readonly action: string;
  readonly customer_tenant_id: string;
  readonly end_reason: string | null;
}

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

const startedRow = (tenantId: string): ReasonRow => ({
  action: 'operator.customer_access_started',
  customer_tenant_id: tenantId,
  end_reason: null,
});

const endedRow = (tenantId: string): ReasonRow => ({
  action: 'operator.customer_access_ended',
  customer_tenant_id: tenantId,
  end_reason: 'operator_session_ended',
});

// Beginn und Ende eines Kontos im Protokoll des Restaurants, gelesen mit der Laufzeitrolle unter dem Tenant.
async function restaurantTypesOf(tenantId: string, account: Account): Promise<string[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ type: string }>(
      `select type from order_events
        where type in ('operator.entered', 'operator.left') and actor = $1
        order by occurred_at, id`,
      [`operator:${account.accountId}`],
    );
    return res.rows.map((row) => row.type);
  });
}

function operatorSession(h: DbHarness, operatorCookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, cookie: operatorCookie },
  });
}

function redeem(h: DbHarness, ticket: string): Promise<LightMyRequestResponse> {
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

// „Zugriff beenden“ aus der Restaurant-App.
function endAccess(h: DbHarness, accessCookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/end',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: `https://${RESTAURANT_HOST}`,
      'sec-fetch-site': 'same-origin',
      cookie: accessCookie,
    },
  });
}

// Haelt die Zugriffe alle 10 Minuten wach, ohne den Betreiber-Bereich zu benutzen, bis die Betreiber-Sitzung genau 30
// Minuten ohne Anfrage ist. Danach sind die Zugriffe noch nicht abgelaufen (zuletzt vor 10 Minuten benutzt).
async function idleOperatorWhileWorking(h: DbHarness, accessCookies: readonly string[]) {
  for (let step = 0; step < 2; step += 1) {
    h.clock.advance(10 * MINUTE);
    for (const cookie of accessCookies) expect((await readSession(h, cookie)).statusCode).toBe(200);
  }
  h.clock.advance(OPERATOR_SESSION_IDLE_MS - 20 * MINUTE);
}

describe('an operator session that ran idle ends the access of its account', () => {
  it('on a later sign-out, in both logs, although the access was kept busy', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    await idleOperatorWhileWorking(h, [access.cookie]);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(401);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
    expect(await restaurantTypesOf(tenantA, account)).toEqual([
      'operator.entered',
      'operator.left',
    ]);
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantA }]);
    expectNoSecretsIn(h, [access.ticket, access.session, account.accountId, account.login]);
  });

  it('on the next sweep without any request, and only for that account', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const other = await createAccount(h.clock);
    await signIn(h, account);
    const access = await enter(h, account, tenantA);
    const otherAccess = await enter(h, other, tenantB);
    await h.app.ready();
    await idleOperatorWhileWorking(h, [access.cookie, otherAccess.cookie]);
    await h.ticks.fire();
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    expect((await readSession(h, otherAccess.cookie)).statusCode).toBe(200);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
    expect((await reasonRowsOf(other.accountId))[0]).toEqual(startedRow(tenantB));
    expect(await restaurantTypesOf(tenantB, account)).toEqual([]);
  });

  it('leaves an open ticket of the account unredeemable', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    await h.app.ready();
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 30_000);
    const ticket = await issueTicket(h, account, tenantA);
    h.clock.advance(30_000);
    await h.ticks.fire();
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(401);
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain(`${STAFF_ACCESS_COOKIE_NAME}=`);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([]);
  });

  it('writes exactly one end when the sweep and a sign-out meet', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    await h.app.ready();
    await idleOperatorWhileWorking(h, [access.cookie]);
    const [, left] = await Promise.all([h.ticks.fire(), signOut(h, operatorCookie)]);
    expect(left.statusCode).toBe(401);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantA }]);
  });

  it('writes nothing when the account had no access', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    await h.app.ready();
    h.clock.advance(OPERATOR_SESSION_IDLE_MS);
    await h.ticks.fire();
    expect((await signOut(h, operatorCookie)).statusCode).toBe(401);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([]);
    expect(loggedEnds(h)).toEqual([]);
  });
});

describe('an operator session that ran out without any sweep', () => {
  it('refuses the next request in the access and writes the end in both logs of that restaurant only', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const other = await createAccount(h.clock);
    await signIn(h, account);
    const access = await enter(h, account, tenantA);
    h.clock.advance(10 * MINUTE);
    expect((await readSession(h, access.cookie)).statusCode).toBe(200);
    await signIn(h, other);
    const otherAccess = await enter(h, other, tenantB);
    h.clock.advance(10 * MINUTE);
    for (const cookie of [access.cookie, otherAccess.cookie]) {
      expect((await readSession(h, cookie)).statusCode).toBe(200);
    }
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 20 * MINUTE);

    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    expect((await readSession(h, otherAccess.cookie)).statusCode).toBe(200);
    expect(await reasonRowsOf(other.accountId)).toEqual([startedRow(tenantB)]);
    expect(await restaurantTypesOf(tenantB, other)).toEqual(['operator.entered']);
    await h.app.close();

    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
    expect(await restaurantTypesOf(tenantA, account)).toEqual([
      'operator.entered',
      'operator.left',
    ]);
    expect(await restaurantTypesOf(tenantB, account)).toEqual([]);
    expect(loggedEnds(h)).toContainEqual({ reason: 'operator_session_ended', tenant_id: tenantA });
    expect(loggedEnds(h)).not.toContainEqual({
      reason: 'operator_session_ended',
      tenant_id: tenantB,
    });
    expectNoSecretsIn(h, [access.ticket, access.session, account.accountId, account.login]);
  });

  it('writes the end of a click on ending the access as operator_session_ended in both logs', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    const access = await enter(h, account, tenantA);
    await idleOperatorWhileWorking(h, [access.cookie]);

    const res = await endAccess(h, access.cookie);
    expect(res.statusCode).toBe(401);
    expect(String(res.headers['set-cookie'] ?? '')).toContain(`${STAFF_ACCESS_COOKIE_NAME}=;`);
    await h.app.close();

    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
    expect(await restaurantTypesOf(tenantA, account)).toEqual([
      'operator.entered',
      'operator.left',
    ]);
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantA }]);
    expectNoSecretsIn(h, [access.ticket, access.session, account.accountId, account.login]);
  });

  it('refuses a ticket of the account without writing a start', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    h.clock.advance(OPERATOR_SESSION_IDLE_MS - 30_000);
    const ticket = await issueTicket(h, account, tenantA);
    h.clock.advance(30_000);
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(401);
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain(`${STAFF_ACCESS_COOKIE_NAME}=`);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([]);
    expect(await restaurantTypesOf(tenantA, account)).toEqual([]);
  });

  it('keeps the access while the operator session lives, without the access keeping it awake', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    const access = await enter(h, account, tenantA);
    for (let step = 0; step < 2; step += 1) {
      h.clock.advance(10 * MINUTE);
      expect((await readSession(h, access.cookie)).statusCode).toBe(200);
    }
    h.clock.advance(10 * MINUTE - 1);
    expect((await readSession(h, access.cookie)).statusCode).toBe(200);
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA)]);
    h.clock.advance(1);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
  });
});

describe('an operator session displaced by further sign-ins ends the access of its account', () => {
  it('when the sixth sign-in of the account drops the oldest session', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const oldest = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    for (let i = 0; i < 4; i += 1) {
      h.clock.advance(STEP_MS * 2);
      await signIn(h, account);
    }
    expect((await readSession(h, access.cookie)).statusCode).toBe(200);
    h.clock.advance(STEP_MS * 2);
    await signIn(h, account);
    expect((await operatorSession(h, oldest)).statusCode).toBe(401);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.app.close();
    expect(await reasonRowsOf(account.accountId)).toEqual([startedRow(tenantA), endedRow(tenantA)]);
  });
});

interface RecordingHarness extends DbHarness {
  readonly audit: AuditRecorder;
}

// Echte Anmeldung und Kontopruefung, das Schreiben beider Protokolle am Rand ersetzt.
function recordingHarness(): RecordingHarness {
  const clock = movableClock(new Date('2026-12-18T10:00:00.000Z'));
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const ticks = manualTicker();
  const logLines: string[] = [];
  const audit = auditRecorder();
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
        audit: audit.write,
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  return { app, clock, store, ticks, logLines, audit };
}

describe('writing the end of an access after the operator session is gone', () => {
  it('does not hold up the sign-out, and closing waits for it', async () => {
    const h = recordingHarness();
    try {
      const account = await createAccount(h.clock);
      const operatorCookie = await signIn(h, account);
      const access = await enter(h, account, tenantA);
      const release = deferred<void>();
      h.audit.holdWhen((entry) => entry.event === 'ended', release.promise);
      await idleOperatorWhileWorking(h, [access.cookie]);
      expect((await signOut(h, operatorCookie)).statusCode).toBe(401);
      expect(h.audit.attempted).toContainEqual(
        recordedEnd(tenantA, 'operator_session_ended', account.accountId),
      );
      expect(h.audit.written.filter((entry) => entry.event === 'ended')).toEqual([]);
      let closed = false;
      const closing = h.app.close().then(() => {
        closed = true;
      });
      await oneTurn();
      expect(closed).toBe(false);
      release.resolve();
      await closing;
      expect(h.audit.written.filter((entry) => entry.event === 'ended')).toEqual([
        recordedEnd(tenantA, 'operator_session_ended', account.accountId),
      ]);
    } finally {
      await h.app.close();
    }
  });

  it('a failing write does not hold up the sign-out', async () => {
    const h = recordingHarness();
    try {
      const account = await createAccount(h.clock);
      const operatorCookie = await signIn(h, account);
      const access = await enter(h, account, tenantA);
      h.audit.failWhen((entry) => entry.event === 'ended');
      await idleOperatorWhileWorking(h, [access.cookie]);
      expect((await signOut(h, operatorCookie)).statusCode).toBe(401);
      expect((await readSession(h, access.cookie)).statusCode).toBe(401);
      await h.app.close();
      expect(h.audit.attempted).toContainEqual(
        recordedEnd(tenantA, 'operator_session_ended', account.accountId),
      );
      expect(h.logLines.join('\n')).toContain('"event":"staff_access.audit_failed"');
    } finally {
      await h.app.close();
    }
  });
});
