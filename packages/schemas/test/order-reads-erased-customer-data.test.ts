import { describe, expect, it } from 'vitest';
import { DayOrderListItemSchema, DoneOrderListItemSchema, OrderDetailSchema } from '@fluvo/schemas';

// Lese-Formen einer Lieferung, deren Kundendaten geloescht wurden (ADR 0066 Abschnitt 4, Q84): Mit dem Merkmal
// `customer_data_erased` darf eine Lieferung ohne Adresse und ohne Name in Listen und Detail stehen; ohne Merkmal bleibt
// die Adresse an die Bestellart gebunden. Mit dem Merkmal duerfen keine Personendaten mehr mitkommen. Erfundene Werte.

const ORDER_ID = '44444444-4444-4444-8444-444444444444';

const ERASED_LIST_ITEM = {
  id: ORDER_ID,
  order_number: '0419',
  order_type: 'delivery',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  due_at: null,
  contact_name: null,
  total_cents: 1750,
  manual_total: false,
  delivery_address: null,
  delivery_address_pending: false,
  status: 'delivered',
  ended_at: '2026-10-06T19:10:00.000Z',
  reason_code: null,
  customer_data_erased: true,
} as const;

const ERASED_DETAIL = {
  id: ORDER_ID,
  order_number: '0419',
  order_type: 'delivery',
  status: 'delivered',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  confirmed_minutes: null,
  quoted_minutes: null,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  due_at: null,
  subtotal_cents: 1500,
  total_cents: 1750,
  manual_total: null,
  positions: [],
  combo_groups: [],
  customer: null,
  delivery: { zone_name: 'Zone Loeschweg (erfunden)', fee_cents: 250 },
  delivery_address_pending: false,
  ended_at: '2026-10-06T19:10:00.000Z',
  reason_code: null,
  customer_data_erased: true,
} as const;

describe('a delivery whose customer data was erased', () => {
  it('is a valid done and day list item without address and name', () => {
    expect(DoneOrderListItemSchema.safeParse(ERASED_LIST_ITEM).success).toBe(true);
    expect(DayOrderListItemSchema.safeParse(ERASED_LIST_ITEM).success).toBe(true);
  });

  it('is a valid detail without customer data', () => {
    expect(OrderDetailSchema.safeParse(ERASED_DETAIL).success).toBe(true);
  });

  it('still needs the mark: without it a delivery without address is rejected', () => {
    const { customer_data_erased: _list, ...listWithoutMark } = ERASED_LIST_ITEM;
    const { customer_data_erased: _detail, ...detailWithoutMark } = ERASED_DETAIL;
    expect(DoneOrderListItemSchema.safeParse(listWithoutMark).success).toBe(false);
    expect(OrderDetailSchema.safeParse(detailWithoutMark).success).toBe(false);
  });

  it('carries no personal data next to the mark', () => {
    expect(
      DoneOrderListItemSchema.safeParse({
        ...ERASED_LIST_ITEM,
        contact_name: 'Testkundin Geloescht (erfunden)',
      }).success,
    ).toBe(false);
    expect(
      DayOrderListItemSchema.safeParse({
        ...ERASED_LIST_ITEM,
        delivery_address: {
          street: 'Loeschgasse (erfunden)',
          house_number: '7Q',
          city_district: null,
        },
      }).success,
    ).toBe(false);
    expect(
      OrderDetailSchema.safeParse({
        ...ERASED_DETAIL,
        customer: {
          contact_name: null,
          contact_phone: '+49 30 23125 381',
          note: null,
          address: null,
        },
      }).success,
    ).toBe(false);
  });

  it('accepts only true as the mark', () => {
    expect(
      DoneOrderListItemSchema.safeParse({ ...ERASED_LIST_ITEM, customer_data_erased: false })
        .success,
    ).toBe(false);
  });
});
