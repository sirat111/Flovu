import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { createTenant } from '@fluvo/db/maintenance';
import { sql, withOperator } from '@fluvo/db/operator';
import { seedAlwaysOpen, seedCategory, seedOrderableItem, type DbClient } from '@fluvo/db/testing';
import {
  OperatorSessionInfoSchema,
  STAFF_ACCESS_NAME_HEADER,
  staffAccessNameOf,
  type ErrorReport,
} from '@fluvo/schemas';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
  type StaffAccessTarget,
} from '../../src/staff-access/session-store.js';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';

// Gemeinsame Stützen der Tests zum Weg vom Betreiber-Bereich in den Betrieb eines Restaurants (ADR 0075): die App mit
// eingeschaltetem Zugriff, ein erfundenes Konto mit echter Anmeldung, Restaurants aus dem Verzeichnis mit je einer
// Bestellung und die Anfragen beider Rechnernamen. Namen unter `.test` und Adressen aus den Dokumentationsbereichen.

export const OPERATOR_HOST = 'betrieb.flovu.test';
export const RESTAURANT_HOST = 'app.flovu.test';
export const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
export const RESTAURANT_ORIGIN = `https://${RESTAURANT_HOST}`;
export const OPERATOR_COOKIE = '__Host-flovu_operator';
export const SOURCE = '198.51.100.61';
export const TOTP_KEY = Buffer.alloc(32, 0x5a);
export const TEST_PASSWORD = 'erfundenes Betreiber Passwort 05';
export const START = new Date('2026-12-09T10:00:00.000Z');
export const STEP_MS = 30 * 1000;

export interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

export interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  // Wofür der Server Tickets angelegt hat, in der Reihenfolge.
  readonly issued: StaffAccessTarget[];
  readonly reports: ErrorReport[];
  readonly logLines: string[];
}

export interface HarnessOptions {
  // `false`: der Schalter ist aus.
  readonly access?: boolean;
  readonly logLevel?: 'warn' | 'info' | 'debug';
  readonly operator?: Partial<NonNullable<BuildAppOptions['operator']>>;
  // Weitere Angaben zum Zugriff, neben Herkunft und Speicher.
  readonly customerAccess?: Partial<
    NonNullable<NonNullable<BuildAppOptions['operator']>['customerAccess']>
  >;
}

export function harness(options: HarnessOptions = {}): Harness {
  const clock = movableClock(START);
  const real = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const issued: StaffAccessTarget[] = [];
  // Der echte Speicher; nur das Anlegen wird mitgeschrieben.
  const store: StaffAccessStore = {
    ...real,
    issueTicket: (target, now) => {
      issued.push(target);
      return real.issueTicket(target, now);
    },
  };
  const reports: ErrorReport[] = [];
  const logLines: string[] = [];
  const access = options.access ?? true;
  const app = buildApp({
    deps: clock.deps,
    log: {
      level: options.logLevel ?? 'warn',
      stream: { write: (line: string) => void logLines.push(line) },
    },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      ...(access
        ? {
            customerAccess: {
              restaurantOrigin: RESTAURANT_ORIGIN,
              store,
              ...options.customerAccess,
            },
          }
        : {}),
      ...options.operator,
    },
  });
  return { app, clock, store, issued, reports, logLines };
}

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
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(STEP_MS * 2);
  return { accountId: result.accountId, login, secret };
}

export function codeOf(h: Harness, account: Account): string {
  return totpCodeAt(account.secret, totpStepAt(h.clock.deps.now()));
}

// Ein Code, der im aktuellen Abschnitt sicher nicht stimmt.
export function wrongCodeOf(h: Harness, account: Account): string {
  return String((Number(codeOf(h, account)) + 1) % 1_000_000).padStart(6, '0');
}

export function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

function cookieOf(res: LightMyRequestResponse, name: string): string {
  const cookie = setCookies(res).find((c) => c.startsWith(`${name}=`));
  if (cookie === undefined) throw new Error(`cookie ${name} not set (status ${res.statusCode})`);
  return cookie.split(';', 1)[0] ?? '';
}

export interface SignedIn {
  readonly account: Account;
  readonly cookie: string;
  // Der Code, mit dem die Anmeldung gelang.
  readonly usedCode: string;
}

// Echte Anmeldung; danach beginnt ein neuer Abschnitt, dessen Code noch unverbraucht ist.
export async function signedIn(h: Harness): Promise<SignedIn> {
  const account = await createAccount(h.clock);
  const usedCode = codeOf(h, account);
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, origin: OPERATOR_ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({ login: account.login, password: TEST_PASSWORD, code: usedCode }),
  });
  if (res.statusCode !== 204) throw new Error(`test sign-in failed: ${res.statusCode}`);
  h.clock.advance(STEP_MS);
  return { account, cookie: cookieOf(res, OPERATOR_COOKIE), usedCode };
}

export const accessPath = (tenantId: string): string =>
  `/api/operator/customers/${tenantId}/access`;

export interface AccessRequest {
  readonly cookie?: string | null;
  // Der Body, wie er über die Leitung geht; ohne Angabe `{ code }`.
  readonly rawBody?: string;
  readonly host?: string;
  readonly origin?: string | null;
  readonly secFetchSite?: string;
}

