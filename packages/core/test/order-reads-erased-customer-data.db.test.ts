import {
  cancelOrder,
  eraseCustomerData,
  readDayOrders,
  readDaySummary,
  readOrderDetail,
  readOwnerOrder,
  readTodayOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  type EraseCustomerDataInput,
  OrderDetailSchema,
  OwnerOrderViewSchema,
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
  createDelivery,
  deliver,
  ERASURE_OWNER,
  erasureDeps,
  type ErasureShop,
  receiptOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Q84: Eine Lieferung, deren Kundendaten geloescht sind, ist kein kaputter Beleg. Listen, „Heute", Detail, die
// Lese-Ansicht des Inhabers und die Liste der unvollstaendig gespeicherten Bestellungen zeigen sie mit dem Merkmal
// „Kundendaten geloescht" und ohne Personendaten statt als `delivery_without_address` oder mit einem Fehler; Summen und
// Positionen bleiben lesbar. Die Lesezeit ist die Zeit des Endereignisses, damit der Geschaeftstag nicht von der Uhr
// des Testlaufs abhaengt. Als `fluvo_app` unter RLS.

describe('read paths after the customer details were erased', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: ErasureShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Geloescht (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function endedAtOf(orderId: string): Promise<Date> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ occurred_at: Date }>(
        `select occurred_at from order_events
          where order_id = $1 and type in ('order.delivered', 'order.cancelled')
          order by seq desc limit 1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung ohne Endereignis');
      return row.occurred_at;
    });
  }

  async function erasedDelivery(
    phone: string,
    scopeOf: (orderId: string) => EraseCustomerDataInput,
  ): Promise<string> {
    const orderId = await createDelivery(shop, {
      phone,
      remember: 'yes',
      positionNote: 'ohne Zwiebeln (erfunden)',
    });
    await deliver(shop, orderId);
    const result = await withTenant(shop.tenantId, (tx) =>
      eraseCustomerData(tx, scopeOf(orderId), erasureDeps),
    );
    if (!result.ok) throw new Error(`Loeschung gescheitert: ${result.error}`);
    return orderId;
  }

  const SCOPES: readonly [string, string, (orderId: string) => EraseCustomerDataInput][] = [
    [
      'one order',
      '+49 30 23125 371',
      (orderId) => ({ scope: 'order', order_id: orderId, actor: ERASURE_OWNER }),
    ],
    [
      'everything for a phone number',
      '+49 30 23125 372',
      () => ({ scope: 'all_by_phone', phone: '+49 30 23125 372', actor: ERASURE_OWNER }),
    ],
  ];

  describe.each(SCOPES)('erased via %s', (_label, phone, scopeOf) => {
    let orderId: string;
    let now: Date;

    beforeAll(async () => {
      orderId = await erasedDelivery(phone, scopeOf);
      now = await endedAtOf(orderId);
    });

    it('lists it as done with the mark instead of as incomplete', async () => {
      const page = await withTenant(shop.tenantId, (tx) => readTodayOrders(tx, 'done', now));
      expect(page.incomplete.map((item) => item.id)).not.toContain(orderId);
      const item = page.orders.find((order) => order.id === orderId);
      expect(item).toMatchObject({
        customer_data_erased: true,
        contact_name: null,
        delivery_address: null,
        status: 'delivered',
      });
      expect(DoneOrdersResponseSchema.safeParse(page).success).toBe(true);
    });

    it('lists it on the day page with the mark instead of as incomplete', async () => {
      const page = await withTenant(shop.tenantId, (tx) => readDayOrders(tx, now, { limit: 500 }));
      expect(page.incomplete.map((item) => item.id)).not.toContain(orderId);
      expect(page.orders.find((order) => order.id === orderId)).toMatchObject({
        customer_data_erased: true,
        contact_name: null,
        delivery_address: null,
      });
      expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    });

    it('shows the detail with the mark, the receipt and without customer data', async () => {
      const receipt = await receiptOf(reader, shop.tenantId, orderId);
      const result = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
      if (!result.ok) throw new Error('Detail nicht lesbar');
      const { detail } = result;
      expect(detail.customer_data_erased).toBe(true);
      expect(detail.customer).toBeNull();
      expect(detail.delivery).toMatchObject({ fee_cents: 250 });
      expect(detail.total_cents).toBe(Number(receipt.order?.['total_cents']));
      expect(detail.positions).toHaveLength(1);
      expect(detail.positions[0]?.note).toBeNull();
      expect(OrderDetailSchema.safeParse(detail).success).toBe(true);
    });

    it('shows the owner the same detail and the history', async () => {
      const result = await withTenant(shop.tenantId, (tx) => readOwnerOrder(tx, orderId));
      if (!result.ok) throw new Error('Lese-Ansicht nicht lesbar');
      expect(result.view.order.customer_data_erased).toBe(true);
      expect(result.view.history.omitted).toBe(0);
      expect(OwnerOrderViewSchema.safeParse(result.view).success).toBe(true);
    });

    it('does not name it among the incompletely saved orders', async () => {
      const summary = await withTenant(shop.tenantId, (tx) => readDaySummary(tx, now));
      expect(summary.incomplete.orders.map((order) => order.id)).not.toContain(orderId);
    });
  });

  it('keeps the mark after the owner cancels the erased order with a note', async () => {
    const orderId = await erasedDelivery('+49 30 23125 373', (id) => ({
      scope: 'order',
      order_id: id,
      actor: ERASURE_OWNER,
    }));
    const cancelled = await withTenant(shop.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: ERASURE_OWNER,
          reason: 'sonstiges',
          note: 'nachtraeglich storniert (erfunden)',
        },
        erasureDeps,
      ),
    );
    expect(cancelled.ok).toBe(true);
    const now = await endedAtOf(orderId);

    const day = await withTenant(shop.tenantId, (tx) => readDayOrders(tx, now, { limit: 500 }));
    expect(day.incomplete.map((item) => item.id)).not.toContain(orderId);
    expect(day.orders.find((order) => order.id === orderId)).toMatchObject({
      customer_data_erased: true,
      delivery_address: null,
      status: 'cancelled',
    });
    const detail = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!detail.ok) throw new Error('Detail nicht lesbar');
    expect(detail.detail.customer_data_erased).toBe(true);
    expect(detail.detail.customer?.address ?? null).toBeNull();
    expect(OrderDetailSchema.safeParse(detail.detail).success).toBe(true);
  });

  it('leaves orders whose data was not erased without the mark', async () => {
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 374' });
    await deliver(shop, orderId);
    const detail = await withTenant(shop.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!detail.ok) throw new Error('Detail nicht lesbar');
    expect(detail.detail).not.toHaveProperty('customer_data_erased');
    expect(detail.detail.customer?.address).not.toBeNull();
  });
});
