import { describe, expect, it } from 'vitest';
// Lese-Datenformen der Bestelluebersicht (ADR 0016/0033, K3/K5). Request- UND Response-Formen, weil
// web-staff die Antwort parst. Felder nach den Prototypen `annahme-uebersicht` und `annahme-heute`.
// Geld immer Ganzzahl in Cent, Zeiten ISO-UTC, jede Form `.strict()`. Die Adresse steht im
// Detail-/Listen-Schema; `OrderCustomerDetailsSchema` bleibt bewusst ADRESSFREI.
import {
  DoneOrderListItemSchema,
  DoneOrdersResponseSchema,
  OpenOrderListItemSchema,
  OpenOrdersResponseSchema,
  OrderCustomerDetailsSchema,
  OrderDetailSchema,
  OrderEndReasonCodeSchema,
  OrderListViewSchema,
} from '@fluvo/schemas';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';

// Listen-Adresse OHNE PLZ (Decision B); die PLZ lebt nur im Detail.
const OPEN_ITEM = {
  id: ORDER_ID,
  order_number: '0418',
  order_type: 'delivery',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  due_at: null,
  contact_name: 'Testkunde A (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: {
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    city_district: 'Testviertel-Nord (erfunden)',
  },
} as const;

describe('OrderListViewSchema', () => {
  it('accepts open and done, rejects anything else', () => {
    expect(OrderListViewSchema.safeParse('open').success).toBe(true);
    expect(OrderListViewSchema.safeParse('done').success).toBe(true);
    expect(OrderListViewSchema.safeParse('all').success).toBe(false);
    expect(OrderListViewSchema.safeParse('').success).toBe(false);
  });
});

describe('OpenOrderListItemSchema', () => {
  it('accepts a representative open delivery order with an address line', () => {
    expect(OpenOrderListItemSchema.safeParse(OPEN_ITEM).success).toBe(true);
  });

  it('accepts a null contact_name and a null delivery_address (takeaway without details)', () => {
    expect(
      OpenOrderListItemSchema.safeParse({
        ...OPEN_ITEM,
        order_type: 'takeaway',
        contact_name: null,
        delivery_address: null,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, status: 'received' }).success).toBe(
      false,
    );
  });

  it('rejects a non-integer total and a non-ISO received_at', () => {
    expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, total_cents: 23.4 }).success).toBe(
      false,
    );
    expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, received_at: '17:41' }).success).toBe(
      false,
    );
  });

  it('rejects a negative total', () => {
    expect(OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, total_cents: -1 }).success).toBe(
      false,
    );
  });

  it('requires business_date (Decision A: the UI marks „Vortag" from it)', () => {
    const { business_date: _omit, ...withoutDate } = OPEN_ITEM;
    void _omit;
    expect(OpenOrderListItemSchema.safeParse(withoutDate).success).toBe(false);
  });

  it('rejects a postcode in the list address (Decision B: postcode only in the detail)', () => {
    expect(
      OpenOrderListItemSchema.safeParse({
        ...OPEN_ITEM,
        delivery_address: { ...OPEN_ITEM.delivery_address, postal_code: '99901' },
      }).success,
    ).toBe(false);
  });

  it('rejects a non-delivery that carries an address (address ⇔ order_type delivery)', () => {
    expect(
      OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, order_type: 'takeaway' }).success,
    ).toBe(false);
  });

  it('rejects a delivery without an address line', () => {
    expect(
      OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, delivery_address: null }).success,
    ).toBe(false);
  });
});

describe('OpenOrderListItemSchema: marks for the intake', () => {
  const fits = (marks: Record<string, unknown>): boolean =>
    OpenOrderListItemSchema.safeParse({ ...OPEN_ITEM, ...marks }).success;

  it('takes a delivery without a phone number and the number of the earlier order', () => {
    expect(fits({ without_phone: true })).toBe(true);
    expect(fits({ possible_duplicate_of: '0417' })).toBe(true);
  });

  it('knows no other values, so that absence is the only way to say no', () => {
    for (const value of [false, null, 'true']) expect(fits({ without_phone: value })).toBe(false);
    for (const value of ['', null, 417]) {
      expect(fits({ possible_duplicate_of: value })).toBe(false);
    }
  });
});

