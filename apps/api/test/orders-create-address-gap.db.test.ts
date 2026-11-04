import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateOrderResultSchema,
  DayOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  countOrders,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `POST /api/orders` nimmt eine Lieferung ohne Straße oder Hausnummer an, die PLZ bleibt Pflicht (ADR
// 0040, Nachtrag 2026-11-04). Die Route hat immer eine angemeldete Person, darum greift die Akteur-Regel
// hier nie. Der Body bleibt frei von Akteur und Kanal. Weder Log noch 400-Antwort tragen Werte der Adresse
// (Regel 8), geprüft mit Werten ohne Hex-Zeichen, die nicht zufällig in einer ID oder Zeit stecken.

// Dienstag, 12:00 Berlin: im Öffnungsfenster.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const POSTAL = '99Z21';
const OTHER_POSTAL = '99Z22';
const STREET = 'Geheimgasse Lücke (erfunden)';
const HOUSE = '7Z';
const DISTRICT = 'Geheimviertel-Lücke (erfunden)';
const FLOOR = 'Dachgeschoss Links (erfunden)';
const NAME = 'Testkundin Lücke (erfunden)';
const PHONE = '+49 30 23125 278';
const PRICE = 1500;
const FEE = 300;
const FEE_OF_B = 900;

interface Fixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly zoneId: string;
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

// Zeitstempel und Antwortdauer können jede Ziffernfolge enthalten.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
    .join('\n');
}

