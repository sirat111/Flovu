import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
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

// „Adresse merken?" (FA-05 T1–T3, ADR 0066 Abschnitt 1): Nur bei „Ja", Lieferung und
// vorhandener Rufnummer entsteht oder erneuert sich im selben Schritt wie die Bestellung ein Kundeneintrag je
// Restaurant, die Bestellung verweist darauf, und `consent.recorded` haelt die Antwort personenfrei fest. Bei
// „Nein", „nicht gefragt", Abholung oder ohne Rufnummer entsteht kein Eintrag. Geschrieben als `fluvo_app` ueber
// `withTenant`, gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000201';
const POSTAL = '99Q01';
const LATER = new Date(TUESDAY_NOON_BERLIN.getTime() + 60 * 60 * 1000);

interface CustomerRow {
  readonly id: string;
  readonly phone_display: string;
  readonly phone_key: string;
  readonly name: string | null;
  readonly street: string | null;
  readonly house_number: string | null;
  readonly postal_code: string | null;
  readonly city_district: string | null;
  readonly floor: string | null;
  readonly consent_logged_at: Date;
  readonly created_at: Date;
  readonly last_order_at: Date | null;
  readonly last_taken_over_at: Date | null;
}

interface DetailsLink {
  readonly customer_id: string | null;
  readonly contact_phone_key: string | null;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
}

