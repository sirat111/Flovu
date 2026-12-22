import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { manualTicker, type ManualTicker } from '../helpers/manual-ticker.js';

// Gemeinsamer Aufbau der Datenbank-Tests zum Ende eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 2
// und 4): echte Konten, echte Anmeldung, echte Kontoprüfung und echtes Schreiben ins Betreiber-Protokoll als
// `fluvo_operator`. Uhr und Takt von Hand, Log-Mitschnitt ab Stufe info. Kommt ein Pflichtfeld in
// `operator.customerAccess` dazu, wird es nur hier nachgezogen.
//
// Erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen.

export const OPERATOR_HOST = 'betrieb.flovu.test';
export const RESTAURANT_HOST = 'app.flovu.test';
export const ORIGIN = `https://${OPERATOR_HOST}`;
export const OPERATOR_COOKIE = '__Host-flovu_operator';
export const SOURCE = '198.51.100.52';
export const TOTP_KEY = Buffer.alloc(32, 0x5a);
export const TEST_PASSWORD = 'erfundenes Betreiber Passwort 05';
export const OTHER_TEST_PASSWORD = 'anderes erfundenes Passwort 06';
const START = new Date('2026-12-16T10:00:00.000Z');
export const STEP_MS = 30 * 1000;

export interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

export interface DbHarness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly ticks: ManualTicker;
  readonly logLines: string[];
}

export interface AccessRow {
  readonly action: string;
  readonly customer_tenant_id: string;
}

const opened: FastifyInstance[] = [];

export async function closeOpenedApps(): Promise<void> {
  for (const app of opened.splice(0)) await app.close();
}

export function dbHarness(): DbHarness {
  const clock = movableClock(START);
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
        restaurantOrigin: 'https://app.flovu.test',
        store,
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  opened.push(app);
  return { app, clock, store, ticks, logLines };
}

export const adminDeps = (h: DbHarness) => ({ ...h.clock.deps, totpKey: TOTP_KEY });

export async function createAccount(clock: MovableClock): Promise<Account> {
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const result = await createOperatorAccount(
    {
      login,
      password: TEST_PASSWORD,
      secret,
      code: totpCodeAt(secret, totpStepAt(clock.deps.now())),
    },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!result.ok) throw new Error(`test account not created: ${result.reason}`);
  clock.advance(STEP_MS * 2);
  return { accountId: result.accountId, login, secret };
}

async function credentialsMarkOf(accountId: string): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<{ mark: string }>(
      sql`select credentials_changed_at::text as mark from operator_accounts where id = ${accountId}`,
    ),
  );
  const mark = result.rows[0]?.mark;
  if (mark === undefined) throw new Error('test setup: account row missing');
  return mark;
}

export async function issueTicket(
  h: DbHarness,
  account: Account,
  tenantId: string,
): Promise<string> {
  return h.store.issueTicket(
    {
      accountId: account.accountId,
      tenantId,
      credentialsMark: await credentialsMarkOf(account.accountId),
    },
    h.clock.deps.now(),
  );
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

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

export interface Entered {
  readonly ticket: string;
  // Ganze Cookie-Zeile `name=wert` für Anfragen.
  readonly cookie: string;
  readonly session: string;
}

export async function enter(h: DbHarness, account: Account, tenantId: string): Promise<Entered> {
  const ticket = await issueTicket(h, account, tenantId);
  const res = await redeem(h, ticket);
  expect(res.statusCode).toBe(303);
  const line = setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (line === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  const cookie = line.split(';', 1)[0] ?? '';
  return {
    ticket,
    cookie,
    session: decodeURIComponent(cookie.slice(STAFF_ACCESS_COOKIE_NAME.length + 1)),
  };
}

export function readSession(h: DbHarness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/session',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie },
  });
}

export function signInRequest(
  h: DbHarness,
  account: Account,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(cookie === undefined ? {} : { cookie }),
    },
    payload: JSON.stringify({
      login: account.login,
      password: TEST_PASSWORD,
      code: totpCodeAt(account.secret, totpStepAt(h.clock.deps.now())),
    }),
  });
}

export async function signIn(h: DbHarness, account: Account): Promise<string> {
  const res = await signInRequest(h, account);
  expect(res.statusCode).toBe(204);
  const cookie = setCookies(res).find((c) => c.startsWith(`${OPERATOR_COOKIE}=`));
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return cookie.split(';', 1)[0] ?? '';
}

export function signOut(h: DbHarness, operatorCookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      cookie: operatorCookie,
    },
  });
}

// Beginn und Ende eines Kontos in der Reihenfolge des Protokolls, gelesen als Betreiber-Rolle.
export async function accessEntriesOf(accountId: string): Promise<AccessRow[]> {
  const result = await withOperator((tx) =>
    tx.execute<AccessRow>(
      sql`select action, customer_tenant_id::text as customer_tenant_id from operator_audit_log
           where account_id = ${accountId}
             and action in ('operator.customer_access_started', 'operator.customer_access_ended')
           order by seq`,
    ),
  );
  return result.rows;
}

export const startedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_started',
  customer_tenant_id: tenantId,
});

export const endedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_ended',
  customer_tenant_id: tenantId,
});

// Grund und Restaurant der Logzeilen `staff_access.ended`, in ihrer Reihenfolge.
export function loggedEnds(h: DbHarness): { reason: unknown; tenant_id: unknown }[] {
  return h.logLines
    .filter((line) => line.includes('"event":"staff_access.ended"'))
    .map((line) => {
      const parsed: unknown = JSON.parse(line);
      const record = Object(parsed);
      const reason: unknown = Reflect.get(record, 'reason');
      const tenantId: unknown = Reflect.get(record, 'tenant_id');
      return { reason, tenant_id: tenantId };
    });
}

// Kein Ticket, kein Sitzungswert, keine Konto-ID und kein Kontoname in Logzeilen.
export function expectNoSecretsIn(h: DbHarness, secrets: readonly string[]): void {
  const text = h.logLines.join('\n');
  for (const secret of secrets) expect(text, `enthaelt ${secret}`).not.toContain(secret);
}