export function askAccess(
  h: Harness,
  cookie: string,
  tenantId: string,
  code: string,
  request: AccessRequest = {},
): Promise<LightMyRequestResponse> {
  const sentCookie = request.cookie === undefined ? cookie : request.cookie;
  const origin = request.origin === undefined ? OPERATOR_ORIGIN : request.origin;
  return h.app.inject({
    method: 'POST',
    url: accessPath(tenantId),
    remoteAddress: SOURCE,
    headers: {
      host: request.host ?? OPERATOR_HOST,
      'sec-fetch-site': request.secFetchSite ?? 'same-origin',
      'content-type': 'application/json',
      ...(origin === null ? {} : { origin }),
      ...(sentCookie === null ? {} : { cookie: sentCookie }),
    },
    payload: request.rawBody ?? JSON.stringify({ code }),
  });
}

export function operatorGet(
  h: Harness,
  path: string,
  cookie: string,
  method: 'GET' | 'HEAD' = 'GET',
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method,
    url: `/api/operator${path}`,
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, cookie },
  });
}

export function signOut(h: Harness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    remoteAddress: SOURCE,
    headers: {
      host: OPERATOR_HOST,
      origin: OPERATOR_ORIGIN,
      'content-type': 'application/json',
      cookie,
    },
  });
}

// Schickt das Ticket so ab, wie der Browser es tut: als Formular an die genannte Adresse, mit der Herkunft der
// Betreiber-App.
export function redeem(
  h: Harness,
  answer: { readonly ticket: string; readonly redeem_url: string },
): Promise<LightMyRequestResponse> {
  const target = new URL(answer.redeem_url);
  return h.app.inject({
    method: 'POST',
    url: target.pathname,
    remoteAddress: SOURCE,
    headers: {
      host: target.host,
      origin: OPERATOR_ORIGIN,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: new URLSearchParams({ ticket: answer.ticket }).toString(),
  });
}

export const accessCookieOf = (res: LightMyRequestResponse): string =>
  cookieOf(res, STAFF_ACCESS_COOKIE_NAME);

const SESSION_URL = '/api/session';

// Liest wie die App: Im Zugriff fragt sie zuerst die Sitzung und nennt ihn danach mit jeder Anfrage.
export async function restaurantGet(
  h: Harness,
  url: string,
  cookie: string,
): Promise<LightMyRequestResponse> {
  const get = (target: string, name: Record<string, string> = {}) =>
    h.app.inject({
      method: 'GET',
      url: target,
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, cookie, ...name },
    });
  if (url === SESSION_URL || !cookie.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`)) return get(url);
  const session = OperatorSessionInfoSchema.safeParse((await get(SESSION_URL)).json());
  if (!session.success) return get(url);
  return get(url, { [STAFF_ACCESS_NAME_HEADER]: staffAccessNameOf(session.data) });
}

export interface AccountState {
  readonly failures: number;
  readonly locked: boolean;
  readonly mark: string;
}

export async function accountState(accountId: string): Promise<AccountState> {
  const result = await withOperator((tx) =>
    tx.execute<{ failures: number; locked: boolean; mark: string }>(
      sql`select totp_failures as failures, locked_at is not null as locked,
                 credentials_changed_at::text as mark
            from operator_accounts where id = ${accountId}`,
    ),
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('test setup: account row missing');
  return row;
}

// Alle Protokollzeilen des Kontos in ihrer Reihenfolge: Handlung und, wo es eines gibt, das Restaurant.
export async function auditOf(accountId: string): Promise<string[]> {
  const result = await withOperator((tx) =>
    tx.execute<{ line: string }>(
      sql`select concat_ws(' ', action, customer_tenant_id::text) as line from operator_audit_log
           where account_id = ${accountId} order by seq`,
    ),
  );
  return result.rows.map((row) => row.line);
}

export interface Restaurant {
  readonly tenantId: string;
  readonly name: string;
  readonly orderId: string;
}

// Ein Restaurant, wie der echte Anlege-Weg es hinterlässt (mit Eintrag im Verzeichnis), dazu eine offene Bestellung.
export async function seedDirectoryRestaurant(
  migrator: DbClient,
  name: string,
): Promise<Restaurant> {
  const clock = movableClock(START);
  const timezone = 'Europe/Berlin';
  const created = await createTenant(
    migrator,
    randomUUID(),
    { name, timezone, business_day_cutoff: '05:00', transfer_phone: '+49 30 23125 914' },
    { now: clock.deps.now, newId: () => randomUUID() },
  );
  if (!created.ok) throw new Error(`createTenant failed: ${created.error}`);
  const tenantId = created.tenantId;
  await seedAlwaysOpen(migrator, tenantId);
  const owner = await seedSignedInSession(migrator, {
    role: 'owner',
    tenant: { id: tenantId, name, timezone },
    now: START,
  });
  const categoryId = await seedCategory(migrator, tenantId, created.menuId);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, categoryId);
  const setup = buildApp({ deps: clock.deps });
  try {
    const order = await setup.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: owner.cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `ct-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
    });
    if (order.statusCode !== 201) throw new Error(`test setup: order ${order.statusCode}`);
    return { tenantId, name, orderId: order.json<{ order_id: string }>().order_id };
  } finally {
    await setup.close();
  }
}
