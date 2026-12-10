import { describe, expect, it } from 'vitest';
import {
  DayOrderListItemSchema,
  DeliveryAddressSchema,
  DoneOrderListItemSchema,
  OpenOrderListItemSchema,
  OpenOrdersResponseSchema,
  OrderDetailAddressSchema,
  OrderDetailSchema,
  OrderListAddressSchema,
} from '@fluvo/schemas';

// Lese-Formen einer Lieferung, deren Strasse oder Hausnummer noch fehlt (Nachtrag 2026-11-04 in
// ADR 0040): beide Felder sind in den Lese-Schemas nullable, die Adresse als Ganzes bleibt an die
// Bestellart gebunden, die PLZ bleibt im Detail Pflicht und steht nie in der Liste. Listen und Detail
// tragen das Merkmal `delivery_address_pending`, das nur der Server berechnet. Die Eingabeform
// `DeliveryAddressSchema` bleibt streng.

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const STREET = 'Musterstraße (erfunden)';
const HOUSE = '12';
const DISTRICT = 'Testviertel-Nord (erfunden)';
const POSTAL_CODE = '99901';

const COMPLETE_LIST_ADDRESS = { street: STREET, house_number: HOUSE, city_district: DISTRICT };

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
  total_cents: 2340,
  manual_total: false,
  delivery_address: COMPLETE_LIST_ADDRESS,
  delivery_address_pending: false,
} as const;

const DONE_ITEM = {
  ...OPEN_ITEM,
  status: 'delivered',
  ended_at: '2026-10-06T19:10:00.000Z',
  reason_code: null,
} as const;

const DAY_ITEM = { ...OPEN_ITEM, status: 'received', ended_at: null, reason_code: null } as const;

const COMPLETE_DETAIL_ADDRESS = {
  street: STREET,
  house_number: HOUSE,
  postal_code: POSTAL_CODE,
  city_district: DISTRICT,
  floor: '2. OG (erfunden)',
};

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
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  due_at: null,
  subtotal_cents: 2140,
  total_cents: 2340,
  manual_total: null,
  positions: [],
  combo_groups: [],
  customer: {
    contact_name: 'Testkunde A (erfunden)',
    contact_phone: '+49 30 23125 017',
    note: null,
    address: COMPLETE_DETAIL_ADDRESS,
  },
  delivery: { zone_name: 'Testviertel-Nord (erfunden)', fee_cents: 200 },
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
} as const;

const GAPS = [
  { title: 'neither street nor house number', parts: { street: null, house_number: null } },
  { title: 'only the street', parts: { street: STREET, house_number: null } },
  { title: 'only the house number', parts: { street: null, house_number: HOUSE } },
] as const;

function detailWithAddress(address: unknown): unknown {
  return {
    ...DETAIL,
    delivery_address_pending: true,
    customer: { ...DETAIL.customer, address },
  };
}

