import { randomUUID } from 'node:crypto';
import { createOrder, eraseCustomerData, readCustomerData } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  type CustomerDataLookupBody,
  type CustomerDataReport,
  CustomerDataReportSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
} from '@fluvo/db/testing';
import {
  amendWithNote,
  createDelivery,
  deliver,
  ERASURE_OWNER,
  ERASURE_POSTAL,
  ERASURE_STAFF,
  erasureDeps,
  type ErasureShop,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Auskunft zu einer Rufnummer oder Bestellnummer (ADR 0066 Abschnitte 3b und 5, Entscheidung vom 2026-11-19): der
// Kundeneintrag und alle Bestellungen mit Kundendaten, ueber alle Zeitraeume. Die Rufnummer trifft in jeder
// Schreibweise mit demselben Schluessel, nie als Teilnummer. Nur Kundendaten — Name, Rufnummer, Adresse, Notizen — dazu
// Bestellnummer, Zeitpunkt und Art; keine Gerichte, keine Betraege. Was geloescht ist, steht nicht mehr darin. Jedes
// Restaurant sieht nur seins. Gelesen als `fluvo_app` unter RLS. Erfundene Rufnummern aus +49 30 23125 xxx.

const PHONE = '+49 30 23125 411';
const OTHER_PHONE = '+49 30 23125 412';

describe('readCustomerData', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: ErasureShop;
  let other: ErasureShop;
  let remembered: string;
  let notRemembered: string;
  let unrelated: string;
  let ofOtherShop: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Auskunft (erfunden)');
    other = await seedErasureShop(migrator, 'Test-Pizzeria Auskunft fremd (erfunden)');
    remembered = await createDelivery(shop, {
      phone: PHONE,
      remember: 'yes',
      positionNote: 'ohne Zwiebeln (erfunden)',
    });
    // Zweite Fassung: dieselbe Notiz wird nicht doppelt gezeigt, die neue kommt dazu.
    await amendWithNote(shop, remembered, 'extra scharf (erfunden)');
    await deliver(shop, remembered);
    notRemembered = await createDelivery(shop, { phone: '030 23125 411', remember: 'no' });
    await deliver(shop, notRemembered);
    unrelated = await createDelivery(shop, { phone: OTHER_PHONE, remember: 'yes' });
    await deliver(shop, unrelated);
    ofOtherShop = await createDelivery(other, { phone: PHONE, remember: 'yes' });
    await deliver(other, ofOtherShop);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function read(target: ErasureShop, lookup: CustomerDataLookupBody): Promise<CustomerDataReport> {
    return withTenant(target.tenantId, (tx) => readCustomerData(tx, lookup));
  }

  async function orderNumberOf(target: ErasureShop, orderId: string): Promise<string> {
    return runAsTenant(reader, target.tenantId, async () => {
      const res = await reader.query<{ order_number: string }>(
        'select order_number from orders where id = $1',
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return row.order_number;
    });
  }

  it('shows the customer entry and every order of the number, in any spelling, as customer data only', async () => {
    for (const phone of [PHONE, '030 23125 411', '0049 30 23125 411']) {
      const report = await read(shop, { by: 'phone', phone });
      expect(CustomerDataReportSchema.parse(report)).toEqual(report);
      expect(report.customer).toMatchObject({
        phone_display: PHONE,
        name: 'Testkundin Loeschweg (erfunden)',
        street: 'Loeschgasse (erfunden)',
        house_number: '7Q',
        postal_code: ERASURE_POSTAL,
        city_district: 'Loeschviertel (erfunden)',
        floor: '2. OG (erfunden)',
      });
      expect(report.orders.map((order) => order.order_id).sort()).toEqual(
        [remembered, notRemembered].sort(),
      );
    }

    const report = await read(shop, { by: 'phone', phone: PHONE });
    const first = report.orders.find((order) => order.order_id === remembered);
    expect(first).toMatchObject({
      order_number: await orderNumberOf(shop, remembered),
      order_type: 'delivery',
      contact_name: 'Testkundin Loeschweg (erfunden)',
      contact_phone: PHONE,
      delivery_street: 'Loeschgasse (erfunden)',
      delivery_house_number: '7Q',
      delivery_postal_code: ERASURE_POSTAL,
      note: 'Bitte klingeln (erfunden)',
      end_reason_note: null,
      position_notes: ['ohne Zwiebeln (erfunden)', 'extra scharf (erfunden)'],
    });
    const second = report.orders.find((order) => order.order_id === notRemembered);
    expect(second?.contact_phone).toBe('030 23125 411');
    expect(second?.position_notes).toEqual([]);

    // Keine Gerichte und keine Betraege, auch nicht unter anderem Namen.
    const text = JSON.stringify(report);
    for (const field of ['total', 'cents', 'price', 'item', 'quantity', 'variant']) {
      expect(text).not.toContain(field);
    }
  });

  it('finds nothing for a part of the number, a longer number or an input without key', async () => {
    for (const phone of ['23125 411', '411', '030 23125 4110', '+', 'keine Nummer']) {
      expect(await read(shop, { by: 'phone', phone }), phone).toEqual({
        customer: null,
        orders: [],
      });
    }
  });

  it('finds one order by its number, leading zeros ignored, without the customer entry', async () => {
    const number = await orderNumberOf(shop, unrelated);
    for (const order_number of [number, `00${number}`]) {
      const report = await read(shop, { by: 'order_number', order_number });
      expect(report.customer).toBeNull();
      expect(report.orders.map((order) => order.order_id)).toEqual([unrelated]);
      expect(report.orders[0]?.contact_phone).toBe(OTHER_PHONE);
    }
    expect(await read(shop, { by: 'order_number', order_number: '999999' })).toEqual({
      customer: null,
      orders: [],
    });
  });

  it('finds an order without contact data by its number when only position notes are stored', async () => {
    const created = await withTenant(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ERASURE_STAFF,
          idempotency_key: `read-${randomUUID()}`,
          items: [
            {
              item_id: shop.itemId,
              variant_id: shop.variantId,
              quantity: 1,
              note: 'gut durch (erfunden)',
            },
          ],
        },
        erasureDeps,
      ),
    );
    if (!created.ok) throw new Error(`Bestellung nicht angelegt: ${created.error}`);
    const report = await read(shop, { by: 'order_number', order_number: created.order_number });
    expect(report).toEqual({
      customer: null,
      orders: [
        {
          order_id: created.order_id,
          order_number: created.order_number,
          created_at: erasureDeps.now().toISOString(),
          order_type: 'pickup',
          contact_name: null,
          contact_phone: null,
          delivery_street: null,
          delivery_house_number: null,
          delivery_postal_code: null,
          delivery_city_district: null,
          delivery_floor: null,
          note: null,
          end_reason_note: null,
          position_notes: ['gut durch (erfunden)'],
        },
      ],
    });
  });

  it('shows each restaurant only its own data for the same number and order number', async () => {
    const seenByOther = await read(other, { by: 'phone', phone: PHONE });
    expect(seenByOther.orders.map((order) => order.order_id)).toEqual([ofOtherShop]);

    const ownNumber = await orderNumberOf(shop, remembered);
    const viaOther = await read(other, { by: 'order_number', order_number: ownNumber });
    expect(viaOther.orders.map((order) => order.order_id)).not.toContain(remembered);
  });

  it('no longer lists what has been erased', async () => {
    const number = await orderNumberOf(shop, unrelated);
    const erased = await withTenant(shop.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'order', order_id: unrelated, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(erased.ok).toBe(true);
    expect(await read(shop, { by: 'order_number', order_number: number })).toEqual({
      customer: null,
      orders: [],
    });
    // Der Kundeneintrag dieser Nummer bleibt, er hing nicht an der Bestellnummer.
    expect((await read(shop, { by: 'phone', phone: OTHER_PHONE })).customer).not.toBeNull();

    await withTenant(shop.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'all_by_phone', phone: PHONE, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(await read(shop, { by: 'phone', phone: PHONE })).toEqual({
      customer: null,
      orders: [],
    });
    // Das andere Restaurant behaelt seins.
    expect((await read(other, { by: 'phone', phone: PHONE })).orders).toHaveLength(1);
  });
});
