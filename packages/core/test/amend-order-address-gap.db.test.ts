import { amendOrder, createOrder, readOrderDetail } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import type { AmendOrderInput, AmendOrderResult, CreateOrderInput } from '@fluvo/schemas';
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

// `amendOrder` bleibt bei der strengen Adresse (ADR 0040, Nachtrag 2026-11-04): Wer beim Ändern eine
// Adresse schickt, schickt sie vollständig. Eine Bestellung, die mit Lücke entstand, bleibt aber
// änderbar. Die Rechnung kommt aus der PLZ, die Lücke sperrt nichts.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000278';

// Keine Hex-Zeichen: Die Suche im ganzen Ereignis kann nicht zufällig in einer UUID treffen.
const POSTAL = '99Z11';
const OTHER_POSTAL = '99Z12';
const STREET = 'Nachtragsweg (erfunden)';
const HOUSE = '9Z';
const PRICE = 1500;
const FEE = 250;
const OTHER_FEE = 600;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly zoneId: string;
  readonly otherZoneId: string;
}

const FULL = { street: STREET, house_number: HOUSE, postal_code: POSTAL } as const;

describe('amendOrder — a delivery address with a gap', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Ändern ${label} (erfunden)` });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Eins (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: POSTAL });
    const otherZoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Zwei (erfunden)',
      deliveryFeeCents: OTHER_FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, otherZoneId, { postalCode: OTHER_POSTAL });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
    return { tenantId: tenant.id, itemId, variantId, zoneId, otherZoneId };
  }

  function base(f: Fixture) {
    return {
      channel: 'manual',
      actor: ANNAHME,
      idempotency_key: `amend-gap-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
    } as const;
  }

  async function created(f: Fixture, order: CreateOrderInput): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) => createOrder(tx, order, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function gapDelivery(
    f: Fixture,
    address: { readonly postal_code: string } = { postal_code: POSTAL },
  ) {
    return created(f, { ...base(f), order_type: 'delivery', delivery_address: address });
  }

  function pickup(f: Fixture) {
    return created(f, { ...base(f), order_type: 'pickup' });
  }

  function amendInput(orderId: string) {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: ANNAHME,
      idempotency_key: `amend-${randomUUID()}`,
    } as const;
  }

  function amend(f: Fixture, input: AmendOrderInput): Promise<AmendOrderResult> {
    return withTenant(f.tenantId, (tx) => amendOrder(tx, input, deps));
  }

  // Bewusst an den Typen vorbei: Geprüft wird die Grenze des Befehls, nicht der Aufrufer.
  function toDelivery(orderId: string, address: unknown): AmendOrderInput {
    const input: unknown = {
      ...amendInput(orderId),
      order_type: 'delivery',
      delivery_address: address,
    };
    return input as AmendOrderInput;
  }

  type Snapshot = {
    readonly current_revision: number;
    readonly order_type: string;
    readonly delivery_zone_id: string | null;
    readonly delivery_fee_cents: number | null;
    readonly total_cents: number;
    readonly delivery_street: string | null;
    readonly delivery_house_number: string | null;
    readonly delivery_postal_code: string | null;
    readonly events: string;
    readonly revisions: string;
  };

  async function snapshot(tenantId: string, orderId: string): Promise<Snapshot | undefined> {
    return withTenant(tenantId, async (tx) => {
      const res = await tx.execute<Snapshot>(sql`
        select o.current_revision, o.order_type, o.delivery_zone_id, o.delivery_fee_cents,
               o.total_cents, d.delivery_street, d.delivery_house_number, d.delivery_postal_code,
               (select count(*) from order_events e where e.order_id = o.id)::text as events,
               (select count(*) from order_revisions r where r.order_id = o.id)::text as revisions
          from orders o
          left join order_customer_details d on d.order_id = o.id
         where o.id = ${orderId}
      `);
      return res.rows[0];
    });
  }

  async function pendingOf(tenantId: string, orderId: string): Promise<unknown> {
    const result = await withTenant(tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!result.ok) throw new Error(`Detail nicht lesbar: ${result.reason}`);
    return result.detail.delivery_address_pending;
  }

  describe('rejects', () => {
    it.each([
      ['neither street nor house number', { postal_code: POSTAL }],
      ['a street only', { postal_code: POSTAL, street: STREET }],
      ['a house number only', { postal_code: POSTAL, house_number: HOUSE }],
    ])('a switch to delivery with %s, nothing changes', async (_label, address) => {
      const f = await seedFixture('Wechsel');
      const id = await pickup(f);
      const before = await snapshot(f.tenantId, id);

      expect(await amend(f, toDelivery(id, address))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await snapshot(f.tenantId, id)).toEqual(before);
    });

    it.each([
      ['street', { ...FULL, street: '   ' }],
      ['house number', { ...FULL, house_number: ' \t ' }],
      ['postal code', { ...FULL, postal_code: '  ' }],
      ['district', { ...FULL, city_district: '  ' }],
      ['floor', { ...FULL, floor: '  ' }],
    ])('nothing but whitespace in the %s, nothing changes', async (_label, address) => {
      const f = await seedFixture('Leerraum');
      const id = await pickup(f);
      const before = await snapshot(f.tenantId, id);

      expect(await amend(f, toDelivery(id, address))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await snapshot(f.tenantId, id)).toEqual(before);
    });

    it.each([
      ['a zero width space as the street', { ...FULL, street: '\u200B' }],
      ['a null byte in the street', { ...FULL, street: 'Weg\u0000 1' }],
      ['a word joiner as the house number', { ...FULL, house_number: '\u2060' }],
    ])('%s, nothing changes', async (_label, address) => {
      const f = await seedFixture('unsichtbar');
      const id = await pickup(f);
      const before = await snapshot(f.tenantId, id);

      expect(await amend(f, toDelivery(id, address))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await snapshot(f.tenantId, id)).toEqual(before);
    });

    it('null in the street', async () => {
      const f = await seedFixture('null');
      const id = await pickup(f);

      expect(await amend(f, toDelivery(id, { ...FULL, street: null }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('a gap on an order that already has a gap, it stays as it was', async () => {
      const f = await seedFixture('Lücke');
      const id = await gapDelivery(f);
      const before = await snapshot(f.tenantId, id);

      expect(await amend(f, toDelivery(id, { postal_code: OTHER_POSTAL }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });

      expect(await snapshot(f.tenantId, id)).toEqual(before);
      expect(await pendingOf(f.tenantId, id)).toBe(true);
    });
  });

  describe('an order that was created with a gap', () => {
    it('takes the complete address: the gap closes, no longer pending', async () => {
      const f = await seedFixture('voll');
      const id = await gapDelivery(f);
      expect(await pendingOf(f.tenantId, id)).toBe(true);

      const result = await amend(f, toDelivery(id, FULL));

      expect(result).toMatchObject({ ok: true, revision: 2, changed: true, status: 'received' });
      expect(await snapshot(f.tenantId, id)).toMatchObject({
        current_revision: 2,
        order_type: 'delivery',
        delivery_zone_id: f.zoneId,
        delivery_fee_cents: FEE,
        total_cents: PRICE + FEE,
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_postal_code: POSTAL,
      });
      expect(await pendingOf(f.tenantId, id)).toBe(false);
    });

    it('takes a complete address elsewhere: zone and fee follow the new postal code', async () => {
      const f = await seedFixture('anderswo');
      const id = await gapDelivery(f);

      const result = await amend(f, toDelivery(id, { ...FULL, postal_code: OTHER_POSTAL }));

      expect(result.ok).toBe(true);
      expect(await snapshot(f.tenantId, id)).toMatchObject({
        delivery_zone_id: f.otherZoneId,
        delivery_fee_cents: OTHER_FEE,
        total_cents: PRICE + OTHER_FEE,
        delivery_postal_code: OTHER_POSTAL,
      });
    });

    it('stores the amended address trimmed', async () => {
      const f = await seedFixture('getrimmt');
      const id = await gapDelivery(f);

      const result = await amend(
        f,
        toDelivery(id, {
          street: `  ${STREET} `,
          house_number: ` ${HOUSE}\t`,
          postal_code: ` ${POSTAL} `,
        }),
      );

      expect(result.ok).toBe(true);
      expect(await snapshot(f.tenantId, id)).toMatchObject({
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_postal_code: POSTAL,
      });
    });

    it('takes new positions without an address: zone and fee stay, the gap stays', async () => {
      const f = await seedFixture('Positionen');
      const id = await gapDelivery(f);

      const result = await amend(f, {
        ...amendInput(id),
        items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 2 }],
      });

      expect(result).toMatchObject({ ok: true, revision: 2, changed: true });
      expect(await snapshot(f.tenantId, id)).toMatchObject({
        delivery_zone_id: f.zoneId,
        delivery_fee_cents: FEE,
        total_cents: 2 * PRICE + FEE,
        delivery_street: null,
        delivery_house_number: null,
        delivery_postal_code: POSTAL,
      });
      expect(await pendingOf(f.tenantId, id)).toBe(true);
    });

    it('switches to pickup: no fee, nothing pending; back to delivery needs the full address', async () => {
      const f = await seedFixture('Abholung');
      const id = await gapDelivery(f);

      const toPickup = await amend(f, { ...amendInput(id), order_type: 'pickup' });

      expect(toPickup.ok).toBe(true);
      expect(await snapshot(f.tenantId, id)).toMatchObject({
        order_type: 'pickup',
        delivery_zone_id: null,
        delivery_fee_cents: null,
        total_cents: PRICE,
      });
      expect(await pendingOf(f.tenantId, id)).toBe(false);

      expect(await amend(f, toDelivery(id, { postal_code: POSTAL }))).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect((await amend(f, toDelivery(id, FULL))).ok).toBe(true);
      expect(await pendingOf(f.tenantId, id)).toBe(false);
    });

    it('never writes the address into the event', async () => {
      const f = await seedFixture('Ereignis');
      const id = await gapDelivery(f);

      await amend(f, toDelivery(id, FULL));

      const json = await withTenant(f.tenantId, async (tx) => {
        const res = await tx.execute<{ type: string; payload: unknown }>(
          sql`select type, payload from order_events where order_id = ${id}`,
        );
        return JSON.stringify(res.rows);
      });
      expect(json).toContain('order.amended');
      for (const forbidden of [STREET, HOUSE, POSTAL]) {
        expect(json, `Ereignis enthält Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    });

    it('the same amendment twice gives one revision and one event', async () => {
      const f = await seedFixture('zweimal');
      const id = await gapDelivery(f);
      const input = toDelivery(id, FULL);

      const first = await amend(f, input);
      const second = await amend(f, input);

      expect(first).toMatchObject({ ok: true, changed: true, revision: 2 });
      expect(second).toMatchObject({ ok: true, changed: false, revision: 2 });
      expect(await snapshot(f.tenantId, id)).toMatchObject({ events: '2', revisions: '2' });
    });

    it('two-tenant: B cannot amend the gap of A, and it stays as it was', async () => {
      const a = await seedFixture('iso-A');
      const b = await seedFixture('iso-B');
      const id = await gapDelivery(a);
      const before = await snapshot(a.tenantId, id);

      expect(await amend(b, toDelivery(id, FULL))).toEqual({ ok: false, error: 'not_found' });

      expect(await snapshot(a.tenantId, id)).toEqual(before);
      expect(await pendingOf(a.tenantId, id)).toBe(true);
    });
  });
});
