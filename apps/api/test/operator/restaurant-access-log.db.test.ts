import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OperatorSessionInfoSchema,
  STAFF_ACCESS_NAME_HEADER,
  staffAccessNameOf,
} from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { manualTicker, type ManualTicker } from '../helpers/manual-ticker.js';

// Beginn und Ende eines Betreiber-Zugriffs stehen in beiden Protokollen (ADR 0075 Punkt 4): im Betreiber-Protokoll wie
// bisher und im Event-Log des Restaurants als `operator.entered` / `operator.left`, ohne Bestellbezug, ohne Payload, mit
// dem Akteur `operator:<Konto-ID>`. Die App läuft mit den Standard-Schreibern, ohne Ersatz; Konten, Anmeldung, Ticket
// und Einlösen sind echt. Gelesen wird das Event-Log mit der Laufzeitrolle `fluvo_app` unter dem Tenant (RLS greift),
// das Betreiber-Protokoll als `fluvo_operator`.
//
// Zwei Restaurants (Regel 6): Ein Zugriff für A schreibt nie in B, auch nicht beim Wechsel von A nach B. Erfundene
// Namen unter `.test`, Rufnummern aus dem Testbereich.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const OPERATOR_COOKIE = '__Host-flovu_operator';
const SOURCE = '198.51.100.75';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 75';
const START = new Date('2026-12-09T10:00:00.000Z');
const STEP_MS = 30 * 1000;

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

interface Restaurant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
  readonly ticks: ManualTicker;
}

interface StoredEvent {
  readonly id: string;
  readonly type: string;
  readonly actor: string;
  readonly order_id: string | null;
  readonly payload: unknown;
}

interface AccessRow {
  readonly action: string;
  readonly customer_tenant_id: string;
}

let migrator: DbClient;
let reader: DbClient;
const opened: FastifyInstance[] = [];

// Die App mit eingeschaltetem Zugriff und den Standard-Schreibern: kein `customerAccess.audit`.
function harness(): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const ticks = manualTicker();
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'warn', stream: { write: () => undefined } },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: {
        restaurantOrigin: `https://${RESTAURANT_HOST}`,
        store,
        sweep: { ticker: ticks.ticker },
      },
    },
  });
  opened.push(app);
  return { app, clock, store, ticks };
}

async function createAccount(clock: MovableClock): Promise<Account> {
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

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

// Ticket anlegen und über den echten Einlöse-Weg einlösen; liefert die Cookie-Kopfzeile der Zugriffs-Sitzung.
async function enter(h: Harness, account: Account, tenantId: string): Promise<string> {
  const ticket = h.store.issueTicket(
    {
      accountId: account.accountId,
      tenantId,
      credentialsMark: await credentialsMarkOf(account.accountId),
    },
    h.clock.deps.now(),
  );
  const res = await h.app.inject({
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
  expect(res.statusCode).toBe(303);
  const cookie = setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  return cookie.split(';', 1)[0] ?? '';
}

async function signIn(h: Harness, account: Account): Promise<string> {
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: SOURCE,
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({
      login: account.login,
      password: TEST_PASSWORD,
      code: totpCodeAt(account.secret, totpStepAt(h.clock.deps.now())),
    }),
  });
  expect(res.statusCode).toBe(204);
  const cookie = setCookies(res).find((c) => c.startsWith(`${OPERATOR_COOKIE}=`));
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return cookie.split(';', 1)[0] ?? '';
}

function signOut(h: Harness, operatorCookie: string): Promise<LightMyRequestResponse> {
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

function readSession(h: Harness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url: '/api/session',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie },
  });
}

