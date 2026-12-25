import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOperatorAccount,
  disableOperatorAccount,
  resetOperatorPassword,
} from '@fluvo/core/operator-account-admin';
import { hashPin } from '@fluvo/core';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedAlwaysOpen,
  seedDevice,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedUser,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { OPERATOR_PERMISSIONS } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  STAFF_ACCESS_ABSOLUTE_MS,
  STAFF_ACCESS_TICKET_MS,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import { movableClock, type MovableClock } from '../helpers/clock.js';
import { accessNameHeader } from '../helpers/staff-access-name.js';

// Zugriff des Betreibers auf den Betrieb eines Restaurants gegen echtes PostgreSQL (ADR 0075 Punkt 2 und 5, Nachtrag
// 2026-12-14 Punkt 2 und 5). Der Weg ist der normale Restaurant-Weg: `withTenant` mit der Rolle `fluvo_app` und RLS;
// die Rolle `fluvo_operator` bekommt kein Recht auf Restaurant-Tabellen (`packages/db/test/operator-isolation.db.test.ts`
// bleibt unverändert). Die Zugriffs-Sitzung entsteht hier über den echten Einlöse-Weg aus einem Ticket, das der Test
// direkt im hereingereichten Speicher anlegt (die Betreiber-Route zum Anlegen kommt im nächsten Schritt). Konten und
// Anmeldung sind echt; die Kontoprüfung je Anfrage ist die echte an der Kontozeile.
//
// Zwei Restaurants A und B mit je einer Bestellung und eigener Adresse. Erfundene Namen unter `.test`, Adressen aus
// den Dokumentationsbereichen, Rufnummern aus dem Testbereich.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const OPERATOR_COOKIE = '__Host-flovu_operator';
const SOURCE = '198.51.100.31';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 01';
const OTHER_TEST_PASSWORD = 'anderes erfundenes Passwort 02';
// 11:00 in Berlin: Geschäftstag 2026-12-09.
const START = new Date('2026-12-09T10:00:00.000Z');
const BUSINESS_DAY = '2026-12-09';
const STEP_MS = 30 * 1000;

const NAME_A = 'Test-Pizzeria Zugriff A (erfunden)';
const NAME_B = 'Test-Pizzeria Zugriff B (erfunden)';
const CONTACT_A = {
  street_line: 'Musterweg 41 (erfunden)',
  postal_code: '99941',
  city: 'Neudorf (erfunden)',
  phone: '+49 30 23125 141',
} as const;
const CONTACT_B = {
  street_line: 'Beispielgasse 42 (erfunden)',
  postal_code: '99942',
  city: 'Altdorf (erfunden)',
  phone: '+49 30 23125 142',
} as const;

interface Restaurant {
  readonly tenantId: string;
  readonly owner: SessionFixture;
  readonly orderId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface Account {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly clock: MovableClock;
  readonly store: StaffAccessStore;
}

let migrator: DbClient;
let restaurantA: Restaurant;
let restaurantB: Restaurant;
const opened: FastifyInstance[] = [];

function harness(): Harness {
  const clock = movableClock(START);
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'warn', stream: { write: () => undefined } },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: { restaurantOrigin: `https://${RESTAURANT_HOST}`, store },
    },
  });
  opened.push(app);
  return { app, clock, store };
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

// Der Stand der Zugangsdaten, wie die Anmeldung ihn der Betreiber-Sitzung mitgibt (Text der Datenbank).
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

async function issueTicket(h: Harness, account: Account, tenantId: string): Promise<string> {
  return h.store.issueTicket(
    {
      accountId: account.accountId,
      tenantId,
      credentialsMark: await credentialsMarkOf(account.accountId),
    },
    h.clock.deps.now(),
  );
}

function redeem(h: Harness, ticket: string, cookie?: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/redeem',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: ORIGIN,
      'sec-fetch-site': 'same-site',
      'content-type': 'application/x-www-form-urlencoded',
      ...(cookie === undefined ? {} : { cookie }),
    },
    payload: `ticket=${encodeURIComponent(ticket)}`,
  });
}