describe('list address with a gap', () => {
  describe.each(GAPS)('$title', ({ parts }) => {
    const address = { ...COMPLETE_LIST_ADDRESS, ...parts };

    it('is a valid list address', () => {
      expect(OrderListAddressSchema.safeParse(address).success).toBe(true);
    });

    it('is valid in the open and the day list item, marked as pending', () => {
      const gap = { delivery_address: address, delivery_address_pending: true };
      expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, ...gap }).success).toBe(true);
      expect(DayOrderListItemSchema.safeParse({ ...DAY_ITEM, ...gap }).success).toBe(true);
    });

    it('is valid in an ended list item, which is not pending', () => {
      const gap = { delivery_address: address, delivery_address_pending: false };
      expect(DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, ...gap }).success).toBe(true);
    });
  });

  it('is valid without a district: a postcode-only delivery has an address object with three nulls', () => {
    expect(
      OpenOrderListItemSchema.safeParse({
        ...OPEN_ITEM,
        delivery_address: { street: null, house_number: null, city_district: null },
        delivery_address_pending: true,
      }).success,
    ).toBe(true);
  });

  it('is valid inside the list response', () => {
    expect(
      OpenOrdersResponseSchema.safeParse({
        orders: [
          {
            ...OPEN_ITEM,
            delivery_address: { ...COMPLETE_LIST_ADDRESS, ...GAPS[0].parts },
            delivery_address_pending: true,
          },
        ],
        incomplete: [],
        truncated: false,
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
      }).success,
    ).toBe(true);
  });

  it('still rejects an empty string: a gap is null, never empty text', () => {
    expect(OrderListAddressSchema.safeParse({ ...COMPLETE_LIST_ADDRESS, street: '' }).success).toBe(
      false,
    );
    expect(
      OrderListAddressSchema.safeParse({ ...COMPLETE_LIST_ADDRESS, house_number: '' }).success,
    ).toBe(false);
  });

  it('still requires both keys: a missing field is not a gap', () => {
    expect(OrderListAddressSchema.safeParse({ street: null, city_district: null }).success).toBe(
      false,
    );
    expect(
      OrderListAddressSchema.safeParse({ house_number: null, city_district: null }).success,
    ).toBe(false);
  });

  it('still rejects a postcode in the list address, also with a gap', () => {
    expect(
      OrderListAddressSchema.safeParse({
        street: null,
        house_number: null,
        city_district: null,
        postal_code: POSTAL_CODE,
      }).success,
    ).toBe(false);
  });
});

describe('detail address with a gap', () => {
  describe.each(GAPS)('$title', ({ parts }) => {
    const address = { ...COMPLETE_DETAIL_ADDRESS, ...parts };

    it('is a valid detail address and keeps the postcode', () => {
      const parsed = OrderDetailAddressSchema.safeParse(address);
      expect(parsed.success).toBe(true);
      expect(parsed.data?.postal_code).toBe(POSTAL_CODE);
    });

    it('is valid in the order detail', () => {
      expect(OrderDetailSchema.safeParse(detailWithAddress(address)).success).toBe(true);
    });
  });

  it('still requires the postcode: null or missing is rejected, also with street and house number', () => {
    const { postal_code: _omitted, ...withoutPostalCode } = COMPLETE_DETAIL_ADDRESS;
    void _omitted;
    expect(
      OrderDetailAddressSchema.safeParse({ ...COMPLETE_DETAIL_ADDRESS, postal_code: null }).success,
    ).toBe(false);
    expect(OrderDetailAddressSchema.safeParse(withoutPostalCode).success).toBe(false);
    expect(
      OrderDetailAddressSchema.safeParse({ ...COMPLETE_DETAIL_ADDRESS, postal_code: '' }).success,
    ).toBe(false);
  });

  it('still rejects an empty street or house number', () => {
    expect(
      OrderDetailAddressSchema.safeParse({ ...COMPLETE_DETAIL_ADDRESS, street: '' }).success,
    ).toBe(false);
    expect(
      OrderDetailAddressSchema.safeParse({ ...COMPLETE_DETAIL_ADDRESS, house_number: '' }).success,
    ).toBe(false);
  });
});