describe('POST /api/orders — a delivery without street or house number', () => {
  let migrator: DbClient;
  // Nachlesen nur mit der Laufzeitrolle, damit RLS greift; gesät wird als Eigentümer.
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(fee: number = FEE): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: PRICE },
    );
    const zoneId = await seedDeliveryZone(migrator, session.tenantId, {
      name: 'Zone Lücke (erfunden)',
      deliveryFeeCents: fee,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, session.tenantId, zoneId, { postalCode: POSTAL });
    return { session, tenantId: session.tenantId, itemId, variantId, zoneId };
  }

  function body(f: Fixture, address: unknown = { postal_code: POSTAL }): Record<string, unknown> {
    return {
      order_type: 'delivery',
      idempotency_key: `api-gap-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      delivery_address: address,
    };
  }

  async function post(
    cookie: string,
    payload: Record<string, unknown>,
    lines?: string[],
  ): Promise<{ readonly statusCode: number; readonly text: string; readonly json: unknown }> {
    const app = buildApp({
      deps,
      ...(lines === undefined ? {} : { log: collectingLog(lines) }),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload,
      });
      return { statusCode: res.statusCode, text: res.body, json: res.json() };
    } finally {
      await app.close();
    }
  }

  async function createdId(f: Fixture, payload: Record<string, unknown>): Promise<string> {
    const res = await post(f.session.cookie, payload);
    expect(res.statusCode).toBe(201);
    const parsed = CreateOrderResultSchema.parse(res.json);
    if (!parsed.ok) throw new Error(`Bestellung nicht angelegt: ${parsed.error}`);
    return parsed.order_id;
  }

  async function get(
    cookie: string,
    url: string,
    lines?: string[],
  ): Promise<{ readonly statusCode: number; readonly text: string; readonly json: unknown }> {
    const app = buildApp({
      deps,
      ...(lines === undefined ? {} : { log: collectingLog(lines) }),
    });
    try {
      const res = await app.inject({ method: 'GET', url, headers: { cookie } });
      return { statusCode: res.statusCode, text: res.body, json: res.json() };
    } finally {
      await app.close();
    }
  }

  async function eventsOf(
    tenantId: string,
    orderId: string,
  ): Promise<ReadonlyArray<{ type: string; actor: string; payload: unknown }>> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ type: string; actor: string; payload: unknown }>(
        `select type, actor, payload from order_events where order_id = $1`,
        [orderId],
      );
      return res.rows;
    });
  }

  describe('the session person creates it', () => {
    it('answers 201 and it stands in the lists and the detail as pending', async () => {
      const f = await seedFixture();
      const id = await createdId(f, body(f));

      const open = await get(f.session.cookie, '/api/orders?view=open');
      expect(open.statusCode).toBe(200);
      const openPage = OpenOrdersResponseSchema.parse(open.json);
      expect(openPage.incomplete).toEqual([]);
      expect(openPage.orders.map((order) => order.id)).toEqual([id]);
      expect(openPage.orders[0]).toMatchObject({
        delivery_address: { street: null, house_number: null },
        delivery_address_pending: true,
      });

      const day = await get(f.session.cookie, '/api/orders?view=day');
      expect(day.statusCode).toBe(200);
      const dayPage = DayOrdersResponseSchema.parse(day.json);
      expect(dayPage.orders.map((order) => order.id)).toEqual([id]);
      expect(dayPage.orders[0]).toMatchObject({ delivery_address_pending: true });

      const detail = await get(f.session.cookie, `/api/orders/${id}`);
      expect(detail.statusCode).toBe(200);
      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        delivery_address_pending: true,
        total_cents: PRICE + FEE,
        customer: {
          address: { street: null, house_number: null, postal_code: POSTAL },
        },
      });
    });

    it.each([
      ['a street only', { postal_code: POSTAL, street: STREET }, STREET, null],
      ['a house number only', { postal_code: POSTAL, house_number: HOUSE }, null, HOUSE],
    ])('accepts %s, the detail shows what is there', async (_label, address, street, house) => {
      const f = await seedFixture();
      const id = await createdId(f, body(f, address));

      const detail = await get(f.session.cookie, `/api/orders/${id}`);

      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        delivery_address_pending: true,
        customer: { address: { street, house_number: house, postal_code: POSTAL } },
      });
    });

    it('the total is the same with and without the street', async () => {
      const f = await seedFixture();
      const gap = await createdId(f, body(f));
      const full = await createdId(
        f,
        body(f, { street: STREET, house_number: HOUSE, postal_code: POSTAL }),
      );

      const gapDetail = OrderDetailSchema.parse(
        (await get(f.session.cookie, `/api/orders/${gap}`)).json,
      );
      const fullDetail = OrderDetailSchema.parse(
        (await get(f.session.cookie, `/api/orders/${full}`)).json,
      );

      expect(gapDetail.total_cents).toBe(PRICE + FEE);
      expect(gapDetail.total_cents).toBe(fullDetail.total_cents);
      expect(gapDetail.delivery).toEqual(fullDetail.delivery);
    });

    it('stamps the person of the session as the actor', async () => {
      const f = await seedFixture();
      const id = await createdId(f, body(f));

      expect((await eventsOf(f.tenantId, id)).map((event) => [event.type, event.actor])).toEqual([
        ['order.created', f.session.actor],
      ]);
    });

    it('the same idempotency key twice gives one order with one event', async () => {
      const f = await seedFixture();
      const payload = body(f);

      const first = await post(f.session.cookie, payload);
      const second = await post(f.session.cookie, payload);

      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      expect(second.json).toEqual(first.json);
      expect(await countOrders(migrator, f.tenantId)).toBe(1);
      const parsed = CreateOrderResultSchema.parse(first.json);
      if (!parsed.ok) throw new Error('Bestellung nicht angelegt');
      expect(await eventsOf(f.tenantId, parsed.order_id)).toHaveLength(1);
    });

    it('a postal code outside the area answers 409, as with a complete address', async () => {
      const f = await seedFixture();

      const res = await post(f.session.cookie, body(f, { postal_code: OTHER_POSTAL }));

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'outside_delivery_area' });
      expect(await countOrders(migrator, f.tenantId)).toBe(0);
    });
  });

  describe('the body stays closed', () => {
    it.each([
      ['no address object', undefined, 'delivery_address'],
      ['null as the address object', null, 'delivery_address'],
      ['no postal code', { street: STREET, house_number: HOUSE }, 'delivery_address.postal_code'],
      ['a blank postal code', { postal_code: '   ' }, 'delivery_address.postal_code'],
      ['an empty street', { postal_code: POSTAL, street: '' }, 'delivery_address.street'],
      ['a blank street', { postal_code: POSTAL, street: '   ' }, 'delivery_address.street'],
      [
        'a blank house number',
        { postal_code: POSTAL, house_number: ' ' },
        'delivery_address.house_number',
      ],
      ['null in the street', { postal_code: POSTAL, street: null }, 'delivery_address.street'],
      [
        'a null byte in the street',
        { postal_code: POSTAL, street: 'Weg\u0000 1' },
        'delivery_address.street',
      ],
      [
        'a null byte in the house number',
        { postal_code: POSTAL, house_number: '7\u0000' },
        'delivery_address.house_number',
      ],
      [
        'a null byte in the postal code',
        { postal_code: `${POSTAL}\u0000` },
        'delivery_address.postal_code',
      ],
      [
        'a null byte in the district',
        { postal_code: POSTAL, city_district: 'Vier\u0000tel' },
        'delivery_address.city_district',
      ],
      [
        'a null byte in the floor',
        { postal_code: POSTAL, floor: 'OG\u0000' },
        'delivery_address.floor',
      ],
      [
        'a zero width space as the street',
        { postal_code: POSTAL, street: '\u200B' },
        'delivery_address.street',
      ],
    ])('%s answers 400 with the field only, nothing is written', async (_label, address, path) => {
      const f = await seedFixture();
      const payload = body(f, address);
      if (address === undefined) delete payload['delivery_address'];

      const res = await post(f.session.cookie, payload);

      expect(res.statusCode).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_input' });
      expect(JSON.stringify(res.json)).toContain(path);
      for (const forbidden of [POSTAL, STREET, HOUSE]) {
        expect(res.text).not.toContain(forbidden);
      }
      expect(await countOrders(migrator, f.tenantId)).toBe(0);
    });

    it.each([
      ['actor', { actor: 'voice' }],
      ['channel', { channel: 'voice' }],
    ])('%s in the body answers 400', async (_label, extra) => {
      const f = await seedFixture();

      const res = await post(f.session.cookie, { ...body(f), ...extra });

      expect(res.statusCode).toBe(400);
      expect(await countOrders(migrator, f.tenantId)).toBe(0);
    });
  });

  describe('POST /api/orders/:id/amend keeps the strict address', () => {
    async function amend(
      f: Fixture,
      orderId: string,
      address: unknown,
    ): Promise<{ readonly statusCode: number; readonly text: string }> {
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'POST',
          url: `/api/orders/${orderId}/amend`,
          headers: { cookie: f.session.cookie },
          payload: {
            idempotency_key: `api-gap-amend-${randomUUID()}`,
            order_type: 'delivery',
            delivery_address: address,
          },
        });
        return { statusCode: res.statusCode, text: res.body };
      } finally {
        await app.close();
      }
    }

    it.each([
      ['a gap', { postal_code: POSTAL }],
      ['a blank street', { street: '  ', house_number: HOUSE, postal_code: POSTAL }],
      [
        'a null byte in the street',
        { street: 'Weg\u0000', house_number: HOUSE, postal_code: POSTAL },
      ],
    ])('%s answers 400 and the order stays pending', async (_label, address) => {
      const f = await seedFixture();
      const id = await createdId(f, body(f));

      const res = await amend(f, id, address);

      expect(res.statusCode).toBe(400);
      expect(res.text).not.toContain(POSTAL);
      const detail = await get(f.session.cookie, `/api/orders/${id}`);
      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        delivery_address_pending: true,
      });
    });

    it('the complete address answers 200 and the order is no longer pending', async () => {
      const f = await seedFixture();
      const id = await createdId(f, body(f));

      const res = await amend(f, id, { street: STREET, house_number: HOUSE, postal_code: POSTAL });

      expect(res.statusCode).toBe(200);
      const detail = await get(f.session.cookie, `/api/orders/${id}`);
      expect(OrderDetailSchema.parse(detail.json)).toMatchObject({
        delivery_address_pending: false,
        customer: { address: { street: STREET, house_number: HOUSE, postal_code: POSTAL } },
      });
    });
  });

  // Die Vorschau ist nur durch die gemeinsame Feldprüfung betroffen (ADR 0040, Nachtrag 2026-11-04).
  describe('POST /api/orders/preview', () => {
    async function preview(
      f: Fixture,
      address: unknown,
    ): Promise<{ readonly statusCode: number; readonly text: string; readonly json: unknown }> {
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders/preview',
          headers: { cookie: f.session.cookie },
          payload: {
            order_type: 'delivery',
            items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
            delivery_address: address,
          },
        });
        return { statusCode: res.statusCode, text: res.body, json: res.json() };
      } finally {
        await app.close();
      }
    }

    it('a postal code of blanks answers 400, and nothing but that', async () => {
      const f = await seedFixture();

      const res = await preview(f, { postal_code: '   ' });

      expect(res.statusCode).toBe(400);
      expect(res.json).toEqual({
        error: 'invalid_input',
        issues: [{ path: 'delivery_address.postal_code', code: 'too_small' }],
      });
    });

    it('a null byte in the postal code answers 400 and names only the field', async () => {
      const f = await seedFixture();

      const res = await preview(f, { postal_code: `${POSTAL}\u0000` });

      expect(res.statusCode).toBe(400);
      expect(res.text).not.toContain(POSTAL);
      expect(res.json).toMatchObject({
        error: 'invalid_input',
        issues: [{ path: 'delivery_address.postal_code' }],
      });
    });

    it('a postal code with blanks around it answers like the postal code itself', async () => {
      const f = await seedFixture();

      const trimmed = await preview(f, { postal_code: POSTAL });
      const padded = await preview(f, { postal_code: `  ${POSTAL} ` });

      expect(trimmed.statusCode).toBe(200);
      expect(padded.statusCode).toBe(200);
      expect(padded.json).toEqual(trimmed.json);
    });
  });

  describe('two tenants', () => {
    it('A never sees the gap of B; each pays its own fee', async () => {
      const a = await seedFixture();
      const b = await seedFixture(FEE_OF_B);
      const aOrder = await createdId(a, body(a));
      const bOrder = await createdId(b, body(b));

      const list = await get(a.session.cookie, '/api/orders?view=open');
      expect(OpenOrdersResponseSchema.parse(list.json).orders.map((order) => order.id)).toEqual([
        aOrder,
      ]);
      expect(list.text).not.toContain(bOrder);

      const foreign = await get(a.session.cookie, `/api/orders/${bOrder}`);
      const unknown = await get(a.session.cookie, `/api/orders/${randomUUID()}`);
      expect(foreign.statusCode).toBe(404);
      expect(foreign.text).toBe(unknown.text);

      const own = await get(b.session.cookie, `/api/orders/${bOrder}`);
      expect(OrderDetailSchema.parse(own.json).total_cents).toBe(PRICE + FEE_OF_B);
      const ownOfA = await get(a.session.cookie, `/api/orders/${aOrder}`);
      expect(OrderDetailSchema.parse(ownOfA.json).total_cents).toBe(PRICE + FEE);
    });

    it('a menu item of the other tenant answers 404, nothing is written for either', async () => {
      const a = await seedFixture();
      const b = await seedFixture();

      const res = await post(a.session.cookie, body(b));

      expect(res.statusCode).toBe(404);
      expect(res.json).toEqual({ error: 'not_found' });
      expect(await countOrders(migrator, a.tenantId)).toBe(0);
      expect(await countOrders(migrator, b.tenantId)).toBe(0);
    });
  });

  describe('the log', () => {
    const FORBIDDEN = [POSTAL, OTHER_POSTAL, STREET, HOUSE, DISTRICT, FLOOR, NAME, PHONE];

    function expectClean(log: string, extra: readonly string[] = []): void {
      for (const forbidden of [...FORBIDDEN, 'delivery_address', ...extra]) {
        expect(log, `Logzeile enthält Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    }

    it('a postal code outside the area logs route pattern and status, no address, no name', async () => {
      const f = await seedFixture();
      const lines: string[] = [];

      const res = await post(
        f.session.cookie,
        {
          ...body(f, {
            postal_code: OTHER_POSTAL,
            street: STREET,
            house_number: HOUSE,
            city_district: DISTRICT,
            floor: FLOOR,
          }),
          contact_name: NAME,
          contact_phone: PHONE,
        },
        lines,
      );

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'outside_delivery_area' });
      const log = withoutTime(lines);
      expect(log).toContain('/api/orders');
      expect(log).toContain('"statusCode":409');
      expectClean(log, [f.session.sessionToken, f.session.userId]);
    });

    it.each([
      ['a complete address', { street: STREET, house_number: HOUSE }],
      ['only a street', { street: STREET }],
      ['only a house number', { house_number: HOUSE }],
    ])(
      'a created order with %s logs method, route pattern and status, no address, no ID',
      async (_label, parts) => {
        const f = await seedFixture();
        const lines: string[] = [];

        const res = await post(
          f.session.cookie,
          {
            ...body(f, {
              postal_code: POSTAL,
              ...parts,
              city_district: DISTRICT,
              floor: FLOOR,
            }),
            contact_name: NAME,
            contact_phone: PHONE,
          },
          lines,
        );

        expect(res.statusCode).toBe(201);
        const parsed = CreateOrderResultSchema.parse(res.json);
        if (!parsed.ok) throw new Error('Bestellung nicht angelegt');
        const log = withoutTime(lines);
        expect(log).toContain('/api/orders');
        expect(log).toContain('"statusCode":201');
        expectClean(log, [parsed.order_id, f.session.sessionToken, f.session.userId]);
      },
    );

    it('reading it back in the lists and the detail logs none of it', async () => {
      const f = await seedFixture();
      const id = await createdId(f, {
        ...body(f, {
          postal_code: POSTAL,
          street: STREET,
          city_district: DISTRICT,
          floor: FLOOR,
        }),
        contact_name: NAME,
        contact_phone: PHONE,
      });
      const lines: string[] = [];

      for (const url of ['/api/orders?view=open', '/api/orders?view=day', `/api/orders/${id}`]) {
        expect((await get(f.session.cookie, url, lines)).statusCode).toBe(200);
      }

      const log = withoutTime(lines);
      expect(log).toContain('/api/orders/:id');
      expectClean(log, [id, f.session.sessionToken]);
    });

    it.each([
      [
        'a blank street',
        {
          postal_code: POSTAL,
          street: '   ',
          house_number: HOUSE,
          city_district: DISTRICT,
          floor: FLOOR,
        },
      ],
      [
        'a real street and no postal code',
        { street: STREET, house_number: HOUSE, city_district: DISTRICT, floor: FLOOR },
      ],
    ])(
      'a rejected body with %s logs none of it, its answer names only fields',
      async (_label, address) => {
        const f = await seedFixture();
        const lines: string[] = [];

        const res = await post(
          f.session.cookie,
          {
            ...body(f, address),
            contact_name: NAME,
            contact_phone: PHONE,
          },
          lines,
        );

        expect(res.statusCode).toBe(400);
        for (const forbidden of FORBIDDEN) {
          expect(res.text, `400-Antwort enthält Verbotenes: ${forbidden}`).not.toContain(forbidden);
        }
        const log = withoutTime(lines);
        expect(log).toContain('"statusCode":400');
        expectClean(log, [f.session.sessionToken]);
      },
    );
  });
});
