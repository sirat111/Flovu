import { amendOrder, createOrder, readOrderDetail } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { OrderDetailSchema, type AmendOrderInput, type CreateOrderInput } from '@fluvo/schemas';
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

// FA-11-T14: Eine reine Adressaenderung an einer Lieferung ist `amendOrder` mit `order_type: 'delivery'`
// und voller Adresse (ADR 0022 Punkt 8): neue Fassung, Zone und Gebuehr vom Server. Die Adresse steht nur
// in der Klasse-a-Zeile, nie im Ereignis (Regel 8). Geschrieben und nachgelesen als `fluvo_app`.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000714';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-000000000715';

// Keine Hex-Zeichen: Die Suche im ganzen Ereignis kann nicht zufaellig in einer UUID oder Zeit treffen.
const NORTH_POSTAL = '99R71';
const SOUTH_POSTAL = '99R72';
const OUTSIDE_POSTAL = '99R79';
const STREET = 'Alte Probegasse (erfunden)';
const HOUSE = '11R';
const NEW_STREET = 'Neue Probegasse (erfunden)';
const NEW_HOUSE = '22R';
const NEW_DISTRICT = 'Probeviertel Sued (erfunden)';
const NEW_FLOOR = 'Hinterhaus (erfunden)';
const ADDRESS_PARTS = [
  NORTH_POSTAL,
  SOUTH_POSTAL,
  STREET,
  HOUSE,
  NEW_STREET,
  NEW_HOUSE,
  NEW_DISTRICT,
  NEW_FLOOR,
];

const PRICE = 1500;
const NORTH_FEE = 250;
const SOUTH_FEE = 400;
const SOUTH_MIN = 2000;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly northZone: string;
  readonly southZone: string;
}

interface HeadRow {
  readonly current_revision: string;
  readonly order_type: string;
  readonly status: string;
  readonly delivery_zone_id: string | null;
  readonly delivery_fee_cents: string | null;
  readonly subtotal_cents: string;
  readonly total_cents: string;
}

