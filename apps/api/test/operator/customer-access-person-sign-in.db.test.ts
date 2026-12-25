import { randomBytes } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPin } from '@fluvo/core';
import { sql, withOperator } from '@fluvo/db/operator';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  seedTenant,
  seedUser,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  closeOpenedApps,
  createAccount,
  dbHarness,
  enter,
  readSession,
  RESTAURANT_HOST,
  SOURCE,
  type Account,
  type DbHarness,
} from './customer-access-ending-support.js';

// Meldet sich im Browser des Betreibers eine Person an (oder ab), endet sein Zugriff auch am Server und nicht erst mit
// seiner Frist (ADR 0075 Punkt 2, Nachtrag 2026-12-25): sofort, einmal und als „verlassen“ in beiden Protokollen. Sonst
// stünde dort eine Viertelstunde später „abgelaufen“, und bis dahin gälte ein Zugriff, dessen Cookie niemand mehr sieht.
// Eine gescheiterte Anmeldung beendet nichts.
//
// Gegen echtes PostgreSQL mit echten Schreibern; zwei erfundene Restaurants A und B.

const PIN = '2468';

let migrator: DbClient;
let reader: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  reader = await connectApp();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Anmeldung A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Anmeldung B (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(reader);
  await closeQuietly(migrator);
});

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
  h: DbHarness,
  person: Person,
  options: { readonly cookie?: string; readonly pin?: string } = {},
): Promise<LightMyRequestResponse> {
  return h.app.inject({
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

function personSignOut(h: DbHarness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/auth/logout',
    remoteAddress: SOURCE,
    headers: { host: RESTAURANT_HOST, cookie },
  });
}

function personCookieOf(res: LightMyRequestResponse): string {
  const header = res.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  const cookie = cookies.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (cookie === undefined) throw new Error(`no person cookie set (status ${res.statusCode})`);
  return cookie.split(';', 1)[0] ?? '';
}

// Beginn und Ende im Betreiber-Protokoll, das Ende mit Grund, je Zeile das Restaurant.
async function auditOf(account: Account): Promise<string[]> {
  const result = await withOperator((tx) =>
    tx.execute<{ line: string }>(
      sql`select concat_ws(' ', action, customer_tenant_id::text, end_reason) as line
            from operator_audit_log
           where account_id = ${account.accountId}
             and action in ('operator.customer_access_started', 'operator.customer_access_ended')
           order by seq`,
    ),
  );
  return result.rows.map((row) => row.line);
}

async function restaurantLogOf(tenantId: string, account: Account): Promise<string[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ type: string }>(
      `select type from order_events where actor = $1 order by occurred_at, seq`,
      [`operator:${account.accountId}`],
    );
    return res.rows.map((row) => row.type);
  });
}

describe('a person signing in where the operator is inside a restaurant', () => {
  it('ends the access at the server at once, recorded as left in both logs', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    const res = await personSignIn(h, await seedPerson(tenantA), { cookie: access.cookie });
    expect(res.statusCode).toBe(200);

    expect(h.store.openSessions(h.clock.deps.now())).toEqual([]);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    const recorded = [
      `operator.customer_access_started ${tenantA}`,
      `operator.customer_access_ended ${tenantA} left`,
    ];
    expect(await auditOf(account)).toEqual(recorded);
    expect(await restaurantLogOf(tenantA, account)).toEqual(['operator.entered', 'operator.left']);

    // Danach endet nichts ein zweites Mal, auch nicht durch den Takt nach der Frist.
    h.clock.advance(STAFF_ACCESS_IDLE_MS + 1000);
    await h.ticks.fire();
    expect(await auditOf(account)).toEqual(recorded);
  });

  it('records the end in the restaurant of the access, not in that of the person', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    const res = await personSignIn(h, await seedPerson(tenantB), { cookie: access.cookie });
    expect(res.statusCode).toBe(200);
    expect(await auditOf(account)).toEqual([
      `operator.customer_access_started ${tenantA}`,
      `operator.customer_access_ended ${tenantA} left`,
    ]);
    expect(await restaurantLogOf(tenantA, account)).toEqual(['operator.entered', 'operator.left']);
    expect(await restaurantLogOf(tenantB, account)).toEqual([]);
  });

  it('leaves the access alone when the sign-in fails', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    const res = await personSignIn(h, await seedPerson(tenantA), {
      cookie: access.cookie,
      pin: '1111',
    });
    expect(res.statusCode).toBe(401);
    expect((await readSession(h, access.cookie)).statusCode).toBe(200);
    expect(await auditOf(account)).toEqual([`operator.customer_access_started ${tenantA}`]);
  });

  it('leaves the access of another browser alone', async () => {
    const h = dbHarness();
    const here = await createAccount(h.clock);
    const elsewhere = await createAccount(h.clock);
    const access = await enter(h, here, tenantA);
    const other = await enter(h, elsewhere, tenantA);
    expect(
      (await personSignIn(h, await seedPerson(tenantA), { cookie: access.cookie })).statusCode,
    ).toBe(200);
    expect((await readSession(h, other.cookie)).statusCode).toBe(200);
    expect(await auditOf(elsewhere)).toEqual([`operator.customer_access_started ${tenantA}`]);
  });

  it('keeps an access that had already run out recorded as expired', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    h.clock.advance(STAFF_ACCESS_IDLE_MS + 1000);
    expect(
      (await personSignIn(h, await seedPerson(tenantA), { cookie: access.cookie })).statusCode,
    ).toBe(200);
    expect(await auditOf(account)).toEqual([
      `operator.customer_access_started ${tenantA}`,
      `operator.customer_access_ended ${tenantA} expired`,
    ]);
  });

  // Beim Hineingehen verschwindet das Cookie der Person aus dem Browser: Ihr noch offenes Fenster schickt beim Abmelden
  // nur das des Zugriffs. Beide zugleich kommen vor, wenn die Anmeldung und das Hineingehen sich überholen.
  it.each([
    ['only the cookie of the access left in the browser', false, 401],
    ['both cookies in the browser', true, 204],
  ])('ends the access as well when the person signs out with %s', async (_, both, status) => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const person = personCookieOf(await personSignIn(h, await seedPerson(tenantA)));
    const access = await enter(h, account, tenantA);
    const res = await personSignOut(h, both ? `${person}; ${access.cookie}` : access.cookie);
    expect(res.statusCode).toBe(status);
    expect(String(res.headers['set-cookie'])).toContain(`${STAFF_ACCESS_COOKIE_NAME}=;`);
    expect(h.store.openSessions(h.clock.deps.now())).toEqual([]);
    expect(await auditOf(account)).toEqual([
      `operator.customer_access_started ${tenantA}`,
      `operator.customer_access_ended ${tenantA} left`,
    ]);
  });
});