function setCookies(res: LightMyRequestResponse): string[] {
  const header = res.headers['set-cookie'];
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [String(header)];
}

// Cookie-Kopfzeile der neuen Zugriffs-Sitzung; ohne Cookie scheitert der Test hier.
function accessCookieOf(res: LightMyRequestResponse): string {
  const cookie = setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error(`no access cookie set (status ${res.statusCode})`);
  return cookie.split(';', 1)[0] ?? '';
}

const sessionValueOf = (cookie: string): string =>
  decodeURIComponent(cookie.slice(STAFF_ACCESS_COOKIE_NAME.length + 1));

// Je Zugriffs-Cookie die Angabe, mit der das Fenster der App ihn nennt.
const accessNames = new Map<string, Record<string, string>>();

async function enter(h: Harness, account: Account, tenantId: string): Promise<string> {
  const res = await redeem(h, await issueTicket(h, account, tenantId));
  expect(res.statusCode).toBe(303);
  const cookie = accessCookieOf(res);
  accessNames.set(cookie, accessNameHeader(tenantId, h.clock.deps.now()));
  return cookie;
}

function read(h: Harness, url: string, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'GET',
    url,
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie, ...accessNames.get(cookie) },
  });
}

function write(
  h: Harness,
  url: string,
  cookie: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url,
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, 'content-type': 'application/json', cookie },
    payload: JSON.stringify(payload),
  });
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