describe('amendOrder changes the address of a delivery', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A');
    b = await seedFixture('B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Adresse ${label} (erfunden)`,
    });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const northZone = await seedDeliveryZone(migrator, tenant.id, {
      name: `Zone Nord ${label} (erfunden)`,
      deliveryFeeCents: NORTH_FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, northZone, { postalCode: NORTH_POSTAL });
    const southZone = await seedDeliveryZone(migrator, tenant.id, {
      name: `Zone Sued ${label} (erfunden)`,
      deliveryFeeCents: SOUTH_FEE,
      minOrderCents: SOUTH_MIN,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, southZone, { postalCode: SOUTH_POSTAL });
    return { tenantId: tenant.id, itemId, variantId, northZone, southZone };
  }

  async function delivery(f: Fixture): Promise<string> {
    const order: CreateOrderInput = {
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `address-order-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1, note: 'ohne Zwiebeln' }],
      order_type: 'delivery',
      delivery_address: { street: STREET, house_number: HOUSE, postal_code: NORTH_POSTAL },
    };
    const result = await withTenant(f.tenantId, (tx) => createOrder(tx, order, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function changeTo(
    orderId: string,
    postal: string,
    extra: Partial<Extract<AmendOrderInput, { order_type: 'delivery' }>['delivery_address']> = {},
    key = `address-${randomUUID()}`,
  ): AmendOrderInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: key,
      order_type: 'delivery',
      delivery_address: {
        street: NEW_STREET,
        house_number: NEW_HOUSE,
        postal_code: postal,
        ...extra,
      },
    };
  }

  async function headOf(f: Fixture, orderId: string): Promise<HeadRow> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<HeadRow>(
        `select current_revision::text, order_type, status, delivery_zone_id,
                delivery_fee_cents::text, subtotal_cents::text, total_cents::text
           from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return row;
    });
  }

  async function amendedOf(f: Fixture, orderId: string): Promise<readonly unknown[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ payload: unknown }>(
        `select payload from order_events where order_id = $1 and type = 'order.amended' order by seq`,
        [orderId],
      );
      return res.rows.map((row) => row.payload);
    });
  }

  async function detailOf(f: Fixture, orderId: string) {
    const result = await withTenant(f.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!result.ok) throw new Error(`Detail nicht lesbar: ${result.reason}`);
    return OrderDetailSchema.parse(result.detail);
  }

  it('FA-11-T14: a new postal code gives a new revision, zone, fee and total, with from and to', async () => {
    const id = await delivery(a);

    const result = await withTenant(a.tenantId, (tx) =>
      amendOrder(tx, changeTo(id, SOUTH_POSTAL, { city_district: NEW_DISTRICT }), deps),
    );

    expect(result).toEqual({
      ok: true,
      order_id: id,
      revision: 2,
      status: 'received',
      changed: true,
      // Warenwert 15,00 EUR unter dem Mindestwert der neuen Zone: nur Warnung (FA-11).
      warnings: ['below_minimum_order'],
    });
    expect(await headOf(a, id)).toEqual({
      current_revision: '2',
      order_type: 'delivery',
      status: 'received',
      delivery_zone_id: a.southZone,
      delivery_fee_cents: String(SOUTH_FEE),
      subtotal_cents: String(PRICE),
      total_cents: String(PRICE + SOUTH_FEE),
    });
    expect(await amendedOf(a, id)).toEqual([
      expect.objectContaining({
        from_revision: 1,
        to_revision: 2,
        from_total_cents: PRICE + NORTH_FEE,
        to_total_cents: PRICE + SOUTH_FEE,
      }),
    ]);
    const detail = await detailOf(a, id);
    expect(detail.customer?.address).toEqual({
      street: NEW_STREET,
      house_number: NEW_HOUSE,
      postal_code: SOUTH_POSTAL,
      city_district: NEW_DISTRICT,
      floor: null,
    });
  });

  it('the same zone gives a new revision with the same total', async () => {
    const id = await delivery(a);

    const result = await withTenant(a.tenantId, (tx) =>
      amendOrder(tx, changeTo(id, NORTH_POSTAL, { floor: NEW_FLOOR }), deps),
    );

    expect(result).toMatchObject({ ok: true, revision: 2, changed: true, warnings: [] });
    expect(await headOf(a, id)).toMatchObject({
      current_revision: '2',
      delivery_zone_id: a.northZone,
      total_cents: String(PRICE + NORTH_FEE),
    });
    expect(await amendedOf(a, id)).toEqual([
      expect.objectContaining({
        from_total_cents: PRICE + NORTH_FEE,
        to_total_cents: PRICE + NORTH_FEE,
      }),
    ]);
    expect((await detailOf(a, id)).customer?.address).toMatchObject({
      street: NEW_STREET,
      floor: NEW_FLOOR,
    });
  });

  it('positions and their notes are carried into the new revision', async () => {
    const id = await delivery(a);

    await withTenant(a.tenantId, (tx) => amendOrder(tx, changeTo(id, SOUTH_POSTAL), deps));

    const detail = await detailOf(a, id);
    expect(detail.positions).toHaveLength(1);
    expect(detail.positions[0]).toMatchObject({ quantity: 1, note: 'ohne Zwiebeln' });
  });

  it('no address part stands anywhere in the log of the order', async () => {
    const id = await delivery(a);

    await withTenant(a.tenantId, (tx) =>
      amendOrder(
        tx,
        changeTo(id, SOUTH_POSTAL, { city_district: NEW_DISTRICT, floor: NEW_FLOOR }),
        deps,
      ),
    );

    const all = await runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ row: unknown }>(
        `select to_jsonb(e) as row from order_events e where e.order_id = $1`,
        [id],
      );
      return JSON.stringify(res.rows);
    });
    // Gegenprobe: Die Suche laeuft ueber die Ereignisse dieser Bestellung, nicht ueber nichts.
    expect(all).toContain('order.amended');
    for (const forbidden of ADDRESS_PARTS) {
      expect(all, `Log enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('outside all zones is rejected and nothing is written', async () => {
    const id = await delivery(a);
    const before = await headOf(a, id);

    const result = await withTenant(a.tenantId, (tx) =>
      amendOrder(tx, changeTo(id, OUTSIDE_POSTAL), deps),
    );

    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
    expect(await headOf(a, id)).toEqual(before);
    expect(await amendedOf(a, id)).toEqual([]);
    expect((await detailOf(a, id)).customer?.address?.street).toBe(STREET);
  });

  it('the same key twice gives one revision and one event', async () => {
    const id = await delivery(a);
    const command = changeTo(id, SOUTH_POSTAL);

    await withTenant(a.tenantId, (tx) => amendOrder(tx, command, deps));
    const repeat = await withTenant(a.tenantId, (tx) => amendOrder(tx, command, deps));

    expect(repeat).toMatchObject({ ok: true, revision: 2, changed: false });
    expect(await amendedOf(a, id)).toHaveLength(1);
  });

  it("B on A's order gets not_found and A stays untouched, the same command works for A", async () => {
    const orderA = await delivery(a);
    const before = await headOf(a, orderA);

    const foreign = await withTenant(b.tenantId, (tx) =>
      amendOrder(tx, { ...changeTo(orderA, SOUTH_POSTAL), actor: STAFF_B }, deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect(await headOf(a, orderA)).toEqual(before);
    expect((await detailOf(a, orderA)).customer?.address?.street).toBe(STREET);

    const own = await withTenant(a.tenantId, (tx) =>
      amendOrder(tx, changeTo(orderA, SOUTH_POSTAL), deps),
    );
    expect(own).toMatchObject({ ok: true, revision: 2 });
  });
});