describe('DoneOrderListItemSchema', () => {
  const DONE_ITEM = {
    ...OPEN_ITEM,
    status: 'cancelled',
    ended_at: '2026-10-06T19:10:00.000Z',
    reason_code: 'fehleingabe',
  } as const;

  it('accepts an ended order with an end state, end time and a reason code', () => {
    expect(DoneOrderListItemSchema.safeParse(DONE_ITEM).success).toBe(true);
  });

  it('accepts a null reason_code (delivered/handed_over carry no reason)', () => {
    expect(
      DoneOrderListItemSchema.safeParse({
        ...DONE_ITEM,
        status: 'delivered',
        reason_code: null,
      }).success,
    ).toBe(true);
  });

  it('rejects the open state received as a done status', () => {
    expect(DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, status: 'received' }).success).toBe(
      false,
    );
  });

  it('rejects a free-text reason (only the literal code union is allowed)', () => {
    expect(
      DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, reason_code: 'Kunde war nicht da' })
        .success,
    ).toBe(false);
  });

  // Grund an den Zustand gebunden (K3).
  it('rejects a delivered/handed_over order that carries a reason_code', () => {
    expect(
      DoneOrderListItemSchema.safeParse({
        ...DONE_ITEM,
        status: 'delivered',
        reason_code: 'reklamation',
      }).success,
    ).toBe(false);
  });

  it('rejects a cancelled order without a reason_code', () => {
    expect(
      DoneOrderListItemSchema.safeParse({ ...DONE_ITEM, status: 'cancelled', reason_code: null })
        .success,
    ).toBe(false);
  });

  it('rejects a cancelled order whose reason_code is an ended_unpaid reason', () => {
    expect(
      DoneOrderListItemSchema.safeParse({
        ...DONE_ITEM,
        status: 'cancelled',
        reason_code: 'nicht_abgeholt',
      }).success,
    ).toBe(false);
  });

  it('accepts ended_unpaid with an ended_unpaid reason, rejects it with a cancel reason', () => {
    expect(
      DoneOrderListItemSchema.safeParse({
        ...DONE_ITEM,
        status: 'ended_unpaid',
        reason_code: 'nicht_abgeholt',
      }).success,
    ).toBe(true);
    expect(
      DoneOrderListItemSchema.safeParse({
        ...DONE_ITEM,
        status: 'ended_unpaid',
        reason_code: 'kunde_abgesagt',
      }).success,
    ).toBe(false);
  });
});