async function seedRestaurant(
  name: string,
  contact: Readonly<Record<keyof typeof CONTACT_A, string>>,
): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, { name, timezone: 'Europe/Berlin' });
  await seedAlwaysOpen(migrator, tenant.id);
  const owner = await seedSignedInSession(migrator, { role: 'owner', tenant, now: START });
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
  const setup = buildApp({ deps: movableClock(START).deps });
  try {
    const order = await setup.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: owner.cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `ca-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
    });
    if (order.statusCode !== 201) throw new Error(`test setup: order ${order.statusCode}`);
    const profile = await setup.inject({
      method: 'POST',
      url: '/api/tenant-profile',
      headers: { cookie: owner.cookie },
      payload: contact,
    });
    if (profile.statusCode >= 300) throw new Error(`test setup: profile ${profile.statusCode}`);
    return {
      tenantId: tenant.id,
      owner,
      orderId: order.json<{ order_id: string }>().order_id,
      itemId,
      variantId,
    };
  } finally {
    await setup.close();
  }
}

async function countRows(tenantId: string): Promise<{ orders: number; events: number }> {
  return runAsTenant(migrator, tenantId, async () => {
    const orders = await migrator.query<{ n: string }>('select count(*)::text as n from orders');
    const events = await migrator.query<{ n: string }>(
      'select count(*)::text as n from order_events',
    );
    return { orders: Number(orders.rows[0]?.n), events: Number(events.rows[0]?.n) };
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  restaurantA = await seedRestaurant(NAME_A, CONTACT_A);
  restaurantB = await seedRestaurant(NAME_B, CONTACT_B);
});

afterAll(async () => {
  for (const app of opened) await app.close();
  await closeQuietly(migrator);
});

describe('GET /api/session with an operator access session', () => {
  it('answers the operator form for restaurant A, without person or account', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const startedAt = h.clock.deps.now();
    const cookie = await enter(h, account, restaurantA.tenantId);
    h.clock.advance(60 * 1000);
    const res = await read(h, `/api/session?tenant_id=${restaurantB.tenantId}`, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      access: 'operator',
      tenant_id: restaurantA.tenantId,
      role: 'owner',
      restaurant: { name: NAME_A },
      timezone: 'Europe/Berlin',
      business_day: BUSINESS_DAY,
      server_time: h.clock.deps.now().toISOString(),
      access_started_at: startedAt.toISOString(),
      access_ends_at: new Date(startedAt.getTime() + STAFF_ACCESS_ABSOLUTE_MS).toISOString(),
      // Rückweg zur Seite des eigenen Restaurants im Betreiber-Bereich.
      operator_return_url: `${ORIGIN}/kunden/${restaurantA.tenantId}`,
      // Jede Befugnis, die eine Route der App freischaltet.
      permissions: [...OPERATOR_PERMISSIONS],
    });
    for (const secret of [
      account.accountId,
      account.login,
      restaurantB.tenantId,
      NAME_B,
      restaurantA.owner.userId,
    ]) {
      expect(res.body).not.toContain(secret);
    }
  });

  it('still answers the staff form for a person session of the same app', async () => {
    const h = harness();
    const res = await read(h, '/api/session', restaurantA.owner.cookie);
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body).not.toHaveProperty('access');
    expect(body).not.toHaveProperty('permissions');
    expect(body).toMatchObject({
      tenant_id: restaurantA.tenantId,
      user: { user_id: restaurantA.owner.userId, role: 'owner' },
    });
  });
});

// Regel 6: Ein Zugriff für A liest nur A, über dieselben Lesewege wie der Inhaber und RLS.
describe('reads of an operator access session for restaurant A', () => {
  it('lists only the orders of A and finds no order of B', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const list = await read(h, '/api/orders?view=open', cookie);
    expect(list.statusCode).toBe(200);
    const ids = list.json<{ orders: { id: string }[] }>().orders.map((order) => order.id);
    expect(ids).toContain(restaurantA.orderId);
    expect(ids).not.toContain(restaurantB.orderId);

    expect((await read(h, `/api/orders/${restaurantA.orderId}`, cookie)).statusCode).toBe(200);
    const foreign = await read(h, `/api/orders/${restaurantB.orderId}`, cookie);
    expect(foreign.statusCode).toBe(404);
  });

  it('reads the owner profile of A only', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const res = await read(h, '/api/tenant-profile', cookie);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(CONTACT_A.street_line);
    expect(res.body).not.toContain(CONTACT_B.street_line);
    expect(res.body).not.toContain(CONTACT_B.phone);
  });
});

describe('tickets of the operator access', () => {
  it('open only the restaurant they were issued for', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const forA = await enter(h, account, restaurantA.tenantId);
    const session = await read(h, '/api/session', forA);
    expect(session.json<{ tenant_id: string }>().tenant_id).toBe(restaurantA.tenantId);
    expect(session.body).not.toContain(restaurantB.tenantId);
    // Eine Zugriffs-Sitzung für B entsteht nur aus einem Ticket für B; dann gilt die für A nicht mehr (ein Restaurant
    // gleichzeitig), und B liest nur B.
    const forB = await enter(h, account, restaurantB.tenantId);
    expect((await read(h, '/api/session', forA)).statusCode).toBe(401);
    const list = await read(h, '/api/orders?view=open', forB);
    const ids = list.json<{ orders: { id: string }[] }>().orders.map((order) => order.id);
    expect(ids).toContain(restaurantB.orderId);
    expect(ids).not.toContain(restaurantA.orderId);
  });

  it('do not open anything once expired', async () => {
    const h = harness();
    const ticket = await issueTicket(h, await createAccount(h.clock), restaurantA.tenantId);
    h.clock.advance(STAFF_ACCESS_TICKET_MS);
    const res = await redeem(h, ticket);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(setCookies(res)).toEqual([]);
  });

  it('open only once', async () => {
    const h = harness();
    const ticket = await issueTicket(h, await createAccount(h.clock), restaurantA.tenantId);
    const first = await redeem(h, ticket);
    expect(first.statusCode).toBe(303);
    const again = await redeem(h, ticket);
    expect(again.statusCode).toBe(401);
    expect(setCookies(again)).toEqual([]);
    expect((await read(h, '/api/session', accessCookieOf(first))).statusCode).toBe(200);
  });

  // Das Personen-Cookie wird nur im Browser gelöscht; die Sitzung der Person in der Datenbank bleibt.
  it('leave the person session of the restaurant in the database untouched', async () => {
    const h = harness();
    const person = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: { id: restaurantA.tenantId, name: NAME_A, timezone: 'Europe/Berlin' },
      now: START,
    });
    const res = await redeem(
      h,
      await issueTicket(h, await createAccount(h.clock), restaurantA.tenantId),
      person.cookie,
    );
    expect(res.statusCode).toBe(303);
    expect(setCookies(res).some((c) => c.startsWith('__Host-fluvo_session=;'))).toBe(true);
    const still = await read(h, '/api/session', person.cookie);
    expect(still.statusCode).toBe(200);
    expect(still.json<{ user: { user_id: string } }>().user.user_id).toBe(person.userId);
  });
});

// Gesperrte Handlungen (ADR 0075 Punkt 3): Sie enden mit 403, und in der Datenbank entsteht nichts, auch kein Eintrag
// im Event-Log. Was der Betreiber ändern darf, prüfen die Tests der Freischaltung.
describe('blocked writes of an operator access session', () => {
  it('are refused with 403 and leave no row and no event behind', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const before = await countRows(restaurantA.tenantId);
    // Körper, mit denen die Inhaberin eine Person anlegen und Kundendaten löschen würde.
    const person = await write(h, '/api/users', cookie, {
      name: 'Testperson (erfunden)',
      role: 'annahme',
    });
    const erase = await write(h, '/api/privacy/erase', cookie, { phone: '+49 30 23125 004' });
    for (const res of [person, erase]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden' });
    }
    expect(await countRows(restaurantA.tenantId)).toEqual(before);
  });
});

// Die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Der Betreiber liest sie im Zugriff, er hat sie ohnehin aus
// dem Einrichten; ändern kann sie nur der Inhaber.
describe('the transfer phone in an operator access session for restaurant A', () => {
  const NUMBER_A = '+493023125143';
  const NUMBER_B = '+493023125144';

  beforeAll(async () => {
    for (const [tenantId, number] of [
      [restaurantA.tenantId, NUMBER_A],
      [restaurantB.tenantId, NUMBER_B],
    ] as const) {
      await runAsTenant(migrator, tenantId, () =>
        migrator.query(`update tenants set transfer_phone = $1 where id = $2`, [number, tenantId]),
      );
    }
  });

  it('reads the number of A only', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const res = await read(h, '/api/owner/transfer-phone', cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ transfer_phone: NUMBER_A });
    expect(res.body).not.toContain(NUMBER_B);
  });

  it('may not replace it, and the number stays', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const before = await countRows(restaurantA.tenantId);
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/owner/transfer-phone',
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, 'content-type': 'application/json', cookie },
      payload: JSON.stringify({ transfer_phone: '+49 30 23125 145' }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(await countRows(restaurantA.tenantId)).toEqual(before);
    expect((await read(h, '/api/owner/transfer-phone', cookie)).json()).toEqual({
      transfer_phone: NUMBER_A,
    });
  });
});

// Kontoprüfung je Anfrage (ADR 0075 Punkt 2): Gilt das Betreiber-Konto nicht mehr, endet der Zugriff sofort und bleibt
// beendet.
describe('the operator account behind an access session', () => {
  it('ends the access when the account is locked, and it stays ended after the lock is lifted', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const cookie = await enter(h, account, restaurantA.tenantId);
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(200);
    await withOperator((tx) =>
      tx.execute(
        sql`update operator_accounts set locked_at = now() where id = ${account.accountId}`,
      ),
    );
    const locked = await read(h, '/api/session', cookie);
    expect(locked.statusCode).toBe(401);
    expect(locked.json()).toEqual({ error: 'unauthorized' });
    // Nur die Sperre zurück, ohne den Stand der Zugangsdaten zu ändern: Der Zugriff bleibt trotzdem beendet.
    await withOperator((tx) =>
      tx.execute(
        sql`update operator_accounts set locked_at = null where id = ${account.accountId}`,
      ),
    );
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(401);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
  });

  it('ends the access when the account is disabled', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const cookie = await enter(h, account, restaurantA.tenantId);
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(200);
    expect(
      await disableOperatorAccount(
        { login: account.login },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      ),
    ).toEqual({ ok: true });
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(401);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
  });

  it('ends the access when the credentials are reset', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const cookie = await enter(h, account, restaurantA.tenantId);
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(200);
    expect(
      await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      ),
    ).toEqual({ ok: true });
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(401);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
  });
});

// Kopplung (ADR 0075 Punkt 2): Endet die Betreiber-Sitzung, endet der Zugriff des Kontos mit ihr, und ein noch offenes
// Ticket taugt nicht mehr. Geprüft am Speicher, ohne dass der Zugriff vorher eine Anfrage stellt: Das Ende kommt aus der
// Kopplung, nicht aus der Kontoprüfung der Zugriffs-Sitzung.
describe('the end of the operator session', () => {
  it('ends the access session and the open ticket on sign-out', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const cookie = await enter(h, account, restaurantA.tenantId);
    const openTicket = await issueTicket(h, account, restaurantB.tenantId);
    const signOut = await h.app.inject({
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
    expect(signOut.statusCode).toBe(204);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(401);
    expect((await redeem(h, openTicket)).statusCode).toBe(401);
  });

  it('ends the access session when the operator guard drops the operator session', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const cookie = await enter(h, account, restaurantA.tenantId);
    expect(
      await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        { ...h.clock.deps, totpKey: TOTP_KEY },
      ),
    ).toEqual({ ok: true });
    const dropped = await h.app.inject({
      method: 'GET',
      url: '/api/operator/session',
      remoteAddress: SOURCE,
      headers: { host: OPERATOR_HOST, cookie: operatorCookie },
    });
    expect(dropped.statusCode).toBe(401);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
  });

  // Gegenprobe: Ein Konto, das sich nur abmeldet, beendet nicht die Zugriffe anderer Konten.
  it('leaves the access session of another account alone', async () => {
    const h = harness();
    const leaving = await createAccount(h.clock);
    const staying = await createAccount(h.clock);
    const operatorCookie = await signIn(h, leaving);
    const cookie = await enter(h, staying, restaurantA.tenantId);
    const signOut = await h.app.inject({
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
    expect(signOut.statusCode).toBe(204);
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(200);
  });
});

// Regel 6 am Protokoll des Inhabers: Der Zugriff für A liest dasselbe wie der Inhaber von A und nichts von B.
describe('the owner log read by an operator access session for restaurant A', () => {
  interface LogBody {
    readonly entries: { readonly id: string }[];
  }

  // Bestellungen stehen nie im Protokoll des Inhabers; je Restaurant entsteht hier ein Eintrag aus einer Schließzeit.
  async function addClosure(h: Harness, restaurant: Restaurant, date: string): Promise<void> {
    const res = await write(h, '/api/closures', restaurant.owner.cookie, {
      kind: 'feiertag',
      date_from: date,
      date_to: date,
    });
    expect(res.statusCode).toBe(201);
  }

  it('lists only the entries of A', async () => {
    const h = harness();
    await addClosure(h, restaurantA, '2027-01-01');
    await addClosure(h, restaurantB, '2027-01-02');
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const res = await read(h, '/api/owner-log', cookie);
    expect(res.statusCode).toBe(200);
    const ids = res.json<LogBody>().entries.map((entry) => entry.id);
    expect(ids.length).toBeGreaterThan(0);

    const ownerOfA = await read(h, '/api/owner-log', restaurantA.owner.cookie);
    expect(ids).toEqual(ownerOfA.json<LogBody>().entries.map((entry) => entry.id));
    const ownerOfB = await read(h, '/api/owner-log', restaurantB.owner.cookie);
    const idsOfB = ownerOfB.json<LogBody>().entries.map((entry) => entry.id);
    expect(idsOfB.length).toBeGreaterThan(0);
    for (const id of idsOfB) expect(ids).not.toContain(id);
    expect(res.body).toContain('2027-01-01');
    for (const foreign of ['2027-01-02', restaurantB.tenantId]) {
      expect(res.body).not.toContain(foreign);
    }
  });

  it('opens an order of A and answers an order of B like a person session of A does', async () => {
    const h = harness();
    const cookie = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const own = await read(h, `/api/owner-log/orders/${restaurantA.orderId}`, cookie);
    expect(own.statusCode).toBe(200);
    const foreign = await read(h, `/api/owner-log/orders/${restaurantB.orderId}`, cookie);
    const asOwnerOfA = await read(
      h,
      `/api/owner-log/orders/${restaurantB.orderId}`,
      restaurantA.owner.cookie,
    );
    expect(asOwnerOfA.statusCode).toBe(404);
    expect({ status: foreign.statusCode, body: foreign.json<unknown>() }).toEqual({
      status: asOwnerOfA.statusCode,
      body: asOwnerOfA.json<unknown>(),
    });
  });
});

// Ein Zugriffs-Cookie, das nach dem Einlösen im Browser liegen bleibt, träfe bei der nächsten Anmeldung einer Person
// auf deren Cookie; beide zusammen weist der Sitzungs-Hook ab. Anmelden und Abmelden einer Person räumen es deshalb im
// Browser weg, auch wenn der Zugriff inzwischen abgeschaltet ist.
describe('a person signing in or out with an access cookie left in the browser', () => {
  const PIN = '2468';

  interface Person {
    readonly deviceToken: string;
    readonly userId: string;
  }

  async function seedPerson(tenantId: string): Promise<Person> {
    const deviceToken = freshToken();
    await seedDevice(migrator, tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const userId = await seedUser(migrator, tenantId, {
      role: 'annahme',
      pinHash: await hashPin(PIN, { randomBytes: (size) => randomBytes(size) }),
    });
    return { deviceToken, userId };
  }

  function personSignIn(
    app: FastifyInstance,
    person: Person,
    options: { readonly cookie?: string; readonly pin?: string } = {},
  ): Promise<LightMyRequestResponse> {
    return app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      },
      payload: {
        device_token: person.deviceToken,
        user_id: person.userId,
        pin: options.pin ?? PIN,
      },
    });
  }

  function personCookieOf(res: LightMyRequestResponse): string {
    const cookie = setCookies(res).find((c) => c.startsWith(`${COOKIE_NAME}=`));
    if (cookie === undefined) throw new Error(`no person cookie set (status ${res.statusCode})`);
    return cookie.split(';', 1)[0] ?? '';
  }

  const accessCookieIn = (res: LightMyRequestResponse): string | undefined =>
    setCookies(res).find((c) => c.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=`));

  // Gelöscht mit den Eigenschaften, mit denen es gesetzt wurde; sonst träfe der Browser das Cookie nicht.
  function expectAccessCookieCleared(res: LightMyRequestResponse): void {
    const cleared = accessCookieIn(res) ?? '';
    expect(cleared.startsWith(`${STAFF_ACCESS_COOKIE_NAME}=;`)).toBe(true);
    const attributes = cleared
      .split(';')
      .slice(1)
      .map((part) => part.trim().toLowerCase());
    expect(attributes).toEqual(
      expect.arrayContaining(['httponly', 'secure', 'samesite=strict', 'path=/']),
    );
    expect(attributes.some((part) => part.startsWith('domain'))).toBe(false);
    expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
  }

  it('clears the access cookie on a successful sign-in, and the person session then works alone', async () => {
    const h = harness();
    const access = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const person = await seedPerson(restaurantA.tenantId);
    const res = await personSignIn(h.app, person, { cookie: access });
    expect(res.statusCode).toBe(200);
    expectAccessCookieCleared(res);
    const personCookie = personCookieOf(res);
    // Die Regel selbst bleibt: Beide Cookies zusammen öffnen nichts.
    expect((await read(h, '/api/session', `${personCookie}; ${access}`)).statusCode).toBe(401);
    const alone = await read(h, '/api/session', personCookie);
    expect(alone.statusCode).toBe(200);
    expect(alone.json<{ user: { user_id: string } }>().user.user_id).toBe(person.userId);
  });

  it('sets nothing for the access cookie when none was sent or the sign-in fails', async () => {
    const h = harness();
    const access = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const person = await seedPerson(restaurantA.tenantId);
    const failed = await personSignIn(h.app, person, { cookie: access, pin: '1111' });
    expect(failed.statusCode).toBe(401);
    expect(accessCookieIn(failed)).toBeUndefined();
    const plain = await personSignIn(h.app, person);
    expect(plain.statusCode).toBe(200);
    expect(accessCookieIn(plain)).toBeUndefined();
  });

  it('clears a stale access cookie on sign-in while the access is switched off', async () => {
    const off = buildApp({
      deps: movableClock(START).deps,
      log: { level: 'warn', stream: { write: () => undefined } },
      operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
    });
    opened.push(off);
    const person = await seedPerson(restaurantA.tenantId);
    const stale = `${STAFF_ACCESS_COOKIE_NAME}=${randomBytes(32).toString('base64url')}`;
    const res = await personSignIn(off, person, { cookie: stale });
    expect(res.statusCode).toBe(200);
    expectAccessCookieCleared(res);
  });

  it('clears the access cookie on sign-out of the person', async () => {
    const h = harness();
    const access = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const person = await seedPerson(restaurantA.tenantId);
    const personCookie = personCookieOf(await personSignIn(h.app, person));
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, cookie: `${personCookie}; ${access}` },
    });
    expect(res.statusCode).toBe(204);
    expectAccessCookieCleared(res);
    expect(setCookies(res).some((c) => c.startsWith(`${COOKIE_NAME}=;`))).toBe(true);
    expect((await read(h, '/api/session', personCookie)).statusCode).toBe(401);
  });

  // Der Merker der Restaurant-App gehört zum Zugriffs-Cookie: Wo eine Person das eine wegräumt, räumt sie auch den
  // anderen weg, mit den Eigenschaften, mit denen er gesetzt wurde.
  const MARK_COOKIE = '__Host-flovu_staff_access_mark';

  function expectMarkCleared(res: LightMyRequestResponse): void {
    const cleared = setCookies(res).find((c) => c.startsWith(`${MARK_COOKIE}=`)) ?? '';
    expect(cleared.startsWith(`${MARK_COOKIE}=;`)).toBe(true);
    expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
    const attributes = cleared
      .split(';')
      .slice(1)
      .map((part) => part.trim().toLowerCase())
      .filter((part) => !part.startsWith('max-age') && !part.startsWith('expires'))
      .sort();
    expect(attributes).toEqual(['path=/', 'samesite=strict', 'secure']);
  }

  it('clears the access mark on sign-in and on sign-out of a person', async () => {
    const h = harness();
    const access = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const person = await seedPerson(restaurantA.tenantId);
    const signedIn = await personSignIn(h.app, person, { cookie: `${access}; ${MARK_COOKIE}=1` });
    expect(signedIn.statusCode).toBe(200);
    expectMarkCleared(signedIn);
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      remoteAddress: SOURCE,
      headers: {
        host: RESTAURANT_HOST,
        cookie: `${personCookieOf(signedIn)}; ${MARK_COOKIE}=1`,
      },
    });
    expect(res.statusCode).toBe(204);
    expectMarkCleared(res);
  });

  // Ein liegen gebliebener Merker neben einer Personen-Sitzung ließe die App sich für einen Zugriff des Betreibers
  // halten; die Frage „wer ist angemeldet“ räumt ihn weg. Beim Zugriff selbst gehört er dazu und bleibt.
  it('clears a mark left beside a person session when the session is read', async () => {
    const h = harness();
    const res = await read(h, '/api/session', `${restaurantA.owner.cookie}; ${MARK_COOKIE}=1`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ user: { user_id: restaurantA.owner.userId } });
    expectMarkCleared(res);
    expect(setCookies(res).map((c) => c.split('=', 1)[0])).toEqual([MARK_COOKIE]);
  });

  it('sets no cookie when a person session is read without a mark', async () => {
    const h = harness();
    const res = await read(h, '/api/session', restaurantA.owner.cookie);
    expect(res.statusCode).toBe(200);
    expect(setCookies(res)).toEqual([]);
  });

  it('keeps the mark when an operator access session is read', async () => {
    const h = harness();
    const access = await enter(h, await createAccount(h.clock), restaurantA.tenantId);
    const res = await read(h, '/api/session', `${access}; ${MARK_COOKIE}=1`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ access: 'operator', tenant_id: restaurantA.tenantId });
    expect(setCookies(res)).toEqual([]);
  });

  it('sets nothing for the access mark when none was sent', async () => {
    const h = harness();
    const person = await seedPerson(restaurantA.tenantId);
    const plain = await personSignIn(h.app, person);
    expect(plain.statusCode).toBe(200);
    expect(setCookies(plain).some((c) => c.startsWith(`${MARK_COOKIE}=`))).toBe(false);
  });
});