describe('createOrder — remember the customer ("remember address?")', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Merken (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const tree = await seedMenuTree(migrator, tenantId);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
      priceCents: 1500,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenantId, {
      name: 'Zone Merken (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZonePostalCode(migrator, tenantId, zoneId, POSTAL);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function delivery(
    phone: string | undefined,
    extra: Partial<Extract<CreateOrderInput, { order_type: 'delivery' }>> = {},
  ): CreateOrderInput {
    return {
      order_type: 'delivery',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `remember-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkundin Merken (erfunden)',
      ...(phone === undefined ? {} : { contact_phone: phone }),
      delivery_address: {
        street: 'Merkgasse (erfunden)',
        house_number: '12Q',
        postal_code: POSTAL,
        city_district: 'Merkviertel (erfunden)',
        floor: '3. OG (erfunden)',
      },
      ...extra,
    };
  }

  async function create(input: CreateOrderInput, now: Date = TUESDAY_NOON_BERLIN) {
    const result = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(tx, input, fixedDeps(now)),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  async function customersWithKey(phoneKey: string): Promise<readonly CustomerRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<CustomerRow>(
        `select id, phone_display, phone_key, name, street, house_number, postal_code, city_district, floor,
                consent_logged_at, created_at, last_order_at, last_taken_over_at
           from customers where phone_key = $1`,
        [phoneKey],
      );
      return res.rows;
    });
  }

  async function linkOf(orderId: string): Promise<DetailsLink | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<DetailsLink>(
        `select customer_id, contact_phone_key from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  async function consentEventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, actor, payload from order_events
          where order_id = $1 and type like 'consent.%' order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('FA-05-T1: with yes, stores one customer entry with consent proof and links the order', async () => {
    const orderId = await create(delivery('+49 30 23125 201', { remember_customer: 'yes' }));

    const customers = await customersWithKey('493023125201');
    expect(customers).toHaveLength(1);
    const customer = customers[0];
    expect(customer).toMatchObject({
      phone_display: '+49 30 23125 201',
      phone_key: '493023125201',
      name: 'Testkundin Merken (erfunden)',
      street: 'Merkgasse (erfunden)',
      house_number: '12Q',
      postal_code: POSTAL,
      city_district: 'Merkviertel (erfunden)',
      floor: '3. OG (erfunden)',
      last_taken_over_at: null,
    });
    expect(customer?.consent_logged_at.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
    expect(customer?.created_at.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
    expect(customer?.last_order_at?.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());

    expect(await linkOf(orderId)).toEqual({
      customer_id: customer?.id,
      contact_phone_key: '493023125201',
    });
    expect(await consentEventsOf(orderId)).toEqual([
      {
        type: 'consent.recorded',
        actor: STAFF,
        payload: {
          question: 'remember_customer',
          question_version: 1,
          answer: 'yes',
          customer_id: customer?.id,
        },
      },
    ]);
  });

  it('FA-05-T2: with no, stores no customer entry, keeps the phone key and records the answer', async () => {
    const orderId = await create(delivery('030 23125 204', { remember_customer: 'no' }));

    expect(await customersWithKey('493023125204')).toEqual([]);
    expect(await linkOf(orderId)).toEqual({
      customer_id: null,
      contact_phone_key: '493023125204',
    });
    expect(await consentEventsOf(orderId)).toEqual([
      {
        type: 'consent.recorded',
        actor: STAFF,
        payload: { question: 'remember_customer', question_version: 1, answer: 'no' },
      },
    ]);
  });

  it('FA-05-T3: without an answer or with "not asked", stores nothing and records no consent', async () => {
    const missing = await create(delivery('030 23125 205'));
    const notAsked = await create(delivery('030 23125 206', { remember_customer: 'not_asked' }));

    expect(await customersWithKey('493023125205')).toEqual([]);
    expect(await customersWithKey('493023125206')).toEqual([]);
    expect((await linkOf(missing))?.customer_id).toBeNull();
    expect((await linkOf(notAsked))?.customer_id).toBeNull();
    expect(await consentEventsOf(missing)).toEqual([]);
    expect(await consentEventsOf(notAsked)).toEqual([]);
  });

  it('remembers nothing for a pickup, even with yes', async () => {
    const orderId = await create({
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `remember-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde Abholung (erfunden)',
      contact_phone: '030 23125 207',
      remember_customer: 'yes',
    });

    expect(await customersWithKey('493023125207')).toEqual([]);
    expect(await linkOf(orderId)).toEqual({
      customer_id: null,
      contact_phone_key: '493023125207',
    });
    expect(await consentEventsOf(orderId)).toEqual([]);
  });

  it('remembers nothing for a delivery with yes but without a phone number', async () => {
    const orderId = await create(delivery(undefined, { remember_customer: 'yes' }));

    expect(await linkOf(orderId)).toEqual({ customer_id: null, contact_phone_key: null });
  });

  it('an overlong number with yes still creates the order, without a key and without an entry', async () => {
    // Die laengste erlaubte Rufnummer (50 Zeichen) ergibt mehr Ziffern, als ein Schluessel tragen darf.
    const overlong = `0${'3'.repeat(49)}`;
    const orderId = await create(delivery(overlong, { remember_customer: 'yes' }));

    expect(await linkOf(orderId)).toEqual({ customer_id: null, contact_phone_key: null });
    expect(await consentEventsOf(orderId)).toEqual([
      {
        type: 'consent.recorded',
        actor: STAFF,
        payload: { question: 'remember_customer', question_version: 1, answer: 'yes' },
      },
    ]);
  });

  it('a replay with the same key leaves one order, one entry and one consent event', async () => {
    const input = delivery('+49 30 23125 208', { remember_customer: 'yes' });
    const first = await create(input);
    const second = await create(input, LATER);

    expect(second).toBe(first);
    const customers = await customersWithKey('493023125208');
    expect(customers).toHaveLength(1);
    // Die Wiederholung frischt nichts auf: Sie ist dieselbe Bestellung.
    expect(customers[0]?.last_order_at?.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
    expect(await consentEventsOf(first)).toHaveLength(1);
  });

  it('a second order of the same number in another spelling refreshes the same entry', async () => {
    const first = await create(delivery('+49 30 23125 209', { remember_customer: 'yes' }));
    const second = await create(
      delivery('030 23125 209', {
        remember_customer: 'yes',
        contact_name: 'Testkundin Umgezogen (erfunden)',
        delivery_address: {
          street: 'Neue Gasse (erfunden)',
          house_number: '5Q',
          postal_code: POSTAL,
        },
      }),
      LATER,
    );

    const customers = await customersWithKey('493023125209');
    expect(customers).toHaveLength(1);
    const customer = customers[0];
    expect(customer).toMatchObject({
      phone_display: '030 23125 209',
      name: 'Testkundin Umgezogen (erfunden)',
      street: 'Neue Gasse (erfunden)',
      house_number: '5Q',
      postal_code: POSTAL,
      // Die Adresse gilt als Ganzes: Was die neue Bestellung nicht nennt, steht nicht mehr da.
      city_district: null,
      floor: null,
    });
    expect(customer?.created_at.toISOString()).toBe(TUESDAY_NOON_BERLIN.toISOString());
    expect(customer?.last_order_at?.toISOString()).toBe(LATER.toISOString());
    expect(customer?.consent_logged_at.toISOString()).toBe(LATER.toISOString());
    expect((await linkOf(first))?.customer_id).toBe(customer?.id);
    expect((await linkOf(second))?.customer_id).toBe(customer?.id);
  });

  it('keeps a known name when the next order with yes comes without one', async () => {
    await create(delivery('030 23125 210', { remember_customer: 'yes' }));
    const { contact_name: _omitted, ...withoutName } = delivery('030 23125 210', {
      remember_customer: 'yes',
    });
    await create(withoutName, LATER);

    const customers = await customersWithKey('493023125210');
    expect(customers.map((c) => c.name)).toEqual(['Testkundin Merken (erfunden)']);
  });

  it('no after an existing entry leaves the entry as it is and does not link the order', async () => {
    await create(delivery('030 23125 211', { remember_customer: 'yes' }));
    const before = await customersWithKey('493023125211');

    const orderId = await create(
      delivery('030 23125 211', {
        remember_customer: 'no',
        contact_name: 'Andere Angabe (erfunden)',
      }),
      LATER,
    );

    expect(await customersWithKey('493023125211')).toEqual(before);
    expect((await linkOf(orderId))?.customer_id).toBeNull();
  });
});