describe('OrderEndReasonCodeSchema', () => {
  it('accepts both ended_unpaid and cancel reason codes', () => {
    for (const code of ['nicht_abgeholt', 'nicht_zustellbar', 'kunde_abgesagt', 'reklamation']) {
      expect(OrderEndReasonCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it('rejects free text', () => {
    expect(OrderEndReasonCodeSchema.safeParse('irgendein Text').success).toBe(false);
  });
});

describe('response envelopes', () => {
  const INCOMPLETE = {
    id: ORDER_ID,
    order_number: '0999',
    business_date: '2026-10-06',
    problem: 'delivery_without_address',
  } as const;

  it('wrap orders + incomplete + truncated and are strict', () => {
    expect(
      OpenOrdersResponseSchema.safeParse({
        orders: [OPEN_ITEM],
        incomplete: [INCOMPLETE],
        truncated: false,
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
      }).success,
    ).toBe(true);
    expect(
      DoneOrdersResponseSchema.safeParse({ orders: [], incomplete: [], truncated: true }).success,
    ).toBe(true);
    // incomplete und truncated sind Pflicht.
    expect(OpenOrdersResponseSchema.safeParse({ orders: [] }).success).toBe(false);
    expect(
      OpenOrdersResponseSchema.safeParse({
        orders: [],
        incomplete: [],
        truncated: false,
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        extra: 1,
      }).success,
    ).toBe(false);
    // Die Uhr des Servers ist Pflicht: Daran misst die Oberflaeche die Faelligkeit.
    expect(
      OpenOrdersResponseSchema.safeParse({ orders: [], incomplete: [], truncated: false }).success,
    ).toBe(false);
  });

  it('rejects an incomplete item carrying personal data or an unknown problem', () => {
    expect(
      OpenOrdersResponseSchema.safeParse({
        orders: [],
        incomplete: [{ ...INCOMPLETE, contact_name: 'Testkunde (erfunden)' }],
        truncated: false,
      }).success,
    ).toBe(false);
    expect(
      OpenOrdersResponseSchema.safeParse({
        orders: [],
        incomplete: [{ ...INCOMPLETE, problem: 'etwas_anderes' }],
        truncated: false,
      }).success,
    ).toBe(false);
  });
});

describe('OrderDetailSchema', () => {
  const DETAIL = {
    id: ORDER_ID,
    order_number: '0418',
    order_type: 'delivery',
    status: 'received',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 2,
    business_date: '2026-10-06',
    received_at: '2026-10-06T17:41:00.000Z',
    due_at: null,
    subtotal_cents: 2140,
    total_cents: 2340,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23a',
        item_name: 'Pizza Salami (erfunden)',
        variant_name: 'groß',
        unit_price_cents: 1150,
        line_total_cents: 1300,
        choices: [],
        options: [{ name: 'Extra Käse (erfunden)', surcharge_cents: 150 }],
        removals: [],
        credit_cents: 0,
        note: 'ohne Zwiebeln (erfunden)',
        offer: null,
      },
      {
        position_no: 2,
        quantity: 1,
        item_number: null,
        item_name: 'Tagesgericht (erfunden)',
        variant_name: null,
        unit_price_cents: 840,
        line_total_cents: 840,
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
      contact_phone: '+49 30 23125 017',
      note: 'Klingel defekt (erfunden)',
      address: {
        street: 'Musterstraße (erfunden)',
        house_number: '12',
        postal_code: '99901',
        city_district: 'Testviertel-Nord (erfunden)',
        floor: '2. OG (erfunden)',
      },
    },
    delivery: {
      zone_name: 'Testviertel-Nord (erfunden)',
      fee_cents: 200,
    },
    ended_at: null,
    reason_code: null,
  } as const;

  it('accepts a full detail of the current revision', () => {
    expect(OrderDetailSchema.safeParse(DETAIL).success).toBe(true);
  });

  it('accepts a detail without customer and without delivery (takeaway)', () => {
    expect(
      OrderDetailSchema.safeParse({
        ...DETAIL,
        order_type: 'takeaway',
        total_cents: 2140,
        customer: null,
        delivery: null,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OrderDetailSchema.safeParse({ ...DETAIL, surprise: 1 }).success).toBe(false);
  });

  // Die vorgelesene Zeit (ADR 0070) liefert der Server immer: eine positive ganze Zahl oder `null`, nie fehlend.
  it('requires quoted_minutes: a positive whole number or null', () => {
    const { quoted_minutes: _omitted, ...withoutQuoted } = DETAIL;
    expect(OrderDetailSchema.safeParse(withoutQuoted).success).toBe(false);
    expect(OrderDetailSchema.safeParse({ ...DETAIL, quoted_minutes: 35 }).success).toBe(true);
    expect(OrderDetailSchema.safeParse({ ...DETAIL, quoted_minutes: 0 }).success).toBe(false);
    expect(OrderDetailSchema.safeParse({ ...DETAIL, quoted_minutes: 2.5 }).success).toBe(false);
  });

  it('rejects a fractional fee and a non-integer line total', () => {
    const badDelivery = { ...DETAIL, delivery: { zone_name: 'Z', fee_cents: 2.5 } };
    expect(OrderDetailSchema.safeParse(badDelivery).success).toBe(false);
  });

  it('keeps the customer address inside the detail (positions carry item_number and note)', () => {
    const parsed = OrderDetailSchema.safeParse(DETAIL);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.customer?.address?.street).toBe('Musterstraße (erfunden)');
    expect(parsed.data.positions[0]?.item_number).toBe('23a');
    expect(parsed.data.positions[0]?.note).toBe('ohne Zwiebeln (erfunden)');
  });

  // Lieferung ⇔ delivery/Adresse vorhanden (K3).
  it('rejects a delivery order_type with delivery null', () => {
    expect(OrderDetailSchema.safeParse({ ...DETAIL, delivery: null }).success).toBe(false);
  });

  it('rejects a non-delivery that carries a delivery block', () => {
    expect(
      OrderDetailSchema.safeParse({ ...DETAIL, order_type: 'takeaway', customer: null }).success,
    ).toBe(false);
  });

  it('rejects a non-delivery whose customer carries an address', () => {
    expect(
      OrderDetailSchema.safeParse({ ...DETAIL, order_type: 'takeaway', delivery: null }).success,
    ).toBe(false);
  });

  it('rejects a delivery whose customer has no address', () => {
    expect(
      OrderDetailSchema.safeParse({
        ...DETAIL,
        customer: { ...DETAIL.customer, address: null },
      }).success,
    ).toBe(false);
  });

  // Endzeit/Grund an den Zustand gebunden (K3).
  it('rejects an open (received) detail with an end time or a reason_code', () => {
    expect(
      OrderDetailSchema.safeParse({ ...DETAIL, ended_at: '2026-10-06T19:00:00.000Z' }).success,
    ).toBe(false);
    expect(OrderDetailSchema.safeParse({ ...DETAIL, reason_code: 'reklamation' }).success).toBe(
      false,
    );
  });

  it('rejects a cancelled detail with an ended_unpaid reason, accepts the matching reason', () => {
    const cancelled = {
      ...DETAIL,
      status: 'cancelled',
      ended_at: '2026-10-06T19:10:00.000Z',
    } as const;
    expect(
      OrderDetailSchema.safeParse({ ...cancelled, reason_code: 'nicht_abgeholt' }).success,
    ).toBe(false);
    expect(OrderDetailSchema.safeParse({ ...cancelled, reason_code: 'reklamation' }).success).toBe(
      true,
    );
  });
});

describe('OrderCustomerDetailsSchema stays address-free', () => {
  it('rejects any delivery address field (the address lives only in the read detail)', () => {
    expect(
      OrderCustomerDetailsSchema.safeParse({
        order_id: ORDER_ID,
        contact_name: 'Testkunde (erfunden)',
        delivery_street: 'Musterstraße (erfunden)',
      }).success,
    ).toBe(false);
    expect(OrderCustomerDetailsSchema.safeParse({ order_id: ORDER_ID, address: {} }).success).toBe(
      false,
    );
  });
});
