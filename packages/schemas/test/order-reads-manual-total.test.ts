import { describe, expect, it } from 'vitest';
// Gesamtpreis von Hand in den Lese-Datenformen (ADR 0048 §7): `total_cents` bleibt in allen
// Formen der zahlbare Betrag. Die Listen der Uebersicht und der Seite „Heute" tragen nur das Merkmal
// `manual_total` als Pflicht-Boolean — kein Betrag. Das Detail traegt daneben die berechnete Summe:
// `manual_total: { computed_total_cents } | null`.
import {
  DayOrderListItemSchema,
  DoneOrderListItemSchema,
  OpenOrderListItemSchema,
  OrderDetailSchema,
} from '@fluvo/schemas';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';

const OPEN_ITEM = {
  id: ORDER_ID,
  order_number: '0418',
  order_type: 'delivery',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  due_at: null,
  contact_name: 'Testkunde A (erfunden)',
  total_cents: 2000,
  delivery_address: {
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    city_district: 'Testviertel-Nord (erfunden)',
  },
  delivery_address_pending: false,
} as const;

const DONE_ITEM = {
  ...OPEN_ITEM,
  status: 'cancelled',
  ended_at: '2026-10-06T19:10:00.000Z',
  reason_code: 'fehleingabe',
} as const;

const DAY_ITEM = { ...OPEN_ITEM, status: 'received', ended_at: null, reason_code: null } as const;

const LISTS = [
  ['open overview row', OpenOrderListItemSchema, OPEN_ITEM],
  ['done overview row', DoneOrderListItemSchema, DONE_ITEM],
  ['today row', DayOrderListItemSchema, DAY_ITEM],
] as const;

describe.each(LISTS)('%s — manual total marker', (_name, schema, item) => {
  it('accepts the marker true and false', () => {
    expect(schema.safeParse({ ...item, manual_total: true }).success).toBe(true);
    expect(schema.safeParse({ ...item, manual_total: false }).success).toBe(true);
  });

  it('requires the marker', () => {
    expect(schema.safeParse(item).success).toBe(false);
  });

  it.each([
    ['null', null],
    ['a string', 'yes'],
    ['a number', 1],
    ['an object with the computed total', { computed_total_cents: 2340 }],
    ['an object with both amounts', { total_cents: 2000, computed_total_cents: 2340 }],
  ])('rejects %s as marker — the list never carries the amounts', (_label, value) => {
    expect(schema.safeParse({ ...item, manual_total: value }).success).toBe(false);
  });

  it('rejects the computed total as its own field', () => {
    expect(
      schema.safeParse({ ...item, manual_total: true, computed_total_cents: 2340 }).success,
    ).toBe(false);
  });
});

describe('OrderDetailSchema — manual total', () => {
  // Lieferung: Warenwert 2140 + Gebuehr 200 = berechnet 2340; zahlbar ohne gesetzten Preis 2340.
  const DETAIL = {
    id: ORDER_ID,
    order_number: '0418',
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T17:41:00.000Z',
    due_at: null,
    subtotal_cents: 2140,
    total_cents: 2340,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23a',
        item_name: 'Pizza Salami (erfunden)',
        variant_name: 'groß',
        unit_price_cents: 2140,
        line_total_cents: 2140,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
    customer: {
      contact_name: 'Testkunde A (erfunden)',
      contact_phone: '+49 30 23125 077',
      note: null,
      address: {
        street: 'Musterstraße (erfunden)',
        house_number: '12',
        postal_code: '99901',
        city_district: null,
        floor: null,
      },
    },
    delivery: { zone_name: 'Testviertel-Nord (erfunden)', fee_cents: 200 },
    ended_at: null,
    reason_code: null,
  } as const;

  it('accepts manual_total null when no total was set', () => {
    expect(OrderDetailSchema.safeParse({ ...DETAIL, manual_total: null }).success).toBe(true);
  });

  it('accepts a set total: total_cents is payable, the computed total stands next to it', () => {
    const parsed = OrderDetailSchema.safeParse({
      ...DETAIL,
      total_cents: 2000,
      manual_total: { computed_total_cents: 2340 },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({
      total_cents: 2000,
      manual_total: { computed_total_cents: 2340 },
    });
  });

  it('accepts a set total of 0 cents', () => {
    expect(
      OrderDetailSchema.safeParse({
        ...DETAIL,
        total_cents: 0,
        manual_total: { computed_total_cents: 2340 },
      }).success,
    ).toBe(true);
  });

  it('requires manual_total', () => {
    expect(OrderDetailSchema.safeParse(DETAIL).success).toBe(false);
  });

  it.each([
    ['true', true],
    ['false', false],
    ['a bare amount', 2340],
    ['an empty object', {}],
    ['a negative computed total', { computed_total_cents: -1 }],
    ['fractional cents', { computed_total_cents: 2339.5 }],
    ['a second amount', { computed_total_cents: 2340, total_cents: 2000 }],
  ])('rejects %s as manual total', (_label, value) => {
    expect(
      OrderDetailSchema.safeParse({ ...DETAIL, total_cents: 2000, manual_total: value }).success,
    ).toBe(false);
  });

  // Die Antwort wird gegen ihre Bestandteile geprueft: berechnet = Warenwert + Gebuehr.
  const PICKUP = {
    ...DETAIL,
    order_type: 'pickup',
    subtotal_cents: 2140,
    total_cents: 2140,
    customer: { ...DETAIL.customer, address: null },
    delivery: null,
  } as const;

  const accepts = (value: unknown): boolean => OrderDetailSchema.safeParse(value).success;

  it('without a set total the payable total is goods + fee', () => {
    expect(accepts({ ...DETAIL, manual_total: null })).toBe(true);
    expect(accepts({ ...PICKUP, manual_total: null })).toBe(true);
  });

  it('rejects a payable total that differs from goods + fee when no total was set', () => {
    expect(accepts({ ...DETAIL, total_cents: 2000, manual_total: null })).toBe(false);
    expect(accepts({ ...DETAIL, total_cents: 2140, manual_total: null })).toBe(false);
    expect(accepts({ ...PICKUP, total_cents: 2340, manual_total: null })).toBe(false);
  });

  it('with a set total the computed total is goods + fee', () => {
    expect(
      accepts({ ...PICKUP, total_cents: 1000, manual_total: { computed_total_cents: 2140 } }),
    ).toBe(true);
  });

  it('rejects a computed total that differs from goods + fee', () => {
    // Gebuehr vergessen.
    expect(
      accepts({ ...DETAIL, total_cents: 2000, manual_total: { computed_total_cents: 2140 } }),
    ).toBe(false);
    // Gebuehr bei einer Abholung.
    expect(
      accepts({ ...PICKUP, total_cents: 1000, manual_total: { computed_total_cents: 2340 } }),
    ).toBe(false);
  });

  it('rejects a set total equal to the computed total — that is no exception', () => {
    expect(
      accepts({ ...DETAIL, total_cents: 2340, manual_total: { computed_total_cents: 2340 } }),
    ).toBe(false);
    expect(
      accepts({ ...PICKUP, total_cents: 2140, manual_total: { computed_total_cents: 2140 } }),
    ).toBe(false);
  });
});
