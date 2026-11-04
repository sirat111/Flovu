import {
  advanceOrder,
  createOrder,
  previewOrder,
  readDayOrders,
  readOrderDetail,
  readTodayOrders,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  type CreateOrderInput,
  type CreateOrderResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// `createOrder` legt eine Lieferung auch ohne Straße oder Hausnummer an, wenn eine Person handelt (ADR
// 0040, Nachtrag 2026-11-04). Zone, Gebühr und Summe hängen nur an PLZ und Ortsteil. Gelesen und
// geschrieben wird als `fluvo_app` über `withTenant`, damit RLS greift. Gesät wird als Eigentümer.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const BEFORE_OPEN = fixedDeps(new Date('2026-10-06T06:00:00.000Z'));
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000078';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000078';

// Keine Hex-Zeichen: Die Suche im ganzen Ereignis kann nicht zufällig in einer UUID treffen.
const POSTAL = '99Z01';
const POSTAL_WITH_DISTRICT = '99Z02';
const POSTAL_OF_B_ONLY = '99Z03';
const POSTAL_NOWHERE = '99Z99';
const STREET = 'Lückenweg (erfunden)';
const HOUSE = '7Z';
const DISTRICT = 'Süd-Viertel (erfunden)';
const FLOOR = 'Zweites OG (erfunden)';
const NAME = 'Testkundin Lücke (erfunden)';
const PHONE = '+49 30 23125 178';
const PRICE = 800;
const QUANTITY = 2;
const SUBTOTAL = PRICE * QUANTITY;
const FEE = 250;
const DISTRICT_FEE = 400;
const FEE_OF_B = 700;
const MIN_ORDER = 1500;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly zoneId: string;
}

type DeliveryInput = Extract<CreateOrderInput, { order_type: 'delivery' }>;
type Address = DeliveryInput['delivery_address'];

const GAPS: ReadonlyArray<{
  readonly title: string;
  readonly address: Address;
  readonly street: string | null;
  readonly house: string | null;
}> = [
  {
    title: 'neither street nor house number',
    address: { postal_code: POSTAL },
    street: null,
    house: null,
  },
  {
    title: 'a street only',
    address: { postal_code: POSTAL, street: STREET },
    street: STREET,
    house: null,
  },
  {
    title: 'a house number only',
    address: { postal_code: POSTAL, house_number: HOUSE },
    street: null,
    house: HOUSE,
  },
];

const NON_PERSONS = [
  ['voice on the voice channel', 'voice', 'voice'],
  ['voice on the manual channel', 'voice', 'manual'],
  ['system', 'system', 'manual'],
  ['a device', DEVICE, 'manual'],
] as const;

