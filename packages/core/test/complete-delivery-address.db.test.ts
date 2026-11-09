import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  completeDeliveryAddress,
  createOrder,
  readDayOrders,
  readOrderDetail,
  readOrderHistory,
  readTodayOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  type CompleteDeliveryAddressInput,
  type CompleteDeliveryAddressResult,
  type CreateOrderInput,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Nachtrag der Lieferadresse (ADR 0022, Nachtrag 2026-11-04): Der Befehl schreibt Strasse, Hausnummer und
// auf Wunsch die Etage in die Klasse-a-Zeile und fuegt ein leeres Ereignis an. Kein Betrag, keine
// Fassung, kein Kopf aendert sich. Geschrieben wird als `fluvo_app` ueber `withTenant`, nachgelesen als
// `fluvo_app` unter RLS, gesaet als Eigentuemer.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000378';
const OTHER_STAFF = 'user:0a11ce00-0000-4000-8000-000000000379';

// Keine Hex-Zeichen: Die Suche im ganzen Ereignis kann nicht zufaellig in einer UUID oder Zeit treffen.
const POSTAL = '99Q31';
const OTHER_POSTAL = '99Q32';
const DISTRICT = 'Nachtragsviertel (erfunden)';
const STREET = 'Nachtragsgasse (erfunden)';
const HOUSE = '77Q';
const FLOOR = 'Drittes OG (erfunden)';
const OLD_STREET = 'Halbe Angabe (erfunden)';
const OLD_HOUSE = '11Q';
const OLD_FLOOR = 'Hinterhaus (erfunden)';
const OTHER_STREET = 'Zweitgeraet-Weg (erfunden)';
const OTHER_HOUSE = '88Q';
const OTHER_FLOOR = 'Zweitgeraet-Etage (erfunden)';
const NAME = 'Testkundin Nachtrag (erfunden)';
const PHONE = '+49 30 23125 378';
const ADDRESS_PARTS = [
  POSTAL,
  DISTRICT,
  STREET,
  HOUSE,
  FLOOR,
  OLD_STREET,
  OLD_HOUSE,
  OLD_FLOOR,
  OTHER_STREET,
  OTHER_HOUSE,
  OTHER_FLOOR,
  NAME,
  PHONE,
];