describe('delivery_address_pending', () => {
  const { delivery_address_pending: _open, ...openWithoutMark } = OPEN_ITEM;
  const { delivery_address_pending: _done, ...doneWithoutMark } = DONE_ITEM;
  const { delivery_address_pending: _day, ...dayWithoutMark } = DAY_ITEM;
  const { delivery_address_pending: _detail, ...detailWithoutMark } = DETAIL;
  void [_open, _done, _day, _detail];

  it('is accepted on a complete delivery in every list and in the detail', () => {
    expect(OpenOrderListItemSchema.safeParse(OPEN_ITEM).success).toBe(true);
    expect(DoneOrderListItemSchema.safeParse(DONE_ITEM).success).toBe(true);
    expect(DayOrderListItemSchema.safeParse(DAY_ITEM).success).toBe(true);
    expect(OrderDetailSchema.safeParse(DETAIL).success).toBe(true);
  });

  it('is required in every list and in the detail', () => {
    expect(OpenOrderListItemSchema.safeParse(openWithoutMark).success).toBe(false);
    expect(DoneOrderListItemSchema.safeParse(doneWithoutMark).success).toBe(false);
    expect(DayOrderListItemSchema.safeParse(dayWithoutMark).success).toBe(false);
    expect(OrderDetailSchema.safeParse(detailWithoutMark).success).toBe(false);
  });

  it('is a real boolean, neither null nor text', () => {
    for (const bad of [null, 'true', 1]) {
      expect(
        OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, delivery_address_pending: bad }).success,
      ).toBe(false);
      expect(
        OrderDetailSchema.safeParse({ ...DETAIL, delivery_address_pending: bad }).success,
      ).toBe(false);
    }
  });

  // Das Merkmal ist nur dann wahr, wenn es stimmt; eine widerspruechliche Zeile erreicht den Client nie.
  describe('is bound to the order in both directions', () => {
    const LIST_GAP = { street: null, house_number: null, city_district: DISTRICT };
    const DETAIL_GAP = { ...COMPLETE_DETAIL_ADDRESS, street: null, house_number: null };
    const PICKUP = { order_type: 'pickup', delivery_address: null } as const;
    const DETAIL_PICKUP = {
      order_type: 'pickup',
      total_cents: DETAIL.subtotal_cents,
      delivery: null,
      customer: { ...DETAIL.customer, address: null },
    } as const;
    const DETAIL_ENDED = {
      status: 'delivered',
      ended_at: '2026-10-06T19:10:00.000Z',
    } as const;
    const DAY_ENDED = { status: 'delivered', ended_at: '2026-10-06T19:10:00.000Z' } as const;

    function pendingIssues(result: {
      readonly success: boolean;
      readonly error?: { readonly issues: readonly { readonly path: readonly PropertyKey[] }[] };
    }): readonly (readonly PropertyKey[])[] {
      return (result.error?.issues ?? []).map((issue) => issue.path);
    }

    it.each([
      {
        title: 'open list, pickup with true',
        result: () =>
          OpenOrderListItemSchema.safeParse({
            ...OPEN_ITEM,
            ...PICKUP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'open list, complete address with true',
        result: () =>
          OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, delivery_address_pending: true }),
      },
      {
        title: 'open list, gap with false',
        result: () =>
          OpenOrderListItemSchema.safeParse({
            ...OPEN_ITEM,
            delivery_address: LIST_GAP,
            delivery_address_pending: false,
          }),
      },
      {
        title: 'done list, gap with true',
        result: () =>
          DoneOrderListItemSchema.safeParse({
            ...DONE_ITEM,
            delivery_address: LIST_GAP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'done list, pickup with true',
        result: () =>
          DoneOrderListItemSchema.safeParse({
            ...DONE_ITEM,
            ...PICKUP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'done list, complete address with true',
        result: () =>
          DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, delivery_address_pending: true }),
      },
      {
        title: 'day list, pickup with true',
        result: () =>
          DayOrderListItemSchema.safeParse({
            ...DAY_ITEM,
            ...PICKUP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'day list, ended order with a gap and true',
        result: () =>
          DayOrderListItemSchema.safeParse({
            ...DAY_ITEM,
            ...DAY_ENDED,
            delivery_address: LIST_GAP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'day list, complete address with true',
        result: () =>
          DayOrderListItemSchema.safeParse({ ...DAY_ITEM, delivery_address_pending: true }),
      },
      {
        title: 'day list, open gap with false',
        result: () =>
          DayOrderListItemSchema.safeParse({
            ...DAY_ITEM,
            delivery_address: LIST_GAP,
            delivery_address_pending: false,
          }),
      },
      {
        title: 'detail, pickup with true',
        result: () =>
          OrderDetailSchema.safeParse({
            ...DETAIL,
            ...DETAIL_PICKUP,
            delivery_address_pending: true,
          }),
      },
      {
        title: 'detail, ended order with a gap and true',
        result: () =>
          OrderDetailSchema.safeParse({
            ...DETAIL,
            ...DETAIL_ENDED,
            customer: { ...DETAIL.customer, address: DETAIL_GAP },
            delivery_address_pending: true,
          }),
      },
      {
        title: 'detail, complete address with true',
        result: () => OrderDetailSchema.safeParse({ ...DETAIL, delivery_address_pending: true }),
      },
      {
        title: 'detail, open gap with false',
        result: () =>
          OrderDetailSchema.safeParse({
            ...DETAIL,
            customer: { ...DETAIL.customer, address: DETAIL_GAP },
            delivery_address_pending: false,
          }),
      },
    ])('rejects $title, with the issue on the mark', ({ result }) => {
      expect(pendingIssues(result())).toEqual([['delivery_address_pending']]);
    });

    it('accepts an ended detail and an ended day item with a gap and false', () => {
      expect(
        OrderDetailSchema.safeParse({
          ...DETAIL,
          ...DETAIL_ENDED,
          customer: { ...DETAIL.customer, address: DETAIL_GAP },
          delivery_address_pending: false,
        }).success,
      ).toBe(true);
      expect(
        DayOrderListItemSchema.safeParse({
          ...DAY_ITEM,
          ...DAY_ENDED,
          delivery_address: LIST_GAP,
          delivery_address_pending: false,
        }).success,
      ).toBe(true);
    });

    it('accepts a pickup with false in every form', () => {
      expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, ...PICKUP }).success).toBe(true);
      expect(DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, ...PICKUP }).success).toBe(true);
      expect(DayOrderListItemSchema.safeParse({ ...DAY_ITEM, ...PICKUP }).success).toBe(true);
      expect(OrderDetailSchema.safeParse({ ...DETAIL, ...DETAIL_PICKUP }).success).toBe(true);
    });
  });
});

