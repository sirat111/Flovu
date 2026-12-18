import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { buildApp } from '../../src/app.js';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import { movableClock } from '../helpers/clock.js';
import {
  accessCookieOf,
  accountState,
  createAccount,
  harness,
  redeem,
  restaurantGet,
  RESTAURANT_HOST,
  RESTAURANT_ORIGIN,
  SOURCE,
  START,
  type Harness,
} from './customer-access-support.js';

// Was der Betreiber im Betrieb eines Restaurants vom Inhaber-Bereich lesen darf und was nicht (ADR 0075 Punkt 3): die
// Personenliste (Namen, wer eine PIN hat), die Geräteliste, die Tageszahlen und die Seite Tagesabschluss. Ändern bleibt
// gesperrt: Personen anlegen, PINs setzen, deaktivieren, Geräte registrieren und sperren, den Tag abschließen. Gegen
// echtes PostgreSQL über den normalen Restaurant-Weg (`withTenant`, Rolle `fluvo_app`, RLS).
//
// Zwei erfundene Restaurants A und B mit je einer Person mit PIN, einem Tablet und einer Bestellung; erfundene Namen
// unter `.test`, Adressen aus den Dokumentationsbereichen.

const BUSINESS_DAY = '2026-12-09';

interface Restaurant {
  readonly tenantId: string;
  readonly owner: SessionFixture;
  readonly counter: SessionFixture;
  readonly personId: string;
  readonly personName: string;
  readonly pinHash: string;
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly orderId: string;
}

let migrator: DbClient;
let restaurantA: Restaurant;
let restaurantB: Restaurant;
const opened: Harness[] = [];