// Auch eine neue Anmeldung beendet eine Betreiber-Sitzung: die, die der Browser mitbringt. Der Zugriff ihres Kontos
// endet mit ihr wie beim Abmelden.
describe('a new operator sign-in over a session brought along', () => {
  function signInAgain(
    h: Harness,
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

  it('ends the access session and the open ticket of the account of the old session', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const cookie = await enter(h, account, restaurantA.tenantId);
    const openTicket = await issueTicket(h, account, restaurantB.tenantId);
    // Ein Code gilt nur einmal: die zweite Anmeldung braucht einen späteren Schritt.
    h.clock.advance(STEP_MS * 2);
    expect((await signInAgain(h, account, operatorCookie)).statusCode).toBe(204);
    expect(h.store.resolve(sessionValueOf(cookie), h.clock.deps.now())).toBeNull();
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(401);
    expect((await redeem(h, openTicket)).statusCode).toBe(401);
  });

  // Gegenprobe: Ohne mitgebrachte Sitzung endet keine, also auch kein Zugriff.
  it('leaves the access session alone when no old session comes along', async () => {
    const h = harness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    const cookie = await enter(h, account, restaurantA.tenantId);
    h.clock.advance(STEP_MS * 2);
    expect((await signInAgain(h, account)).statusCode).toBe(204);
    expect((await read(h, '/api/session', cookie)).statusCode).toBe(200);
  });
});