describe('the address stays bound to the order type', () => {
  const LIST_GAP = { street: null, house_number: null, city_district: DISTRICT };
  const DETAIL_GAP = { ...COMPLETE_DETAIL_ADDRESS, street: null, house_number: null };

  it('a list item of a delivery still needs an address object', () => {
    expect(
      OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, delivery_address: null }).success,
    ).toBe(false);
    expect(DayOrderListItemSchema.safeParse({ ...DAY_ITEM, delivery_address: null }).success).toBe(
      false,
    );
  });

  it('a list item of a pickup rejects even an address with a gap', () => {
    expect(
      OpenOrderListItemSchema.safeParse({
        ...OPEN_ITEM,
        order_type: 'pickup',
        delivery_address: LIST_GAP,
      }).success,
    ).toBe(false);
  });

  it('the detail of a delivery still needs an address object', () => {
    expect(OrderDetailSchema.safeParse(detailWithAddress(null)).success).toBe(false);
  });

  it('the detail of a takeaway rejects even an address with a gap', () => {
    expect(
      OrderDetailSchema.safeParse({
        ...DETAIL,
        order_type: 'takeaway',
        total_cents: DETAIL.subtotal_cents,
        delivery: null,
        customer: { ...DETAIL.customer, address: DETAIL_GAP },
      }).success,
    ).toBe(false);
  });
});

// Die weiche Eingabeform ist eine eigene, abgeleitete Form; die strenge behaelt ihren Namen und bleibt
// fuer `amendOrder` und kuenftige Eingaben von KI und Website streng (ADR 0040).
describe('the strict input form stays strict', () => {
  const INPUT = { street: STREET, house_number: HOUSE, postal_code: POSTAL_CODE };

  it('accepts a complete address', () => {
    expect(DeliveryAddressSchema.safeParse(INPUT).success).toBe(true);
  });

  it('rejects a null or missing street or house number', () => {
    const { street: _street, ...withoutStreet } = INPUT;
    const { house_number: _house, ...withoutHouse } = INPUT;
    void [_street, _house];
    expect(DeliveryAddressSchema.safeParse({ ...INPUT, street: null }).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse({ ...INPUT, house_number: null }).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(withoutStreet).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(withoutHouse).success).toBe(false);
  });
});