describe('createOrder — a delivery without street or house number', () => {
  let migrator: DbClient;
  let a: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedFixture('A', FEE);
    const districtZone = await seedDeliveryZone(migrator, a.tenantId, {
      name: 'Zone Süd-Viertel (erfunden)',
      deliveryFeeCents: DISTRICT_FEE,
      minOrderCents: MIN_ORDER,
    });
    await seedDeliveryZoneArea(migrator, a.tenantId, districtZone, {
      postalCode: POSTAL_WITH_DISTRICT,
      district: DISTRICT,
    });
    const wholePostalZone = await seedDeliveryZone(migrator, a.tenantId, {
      name: 'Zone ganze PLZ (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: MIN_ORDER,
    });
    await seedDeliveryZoneArea(migrator, a.tenantId, wholePostalZone, {
      postalCode: POSTAL_WITH_DISTRICT,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string, fee: number): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Lücke ${label} (erfunden)` });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: `Zone ${label} (erfunden)`,
      deliveryFeeCents: fee,
      minOrderCents: MIN_ORDER,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
    return { tenantId: tenant.id, itemId, variantId, zoneId };
  }

  function input(
    f: Fixture,
    address: Address,
    overrides: Partial<Pick<DeliveryInput, 'actor' | 'channel' | 'idempotency_key'>> & {
      readonly quantity?: number;
    } = {},
  ): DeliveryInput {
    const { quantity = QUANTITY, ...rest } = overrides;
    return {
      order_type: 'delivery',
      channel: 'manual',
      actor: ANNAHME,
      idempotency_key: `gap-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity }],
      delivery_address: address,
      ...rest,
    };
  }

  function create(f: Fixture, order: CreateOrderInput, at = deps): Promise<CreateOrderResult> {
    return withTenant(f.tenantId, (tx) => createOrder(tx, order, at));
  }

  async function createdId(f: Fixture, order: CreateOrderInput): Promise<string> {
    const result = await create(f, order);
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  type OrderColumns = {
    readonly delivery_zone_id: string | null;
    readonly delivery_fee_cents: number | null;
    readonly subtotal_cents: number;
    readonly total_cents: number;
  };

  async function orderColumns(
    tenantId: string,
    orderId: string,
  ): Promise<OrderColumns | undefined> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<OrderColumns>(
        sql`select delivery_zone_id, delivery_fee_cents, subtotal_cents, total_cents
              from orders where id = ${orderId}`,
      );
      return res.rows[0];
    });
  }

  type RevisionColumns = {
    readonly delivery_zone_id: string | null;
    readonly delivery_fee_cents: number | null;
    readonly subtotal_cents: number;
    readonly total_cents: number;
  };

  async function revisionColumns(
    tenantId: string,
    orderId: string,
  ): Promise<readonly RevisionColumns[]> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<RevisionColumns>(
        sql`select delivery_zone_id, delivery_fee_cents, subtotal_cents, total_cents
              from order_revisions where order_id = ${orderId}`,
      );
      return res.rows;
    });
  }

  type AddressColumns = {
    readonly delivery_street: string | null;
    readonly delivery_house_number: string | null;
    readonly delivery_postal_code: string | null;
    readonly delivery_city_district: string | null;
    readonly delivery_floor: string | null;
  };

  async function addressColumns(
    tenantId: string,
    orderId: string,
  ): Promise<readonly AddressColumns[]> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<AddressColumns>(
        sql`select delivery_street, delivery_house_number, delivery_postal_code,
                   delivery_city_district, delivery_floor
              from order_customer_details where order_id = ${orderId}`,
      );
      return res.rows;
    });
  }

  type EventRow = {
    readonly type: string;
    readonly actor: string;
    readonly payload: Record<string, unknown>;
  };

  async function eventsOf(tenantId: string, orderId: string): Promise<readonly EventRow[]> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<EventRow>(
        sql`select type, actor, payload from order_events where order_id = ${orderId}`,
      );
      return res.rows;
    });
  }

  interface WrittenCounts {
    readonly orders: number;
    readonly events: number;
    readonly details: number;
    readonly revisions: number;
    readonly items: number;
    readonly counter: number;
  }

  async function writtenCounts(tenantId: string): Promise<WrittenCounts> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<Record<keyof WrittenCounts, string>>(sql`
        select (select count(*) from orders)::text as orders,
               (select count(*) from order_events)::text as events,
               (select count(*) from order_customer_details)::text as details,
               (select count(*) from order_revisions)::text as revisions,
               (select count(*) from order_items)::text as items,
               coalesce((select next_order_number from order_counters), 0)::text as counter
      `);
      const row = res.rows[0];
      if (row === undefined) throw new Error('Zählung ohne Zeile');
      return {
        orders: Number(row.orders),
        events: Number(row.events),
        details: Number(row.details),
        revisions: Number(row.revisions),
        items: Number(row.items),
        counter: Number(row.counter),
      };
    });
  }

  describe('it is created', () => {
    it.each(GAPS)(
      'with $title, the missing fields are NULL',
      async ({ address, street, house }) => {
        const result = await create(a, input(a, address));

        expect(result).toMatchObject({ ok: true, status: 'received' });
        if (!result.ok) return;
        expect(await addressColumns(a.tenantId, result.order_id)).toEqual([
          {
            delivery_street: street,
            delivery_house_number: house,
            delivery_postal_code: POSTAL,
            delivery_city_district: null,
            delivery_floor: null,
          },
        ]);
      },
    );

    it('with an explicitly undefined field the column is NULL as well', async () => {
      const id = await createdId(
        a,
        input(a, { postal_code: POSTAL, street: undefined, house_number: undefined }),
      );

      expect(await addressColumns(a.tenantId, id)).toMatchObject([
        { delivery_street: null, delivery_house_number: null, delivery_postal_code: POSTAL },
      ]);
    });

    it('keeps district and floor next to the gap and stores everything trimmed', async () => {
      const id = await createdId(
        a,
        input(a, {
          postal_code: `  ${POSTAL} `,
          house_number: ` ${HOUSE}\t`,
          city_district: ` ${DISTRICT} `,
          floor: ` ${FLOOR} `,
        }),
      );

      expect(await addressColumns(a.tenantId, id)).toEqual([
        {
          delivery_street: null,
          delivery_house_number: HOUSE,
          delivery_postal_code: POSTAL,
          delivery_city_district: DISTRICT,
          delivery_floor: FLOOR,
        },
      ]);
    });

    it('as a person on the voice channel too — the actor decides, never the channel', async () => {
      const result = await create(a, input(a, { postal_code: POSTAL }, { channel: 'voice' }));
      expect(result.ok).toBe(true);
    });
  });

  describe('zone, fee and total', () => {
    it('come from the postal code', async () => {
      const id = await createdId(a, input(a, { postal_code: POSTAL }));

      expect(await orderColumns(a.tenantId, id)).toEqual({
        delivery_zone_id: a.zoneId,
        delivery_fee_cents: FEE,
        subtotal_cents: SUBTOTAL,
        total_cents: SUBTOTAL + FEE,
      });
    });

    it('the district still picks the more specific zone', async () => {
      const id = await createdId(
        a,
        input(a, { postal_code: POSTAL_WITH_DISTRICT, city_district: DISTRICT }),
      );

      expect(await orderColumns(a.tenantId, id)).toMatchObject({
        delivery_fee_cents: DISTRICT_FEE,
        total_cents: SUBTOTAL + DISTRICT_FEE,
      });
    });

    it.each(GAPS)('are identical with and without the gap: $title', async ({ address }) => {
      const withGap = await createdId(a, input(a, address));
      const complete = await createdId(
        a,
        input(a, { street: STREET, house_number: HOUSE, postal_code: POSTAL }),
      );

      const gapRow = await orderColumns(a.tenantId, withGap);
      expect(gapRow).toBeDefined();
      expect(gapRow).toEqual(await orderColumns(a.tenantId, complete));
      expect(await revisionColumns(a.tenantId, withGap)).toEqual(
        await revisionColumns(a.tenantId, complete),
      );
      expect(await revisionColumns(a.tenantId, withGap)).toHaveLength(1);

      const [gapEvent] = await eventsOf(a.tenantId, withGap);
      const [completeEvent] = await eventsOf(a.tenantId, complete);
      expect({ ...gapEvent?.payload, order_number: null }).toEqual({
        ...completeEvent?.payload,
        order_number: null,
      });
    });

    it('a postal code outside every zone is rejected and nothing is written', async () => {
      const before = await writtenCounts(a.tenantId);

      expect(await create(a, input(a, { postal_code: POSTAL_NOWHERE }))).toEqual({
        ok: false,
        error: 'outside_delivery_area',
      });

      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });

    it('the minimum order still applies, and a person may still waive it', async () => {
      const below = input(a, { postal_code: POSTAL }, { quantity: 1 });
      expect(await create(a, below)).toEqual({ ok: false, error: 'below_minimum_order' });

      const waived = await create(a, { ...below, waive_minimum_order: true });
      expect(waived.ok).toBe(true);
    });

    it('closed stays closed', async () => {
      expect(await create(a, input(a, { postal_code: POSTAL }), BEFORE_OPEN)).toEqual({
        ok: false,
        error: 'closed',
      });
    });
  });

  describe('the event', () => {
    it('is exactly one order.created without any part of the address', async () => {
      const id = await createdId(a, {
        ...input(a, {
          postal_code: POSTAL_WITH_DISTRICT,
          house_number: HOUSE,
          city_district: DISTRICT,
          floor: FLOOR,
        }),
        contact_name: NAME,
        contact_phone: PHONE,
      });

      const events = await eventsOf(a.tenantId, id);

      expect(events.map((event) => [event.type, event.actor])).toEqual([
        ['order.created', ANNAHME],
      ]);
      const json = JSON.stringify(events);
      for (const forbidden of [POSTAL_WITH_DISTRICT, HOUSE, DISTRICT, FLOOR, NAME, PHONE]) {
        expect(json, `Ereignis enthält Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    });

    it('names neither the gap nor an address field', async () => {
      const id = await createdId(a, input(a, { postal_code: POSTAL }));

      const [event] = await eventsOf(a.tenantId, id);

      expect(event).toBeDefined();
      expect(JSON.stringify(event?.payload)).not.toMatch(
        /address|street|house|postal|district|floor|pending/i,
      );
    });
  });

  describe('the same idempotency key again', () => {
    it('gives one order, one event, one customer row and one revision', async () => {
      const order = input(a, { postal_code: POSTAL });

      const first = await create(a, order);
      const second = await create(a, order);

      expect(first.ok).toBe(true);
      expect(second).toEqual(first);
      if (!first.ok) return;
      const orders = await withTenant(a.tenantId, async (tx) => {
        const res = await tx.execute<{ id: string }>(
          sql`select id from orders where idempotency_key = ${order.idempotency_key}`,
        );
        return res.rows;
      });
      expect(orders).toEqual([{ id: first.order_id }]);
      expect(await eventsOf(a.tenantId, first.order_id)).toHaveLength(1);
      expect(await addressColumns(a.tenantId, first.order_id)).toHaveLength(1);
      expect(await revisionColumns(a.tenantId, first.order_id)).toHaveLength(1);
    });

    it('the first wins: a complete address on the second call changes nothing', async () => {
      const order = input(a, { postal_code: POSTAL });
      const first = await create(a, order);
      if (!first.ok) throw new Error('Bestellung nicht angelegt');

      const second = await create(a, {
        ...order,
        delivery_address: { street: STREET, house_number: HOUSE, postal_code: POSTAL },
      });

      expect(second).toEqual(first);
      expect(await addressColumns(a.tenantId, first.order_id)).toMatchObject([
        { delivery_street: null, delivery_house_number: null },
      ]);
    });

    it('a complete first call is not weakened by a gap on the second', async () => {
      const order = input(a, { street: STREET, house_number: HOUSE, postal_code: POSTAL });
      const first = await create(a, order);
      if (!first.ok) throw new Error('Bestellung nicht angelegt');

      const second = await create(a, { ...order, delivery_address: { postal_code: POSTAL } });

      expect(second).toEqual(first);
      expect(await addressColumns(a.tenantId, first.order_id)).toMatchObject([
        { delivery_street: STREET, delivery_house_number: HOUSE },
      ]);
    });
  });

  describe('afterwards it stands in the lists', () => {
    // Eigener Tenant je Fall: Die Listen zeigen alle Bestellungen des Tenants.
    it.each(GAPS)('open overview, with $title', async ({ address, street, house }) => {
      const f = await seedFixture('offen', FEE);
      const id = await createdId(f, input(f, address));

      const page = await withTenant(f.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((order) => order.id)).toEqual([id]);
      expect(page.orders[0]).toMatchObject({
        delivery_address: { street, house_number: house },
        delivery_address_pending: true,
      });
      expect(OpenOrdersResponseSchema.safeParse(page).success).toBe(true);
    });

    it('day page', async () => {
      const f = await seedFixture('Tag', FEE);
      const id = await createdId(f, input(f, { postal_code: POSTAL }));

      const page = await withTenant(f.tenantId, (tx) =>
        readDayOrders(tx, TUESDAY_NOON_BERLIN, { limit: 500 }),
      );

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((order) => order.id)).toEqual([id]);
      expect(page.orders[0]).toMatchObject({ delivery_address_pending: true });
      expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    });

    it('detail, with the postal code and the fee', async () => {
      const f = await seedFixture('Detail', FEE);
      const id = await createdId(f, input(f, { postal_code: POSTAL, street: STREET }));

      const result = await withTenant(f.tenantId, (tx) => readOrderDetail(tx, id));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.detail).toMatchObject({
        delivery_address_pending: true,
        total_cents: SUBTOTAL + FEE,
        customer: {
          address: {
            street: STREET,
            house_number: null,
            postal_code: POSTAL,
            city_district: null,
            floor: null,
          },
        },
      });
      expect(OrderDetailSchema.safeParse(result.detail).success).toBe(true);
    });

    it('a complete address from the same command is not pending', async () => {
      const f = await seedFixture('vollständig', FEE);
      await createdId(f, input(f, { street: STREET, house_number: HOUSE, postal_code: POSTAL }));

      const page = await withTenant(f.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );

      expect(page.orders[0]).toMatchObject({ delivery_address_pending: false });
    });

    it('once delivered it is in the done list and no longer pending; the gap does not block', async () => {
      const f = await seedFixture('beendet', FEE);
      const id = await createdId(f, input(f, { postal_code: POSTAL }));

      const advanced = await withTenant(f.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: ANNAHME, to: 'delivered' }, deps),
      );
      expect(advanced.ok).toBe(true);

      // `occurred_at` setzt die Datenbank, nicht die hereingereichte Uhr; die Erledigt-Liste geht danach.
      const done = await withTenant(f.tenantId, async (tx) => {
        const ended = await tx.execute<{ occurred_at: Date }>(
          sql`select occurred_at from order_events
               where order_id = ${id} and type = 'order.delivered'`,
        );
        const endedAt = ended.rows[0]?.occurred_at;
        if (endedAt === undefined) throw new Error('Endereignis fehlt');
        return readTodayOrders(tx, 'done', new Date(endedAt));
      });
      expect(done.incomplete).toEqual([]);
      expect(done.orders.map((order) => order.id)).toEqual([id]);
      expect(done.orders[0]).toMatchObject({
        delivery_address: { street: null, house_number: null },
        delivery_address_pending: false,
      });
      expect(DoneOrdersResponseSchema.safeParse(done).success).toBe(true);
    });
  });

  describe('two tenants', () => {
    it('A never sees the gap of B, in the lists or by ID', async () => {
      const first = await seedFixture('iso-A', FEE);
      const second = await seedFixture('iso-B', FEE_OF_B);
      const firstId = await createdId(first, input(first, { postal_code: POSTAL }));
      const secondId = await createdId(second, input(second, { postal_code: POSTAL }));

      const page = await withTenant(first.tenantId, (tx) =>
        readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
      );
      expect(page.orders.map((order) => order.id)).toEqual([firstId]);
      expect(page.incomplete).toEqual([]);

      const day = await withTenant(first.tenantId, (tx) =>
        readDayOrders(tx, TUESDAY_NOON_BERLIN, { limit: 500 }),
      );
      expect(day.orders.map((order) => order.id)).toEqual([firstId]);

      expect(await withTenant(first.tenantId, (tx) => readOrderDetail(tx, secondId))).toEqual({
        ok: false,
        reason: 'not_found',
      });
      expect(await orderColumns(first.tenantId, secondId)).toBeUndefined();
      expect(await addressColumns(first.tenantId, secondId)).toEqual([]);
      expect(await eventsOf(first.tenantId, secondId)).toEqual([]);

      const gegenprobe = await withTenant(second.tenantId, (tx) => readOrderDetail(tx, secondId));
      expect(gegenprobe.ok).toBe(true);
    });

    it('zone and fee come from the own tenant, whatever the other one charges', async () => {
      const first = await seedFixture('Zone-A', FEE);
      const second = await seedFixture('Zone-B', FEE_OF_B);

      const firstId = await createdId(first, input(first, { postal_code: POSTAL }));
      const secondId = await createdId(second, input(second, { postal_code: POSTAL }));

      expect(await orderColumns(first.tenantId, firstId)).toMatchObject({
        delivery_zone_id: first.zoneId,
        delivery_fee_cents: FEE,
      });
      expect(await orderColumns(second.tenantId, secondId)).toMatchObject({
        delivery_zone_id: second.zoneId,
        delivery_fee_cents: FEE_OF_B,
      });
    });

    it('a postal code only the other tenant delivers to is outside the delivery area', async () => {
      const first = await seedFixture('Gebiet-A', FEE);
      const second = await seedFixture('Gebiet-B', FEE_OF_B);
      await seedDeliveryZoneArea(migrator, second.tenantId, second.zoneId, {
        postalCode: POSTAL_OF_B_ONLY,
      });
      const before = await writtenCounts(first.tenantId);

      expect(await create(first, input(first, { postal_code: POSTAL_OF_B_ONLY }))).toEqual({
        ok: false,
        error: 'outside_delivery_area',
      });

      expect(await writtenCounts(first.tenantId)).toEqual(before);
      expect((await create(second, input(second, { postal_code: POSTAL_OF_B_ONLY }))).ok).toBe(
        true,
      );
    });

    it('the same idempotency key in both tenants gives two separate orders', async () => {
      const first = await seedFixture('Schlüssel-A', FEE);
      const second = await seedFixture('Schlüssel-B', FEE_OF_B);
      const key = `gap-both-${randomUUID()}`;

      const firstId = await createdId(
        first,
        input(first, { postal_code: POSTAL }, { idempotency_key: key }),
      );
      const secondId = await createdId(
        second,
        input(second, { postal_code: POSTAL }, { idempotency_key: key }),
      );

      expect(firstId).not.toBe(secondId);
    });

    it('a menu item of the other tenant is unknown, the gap changes nothing about that', async () => {
      const first = await seedFixture('Karte-A', FEE);
      const second = await seedFixture('Karte-B', FEE_OF_B);
      const foreign = input(second, { postal_code: POSTAL });
      const before = await writtenCounts(first.tenantId);

      expect(await create(first, foreign)).toEqual({ ok: false, error: 'not_found' });

      expect(await writtenCounts(first.tenantId)).toEqual(before);
    });

    it('runs under the runtime role, so row-level security applies', async () => {
      const role = await withTenant(a.tenantId, async (tx) => {
        const res = await tx.execute<{ role: string }>(sql`select current_user as role`);
        return res.rows[0]?.role;
      });
      expect(role).toBe('fluvo_app');
    });
  });

  // Die Matrix aus Akteuren und Lücken steht im Schema-Test; hier zählt, dass nichts geschrieben wird.
  describe('only a person may leave a gap', () => {
    it('the voice actor with a gap is invalid_input, nothing is written', async () => {
      const f = await seedFixture('Akteur', FEE);

      expect(
        await create(f, input(f, { postal_code: POSTAL }, { actor: 'voice', channel: 'voice' })),
      ).toEqual({ ok: false, error: 'invalid_input' });

      expect(await writtenCounts(f.tenantId)).toEqual({
        orders: 0,
        events: 0,
        details: 0,
        revisions: 0,
        items: 0,
        counter: 0,
      });
    });

    describe.each(NON_PERSONS)('%s', (_label, actor, channel) => {
      it('with a complete address is created', async () => {
        const result = await create(
          a,
          input(
            a,
            { street: STREET, house_number: HOUSE, postal_code: POSTAL },
            { actor, channel },
          ),
        );
        expect(result.ok).toBe(true);
      });
    });

    it.each([
      ['nothing but whitespace', '   '],
      ['an explicit undefined', undefined],
      ['a zero width space', '\u200B'],
    ])('the voice actor with %s as the street is invalid_input', async (_label, street) => {
      const before = await writtenCounts(a.tenantId);

      expect(
        await create(
          a,
          input(
            a,
            { street, house_number: HOUSE, postal_code: POSTAL },
            { actor: 'voice', channel: 'voice' },
          ),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });

      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });

    // Die Schemaprüfung steht vor dem Nachschlagen: Mit dem Schlüssel einer vorhandenen Bestellung
    // bekommt die KI ihre Lücke nicht durch und auch nicht die fremde Bestellung zu sehen.
    it.each(NON_PERSONS)(
      '%s with a gap and the key of an existing order is invalid_input',
      async (_label, actor, channel) => {
        const key = `gap-replay-${randomUUID()}`;
        const first = await create(
          a,
          input(a, { postal_code: POSTAL, street: STREET }, { idempotency_key: key }),
        );
        if (!first.ok) throw new Error('Bestellung nicht angelegt');
        const before = await writtenCounts(a.tenantId);

        expect(
          await create(
            a,
            input(a, { postal_code: POSTAL }, { idempotency_key: key, actor, channel }),
          ),
        ).toEqual({ ok: false, error: 'invalid_input' });

        expect(await writtenCounts(a.tenantId)).toEqual(before);
        expect(await addressColumns(a.tenantId, first.order_id)).toMatchObject([
          { delivery_street: STREET },
        ]);
      },
    );
  });

  describe('the preview and the command calculate the same', () => {
    it.each(GAPS)('with $title', async ({ address }) => {
      const preview = await withTenant(a.tenantId, (tx) =>
        previewOrder(
          tx,
          {
            order_type: 'delivery',
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: QUANTITY }],
            delivery_address: { postal_code: address.postal_code },
          },
          TUESDAY_NOON_BERLIN,
        ),
      );
      const id = await createdId(a, input(a, address));
      const order = await orderColumns(a.tenantId, id);

      expect(preview.verdict).toEqual({ ok: true });
      expect(order).toBeDefined();
      expect(preview.quote).toMatchObject({
        goods: { subtotal_cents: order?.subtotal_cents },
        delivery: {
          terms: {
            zone_id: order?.delivery_zone_id,
            delivery_fee_cents: order?.delivery_fee_cents,
          },
        },
        charge: { computed_total_cents: order?.total_cents },
      });
    });
  });

  describe('invisible characters are no address', () => {
    it.each([
      ['a zero width space as the street', { postal_code: POSTAL, street: '\u200B' }],
      ['a zero width joiner as the house number', { postal_code: POSTAL, house_number: '\u200D' }],
      ['a null byte in the street', { postal_code: POSTAL, street: 'Weg\u0000 1' }],
      ['a null byte in the floor', { postal_code: POSTAL, floor: 'OG\u0000' }],
      ['a bidi override in the postal code', { postal_code: `\u202E${POSTAL}` }],
    ])('%s from a person is invalid_input, nothing is written', async (_label, address) => {
      const before = await writtenCounts(a.tenantId);

      expect(await create(a, input(a, address))).toEqual({ ok: false, error: 'invalid_input' });

      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });

    it('a legitimate address goes through unchanged', async () => {
      const id = await createdId(
        a,
        input(a, { street: 'Straße des 17. Juni', house_number: '12 1/2', postal_code: POSTAL }),
      );

      expect(await addressColumns(a.tenantId, id)).toMatchObject([
        { delivery_street: 'Straße des 17. Juni', delivery_house_number: '12 1/2' },
      ]);
    });
  });

  describe('invalid input from a person writes nothing either', () => {
    it.each([
      ['a blank street', { postal_code: POSTAL, street: ' \t ' }],
      ['an empty house number', { postal_code: POSTAL, house_number: '' }],
      ['a blank postal code', { postal_code: '   ' }],
    ])('%s', async (_label, address) => {
      const before = await writtenCounts(a.tenantId);

      expect(await create(a, input(a, address))).toEqual({ ok: false, error: 'invalid_input' });

      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });

    it('a delivery without an address object', async () => {
      const before = await writtenCounts(a.tenantId);
      const { delivery_address: _address, ...withoutAddress } = input(a, { postal_code: POSTAL });

      // Bewusst an den Typen vorbei: Geprüft wird die Grenze des Befehls, nicht der Aufrufer.
      const result = await create(a, withoutAddress as unknown as CreateOrderInput);

      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });

    it('null in the street', async () => {
      const before = await writtenCounts(a.tenantId);
      const order = input(a, { postal_code: POSTAL });

      // Bewusst an den Typen vorbei: Geprüft wird die Grenze des Befehls, nicht der Aufrufer.
      const result = await create(a, {
        ...order,
        delivery_address: { postal_code: POSTAL, street: null },
      } as unknown as CreateOrderInput);

      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await writtenCounts(a.tenantId)).toEqual(before);
    });
  });
});