// Der Rückruf zum Ende der Betreiber-Sitzung gehört nicht zum Abmelden: Wirft er, ist die Betreiber-Sitzung trotzdem
// beendet, das Abmelden steht im Betreiber-Protokoll, und der Fehler steht im Log.
describe('a failing end of the access on operator sign-out', () => {
  it('still signs out with 204, writes the audit entry and logs the failure', async () => {
    const clock = movableClock(START);
    const logLines: string[] = [];
    const store: StaffAccessStore = {
      ...createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) }),
      endForAccount: () => {
        throw new Error('erfundener Fehler im Speicher');
      },
    };
    const app = buildApp({
      deps: clock.deps,
      log: { level: 'warn', stream: { write: (line: string) => void logLines.push(line) } },
      operator: {
        host: OPERATOR_HOST,
        port: 443,
        totpKey: TOTP_KEY,
        customerAccess: { restaurantOrigin: `https://${RESTAURANT_HOST}`, store },
      },
    });
    opened.push(app);
    const h: Harness = { app, clock, store };
    const account = await createAccount(clock);
    const operatorCookie = await signIn(h, account);
    const signOut = await app.inject({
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
    expect(signOut.statusCode).toBe(204);
    const audit = await withOperator((tx) =>
      tx.execute<{ n: string }>(
        sql`select count(*)::text as n from operator_audit_log
             where account_id = ${account.accountId} and action = 'operator.signed_out'`,
      ),
    );
    expect(audit.rows[0]?.n).toBe('1');
    const failures = logLines.filter((line) =>
      line.includes('"operator.session_end_callback_failed"'),
    );
    expect(failures).toHaveLength(1);
    expect(JSON.parse(failures[0] ?? '')).toMatchObject({ level: 50 });
    expect(logLines.join('\n')).not.toContain(account.accountId);
    const after = await app.inject({
      method: 'GET',
      url: '/api/operator/session',
      remoteAddress: SOURCE,
      headers: { host: OPERATOR_HOST, cookie: operatorCookie },
    });
    expect(after.statusCode).toBe(401);
  });
});