async function seedRestaurant(label: 'A' | 'B'): Promise<Restaurant> {
  const name = `Test-Pizzeria Lesen ${label} (erfunden)`;
  const tenant = await seedTenant(migrator, { name, timezone: 'Europe/Berlin' });
  await seedAlwaysOpen(migrator, tenant.id);
  const owner = await seedSignedInSession(migrator, { role: 'owner', tenant, now: START });
  const counter = await seedSignedInSession(migrator, { role: 'annahme', tenant, now: START });
  const personName = `Person ${label} Lesen (erfunden)`;
  const pinHash = `scrypt$erfunden-pin-${label.toLowerCase()}-${randomUUID()}`;
  const personId = await seedUser(migrator, tenant.id, {
    role: 'annahme',
    pinHash,
    displayName: personName,
  });
  const deviceToken = freshToken();
  const deviceId = await seedDevice(migrator, tenant.id, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(deviceToken),
    label: `Tablet ${label} (erfunden)`,
  });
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
        idempotency_key: `or-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
    });
    if (order.statusCode !== 201) throw new Error(`test setup: order ${order.statusCode}`);
    return {
      tenantId: tenant.id,
      owner,
      counter,
      personId,
      personName,
      pinHash,
      deviceId,
      deviceToken,
      orderId: order.json<{ order_id: string }>().order_id,
    };
  } finally {
    await setup.close();
  }
}

function openHarness(): Harness {
  const h = harness();
  opened.push(h);
  return h;
}

// Ein Zugriff auf das Restaurant über den echten Einlöse-Weg, mit echtem Konto und echter Kontoprüfung.
async function enter(h: Harness, tenantId: string): Promise<string> {
  const account = await createAccount(h.clock);
  const { mark } = await accountState(account.accountId);
  const ticket = h.store.issueTicket(
    { accountId: account.accountId, tenantId, credentialsMark: mark },
    h.clock.deps.now(),
  );
  const res = await redeem(h, {
    ticket,
    redeem_url: `${RESTAURANT_ORIGIN}/api/staff-access/redeem`,
  });
  expect(res.statusCode).toBe(303);
  return accessCookieOf(res);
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

interface StaffSnapshot {
  readonly users: unknown[];
  readonly devices: unknown[];
  readonly events: number;
  readonly closings: number;
}

// Alles, was ein ändernder Weg der Inhaber-Verwaltung oder des Tagesabschlusses hinterließe.
async function snapshotOf(tenantId: string): Promise<StaffSnapshot> {
  return runAsTenant(migrator, tenantId, async () => {
    const users = await migrator.query(
      'select id, display_name, pin_hash, active from users order by id',
    );
    const devices = await migrator.query(
      'select id, kind, label, token_hash, revoked_at from devices order by id',
    );
    const events = await migrator.query<{ n: string }>(
      'select count(*)::text as n from order_events',
    );
    const closings = await migrator.query<{ n: string }>(
      'select count(*)::text as n from business_day_closings',
    );
    return {
      users: users.rows,
      devices: devices.rows,
      events: Number(events.rows[0]?.n),
      closings: Number(closings.rows[0]?.n),
    };
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  restaurantA = await seedRestaurant('A');
  restaurantB = await seedRestaurant('B');
});

afterAll(async () => {
  for (const h of opened) await h.app.close();
  await closeQuietly(migrator);
});

describe('the people list read by an operator access session for restaurant A', () => {
  it('lists the people of A only, with whether a PIN is set but never the PIN hash', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const res = await restaurantGet(h, '/api/users', cookie);
    expect(res.statusCode).toBe(200);
    const people = res.json<{ people: { id: string; display_name: string; has_pin: boolean }[] }>()
      .people;
    const ids = people.map((person) => person.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        restaurantA.owner.userId,
        restaurantA.counter.userId,
        restaurantA.personId,
      ]),
    );
    expect(ids).toHaveLength(3);
    expect(people.find((person) => person.id === restaurantA.personId)).toMatchObject({
      display_name: restaurantA.personName,
      has_pin: true,
    });
    for (const foreign of [
      restaurantB.personId,
      restaurantB.personName,
      restaurantB.owner.userId,
      restaurantA.pinHash,
      restaurantB.pinHash,
      'pin_hash',
    ]) {
      expect(res.body).not.toContain(foreign);
    }
  });
});

describe('the device list read by an operator access session for restaurant A', () => {
  it('lists the devices of A only, none of them as the current one, without any token', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const res = await restaurantGet(h, '/api/devices', cookie);
    expect(res.statusCode).toBe(200);
    const devices = res.json<{ devices: { id: string; current: boolean }[] }>().devices;
    expect(devices.map((device) => device.id).sort()).toEqual(
      [restaurantA.owner.deviceId, restaurantA.counter.deviceId, restaurantA.deviceId].sort(),
    );
    expect(devices.every((device) => !device.current)).toBe(true);
    for (const foreign of [
      restaurantB.deviceId,
      restaurantB.owner.deviceId,
      restaurantA.deviceToken,
      sha256Hex(restaurantA.deviceToken),
      'token',
    ]) {
      expect(res.body).not.toContain(foreign);
    }
  });
});

describe('the staff lists for a person session of restaurant A', () => {
  it('still mark the device of the owner as the current one', async () => {
    const h = openHarness();
    const res = await restaurantGet(h, '/api/devices', restaurantA.owner.cookie);
    expect(res.statusCode).toBe(200);
    const current = res
      .json<{ devices: { id: string; current: boolean }[] }>()
      .devices.filter((device) => device.current)
      .map((device) => device.id);
    expect(current).toEqual([restaurantA.owner.deviceId]);
    const people = await restaurantGet(h, '/api/users', restaurantA.owner.cookie);
    expect(people.statusCode).toBe(200);
    expect(people.body).not.toContain(restaurantB.personName);
  });

  it('stay closed to a person who is not the owner', async () => {
    const h = openHarness();
    for (const url of ['/api/users', '/api/devices']) {
      const res = await restaurantGet(h, url, restaurantA.counter.cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden' });
    }
  });
});

describe('writes to the staff administration by an operator access session', () => {
  it('are refused with 403 and change neither people nor devices of A', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const before = await snapshotOf(restaurantA.tenantId);
    const writes: readonly (readonly [string, unknown])[] = [
      ['/api/users', { displayName: 'Neue Person (erfunden)', idempotency_key: randomUUID() }],
      [`/api/users/${restaurantA.personId}/pin`, { pin: '1357' }],
      [`/api/users/${restaurantA.personId}/deactivate`, {}],
      [`/api/devices/${restaurantA.deviceId}/revoke`, {}],
      [
        '/api/devices',
        { idempotency_key: randomUUID(), kind: 'annahme_tablet', label: 'Tablet (erfunden)' },
      ],
    ];
    for (const [url, payload] of writes) {
      const res = await write(h, url, cookie, payload);
      expect({ url, status: res.statusCode, body: res.json<unknown>() }).toEqual({
        url,
        status: 403,
        body: { error: 'forbidden' },
      });
    }
    expect(await snapshotOf(restaurantA.tenantId)).toEqual(before);
  });
});

describe('the business day read by an operator access session for restaurant A', () => {
  it('reads the day figures of A exactly like the owner of A', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const asOperator = await restaurantGet(h, '/api/business-days/today', cookie);
    const asOwner = await restaurantGet(h, '/api/business-days/today', restaurantA.owner.cookie);
    expect(asOperator.statusCode).toBe(200);
    expect(asOperator.json()).toEqual(asOwner.json());
  });

  it('reads the closing page of A only', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const res = await restaurantGet(h, '/api/business-days/closing', cookie);
    expect(res.statusCode).toBe(200);
    const closing = res.json<{ business_date: string; open_orders: { id: string }[] }>();
    expect(closing.business_date).toBe(BUSINESS_DAY);
    const ids = closing.open_orders.map((order) => order.id);
    expect(ids).toContain(restaurantA.orderId);
    expect(ids).not.toContain(restaurantB.orderId);
    const asOwner = await restaurantGet(h, '/api/business-days/closing', restaurantA.owner.cookie);
    expect(res.json()).toEqual(asOwner.json());
  });

  it('refuses to close the business day and writes no closing', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const before = await snapshotOf(restaurantA.tenantId);
    const res = await write(h, '/api/business-days/close', cookie, {
      business_date: BUSINESS_DAY,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(await snapshotOf(restaurantA.tenantId)).toEqual(before);
  });
});

// Gegenprobe zu den Lesewegen oben: Der Zugriff auf B sieht nur B.
describe('the staff lists read by an operator access session for restaurant B', () => {
  it('list the people and devices of B only', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantB.tenantId);
    const people = await restaurantGet(h, '/api/users', cookie);
    expect(people.statusCode).toBe(200);
    const personIds = people
      .json<{ people: { id: string }[] }>()
      .people.map((person) => person.id)
      .sort();
    expect(personIds).toEqual(
      [restaurantB.owner.userId, restaurantB.counter.userId, restaurantB.personId].sort(),
    );
    const devices = await restaurantGet(h, '/api/devices', cookie);
    expect(devices.statusCode).toBe(200);
    const deviceIds = devices
      .json<{ devices: { id: string }[] }>()
      .devices.map((device) => device.id)
      .sort();
    expect(deviceIds).toEqual(
      [restaurantB.owner.deviceId, restaurantB.counter.deviceId, restaurantB.deviceId].sort(),
    );
    for (const foreign of [
      restaurantA.personId,
      restaurantA.personName,
      restaurantA.owner.userId,
      restaurantA.deviceId,
      restaurantA.owner.deviceId,
    ]) {
      expect(people.body + devices.body).not.toContain(foreign);
    }
  });
});

// Ändernde Wege mit IDs aus B weist schon der Riegel vor jeder Transaktion ab; belegt ist hier nur dieser Riegel, nicht
// RLS beim Schreiben. Dass RLS fremde Personen und Geräte beim Schreiben verbirgt (404), zeigen die Zwei-Tenant-Tests
// der Inhaber-Routen: `test/users-pin.db.test.ts`, `test/users-deactivate.db.test.ts`, `test/devices-revoke.db.test.ts`.
describe('writes by an operator access session for restaurant A naming IDs of restaurant B', () => {
  it('are refused with 403 before any transaction and leave A and B unchanged', async () => {
    const h = openHarness();
    const cookie = await enter(h, restaurantA.tenantId);
    const beforeB = await snapshotOf(restaurantB.tenantId);
    const beforeA = await snapshotOf(restaurantA.tenantId);
    const writes: readonly (readonly [string, unknown])[] = [
      [`/api/users/${restaurantB.personId}/pin`, { pin: '2468' }],
      [`/api/users/${restaurantB.personId}/deactivate`, {}],
      [`/api/users/${restaurantB.owner.userId}/deactivate`, {}],
      [`/api/devices/${restaurantB.deviceId}/revoke`, {}],
      [`/api/devices/${restaurantB.owner.deviceId}/revoke`, {}],
    ];
    for (const [url, payload] of writes) {
      const res = await write(h, url, cookie, payload);
      expect({ url, status: res.statusCode, body: res.json<unknown>() }).toEqual({
        url,
        status: 403,
        body: { error: 'forbidden' },
      });
    }
    expect(await snapshotOf(restaurantB.tenantId)).toEqual(beforeB);
    expect(await snapshotOf(restaurantA.tenantId)).toEqual(beforeA);
  });
});
