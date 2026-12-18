import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { COOKIE_NAME, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import {
  accessCookieOf,
  accountState,
  auditOf,
  createAccount,
  harness,
  redeem,
  restaurantGet,
  RESTAURANT_HOST,
  RESTAURANT_ORIGIN,
  seedDirectoryRestaurant,
  setCookies,
  SOURCE,
  START,
  type Account,
  type Harness,
  type Restaurant,
} from './customer-access-support.js';

// „Zugriff beenden“ über die echte Einhängestelle gegen echtes PostgreSQL (ADR 0075 Punkt 2 und 4): Das Ende steht
// einmal im Betreiber-Protokoll, geschrieben vom Betreiber-Ordner als `fluvo_operator`. Eine Personen-Sitzung des
// Restaurants beendet keinen Zugriff, und sie selbst bleibt bestehen.
//
// Ein erfundenes Restaurant; erfundene Namen unter `.test`, Adressen aus den Dokumentationsbereichen.

const MARK_COOKIE = '__Host-flovu_staff_access_mark';

let migrator: DbClient;
let restaurant: Restaurant;
let person: SessionFixture;
let restaurantB: Restaurant;
let personB: SessionFixture;
const opened: Harness[] = [];

async function enter(
  h: Harness,
  target: Restaurant = restaurant,
): Promise<{ account: Account; cookie: string }> {
  const account = await createAccount(h.clock);
  const { mark } = await accountState(account.accountId);
  const ticket = h.store.issueTicket(
    { accountId: account.accountId, tenantId: target.tenantId, credentialsMark: mark },
    h.clock.deps.now(),
  );
  const res = await redeem(h, {
    ticket,
    redeem_url: `${RESTAURANT_ORIGIN}/api/staff-access/redeem`,
  });
  expect(res.statusCode).toBe(303);
  return { account, cookie: `${accessCookieOf(res)}; ${MARK_COOKIE}=1` };
}

// Nur die Einträge zum Zugriff; davor steht das Anlegen des Kontos.
async function accessAuditOf(accountId: string): Promise<string[]> {
  return (await auditOf(accountId)).filter((line) => line.startsWith('operator.customer_access_'));
}

function end(h: Harness, cookie: string): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/staff-access/end',
    remoteAddress: SOURCE,
    headers: {
      host: RESTAURANT_HOST,
      origin: RESTAURANT_ORIGIN,
      'sec-fetch-site': 'same-origin',
      cookie,
    },
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  restaurant = await seedDirectoryRestaurant(migrator, 'Test-Pizzeria Ende (erfunden)');
  person = await seedSignedInSession(migrator, {
    role: 'annahme',
    tenant: { id: restaurant.tenantId, name: restaurant.name, timezone: 'Europe/Berlin' },
    now: START,
  });
  restaurantB = await seedDirectoryRestaurant(migrator, 'Test-Imbiss Ende B (erfunden)');
  personB = await seedSignedInSession(migrator, {
    role: 'annahme',
    tenant: { id: restaurantB.tenantId, name: restaurantB.name, timezone: 'Europe/Berlin' },
    now: START,
  });
});

afterAll(async () => {
  for (const h of opened) await h.app.close();
  await closeQuietly(migrator);
});

