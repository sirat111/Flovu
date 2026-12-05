import { amendOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AmendOrderInputSchema,
  CreateOrderInputSchema,
  type AmendOrderInput,
  type CreateOrderInput,
  type DeliveryAddress,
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
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// `order.amended` trägt ein personenfreies Merkmal `address_changed` (ADR 0022 Punkt 9): Ein Pflicht-Hinweis für den
// Fahrer-Bon muss wissen, ob die Adresse auf dem Papier noch stimmt, und die Adresse ist nicht versioniert. Nur das
// Merkmal, nie ein Teil der Adresse. Geschrieben und nachgelesen als `fluvo_app`. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000731';

const POSTAL = '99Q71';
const STREET = 'Merkmalweg (erfunden)';
const HOUSE = '3Q';
const PRICE = 1500;

const ADDRESS: DeliveryAddress = { street: STREET, house_number: HOUSE, postal_code: POSTAL };

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('order.amended records whether the delivery address changed', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  async function seedRestaurant(name: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const zone = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Merkmal (erfunden)',
      deliveryFeeCents: 200,
      minOrderCents: 0,
    });
    await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
    return { tenantId: tenant.id, itemId, variantId };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedRestaurant('Test-Pizzeria Merkmal (erfunden)');
    b = await seedRestaurant('Test-Pizzeria Merkmal B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function created(order: Partial<CreateOrderInput>, f: Fixture = a): Promise<string> {
    // Die Bestellart kommt aus `order`; das Schema prüft die zusammengesetzte Eingabe.
    const input = CreateOrderInputSchema.parse({
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `merkmal-order-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      ...order,
    });
    const result = await withTenant(f.tenantId, (tx) => createOrder(tx, input, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(orderId: string, rest: Partial<AmendOrderInput>): AmendOrderInput {
    // Bestellart und Adresse kommen aus `rest`; das Schema prüft die zusammengesetzte Eingabe.
    return AmendOrderInputSchema.parse({
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `merkmal-${randomUUID()}`,
      ...rest,
    });
  }

  async function amend(input: AmendOrderInput): Promise<void> {
    const result = await withTenant(a.tenantId, (tx) => amendOrder(tx, input, deps));
    if (!result.ok) throw new Error(`Aenderung abgelehnt: ${result.error}`);
  }

  async function flags(orderId: string): Promise<readonly unknown[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ flag: unknown }>(
        `select payload -> 'address_changed' as flag from order_events
          where order_id = $1 and type = 'order.amended' order by seq`,
        [orderId],
      );
      return res.rows.map((row) => row.flag);
    });
  }

  it('another street gives address_changed: true', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(
      command(id, {
        order_type: 'delivery',
        delivery_address: { ...ADDRESS, street: 'Anderer Merkmalweg (erfunden)' },
      }),
    );

    expect(await flags(id)).toEqual([true]);
  });

  it('only a floor added gives address_changed: true', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(
      command(id, {
        order_type: 'delivery',
        delivery_address: { ...ADDRESS, floor: 'Hinterhaus (erfunden)' },
      }),
    );

    expect(await flags(id)).toEqual([true]);
  });

  it('the same address sent again gives address_changed: false', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(command(id, { order_type: 'delivery', delivery_address: ADDRESS }));

    expect(await flags(id)).toEqual([false]);
  });

  it('new positions without an address give address_changed: false', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(
      command(id, { items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 2 }] }),
    );

    expect(await flags(id)).toEqual([false]);
  });

  it('a full address on a delivery that had only the postal code gives address_changed: true', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: { postal_code: POSTAL } });

    await amend(command(id, { order_type: 'delivery', delivery_address: ADDRESS }));

    expect(await flags(id)).toEqual([true]);
  });

  it('two restaurants: the new address standing on an order of B does not count as unchanged for A', async () => {
    const moved = { ...ADDRESS, street: 'Nachbarweg (erfunden)' };
    await created({ order_type: 'delivery', delivery_address: moved }, b);
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(command(id, { order_type: 'delivery', delivery_address: moved }));

    expect(await flags(id)).toEqual([true]);
  });

  it('the flag is the only new field, and no part of the address stands in the event', async () => {
    const id = await created({ order_type: 'delivery', delivery_address: ADDRESS });

    await amend(
      command(id, {
        order_type: 'delivery',
        delivery_address: { ...ADDRESS, house_number: '4Q' },
      }),
    );

    const text = await runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ row: unknown }>(
        `select to_jsonb(e) as row from order_events e where e.order_id = $1`,
        [id],
      );
      return JSON.stringify(res.rows);
    });
    expect(text).toContain('address_changed');
    for (const part of [STREET, '4Q', HOUSE, POSTAL]) expect(text).not.toContain(part);
  });
});
