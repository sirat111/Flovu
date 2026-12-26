import { cancelOrder, createOrder, readTodayOrders } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedDeliveryZone,
  seedOrderableItem,
  seedOrderableTenant,
  type DbClient,
  type OrderableItem,
  type OrderableTenant,
} from '@fluvo/db/testing';
import type { CreateOrderResult, OpenOrderListItem } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POSSIBLE_DUPLICATE_OF } from '../src/call-marks.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei Merkmale der offenen Liste fuer die Annahme: Eine Lieferung ohne Rufnummer (`without_phone`), und eine Bestellung,
// die derselbe Gast binnen 15 Minuten womoeglich doppelt aufgegeben hat (`possible_duplicate_of`, die Nummer der
// frueheren). Beide berechnet der Server beim Lesen; die Rufnummer selbst steht nie in der Liste (ADR 0038). Abgelehnt
// wird nichts. Erfundene Testdaten.

const PHONE = '+49 30 23125 731';
const POSTAL = '99982';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000731';

let migrator: DbClient;
let shop: OrderableTenant;
let other: OrderableItem;
let zoneShop: OrderableTenant;

function minutes(n: number): Date {
  return new Date(TUESDAY_NOON_BERLIN.getTime() + n * 60_000);
}

interface Placed {
  readonly at?: Date;
  readonly phone?: string | null;
  readonly items?: readonly { readonly item: OrderableItem; readonly quantity: number }[];
  readonly delivery?: boolean;
  readonly channel?: 'voice' | 'manual';
}

async function place(tenant: OrderableTenant, opts: Placed = {}): Promise<string> {
  const phone = opts.phone === undefined ? PHONE : opts.phone;
  const items = opts.items ?? [{ item: tenant, quantity: 3 }];
  const channel = opts.channel ?? 'voice';
  const common = {
    channel,
    actor: channel === 'voice' ? 'voice' : STAFF,
    idempotency_key: `call-marks-${randomUUID()}`,
    items: items.map(({ item, quantity }) => ({
      item_id: item.itemId,
      variant_id: item.variantId,
      quantity,
    })),
    contact_name: 'Testkunde Zweitanruf (erfunden)',
    ...(phone === null ? {} : { contact_phone: phone }),
  };
  const result = await withTenant<CreateOrderResult>(tenant.tenantId, (tx) =>
    createOrder(
      tx,
      opts.delivery === true
        ? {
            ...common,
            order_type: 'delivery',
            delivery_address: {
              street: 'Erfundene Gasse',
              house_number: '4',
              postal_code: POSTAL,
            },
          }
        : { ...common, order_type: 'pickup' },
      fixedDeps(opts.at ?? minutes(0)),
    ),
  );
  if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
  return result.order_id;
}

async function openOrders(tenantId: string): Promise<ReadonlyMap<string, OpenOrderListItem>> {
  const page = await withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', minutes(60)));
  expect(page.incomplete).toEqual([]);
  return new Map(page.orders.map((order) => [order.id, order]));
}

async function freshShop(name: string): Promise<OrderableTenant> {
  return seedOrderableTenant(migrator, name);
}