async function seedRestaurant(label: string): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria Zugriffslog ${label} ${randomUUID().slice(0, 8)} (erfunden)`,
    timezone: 'Europe/Berlin',
  });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
  return { tenantId: tenant.id, itemId, variantId };
}

// Alle Ereignisse eines Restaurants, gelesen mit der Laufzeitrolle unter dem Tenant.
async function eventsOf(tenantId: string): Promise<readonly StoredEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredEvent>(
      `select id::text as id, type, actor, order_id::text as order_id, payload from order_events
        order by occurred_at, id`,
    );
    return res.rows;
  });
}

async function eventsSince(
  tenantId: string,
  before: readonly StoredEvent[],
): Promise<readonly StoredEvent[]> {
  const known = new Set(before.map((event) => event.id));
  return (await eventsOf(tenantId)).filter((event) => !known.has(event.id));
}

const operatorEvents = (events: readonly StoredEvent[]): readonly StoredEvent[] =>
  events.filter((event) => event.type.startsWith('operator.'));

async function orderCountOf(tenantId: string): Promise<number> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ n: string }>('select count(*)::text as n from orders');
    return Number(res.rows[0]?.n ?? '0');
  });
}

async function accessEntriesOf(accountId: string): Promise<AccessRow[]> {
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

const startedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_started',
  customer_tenant_id: tenantId,
});
const endedIn = (tenantId: string): AccessRow => ({
  action: 'operator.customer_access_ended',
  customer_tenant_id: tenantId,
});

// Genau ein Eintrag dieser Art, vom Betreiber, ohne Bestellung, ohne Payload.
function expectOneAccessEntry(
  events: readonly StoredEvent[],
  type: 'operator.entered' | 'operator.left',
  account: Account,
): void {
  const matching = events.filter((event) => event.type === type);
  expect(matching.map((event) => [event.actor, event.order_id])).toEqual([
    [`operator:${account.accountId}`, null],
  ]);
  expect(matching[0]?.payload ?? {}).toEqual({});
}

beforeAll(async () => {
  migrator = await connectMigrator();
  reader = await connectApp();
});

afterAll(async () => {
  for (const app of opened) await app.close();
  await closeQuietly(reader);
  await closeQuietly(migrator);
});

describe('the start of an operator access in the event log of the restaurant', () => {
  it('stands there once as operator.entered, and the operator log has the start as before', async () => {
    const a = await seedRestaurant('Beginn');
    const h = harness();
    const account = await createAccount(h.clock);
    const before = await eventsOf(a.tenantId);

    const cookie = await enter(h, account, a.tenantId);

    const written = await eventsSince(a.tenantId, before);
    expect(written.map((event) => event.type)).toEqual(['operator.entered']);
    expectOneAccessEntry(written, 'operator.entered', account);
    expect(await accessEntriesOf(account.accountId)).toEqual([startedIn(a.tenantId)]);
    // Lesen schreibt nichts dazu.
    expect((await readSession(h, cookie)).statusCode).toBe(200);
    expect(await eventsSince(a.tenantId, before)).toEqual(written);
  });
});

describe('the end of an operator access in the event log of the restaurant', () => {
  it('stands there once as operator.left on operator sign-out', async () => {
    const a = await seedRestaurant('Abmelden');
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const before = await eventsOf(a.tenantId);
    await enter(h, account, a.tenantId);

    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);

    const written = await eventsSince(a.tenantId, before);
    expect(written.map((event) => event.type)).toEqual(['operator.entered', 'operator.left']);
    expectOneAccessEntry(written, 'operator.left', account);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(a.tenantId),
      endedIn(a.tenantId),
    ]);
  });

  it('stands there once as operator.left when the sweep finds the access expired', async () => {
    const a = await seedRestaurant('Ablauf');
    const h = harness();
    const account = await createAccount(h.clock);
    const before = await eventsOf(a.tenantId);
    await enter(h, account, a.tenantId);
    await h.app.ready();

    h.clock.advance(STAFF_ACCESS_ABSOLUTE_MS);
    await h.ticks.fire();
    await h.ticks.fire();

    const written = await eventsSince(a.tenantId, before);
    expect(written.map((event) => event.type)).toEqual(['operator.entered', 'operator.left']);
    expectOneAccessEntry(written, 'operator.left', account);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(a.tenantId),
      endedIn(a.tenantId),
    ]);
  });
});

// Regel 6: Der Restaurant-Bezug kommt allein aus der Zugriffs-Sitzung.
describe('two restaurants', () => {
  it('an access to A with an order by the operator writes nothing into B, during and after the access', async () => {
    const a = await seedRestaurant('Zwei A');
    const b = await seedRestaurant('Zwei B');
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const eventsB = await eventsOf(b.tenantId);
    const ordersB = await orderCountOf(b.tenantId);
    const beforeA = await eventsOf(a.tenantId);

    const cookie = await enter(h, account, a.tenantId);
    const access = OperatorSessionInfoSchema.parse((await readSession(h, cookie)).json());
    const order = await h.app.inject({
      method: 'POST',
      url: '/api/orders',
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        'content-type': 'application/json',
        cookie,
        [STAFF_ACCESS_NAME_HEADER]: staffAccessNameOf(access),
      },
      payload: JSON.stringify({
        order_type: 'takeaway',
        idempotency_key: `access-log-${randomUUID()}`,
        items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 1 }],
        contact_name: 'Testkundin Zugriffslog (erfunden)',
      }),
    });
    expect(order.statusCode).toBe(201);
    // Während des Zugriffs: B unverändert.
    expect(await eventsSince(b.tenantId, eventsB)).toEqual([]);
    expect(await orderCountOf(b.tenantId)).toBe(ordersB);

    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);

    // Nach dem Zugriff: B weiterhin unverändert, A trägt Beginn, Bestellung und Ende.
    expect(await eventsSince(b.tenantId, eventsB)).toEqual([]);
    expect(await orderCountOf(b.tenantId)).toBe(ordersB);
    expect(operatorEvents(await eventsOf(b.tenantId))).toEqual([]);
    const writtenA = await eventsSince(a.tenantId, beforeA);
    const typesA = writtenA.map((event) => event.type);
    expect(typesA[0]).toBe('operator.entered');
    expect(typesA.at(-1)).toBe('operator.left');
    expect(typesA).toContain('order.created');
    expect(operatorEvents(writtenA).map((event) => event.type)).toEqual([
      'operator.entered',
      'operator.left',
    ]);
    expect(writtenA.map((event) => event.actor)).toEqual(
      writtenA.map(() => `operator:${account.accountId}`),
    );
  });

  it('a second ticket of the same account for B ends A in A and starts B in B', async () => {
    const a = await seedRestaurant('Wechsel A');
    const b = await seedRestaurant('Wechsel B');
    const h = harness();
    const account = await createAccount(h.clock);
    const beforeA = await eventsOf(a.tenantId);
    const beforeB = await eventsOf(b.tenantId);

    const inA = await enter(h, account, a.tenantId);
    // Gegenprobe: Der Beginn in A steht nur in A.
    expect((await eventsSince(a.tenantId, beforeA)).map((e) => e.type)).toEqual([
      'operator.entered',
    ]);
    expect(await eventsSince(b.tenantId, beforeB)).toEqual([]);

    const inB = await enter(h, account, b.tenantId);

    expect((await readSession(h, inA)).statusCode).toBe(401);
    expect((await readSession(h, inB)).statusCode).toBe(200);
    const writtenA = await eventsSince(a.tenantId, beforeA);
    const writtenB = await eventsSince(b.tenantId, beforeB);
    expect(writtenA.map((event) => event.type)).toEqual(['operator.entered', 'operator.left']);
    expect(writtenB.map((event) => event.type)).toEqual(['operator.entered']);
    expectOneAccessEntry(writtenA, 'operator.left', account);
    expectOneAccessEntry(writtenB, 'operator.entered', account);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(a.tenantId),
      endedIn(a.tenantId),
      startedIn(b.tenantId),
    ]);
  });
});
