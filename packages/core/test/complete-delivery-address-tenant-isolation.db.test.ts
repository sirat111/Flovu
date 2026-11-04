import { completeDeliveryAddress, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CompleteDeliveryAddressInput } from '@fluvo/schemas';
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

// Zwei Tenants: B schreibt auf eine Bestellung von A. Unter B sieht RLS die Zeile nicht, die Antwort
// gleicht der fuer eine unbekannte ID, und bei A aendert sich nichts. Der Schluessel gilt je Tenant.
// Der direkte Schreibversuch laeuft unter der Laufzeitrolle `fluvo_app`, sonst griffe RLS nicht.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000037a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000037b';
const POSTAL = '99Q41';
const STREET = 'Nachtragsgasse (erfunden)';
const HOUSE = '77Q';
const FOREIGN_STREET = 'Fremdgasse (erfunden)';
const FOREIGN_HOUSE = '66Q';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface OrderState {
  readonly street: string | null;
  readonly house: string | null;
  readonly events: readonly string[];
}

describe('completeDeliveryAddress honours tenant isolation', () => {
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
      name: `Test-Pizzeria Nachtrag ${label} (erfunden)`,
    });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: `Zone ${label} (erfunden)`,
      deliveryFeeCents: 300,
      minOrderCents: 0,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function gapOrder(f: Fixture, actor: string): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor,
          idempotency_key: `complete-iso-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
          delivery_address: { postal_code: POSTAL },
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    actor: string,
    extra: Partial<CompleteDeliveryAddressInput> = {},
  ): CompleteDeliveryAddressInput {
    return {
      order_id: orderId,
      role: 'owner',
      actor,
      idempotency_key: `complete-iso-${randomUUID()}`,
      street: FOREIGN_STREET,
      house_number: FOREIGN_HOUSE,
      ...extra,
    };
  }

  async function stateOf(f: Fixture, orderId: string): Promise<OrderState> {
    return runAsTenant(reader, f.tenantId, async () => {
      const details = await reader.query<{ street: string | null; house: string | null }>(
        `select delivery_street as street, delivery_house_number as house
           from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      const row = details.rows[0];
      if (row === undefined) throw new Error('Kundenzeile fehlt');
      return { street: row.street, house: row.house, events: events.rows.map((e) => e.type) };
    });
  }

  it("B on A's order gets not_found, identical to an unknown id, and A stays untouched", async () => {
    const orderA = await gapOrder(a, STAFF_A);

    const foreign = await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(orderA, STAFF_B), deps),
    );
    const unknown = await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(randomUUID(), STAFF_B), deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect(foreign).toEqual(unknown);
    expect(await stateOf(a, orderA)).toEqual({
      street: null,
      house: null,
      events: ['order.created'],
    });

    // Positivkontrolle: Dieselbe Bestellung nimmt den Nachtrag von A an.
    const own = await withTenant(a.tenantId, (tx) =>
      completeDeliveryAddress(
        tx,
        command(orderA, STAFF_A, { street: STREET, house_number: HOUSE }),
        deps,
      ),
    );
    expect(own).toEqual({ ok: true, changed: true });
    expect(await stateOf(a, orderA)).toEqual({
      street: STREET,
      house: HOUSE,
      events: ['order.created', 'order.delivery_address_completed'],
    });
  });

  it("a key of A used by B on A's order is still not_found, not a replay", async () => {
    const orderA = await gapOrder(a, STAFF_A);
    const key = `complete-iso-shared-${randomUUID()}`;
    await withTenant(a.tenantId, (tx) =>
      completeDeliveryAddress(
        tx,
        command(orderA, STAFF_A, { idempotency_key: key, street: STREET, house_number: HOUSE }),
        deps,
      ),
    );

    const foreign = await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(orderA, STAFF_B, { idempotency_key: key }), deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect((await stateOf(a, orderA)).street).toBe(STREET);
  });

  // Der Schluessel trifft in B ein eigenes Ereignis. Liefe die Suche vor der Sperre, gaebe es hier 500
  // statt 404, und das verriete, dass die fremde Bestellung existiert.
  it("B with a key of its own on A's order is not_found, not an error", async () => {
    const orderA = await gapOrder(a, STAFF_A);
    const orderB = await gapOrder(b, STAFF_B);
    const key = `complete-iso-own-${randomUUID()}`;
    await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(orderB, STAFF_B, { idempotency_key: key }), deps),
    );

    const foreign = await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(orderA, STAFF_B, { idempotency_key: key }), deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect((await stateOf(a, orderA)).street).toBeNull();
  });

  it('the same key in both tenants is two actions, each on its own order', async () => {
    const orderA = await gapOrder(a, STAFF_A);
    const orderB = await gapOrder(b, STAFF_B);
    const key = `complete-iso-both-${randomUUID()}`;

    const inA = await withTenant(a.tenantId, (tx) =>
      completeDeliveryAddress(
        tx,
        command(orderA, STAFF_A, { idempotency_key: key, street: STREET, house_number: HOUSE }),
        deps,
      ),
    );
    const inB = await withTenant(b.tenantId, (tx) =>
      completeDeliveryAddress(tx, command(orderB, STAFF_B, { idempotency_key: key }), deps),
    );

    expect(inA).toEqual({ ok: true, changed: true });
    expect(inB).toEqual({ ok: true, changed: true });
    expect((await stateOf(a, orderA)).street).toBe(STREET);
    expect((await stateOf(b, orderB)).street).toBe(FOREIGN_STREET);
  });

  it('the runtime role under B can neither see nor change the row of A', async () => {
    const orderA = await gapOrder(a, STAFF_A);

    const direct = async (tenantId: string, street: string | null) =>
      runAsTenant(reader, tenantId, async () => {
        const seen = await reader.query(
          `select delivery_street from order_customer_details where order_id = $1`,
          [orderA],
        );
        const written = await reader.query(
          `update order_customer_details set delivery_street = $2 where order_id = $1`,
          [orderA, street],
        );
        return { seen: seen.rows.length, written: written.rowCount };
      });

    expect(await direct(b.tenantId, FOREIGN_STREET)).toEqual({ seen: 0, written: 0 });
    expect((await stateOf(a, orderA)).street).toBeNull();
    // Gegenprobe: Dieselbe Anweisung trifft die Zeile unter A, sie schreibt den alten Wert zurueck.
    expect(await direct(a.tenantId, null)).toEqual({ seen: 1, written: 1 });
  });
});
