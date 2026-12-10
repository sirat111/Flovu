import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateOrderResultSchema,
  DayOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { sql, withTenant } from '@fluvo/db';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { serializeError } from '../src/log-sanitize.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `POST /api/orders/:id/delivery-address` → completeDeliveryAddress (ADR 0022, Nachtrag 2026-11-04). Die
// ID steht im Pfad, die Adresse nur im Body, Rolle und Akteur kommen aus der Sitzung. Der Body ist strict
// und kennt weder PLZ noch Ort noch Tenant. Fremd, unbekannt und ungueltige ID antworten gleich. Weder
// Log noch Antwort tragen einen Wert der Adresse (Regel 8), geprueft mit Werten ohne Hex-Zeichen, die
// nicht zufaellig in einer ID oder Zeit stecken.

// Dienstag, 12:00 Berlin: im Oeffnungsfenster.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const OWN_HOST = 'tablet.erfunden';
const OWN_ORIGIN = `https://${OWN_HOST}`;
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';

const POSTAL = '99Q61';
const OTHER_POSTAL = '99Q62';
const DISTRICT = 'Nachtragsviertel Route (erfunden)';
const STREET = 'Nachtragsgasse Route (erfunden)';
const HOUSE = '77Q';
const FLOOR = 'Drittes OG Route (erfunden)';
const OTHER_STREET = 'Zweitgeraet-Weg Route (erfunden)';
const OTHER_HOUSE = '88Q';
const NAME = 'Testkundin Route (erfunden)';
const PHONE = '+49 30 23125 478';
const PRICE = 1500;
const FEE = 300;
const RAISED_FEE = 950;
const SET_TOTAL = 1234;
const ADDRESS_PARTS = [
  POSTAL,
  OTHER_POSTAL,
  DISTRICT,
  STREET,
  HOUSE,
  FLOOR,
  OTHER_STREET,
  OTHER_HOUSE,
  NAME,
  PHONE,
];

interface Fixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly zoneId: string;
}

interface Answer {
  readonly statusCode: number;
  readonly text: string;
  readonly json: unknown;
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

// Zeitstempel und Antwortdauer koennen jede Ziffernfolge enthalten.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

describe('POST /api/orders/:id/delivery-address', () => {
  let migrator: DbClient;
  // Nachlesen nur mit der Laufzeitrolle, damit RLS greift; gesaet wird als Eigentuemer.
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(role: 'owner' | 'annahme' = 'annahme'): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role, now: NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: PRICE },
    );
    const zoneId = await seedDeliveryZone(migrator, session.tenantId, {
      name: 'Zone Route (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZonePostalCode(migrator, session.tenantId, zoneId, POSTAL);
    return { session, tenantId: session.tenantId, itemId, variantId, zoneId };
  }

  async function request(
    method: 'GET' | 'POST',
    url: string,
    opts: {
      readonly payload?: Record<string, unknown>;
      readonly headers?: Record<string, string>;
      readonly lines?: string[];
    } = {},
  ): Promise<Answer> {
    const app = buildApp({
      deps,
      ...(opts.lines === undefined ? {} : { log: collectingLog(opts.lines) }),
    });
    try {
      const res = await app.inject({
        method,
        url,
        ...(opts.headers === undefined ? {} : { headers: opts.headers }),
        ...(opts.payload === undefined ? {} : { payload: opts.payload }),
      });
      let json: unknown = null;
      try {
        json = res.json();
      } catch {
        // Eine Antwort ohne JSON bleibt `null`; der Test prueft dann den Status.
        json = null;
      }
      return { statusCode: res.statusCode, text: res.body, json };
    } finally {
      await app.close();
    }
  }

  async function createOrder(f: Fixture, extra: Record<string, unknown> = {}): Promise<string> {
    const res = await request('POST', '/api/orders', {
      headers: { cookie: f.session.cookie },
      payload: {
        order_type: 'delivery',
        idempotency_key: `route-gap-${randomUUID()}`,
        items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        delivery_address: { postal_code: POSTAL, city_district: DISTRICT },
        contact_name: NAME,
        contact_phone: PHONE,
        ...extra,
      },
    });
    expect(res.statusCode).toBe(201);
    const parsed = CreateOrderResultSchema.parse(res.json);
    if (!parsed.ok) throw new Error(`Bestellung nicht angelegt: ${parsed.error}`);
    return parsed.order_id;
  }

  function body(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      idempotency_key: `route-complete-${randomUUID()}`,
      street: STREET,
      house_number: HOUSE,
      ...extra,
    };
  }