describe('ending an operator access from the restaurant app', () => {
  it('writes the end once into operator_audit_log and closes the access', async () => {
    const h = harness();
    opened.push(h);
    const { account, cookie } = await enter(h);
    expect((await restaurantGet(h, '/api/session', cookie)).statusCode).toBe(200);

    const res = await end(h, cookie);
    expect(res.statusCode).toBe(204);
    expect(setCookies(res).some((c) => c.startsWith(`${MARK_COOKIE}=;`))).toBe(true);
    const ended = [
      `operator.customer_access_started ${restaurant.tenantId}`,
      `operator.customer_access_ended ${restaurant.tenantId}`,
    ];
    expect(await accessAuditOf(account.accountId)).toEqual(ended);

    expect((await restaurantGet(h, '/api/session', cookie)).statusCode).toBe(401);
    const again = await end(h, cookie);
    expect(again.statusCode).toBe(401);
    expect(await accessAuditOf(account.accountId)).toEqual(ended);
  });

  // Kommen beide Cookies, endet der Zugriff wie sonst; das Cookie der Person gehört nicht zum Zugriff und bleibt im
  // Browser wie am Server.
  it('ends the access when the person cookie comes along, and leaves the person session alone', async () => {
    const h = harness();
    opened.push(h);
    const { account, cookie } = await enter(h);
    const res = await end(h, `${cookie}; ${person.cookie}`);
    expect(res.statusCode).toBe(204);
    expect(await accessAuditOf(account.accountId)).toEqual([
      `operator.customer_access_started ${restaurant.tenantId}`,
      `operator.customer_access_ended ${restaurant.tenantId}`,
    ]);
    const names = setCookies(res).map((c) => c.split('=', 1)[0]);
    expect(names.sort()).toEqual([MARK_COOKIE, STAFF_ACCESS_COOKIE_NAME].sort());
    expect(setCookies(res).every((c) => /^[^=]+=;/.test(c))).toBe(true);
    expect(names).not.toContain(COOKIE_NAME);
    expect((await restaurantGet(h, '/api/session', cookie)).statusCode).toBe(401);
    expect((await restaurantGet(h, '/api/session', person.cookie)).statusCode).toBe(200);
  });

  it('refuses a person session of the restaurant with 403 and leaves it and the access alone', async () => {
    const h = harness();
    opened.push(h);
    const { account, cookie } = await enter(h);
    const res = await end(h, person.cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(setCookies(res)).toEqual([]);
    expect((await restaurantGet(h, '/api/session', person.cookie)).statusCode).toBe(200);
    expect((await restaurantGet(h, '/api/session', cookie)).statusCode).toBe(200);
    expect(await accessAuditOf(account.accountId)).toEqual([
      `operator.customer_access_started ${restaurant.tenantId}`,
    ]);
  });
});

// Zwei Konten im selben Speicher, je eines in einem anderen Restaurant: Das Ende des einen trifft nie den anderen.
describe('ending an operator access with two restaurants', () => {
  it('ends only the access of the caller and leaves the access to the other restaurant and its log alone', async () => {
    const h = harness();
    opened.push(h);
    const x = await enter(h, restaurant);
    const y = await enter(h, restaurantB);
    const startedB = [`operator.customer_access_started ${restaurantB.tenantId}`];
    expect(await accessAuditOf(y.account.accountId)).toEqual(startedB);

    expect((await end(h, x.cookie)).statusCode).toBe(204);
    expect((await restaurantGet(h, '/api/session', x.cookie)).statusCode).toBe(401);

    const stillB = await restaurantGet(h, '/api/session', y.cookie);
    expect(stillB.statusCode).toBe(200);
    expect(stillB.json()).toMatchObject({ access: 'operator', tenant_id: restaurantB.tenantId });
    expect(await accessAuditOf(y.account.accountId)).toEqual(startedB);
    expect(await accessAuditOf(x.account.accountId)).toEqual([
      `operator.customer_access_started ${restaurant.tenantId}`,
      `operator.customer_access_ended ${restaurant.tenantId}`,
    ]);
  });

  it('refuses a person session of the other restaurant with 403 and leaves the access to the first one alone', async () => {
    const h = harness();
    opened.push(h);
    const x = await enter(h, restaurant);
    const res = await end(h, personB.cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(setCookies(res)).toEqual([]);

    const stillA = await restaurantGet(h, '/api/session', x.cookie);
    expect(stillA.statusCode).toBe(200);
    expect(stillA.json()).toMatchObject({ access: 'operator', tenant_id: restaurant.tenantId });
    expect((await restaurantGet(h, '/api/session', personB.cookie)).statusCode).toBe(200);
    expect(await accessAuditOf(x.account.accountId)).toEqual([
      `operator.customer_access_started ${restaurant.tenantId}`,
    ]);
  });
});