async function menuIdOf({ tenantId }: OrderableTenant): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>('select id from menus');
    const [menu] = res.rows;
    if (menu === undefined) throw new Error('setup: no menu');
    return menu.id;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await freshShop('Liste Zweitanruf');
  const categoryId = await seedCategory(migrator, shop.tenantId, await menuIdOf(shop));
  other = await seedOrderableItem(migrator, shop.tenantId, categoryId, {
    name: 'Zweites Gericht (erfunden)',
    priceCents: 700,
  });
  zoneShop = await freshShop('Liste ohne Nummer');
  await seedDeliveryZone(migrator, zoneShop.tenantId, {
    name: 'Testviertel ohne Nummer (erfunden)',
    postalCode: POSTAL,
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('open orders: a delivery nobody can call back', () => {
  it('marks a delivery without a phone number, and only that', async () => {
    const without = await place(zoneShop, { delivery: true, phone: null });
    const withPhone = await place(zoneShop, { delivery: true });
    // Der Kern verzweigt nie nach dem Kanal; ob ein Hinweis daraus wird, entscheidet die Oberflaeche.
    const byHand = await place(zoneShop, { delivery: true, phone: null, channel: 'manual' });
    const pickup = await place(zoneShop, { phone: null });

    const orders = await openOrders(zoneShop.tenantId);

    expect(orders.get(without)).toMatchObject({ without_phone: true });
    expect(orders.get(byHand)).toMatchObject({ channel: 'manual', without_phone: true });
    expect(orders.get(withPhone)).not.toHaveProperty('without_phone');
    expect(orders.get(pickup)).not.toHaveProperty('without_phone');
    expect(JSON.stringify([...orders.values()])).not.toContain('23125');
  });
});

describe('open orders: the same guest ordered the same again', () => {
  it('names the earlier order at the later one within 15 minutes, in any notation of the number', async () => {
    const first = await place(shop, { at: minutes(0) });
    const second = await place(shop, { at: minutes(15), phone: '030 23125731' });

    const orders = await openOrders(shop.tenantId);

    expect(orders.get(second)).toMatchObject({
      possible_duplicate_of: orders.get(first)?.order_number,
    });
    expect(orders.get(first)).not.toHaveProperty('possible_duplicate_of');
  });

  it('compares the whole order: dishes, sizes and how many of each', async () => {
    const tenant = shop;
    const both = [
      { item: tenant, quantity: 1 },
      { item: other, quantity: 2 },
    ];
    const phone = '+49 30 23125 732';
    const first = await place(tenant, { at: minutes(0), phone, items: both });
    const reordered = await place(tenant, { at: minutes(5), phone, items: [...both].reverse() });
    const fewer = await place(tenant, {
      at: minutes(6),
      phone,
      items: [
        { item: tenant, quantity: 1 },
        { item: other, quantity: 1 },
      ],
    });
    const single = await place(tenant, {
      at: minutes(7),
      phone,
      items: [{ item: tenant, quantity: 1 }],
    });

    const orders = await openOrders(tenant.tenantId);

    expect(orders.get(reordered)?.possible_duplicate_of).toBe(orders.get(first)?.order_number);
    expect(orders.get(fewer)).not.toHaveProperty('possible_duplicate_of');
    expect(orders.get(single)).not.toHaveProperty('possible_duplicate_of');
  });

  it('says nothing after more than 15 minutes, for another number or without one', async () => {
    const tenant = await freshShop('Liste kein Zweitanruf');
    await place(tenant, { at: minutes(0) });
    await place(tenant, { at: minutes(0), phone: null });
    const late = await place(tenant, { at: minutes(15.1) });
    const stranger = await place(tenant, { at: minutes(5), phone: '+49 30 23125 733' });
    const hidden = await place(tenant, { at: minutes(5), phone: null });

    const orders = await openOrders(tenant.tenantId);

    for (const id of [late, stranger, hidden]) {
      expect(orders.get(id)).not.toHaveProperty('possible_duplicate_of');
    }
  });

  it('says nothing when the earlier order was cancelled', async () => {
    const tenant = await freshShop('Liste Zweitanruf nach Storno');
    const first = await place(tenant, { at: minutes(0) });
    const cancelled = await withTenant(tenant.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: first,
          idempotency_key: `cancel-${randomUUID()}`,
          reason: 'kunde_abgesagt',
          role: 'owner',
          actor: STAFF,
        },
        fixedDeps(minutes(2)),
      ),
    );
    expect(cancelled).toMatchObject({ ok: true });
    const second = await place(tenant, { at: minutes(5) });

    expect((await openOrders(tenant.tenantId)).get(second)).not.toHaveProperty(
      'possible_duplicate_of',
    );
  });

  it('two restaurants: the order in A is no duplicate of the same order in B', async () => {
    const a = await freshShop('Liste Zweitanruf A');
    const b = await freshShop('Liste Zweitanruf B');
    await place(a, { at: minutes(0) });
    const inB = await place(b, { at: minutes(5) });

    expect((await openOrders(b.tenantId)).get(inB)).not.toHaveProperty('possible_duplicate_of');
  });
});

// Eine Nummer kann an sehr vielen alten Bestellungen haengen, etwa die eigene des Restaurants als Lueckenfueller. Die
// offene Liste laedt staendig; suchte sie ueber den Rufnummern-Index, laese sie je offener Bestellung den Altbestand
// dieser Nummer. Verglichen wird die Nummer deshalb erst an den wenigen Bestellungen des Zeitfensters.
describe('open orders: the duplicate hint never searches old orders by phone number', () => {
  it('compares the number only on the orders of the time window', async () => {
    const plan = await withTenant(shop.tenantId, (tx) =>
      tx.execute<{ 'QUERY PLAN': string }>(sql`
        explain select ${POSSIBLE_DUPLICATE_OF}
          from orders o
          join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id`),
    );
    const compared = plan.rows
      .map((row) => row['QUERY PLAN'])
      .filter((line) => line.includes('contact_phone_key ='));
    expect(compared).toHaveLength(1);
    expect(compared[0]).toContain('Filter: ((p.contact_phone_key = d.contact_phone_key)');
  });
});