  function complete(
    f: Fixture,
    orderId: string,
    payload: Record<string, unknown> = body(),
    lines?: string[],
  ): Promise<Answer> {
    return request('POST', `/api/orders/${orderId}/delivery-address`, {
      headers: { cookie: f.session.cookie },
      payload,
      ...(lines === undefined ? {} : { lines }),
    });
  }

  function get(f: Fixture, url: string): Promise<Answer> {
    return request('GET', url, { headers: { cookie: f.session.cookie } });
  }

  async function stateOf(tenantId: string, orderId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const details = await reader.query<{
        street: string | null;
        house: string | null;
        floor: string | null;
        postal: string | null;
        district: string | null;
      }>(
        `select delivery_street as street, delivery_house_number as house, delivery_floor as floor,
                delivery_postal_code as postal, delivery_city_district as district
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string; actor: string; payload: unknown }>(
        `select type, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return { address: details.rows[0], events: events.rows };
    });
  }

  describe('completing', () => {
    it.each(['annahme', 'owner'] as const)(
      'the role %s completes it: 200 without the address, the actor comes from the session',
      async (role) => {
        const f = await seedFixture(role);
        const id = await createOrder(f);

        const res = await complete(f, id, body({ floor: FLOOR }));

        expect(res.statusCode).toBe(200);
        expect(res.json).toEqual({ ok: true, changed: true });
        const state = await stateOf(f.tenantId, id);
        expect(state.address).toEqual({
          street: STREET,
          house: HOUSE,
          floor: FLOOR,
          postal: POSTAL,
          district: DISTRICT,
        });
        expect(state.events[1]).toEqual({
          type: 'order.delivery_address_completed',
          actor: f.session.actor,
          payload: {},
        });
      },
    );

    it('afterwards it is no longer pending in the lists and the detail, and the address stands there', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const pendingBefore = await get(f, `/api/orders/${id}`);
      expect(OrderDetailSchema.parse(pendingBefore.json).delivery_address_pending).toBe(true);

      await complete(f, id);

      const open = OpenOrdersResponseSchema.parse((await get(f, '/api/orders?view=open')).json);
      expect(open.orders.map((order) => order.id)).toEqual([id]);
      expect(open.orders[0]).toMatchObject({
        delivery_address_pending: false,
        delivery_address: { street: STREET, house_number: HOUSE },
      });
      const day = DayOrdersResponseSchema.parse((await get(f, '/api/orders?view=day')).json);
      expect(day.orders[0]).toMatchObject({
        delivery_address_pending: false,
        delivery_address: { street: STREET, house_number: HOUSE },
      });
      const detail = OrderDetailSchema.parse((await get(f, `/api/orders/${id}`)).json);
      expect(detail).toMatchObject({
        delivery_address_pending: false,
        customer: { address: { street: STREET, house_number: HOUSE, postal_code: POSTAL } },
      });
    });

    it('a partial gap gets both columns', async () => {
      const f = await seedFixture();
      const id = await createOrder(f, {
        delivery_address: { postal_code: POSTAL, street: OTHER_STREET },
      });

      expect((await complete(f, id)).statusCode).toBe(200);

      expect((await stateOf(f.tenantId, id)).address).toMatchObject({
        street: STREET,
        house: HOUSE,
      });
    });

    it('the history route shows the step without a value', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      await complete(f, id);

      const res = await get(f, `/api/orders/${id}/history`);

      expect(res.statusCode).toBe(200);
      const history = OrderHistoryResponseSchema.parse(res.json);
      expect(history.omitted).toBe(0);
      expect(history.entries.map((entry) => entry.type)).toEqual([
        'order.created',
        'order.delivery_address_completed',
      ]);
      for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
    });
  });

  describe('no amount moves', () => {
    it('after a price change of the zone and with a set total the detail answers the same', async () => {
      const f = await seedFixture();
      const plain = await createOrder(f);
      const withSetTotal = await createOrder(f, { manual_total_cents: SET_TOTAL });
      const plainBefore = OrderDetailSchema.parse((await get(f, `/api/orders/${plain}`)).json);
      const setBefore = OrderDetailSchema.parse((await get(f, `/api/orders/${withSetTotal}`)).json);
      await runAsTenant(migrator, f.tenantId, async () => {
        await migrator.query(`update delivery_zones set delivery_fee_cents = $2 where id = $1`, [
          f.zoneId,
          RAISED_FEE,
        ]);
      });

      expect((await complete(f, plain)).statusCode).toBe(200);
      expect((await complete(f, withSetTotal)).statusCode).toBe(200);

      const plainAfter = OrderDetailSchema.parse((await get(f, `/api/orders/${plain}`)).json);
      const setAfter = OrderDetailSchema.parse((await get(f, `/api/orders/${withSetTotal}`)).json);
      expect(plainAfter.total_cents).toBe(PRICE + FEE);
      expect(setAfter.total_cents).toBe(SET_TOTAL);
      for (const [before, after] of [
        [plainBefore, plainAfter],
        [setBefore, setAfter],
      ] as const) {
        expect(after.total_cents).toBe(before.total_cents);
        expect(after.delivery).toEqual(before.delivery);
        expect(after.manual_total).toEqual(before.manual_total);
        expect(after.current_revision).toBe(before.current_revision);
        expect(after.positions).toEqual(before.positions);
      }
    });

    it('amend afterwards keeps the address and raises the revision', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      await complete(f, id);

      const res = await request('POST', `/api/orders/${id}/amend`, {
        headers: { cookie: f.session.cookie },
        payload: {
          idempotency_key: `route-amend-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 2 }],
        },
      });

      expect(res.statusCode).toBe(200);
      const detail = OrderDetailSchema.parse((await get(f, `/api/orders/${id}`)).json);
      expect(detail).toMatchObject({
        current_revision: 2,
        total_cents: 2 * PRICE + FEE,
        delivery_address_pending: false,
        customer: { address: { street: STREET, house_number: HOUSE } },
      });
    });
  });

  describe('repeating it', () => {
    it('a double tap: 200 changed:false, one event', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const payload = body();

      const first = await complete(f, id, payload);
      const second = await complete(f, id, payload);

      expect(first.json).toEqual({ ok: true, changed: true });
      expect(second.statusCode).toBe(200);
      expect(second.json).toEqual({ ok: true, changed: false });
      expect((await stateOf(f.tenantId, id)).events).toHaveLength(2);
    });

    it('the same key with another house number: 409 replay_mismatch without an address', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const payload = body();
      await complete(f, id, payload);

      const res = await complete(f, id, { ...payload, house_number: OTHER_HOUSE });

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'replay_mismatch' });
      for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
      expect((await stateOf(f.tenantId, id)).address?.house).toBe(HOUSE);
    });

    it('a repeat naming the order id in capitals: 200 changed:false', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const payload = body();
      await complete(f, id, payload);

      const res = await complete(f, id.toUpperCase(), payload);

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual({ ok: true, changed: false });
    });

    it('a second device with another key: 409 not_pending, the first stays', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      await complete(f, id);

      const res = await complete(f, id, body({ street: OTHER_STREET, house_number: OTHER_HOUSE }));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_pending' });
      expect((await stateOf(f.tenantId, id)).address).toMatchObject({
        street: STREET,
        house: HOUSE,
      });
    });
  });

  describe('rejections', () => {
    it('a delivered order: 409 not_open, and delivering with the gap works', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const delivered = await request('POST', `/api/orders/${id}/advance`, {
        headers: { cookie: f.session.cookie },
        payload: { to: 'delivered' },
      });
      expect(delivered.statusCode).toBe(200);

      const res = await complete(f, id);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_open' });
      expect((await stateOf(f.tenantId, id)).address?.street).toBeNull();
    });

    it.each(['pickup', 'takeaway'] as const)('a %s: 409 not_pending', async (orderType) => {
      const f = await seedFixture();
      const id = await createOrder(f, {
        order_type: orderType,
        delivery_address: undefined,
      });

      const res = await complete(f, id);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_pending' });
    });

    it('a complete address: 409 not_pending', async () => {
      const f = await seedFixture();
      const id = await createOrder(f, {
        delivery_address: { street: OTHER_STREET, house_number: OTHER_HOUSE, postal_code: POSTAL },
      });

      const res = await complete(f, id);

      expect(res.statusCode).toBe(409);
      expect((await stateOf(f.tenantId, id)).address?.street).toBe(OTHER_STREET);
    });

    it.each([
      ['without a postal code', `update order_customer_details set delivery_postal_code = null`],
      ['without a customer row', `delete from order_customer_details`],
    ])('a broken receipt %s: 409 not_pending, nothing repaired', async (_label, statement) => {
      const f = await seedFixture();
      const id = await createOrder(f);
      await runAsTenant(migrator, f.tenantId, async () => {
        await migrator.query(`${statement} where order_id = $1`, [id]);
      });
      const before = await stateOf(f.tenantId, id);

      const res = await complete(f, id);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_pending' });
      expect(await stateOf(f.tenantId, id)).toEqual(before);
    });

    it('401 without a session', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);

      const res = await request('POST', `/api/orders/${id}/delivery-address`, { payload: body() });

      expect(res.statusCode).toBe(401);
      expect((await stateOf(f.tenantId, id)).address?.street).toBeNull();
    });

    it('ADR 0037: a foreign origin is 403 even with a session; the same origin passes', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);

      const foreign = await request('POST', `/api/orders/${id}/delivery-address`, {
        headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN, cookie: f.session.cookie },
        payload: body(),
      });
      expect(foreign.statusCode).toBe(403);
      expect((await stateOf(f.tenantId, id)).address?.street).toBeNull();

      const own = await request('POST', `/api/orders/${id}/delivery-address`, {
        headers: { host: OWN_HOST, origin: OWN_ORIGIN, cookie: f.session.cookie },
        payload: body(),
      });
      expect(own.statusCode).toBe(200);
    });
  });

  describe('the body stays closed', () => {
    it.each<readonly [string, Record<string, unknown>, string]>([
      ['a blank street', { street: '   ' }, 'street'],
      ['a zero width space as the street', { street: '\u200B' }, 'street'],
      ['a null byte in the floor', { floor: 'OG\u0000' }, 'floor'],
      ['an empty floor', { floor: '' }, 'floor'],
      ['a missing key', { idempotency_key: undefined }, 'idempotency_key'],
    ])('%s answers 400 with the field only, nothing is written', async (_label, extra, path) => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const before = await stateOf(f.tenantId, id);

      const res = await complete(f, id, body(extra));

      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({
        error: 'invalid_input',
        issues: [expect.objectContaining({ path })],
      });
      for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
      expect(await stateOf(f.tenantId, id)).toEqual(before);
    });

    it.each<readonly [string, Record<string, unknown>]>([
      ['a postal code', { postal_code: OTHER_POSTAL }],
      ['a district', { city_district: DISTRICT }],
      ['a tenant', { tenant_id: randomUUID() }],
      ['a role', { role: 'owner' }],
      ['an actor', { actor: `user:${randomUUID()}` }],
      ['an order id', { order_id: randomUUID() }],
      ['an amount', { total_cents: 1 }],
      ['an unknown field', { surprise: 1 }],
    ])('%s in the body answers 400, nothing is written', async (_label, extra) => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const before = await stateOf(f.tenantId, id);

      const res = await complete(f, id, body(extra));

      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_input' });
      for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
      expect(await stateOf(f.tenantId, id)).toEqual(before);

      // Positivkontrolle: Ohne das Fremdfeld geht derselbe Aufruf durch.
      expect((await complete(f, id)).statusCode).toBe(200);
    });

    it('no body at all answers 400 from the route', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);

      const res = await request('POST', `/api/orders/${id}/delivery-address`, {
        headers: { cookie: f.session.cookie },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_input' });
      expect((await stateOf(f.tenantId, id)).events).toHaveLength(1);
    });
  });

  describe('two tenants', () => {
    it('404 is identical for a foreign, an unknown and a malformed id; nothing happens at the other tenant', async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderB = await createOrder(b);

      const answers = [];
      for (const id of [orderB, randomUUID(), 'not-a-uuid']) {
        answers.push(await complete(a, id));
      }

      for (const answer of answers) expect(answer.statusCode).toBe(404);
      expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
      expect(answers[0]?.text).not.toContain(orderB);
      const stateB = await stateOf(b.tenantId, orderB);
      expect(stateB.address?.street).toBeNull();
      expect(stateB.events.map((event) => event.type)).toEqual(['order.created']);

      // Positivkontrolle: B nimmt denselben Nachtrag an.
      expect((await complete(b, orderB)).statusCode).toBe(200);
    });

    it('404 is identical for a foreign order in every state', async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const gap = await createOrder(b);
      const delivered = await createOrder(b);
      const ended = await request('POST', `/api/orders/${delivered}/advance`, {
        headers: { cookie: b.session.cookie },
        payload: { to: 'delivered' },
      });
      expect(ended.statusCode).toBe(200);
      const pickup = await createOrder(b, { order_type: 'pickup', delivery_address: undefined });
      const whole = await createOrder(b, {
        delivery_address: { street: OTHER_STREET, house_number: OTHER_HOUSE, postal_code: POSTAL },
      });

      const answers = [];
      for (const id of [gap, delivered, pickup, whole]) answers.push(await complete(a, id));

      for (const answer of answers) expect(answer.statusCode).toBe(404);
      expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
    });

    it("B with a key of its own on A's order: 404, not an error", async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderA = await createOrder(a);
      const orderB = await createOrder(b);
      const payload = body();
      expect((await complete(b, orderB, payload)).statusCode).toBe(200);

      const res = await complete(b, orderA, payload);

      expect(res.statusCode).toBe(404);
      expect((await stateOf(a.tenantId, orderA)).address?.street).toBeNull();
    });

    it('in both directions: each one only reaches its own order', async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderA = await createOrder(a);
      const orderB = await createOrder(b);

      expect((await complete(b, orderA)).statusCode).toBe(404);
      expect((await complete(a, orderA)).statusCode).toBe(200);
      expect((await complete(a, orderB)).statusCode).toBe(404);

      expect((await stateOf(a.tenantId, orderA)).address?.street).toBe(STREET);
      expect((await stateOf(b.tenantId, orderB)).address?.street).toBeNull();
    });
  });

  describe('the log', () => {
    function expectClean(log: string, extra: readonly string[]): void {
      expect(log.length).toBeGreaterThan(0);
      for (const forbidden of [...ADDRESS_PARTS, 'delivery_address"', ...extra]) {
        expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    }

    it('completing and repeating it logs method, route pattern and status, no address, no id', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const lines: string[] = [];
      const payload = body({ floor: FLOOR });

      expect((await complete(f, id, payload, lines)).statusCode).toBe(200);
      expect((await complete(f, id, payload, lines)).statusCode).toBe(200);
      const second = await complete(
        f,
        id,
        body({ street: OTHER_STREET, house_number: OTHER_HOUSE }),
        lines,
      );
      expect(second.statusCode).toBe(409);

      const log = withoutTime(lines);
      expect(log).toContain('/api/orders/:id/delivery-address');
      expect(log).toContain('"statusCode":200');
      expect(log).toContain('"statusCode":409');
      expectClean(log, [id, f.session.sessionToken, f.session.userId]);
    });

    it.each<readonly [string, Record<string, unknown>]>([
      ['a blank floor next to real values', { floor: '   ', street: STREET }],
      ['a blank street next to real values', { street: '   ', floor: FLOOR }],
      ['a postal code', { postal_code: POSTAL, city_district: DISTRICT }],
    ])('a rejected body with %s logs none of it', async (_label, extra) => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const lines: string[] = [];

      const res = await complete(f, id, body(extra), lines);

      expect(res.statusCode).toBe(400);
      const log = withoutTime(lines);
      expect(log).toContain('"statusCode":400');
      expectClean(log, [id, f.session.sessionToken]);
    });

    // Ein fremd vergebener Schluessel ist eine erwartbare Ablehnung, kein Serverfehler: 409 mit festem Code,
    // ohne Adresse in Antwort und Log, und nichts wird geschrieben.
    it('a key reused on another order answers 409 idempotency_key_reused without the address', async () => {
      const f = await seedFixture();
      const one = await createOrder(f);
      const two = await createOrder(f);
      const key = `route-cross-${randomUUID()}`;
      await complete(f, one, body({ idempotency_key: key }));
      const lines: string[] = [];

      const res = await complete(f, two, body({ idempotency_key: key, floor: FLOOR }), lines);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'idempotency_key_reused' });
      for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
      const log = withoutTime(lines);
      expect(log).toContain('"statusCode":409');
      expectClean(log, [f.session.sessionToken]);
      expect((await stateOf(f.tenantId, two)).address?.street).toBeNull();
    });

    // Ein echter Serverfehler muss auffindbar sein: Tenant und Bestellung stehen im Log, die Adresse nicht.
    // Ausgeloest von einem Trigger nur fuer diese eine Bestellung, dessen Meldung die Strasse traegt.
    it('a database error while writing logs the ids and no address', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const fn = `fail_address_${id.replace(/-/g, '')}`;
      await migrator.query(`
        create function ${fn}() returns trigger language plpgsql as $$
        begin raise exception 'abgelehnt: %', new.delivery_street; end $$`);
      await migrator.query(`
        create trigger ${fn} before update on order_customer_details for each row
        when (new.order_id = '${id}'::uuid) execute function ${fn}()`);
      try {
        const lines: string[] = [];

        const res = await complete(f, id, body({ floor: FLOOR }), lines);

        expect(res.statusCode).toBe(500);
        for (const forbidden of ADDRESS_PARTS) expect(res.text).not.toContain(forbidden);
        const log = withoutTime(lines);
        expect(log).toContain('"event":"complete_delivery_address_failed"');
        expect(log).toContain(`"tenant_id":"${f.tenantId}"`);
        expect(log).toContain(`"order_id":"${id}"`);
        expectClean(log, [f.session.sessionToken]);
      } finally {
        await migrator.query(`drop trigger if exists ${fn} on order_customer_details`);
        await migrator.query(`drop function if exists ${fn}()`);
      }
    });

    // Der echte Leckweg: Der Fehler der Datenbank-Bibliothek traegt die Werte in Meldung, Parametern und
    // Ursache. Der Serializer ist die einzige Stelle, die sie zurueckhaelt.
    it('a real database error carrying the address serializes without it', async () => {
      const f = await seedFixture();
      const thrown: unknown = await withTenant(f.tenantId, (tx) =>
        tx.execute(sql`select ${STREET}::integer`),
      ).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(Error);
      expect(JSON.stringify(thrown, ['params'])).toContain(STREET);

      const serialized = JSON.stringify(serializeError(thrown));
      expect(serialized).not.toContain(STREET);
      expect(serialized).not.toContain('params');
      expect(serialized).toContain('[redacted]');
    });

    it('a foreign and a malformed id log none of it either', async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderB = await createOrder(b);
      const lines: string[] = [];

      const foreign = await complete(a, orderB, body({ floor: FLOOR }), lines);
      const malformed = await complete(a, 'not-a-uuid', body({ floor: FLOOR }), lines);

      expect(foreign.statusCode).toBe(404);
      expect(malformed.statusCode).toBe(404);
      expectClean(withoutTime(lines), [orderB, 'not-a-uuid', a.session.sessionToken]);
    });

    it('an ended order logs none of it', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      await request('POST', `/api/orders/${id}/advance`, {
        headers: { cookie: f.session.cookie },
        payload: { to: 'delivered' },
      });
      const lines: string[] = [];

      const res = await complete(f, id, body({ floor: FLOOR }), lines);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'not_open' });
      expectClean(withoutTime(lines), [id, f.session.sessionToken]);
    });
  });
});