const PRICE = 1500;
const FEE = 300;
const RAISED_FEE = 950;
const OTHER_FEE = 600;
const SET_TOTAL = 1234;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface AddressRow {
  readonly delivery_street: string | null;
  readonly delivery_house_number: string | null;
  readonly delivery_postal_code: string | null;
  readonly delivery_city_district: string | null;
  readonly delivery_floor: string | null;
  readonly contact_name: string | null;
  readonly contact_phone: string | null;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

type DeliveryAddressInput = Extract<
  CreateOrderInput,
  { order_type: 'delivery' }
>['delivery_address'];

const GAP: DeliveryAddressInput = { postal_code: POSTAL, city_district: DISTRICT };

describe('completeDeliveryAddress', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Nachtrag (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Nachtrag (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    const otherZone = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zweite Zone Nachtrag (erfunden)',
      deliveryFeeCents: OTHER_FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, otherZone, { postalCode: OTHER_POSTAL });
    return { tenantId: tenant.id, itemId, variantId };
  }

  function orderBase(f: Fixture) {
    return {
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `complete-order-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
    } as const;
  }

  async function created(f: Fixture, order: CreateOrderInput): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) => createOrder(tx, order, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function delivery(
    address: DeliveryAddressInput = GAP,
    extra: { readonly manual_total_cents?: number } = {},
  ): Promise<string> {
    return created(a, {
      ...orderBase(a),
      order_type: 'delivery',
      delivery_address: address,
      contact_name: NAME,
      contact_phone: PHONE,
      ...extra,
    });
  }

  function input(
    orderId: string,
    extra: Partial<CompleteDeliveryAddressInput> = {},
  ): CompleteDeliveryAddressInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `complete-${randomUUID()}`,
      street: STREET,
      house_number: HOUSE,
      ...extra,
    };
  }

  function complete(
    command: CompleteDeliveryAddressInput,
    tenantId: string = a.tenantId,
  ): Promise<CompleteDeliveryAddressResult> {
    return withTenant(tenantId, (tx) => completeDeliveryAddress(tx, command, deps));
  }

  async function addressOf(orderId: string): Promise<AddressRow | undefined> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<AddressRow>(
        `select delivery_street, delivery_house_number, delivery_postal_code,
                delivery_city_district, delivery_floor, contact_name, contact_phone
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, actor, payload, idempotency_key from order_events
          where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  // Der ganze Kopf und alle Belegzeilen als JSON: Was hier gleich bleibt, kann sich nicht aendern, auch
  // wenn eine Spalte dazukommt.
  async function receipt(orderId: string): Promise<unknown> {
    return runAsTenant(reader, a.tenantId, async () => {
      const read = async (table: string): Promise<unknown[]> => {
        const res = await reader.query<{ row: unknown }>(
          `select to_jsonb(t) as row from ${table} t where t.${table === 'orders' ? 'id' : 'order_id'} = $1 order by t::text`,
          [orderId],
        );
        return res.rows.map((r) => r.row);
      };
      return {
        head: await read('orders'),
        revisions: await read('order_revisions'),
        items: await read('order_items'),
      };
    });
  }

  async function detailOf(orderId: string) {
    const result = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!result.ok) throw new Error(`Detail nicht lesbar: ${result.reason}`);
    return OrderDetailSchema.parse(result.detail);
  }

  async function raiseZoneFee(zoneId: string, fee: number): Promise<void> {
    await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query(
        `update delivery_zones set delivery_fee_cents = $2, min_order_cents = $2 where id = $1`,
        [zoneId, fee],
      );
    });
  }

  async function expectNothingWritten(orderId: string, write: () => Promise<unknown>) {
    const addressBefore = await addressOf(orderId);
    const eventsBefore = await eventsOf(orderId);
    const receiptBefore = await receipt(orderId);
    const result = await write();
    expect(await addressOf(orderId)).toEqual(addressBefore);
    expect(await eventsOf(orderId)).toEqual(eventsBefore);
    expect(await receipt(orderId)).toEqual(receiptBefore);
    return result;
  }

  describe('writing the address', () => {
    it('fills street and house number of a gap and leaves everything else in the row alone', async () => {
      const id = await delivery();

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });

      expect(await addressOf(id)).toEqual({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_postal_code: POSTAL,
        delivery_city_district: DISTRICT,
        delivery_floor: null,
        contact_name: NAME,
        contact_phone: PHONE,
      });
    });

    it.each([
      ['the house number is missing', { ...GAP, street: OLD_STREET }],
      ['the street is missing', { ...GAP, house_number: OLD_HOUSE }],
    ])('with a partial gap, where %s, it writes both columns', async (_label, address) => {
      const id = await delivery(address);

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });

      expect(await addressOf(id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
      });
    });

    it('stores the values without blanks around them', async () => {
      const id = await delivery();

      await complete(
        input(id, { street: `  ${STREET} `, house_number: ` ${HOUSE}  `, floor: ` ${FLOOR} ` }),
      );

      expect(await addressOf(id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_floor: FLOOR,
      });
    });

    it('without a floor, an existing floor stays', async () => {
      const id = await delivery({ ...GAP, floor: OLD_FLOOR });

      await complete(input(id));

      expect((await addressOf(id))?.delivery_floor).toBe(OLD_FLOOR);
    });

    it('with a floor, the floor is set, also over an existing one', async () => {
      const empty = await delivery();
      const existing = await delivery({ ...GAP, floor: OLD_FLOOR });

      await complete(input(empty, { floor: FLOOR }));
      await complete(input(existing, { floor: FLOOR }));

      expect((await addressOf(empty))?.delivery_floor).toBe(FLOOR);
      expect((await addressOf(existing))?.delivery_floor).toBe(FLOOR);
    });
  });

  describe('the reads afterwards', () => {
    it('the detail is no longer pending and shows the address', async () => {
      const id = await delivery();
      expect((await detailOf(id)).delivery_address_pending).toBe(true);

      await complete(input(id, { floor: FLOOR }));

      const detail = await detailOf(id);
      expect(detail.delivery_address_pending).toBe(false);
      expect(detail.customer?.address).toEqual({
        street: STREET,
        house_number: HOUSE,
        postal_code: POSTAL,
        city_district: DISTRICT,
        floor: FLOOR,
      });
    });

    it('the open list and the day list are no longer pending and show the address', async () => {
      const id = await delivery();

      const openBefore = OpenOrdersResponseSchema.parse(
        await withTenant(a.tenantId, (tx) => readTodayOrders(tx, 'open', deps.now(), 500)),
      );
      expect(openBefore.orders.find((o) => o.id === id)?.delivery_address_pending).toBe(true);

      await complete(input(id));

      const open = OpenOrdersResponseSchema.parse(
        await withTenant(a.tenantId, (tx) => readTodayOrders(tx, 'open', deps.now(), 500)),
      );
      expect(open.orders.find((o) => o.id === id)).toMatchObject({
        delivery_address_pending: false,
        delivery_address: { street: STREET, house_number: HOUSE },
      });
      const day = DayOrdersResponseSchema.parse(
        await withTenant(a.tenantId, (tx) => readDayOrders(tx, deps.now(), { limit: 500 })),
      );
      expect(day.orders.find((o) => o.id === id)).toMatchObject({
        delivery_address_pending: false,
        delivery_address: { street: STREET, house_number: HOUSE },
      });
    });

    it('the done list shows the completed address of an ended order', async () => {
      const id = await delivery();
      await complete(input(id));
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
      );

      // Das Endereignis traegt die Zeit der Datenbank, die Liste filtert danach: Sie wird zu genau dieser
      // Zeit gelesen, nicht zur echten Uhr.
      const endedAt = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ occurred_at: Date }>(
          `select occurred_at from order_events where order_id = $1 and type = 'order.delivered'`,
          [id],
        );
        return res.rows[0]?.occurred_at ?? deps.now();
      });
      const done = DoneOrdersResponseSchema.parse(
        await withTenant(a.tenantId, (tx) => readTodayOrders(tx, 'done', endedAt, 500)),
      );
      expect(done.orders.find((o) => o.id === id)).toMatchObject({
        delivery_address_pending: false,
        delivery_address: { street: STREET, house_number: HOUSE },
      });
    });
  });

  describe('no amount moves', () => {
    it('total, fee, zone, revision and items stay the same', async () => {
      const id = await delivery();
      const before = await receipt(id);

      await complete(input(id, { floor: FLOOR }));

      expect(await receipt(id)).toEqual(before);
      expect(await detailOf(id)).toMatchObject({
        total_cents: PRICE + FEE,
        current_revision: 1,
      });
    });

    it('they stay the same when the price of the zone has changed since', async () => {
      const zone = await seedDeliveryZone(migrator, a.tenantId, {
        name: `Zone mit neuem Preis ${randomUUID()} (erfunden)`,
        deliveryFeeCents: FEE,
        minOrderCents: PRICE,
      });
      const postal = `Q${randomUUID().slice(0, 8)}`;
      await seedDeliveryZoneArea(migrator, a.tenantId, zone, { postalCode: postal });
      const id = await delivery({ postal_code: postal });
      const before = await receipt(id);
      await raiseZoneFee(zone, RAISED_FEE);

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });

      expect(await receipt(id)).toEqual(before);
      expect((await detailOf(id)).total_cents).toBe(PRICE + FEE);
    });

    it('a set total and its marker stay, also when the zone price has changed', async () => {
      const zone = await seedDeliveryZone(migrator, a.tenantId, {
        name: `Zone Gesamtpreis ${randomUUID()} (erfunden)`,
        deliveryFeeCents: FEE,
        minOrderCents: PRICE,
      });
      const postal = `Q${randomUUID().slice(0, 8)}`;
      await seedDeliveryZoneArea(migrator, a.tenantId, zone, { postalCode: postal });
      const id = await delivery({ postal_code: postal }, { manual_total_cents: SET_TOTAL });
      const before = await receipt(id);
      await raiseZoneFee(zone, RAISED_FEE);

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });

      expect(await receipt(id)).toEqual(before);
      const head = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ manual: string; total: string; fee: string }>(
          `select manual_total_cents::text as manual, total_cents::text as total,
                  delivery_fee_cents::text as fee
             from orders where id = $1`,
          [id],
        );
        return res.rows[0];
      });
      expect(head).toEqual({
        manual: String(SET_TOTAL),
        total: String(SET_TOTAL),
        fee: String(FEE),
      });
    });
  });

  describe('the event', () => {
    it('exactly one with empty content, the actor and the key in its row', async () => {
      const id = await delivery();
      const command = input(id, { actor: OTHER_STAFF, floor: FLOOR });

      await complete(command);

      const events = await eventsOf(id);
      expect(events.map((event) => event.type)).toEqual([
        'order.created',
        'order.delivery_address_completed',
      ]);
      expect(events[1]).toEqual({
        type: 'order.delivery_address_completed',
        actor: OTHER_STAFF,
        payload: {},
        idempotency_key: command.idempotency_key,
      });
    });

    it('no address part stands anywhere in the log of the order', async () => {
      const id = await delivery({ ...GAP, street: OLD_STREET, floor: OLD_FLOOR });

      await complete(input(id, { floor: FLOOR }));

      const all = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ row: unknown }>(
          `select to_jsonb(e) as row from order_events e where e.order_id = $1`,
          [id],
        );
        return JSON.stringify(res.rows);
      });
      // Gegenprobe: Die Suche laeuft ueber die Ereignisse dieser Bestellung, nicht ueber nichts.
      expect(all).toContain('order.delivery_address_completed');
      for (const forbidden of ADDRESS_PARTS) {
        expect(all, `Log enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
      expect(all).not.toMatch(/street|house_number|floor|postal/);
    });

    it('the history shows the step with the kind of actor and without a value', async () => {
      const id = await delivery();

      await complete(input(id));

      const result = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, id));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.skipped).toEqual([]);
      expect(result.history.map((entry) => entry.type)).toEqual([
        'order.created',
        'order.delivery_address_completed',
      ]);
      expect(result.history[1]).toEqual({
        type: 'order.delivery_address_completed',
        occurred_at: expect.any(String),
        actor_kind: 'staff',
        reason_code: null,
      });
      const json = JSON.stringify(result.history);
      for (const forbidden of ADDRESS_PARTS) expect(json).not.toContain(forbidden);
    });
  });

  describe('repeating it', () => {
    it('a double tap with the same key has no effect the second time', async () => {
      const id = await delivery();
      const command = input(id);

      expect(await complete(command)).toEqual({ ok: true, changed: true });
      expect(await complete(command)).toEqual({ ok: true, changed: false });

      expect((await eventsOf(id)).length).toBe(2);
      expect(await addressOf(id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
      });
    });

    // Ein Erfolg waere falsch: Das Blatt schloesse, und der Fahrer fuehre zur alten Hausnummer.
    it.each([
      ['the street', { street: OTHER_STREET }],
      ['the house number', { house_number: OTHER_HOUSE }],
      ['the floor', { floor: OTHER_FLOOR }],
    ])('a repeat with the same key and another %s is no success', async (_label, other) => {
      const id = await delivery();
      const command = input(id, { floor: FLOOR });

      await complete(command);
      const repeat = await expectNothingWritten(id, () => complete({ ...command, ...other }));

      expect(repeat).toEqual({ ok: false, error: 'replay_mismatch' });
      expect(await addressOf(id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_floor: FLOOR,
      });
    });

    it('a repeat with the same values and blanks around them is still a repeat', async () => {
      const id = await delivery();
      const command = input(id);

      await complete(command);

      expect(await complete({ ...command, street: `  ${STREET} ` })).toEqual({
        ok: true,
        changed: false,
      });
    });

    it('a repeat without a floor does not contradict a stored floor', async () => {
      const id = await delivery({ ...GAP, floor: OLD_FLOOR });
      const command = input(id);

      await complete(command);

      expect(await complete(command)).toEqual({ ok: true, changed: false });
      expect((await addressOf(id))?.delivery_floor).toBe(OLD_FLOOR);
    });

    it('a repeat after the address was changed by an amendment is no success either', async () => {
      const id = await delivery();
      const command = input(id);
      await complete(command);
      await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `amend-${randomUUID()}`,
            order_type: 'delivery',
            delivery_address: {
              street: OTHER_STREET,
              house_number: OTHER_HOUSE,
              postal_code: POSTAL,
            },
          },
          deps,
        ),
      );

      expect(await complete(command)).toEqual({ ok: false, error: 'replay_mismatch' });
      expect((await addressOf(id))?.delivery_street).toBe(OTHER_STREET);
    });

    it('a first write naming the order id in capitals lands on that order', async () => {
      const id = await delivery();
      const command = input(id.toUpperCase());

      expect(await complete(command)).toEqual({ ok: true, changed: true });

      expect((await addressOf(id))?.delivery_street).toBe(STREET);
      expect((await eventsOf(id)).map((event) => event.type)).toEqual([
        'order.created',
        'order.delivery_address_completed',
      ]);
      expect(await complete({ ...command, order_id: id })).toEqual({ ok: true, changed: false });
    });

    it('a repeat naming the order id in capitals is the same order', async () => {
      const id = await delivery();
      const command = input(id);
      await complete(command);

      expect(await complete({ ...command, order_id: id.toUpperCase() })).toEqual({
        ok: true,
        changed: false,
      });
    });

    it('a second device with another key and other values gets not_pending, the first wins', async () => {
      const id = await delivery();

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });
      const second = await expectNothingWritten(id, () =>
        complete(
          input(id, {
            actor: OTHER_STAFF,
            street: OTHER_STREET,
            house_number: OTHER_HOUSE,
            floor: OTHER_FLOOR,
          }),
        ),
      );

      expect(second).toEqual({ ok: false, error: 'not_pending' });
      expect(await addressOf(id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_floor: null,
      });
    });

    it('a repeat with the same key after the order ended is still no error', async () => {
      const id = await delivery();
      const command = input(id);
      await complete(command);
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
      );

      expect(await complete(command)).toEqual({ ok: true, changed: false });
    });

    it('a key already used on another order is rejected as reused and changes nothing', async () => {
      const first = await delivery();
      const second = await delivery();
      const idempotencyKey = `complete-cross-${randomUUID()}`;
      await complete(input(first, { idempotency_key: idempotencyKey }));

      const result = await expectNothingWritten(second, () =>
        complete(input(second, { idempotency_key: idempotencyKey })),
      );

      expect(result).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('a key already used for another kind of event is rejected as reused and changes nothing', async () => {
      const id = await delivery();
      const idempotencyKey = `complete-amend-${randomUUID()}`;
      await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: idempotencyKey,
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 2 }],
          },
          deps,
        ),
      );

      const result = await expectNothingWritten(id, () =>
        complete(input(id, { idempotency_key: idempotencyKey })),
      );

      expect(result).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });
  });

  describe('nothing to complete', () => {
    it('a pickup and a takeaway give not_pending, no row is created', async () => {
      for (const order_type of ['pickup', 'takeaway'] as const) {
        const id = await created(a, { ...orderBase(a), order_type });
        expect(await addressOf(id)).toBeUndefined();

        const result = await expectNothingWritten(id, () => complete(input(id)));

        expect(result, order_type).toEqual({ ok: false, error: 'not_pending' });
        expect(await addressOf(id), order_type).toBeUndefined();
      }
    });

    it('a pickup with a customer row gives not_pending and gets no address', async () => {
      const id = await created(a, {
        ...orderBase(a),
        order_type: 'pickup',
        contact_name: NAME,
      });

      const result = await expectNothingWritten(id, () => complete(input(id)));

      expect(result).toEqual({ ok: false, error: 'not_pending' });
      expect((await addressOf(id))?.delivery_street).toBeNull();
    });

    it('a complete address gives not_pending and keeps its values and floor', async () => {
      const id = await delivery({
        street: OLD_STREET,
        house_number: OLD_HOUSE,
        postal_code: POSTAL,
        floor: OLD_FLOOR,
      });

      const result = await expectNothingWritten(id, () => complete(input(id, { floor: FLOOR })));

      expect(result).toEqual({ ok: false, error: 'not_pending' });
    });

    it('a broken receipt without a postal code gives not_pending and is not repaired', async () => {
      const id = await delivery();
      await runAsTenant(migrator, a.tenantId, async () => {
        await migrator.query(
          `update order_customer_details set delivery_postal_code = null where order_id = $1`,
          [id],
        );
      });

      const result = await expectNothingWritten(id, () => complete(input(id)));

      expect(result).toEqual({ ok: false, error: 'not_pending' });
    });

    it('a broken receipt without a customer row gives not_pending and gets no row', async () => {
      const id = await delivery();
      await runAsTenant(migrator, a.tenantId, async () => {
        await migrator.query(`delete from order_customer_details where order_id = $1`, [id]);
      });

      const result = await expectNothingWritten(id, () => complete(input(id)));

      expect(result).toEqual({ ok: false, error: 'not_pending' });
      expect(await addressOf(id)).toBeUndefined();
    });
  });

  describe('an ended order', () => {
    it.each([
      ['delivered', (id: string) => ({ to: 'delivered', order_id: id }) as const],
      [
        'ended without handover',
        (id: string) => ({ to: 'ended_unpaid', reason: 'sonstiges', order_id: id }) as const,
      ],
    ])('%s gives not_open and keeps the gap', async (_label, end) => {
      const id = await delivery();
      const ended = await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { ...end(id), role: 'annahme', actor: STAFF }, deps),
      );
      expect(ended).toMatchObject({ ok: true });

      const result = await expectNothingWritten(id, () => complete(input(id)));

      expect(result).toEqual({ ok: false, error: 'not_open' });
      expect(await addressOf(id)).toMatchObject({
        delivery_street: null,
        delivery_house_number: null,
      });
    });

    it('cancelled gives not_open and keeps the gap', async () => {
      const id = await delivery();
      const ended = await withTenant(a.tenantId, (tx) =>
        cancelOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      );
      expect(ended).toMatchObject({ ok: true });

      const result = await expectNothingWritten(id, () => complete(input(id)));

      expect(result).toEqual({ ok: false, error: 'not_open' });
    });

    it('an ended pickup gives not_open, the order counts before the gap', async () => {
      const id = await created(a, { ...orderBase(a), order_type: 'pickup' });
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'handed_over' }, deps),
      );

      expect(await complete(input(id))).toEqual({ ok: false, error: 'not_open' });
    });
  });

  describe('the gap locks nothing', () => {
    it('a delivery with a gap can be delivered, and the history has no completion', async () => {
      const id = await delivery();

      const result = await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
      );

      expect(result).toEqual({ ok: true, status: 'delivered', changed: true });
      expect((await detailOf(id)).delivery_address_pending).toBe(false);
      expect((await eventsOf(id)).map((event) => event.type)).toEqual([
        'order.created',
        'order.delivered',
      ]);
    });

    it('a delivery with a gap can be ended without handover', async () => {
      const id = await delivery();

      const result = await withTenant(a.tenantId, (tx) =>
        advanceOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF, to: 'ended_unpaid', reason: 'sonstiges' },
          deps,
        ),
      );

      expect(result).toMatchObject({ ok: true, status: 'ended_unpaid' });
    });

    it('a delivery with a gap can be cancelled', async () => {
      const id = await delivery();

      const result = await withTenant(a.tenantId, (tx) =>
        cancelOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      );

      expect(result).toMatchObject({ ok: true, status: 'cancelled' });
    });
  });

  describe('amendOrder around it', () => {
    function amendItems(orderId: string, quantity: number, idempotencyKey?: string) {
      return withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: idempotencyKey ?? `amend-${randomUUID()}`,
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity }],
          },
          deps,
        ),
      );
    }

    it('changing positions after it gives revision 2, the address and the fee stay', async () => {
      const id = await delivery();
      await complete(input(id, { floor: FLOOR }));

      expect(await amendItems(id, 2)).toMatchObject({ ok: true, revision: 2, changed: true });

      const detail = await detailOf(id);
      expect(detail).toMatchObject({
        current_revision: 2,
        total_cents: 2 * PRICE + FEE,
        delivery_address_pending: false,
      });
      expect(detail.customer?.address).toMatchObject({
        street: STREET,
        house_number: HOUSE,
        floor: FLOOR,
      });
      expect((await eventsOf(id)).map((event) => event.type)).toEqual([
        'order.created',
        'order.delivery_address_completed',
        'order.amended',
      ]);
    });

    it('the amend replay still answers the same after a completion in between', async () => {
      const id = await delivery();
      const key = `amend-replay-${randomUUID()}`;

      await amendItems(id, 2, key);
      await complete(input(id));

      expect(await amendItems(id, 2, key)).toMatchObject({
        ok: true,
        revision: 2,
        changed: false,
      });
    });

    it('a new full address after it recalculates from the new postal code', async () => {
      const id = await delivery();
      await complete(input(id));

      const result = await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `amend-${randomUUID()}`,
            order_type: 'delivery',
            delivery_address: {
              street: OTHER_STREET,
              house_number: OTHER_HOUSE,
              postal_code: OTHER_POSTAL,
            },
          },
          deps,
        ),
      );

      expect(result).toMatchObject({ ok: true, revision: 2 });
      const detail = await detailOf(id);
      expect(detail.total_cents).toBe(PRICE + OTHER_FEE);
      expect(detail.customer?.address).toMatchObject({
        street: OTHER_STREET,
        house_number: OTHER_HOUSE,
        postal_code: OTHER_POSTAL,
      });
    });

    it('after a change to a pickup there is nothing left to complete', async () => {
      const id = await delivery();
      const amended = await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `amend-${randomUUID()}`,
            order_type: 'pickup',
          },
          deps,
        ),
      );
      expect(amended).toMatchObject({ ok: true, revision: 2 });

      expect(await complete(input(id))).toEqual({ ok: false, error: 'not_pending' });
    });

    it('completing after an amendment keeps the new revision and its total', async () => {
      const id = await delivery();
      await amendItems(id, 2);
      const before = await receipt(id);

      expect(await complete(input(id))).toEqual({ ok: true, changed: true });

      expect(await receipt(id)).toEqual(before);
      expect(await detailOf(id)).toMatchObject({
        current_revision: 2,
        total_cents: 2 * PRICE + FEE,
      });
    });

    it('a key of the completion cannot be used for an amendment', async () => {
      const id = await delivery();
      const key = `complete-then-amend-${randomUUID()}`;
      await complete(input(id, { idempotency_key: key }));

      expect(await amendItems(id, 2, key)).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect((await detailOf(id)).current_revision).toBe(1);
    });

    it('a set total survives the completion and only the amendment clears it', async () => {
      const id = await delivery(GAP, { manual_total_cents: SET_TOTAL });
      await complete(input(id));
      expect((await detailOf(id)).total_cents).toBe(SET_TOTAL);

      await amendItems(id, 1);

      const detail = await detailOf(id);
      expect(detail.total_cents).toBe(PRICE + FEE);
      const amended = (await eventsOf(id)).find((event) => event.type === 'order.amended');
      expect(amended?.payload).toMatchObject({
        from_total_cents: SET_TOTAL,
        to_total_cents: PRICE + FEE,
        manual_total_cleared: true,
      });
    });
  });

  describe('the input', () => {
    it.each<readonly [string, Record<string, unknown>]>([
      ['a blank street', { street: '   ' }],
      ['an empty house number', { house_number: '' }],
      ['a zero width space as the street', { street: '\u200B' }],
      ['a null byte in the house number', { house_number: `${HOUSE}\u0000` }],
      ['a blank floor', { floor: '  ' }],
      ['a malformed key', { idempotency_key: 'mit leerzeichen' }],
      ['a missing key', { idempotency_key: undefined }],
      ['a malformed actor', { actor: 'Mustermann' }],
      ['a postal code', { postal_code: OTHER_POSTAL }],
      ['a district', { city_district: DISTRICT }],
    ])('%s gives invalid_input and writes nothing', async (_label, extra) => {
      const id = await delivery();
      const bad = { ...input(id), ...extra };

      // Bewusst an der Typpruefung vorbei: Geprueft wird das Laufzeit-Schema des Befehls.
      const result = await expectNothingWritten(id, () =>
        complete(bad as CompleteDeliveryAddressInput),
      );

      expect(result).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('a malformed order id gives invalid_input', async () => {
      expect(await complete(input('not-a-uuid'))).toEqual({ ok: false, error: 'invalid_input' });
    });

    it('an unknown order id gives not_found', async () => {
      expect(await complete(input(randomUUID()))).toEqual({ ok: false, error: 'not_found' });
    });
  });
});
