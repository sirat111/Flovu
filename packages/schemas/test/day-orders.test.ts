import { describe, expect, it } from 'vitest';
// Lese-Datenformen der Seite „Heute" (K3/K5, ADR 0033): Tagesliste aller Bestellungen des
// Geschaeftstags mit Zustand, Endzeit und Grund-Code, dazu die Suche nach dem Ende der Rufnummer.
// Die Rufnummer steht nur im POST-Body der Suche, nie in einer Antwort; die Suchantwort traegt nur IDs.
// Jede Form ist `.strict()`; unmoegliche Kombinationen (K3) sind ausgeschlossen.
import {
  DayOrderListItemSchema,
  DayOrdersResponseSchema,
  OrderListViewSchema,
  PhoneSuffixSearchBodySchema,
  PhoneSuffixSearchResponseSchema,
} from '@fluvo/schemas';

const ORDER_ID = '44444444-4444-4444-8444-444444444444';

const OPEN_DELIVERY = {
  id: ORDER_ID,
  order_number: '0419',
  order_type: 'delivery',
  channel: 'voice',
  acknowledged: true,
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
  status: 'received',
  ended_at: null,
  reason_code: null,
} as const;

const PICKUP = {
  ...OPEN_DELIVERY,
  order_type: 'pickup',
  channel: 'manual',
  delivery_address: null,
} as const;

const ENDED_AT = '2026-10-06T18:20:00.000Z';

describe('OrderListViewSchema — day view', () => {
  it('accepts day besides open and done', () => {
    expect(OrderListViewSchema.safeParse('day').success).toBe(true);
    expect(OrderListViewSchema.safeParse('open').success).toBe(true);
    expect(OrderListViewSchema.safeParse('done').success).toBe(true);
    expect(OrderListViewSchema.safeParse('today').success).toBe(false);
  });
});

describe('DayOrderListItemSchema', () => {
  it('accepts an open delivery without end time and reason', () => {
    expect(DayOrderListItemSchema.safeParse(OPEN_DELIVERY).success).toBe(true);
    // Gegenprobe: dieselbe Zeile ohne Zustand ist keine Tageszeile.
    const withoutStatus = Object.fromEntries(
      Object.entries(OPEN_DELIVERY).filter(([key]) => key !== 'status'),
    );
    expect(DayOrderListItemSchema.safeParse(withoutStatus).success).toBe(false);
  });

  it('accepts each end state with its end time and a matching reason', () => {
    expect(
      DayOrderListItemSchema.safeParse({
        ...OPEN_DELIVERY,
        status: 'delivered',
        ended_at: ENDED_AT,
      }).success,
    ).toBe(true);
    expect(
      DayOrderListItemSchema.safeParse({ ...PICKUP, status: 'handed_over', ended_at: ENDED_AT })
        .success,
    ).toBe(true);
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'cancelled',
        ended_at: ENDED_AT,
        reason_code: 'kunde_abgesagt',
      }).success,
    ).toBe(true);
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'ended_unpaid',
        ended_at: ENDED_AT,
        reason_code: 'nicht_abgeholt',
      }).success,
    ).toBe(true);
    // Gegenprobe: ein ended_unpaid-Grund passt nicht zum Storno.
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'cancelled',
        ended_at: ENDED_AT,
        reason_code: 'nicht_abgeholt',
      }).success,
    ).toBe(false);
  });

  it('rejects an end state without end time', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...OPEN_DELIVERY, status: 'delivered' }).success,
    ).toBe(false);
  });

  it('rejects an open order with an end time', () => {
    expect(DayOrderListItemSchema.safeParse({ ...OPEN_DELIVERY, ended_at: ENDED_AT }).success).toBe(
      false,
    );
  });

  it('rejects a cancellation without reason', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...PICKUP, status: 'cancelled', ended_at: ENDED_AT })
        .success,
    ).toBe(false);
  });

  it('rejects ended_unpaid without reason and with a cancellation-only reason', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...PICKUP, status: 'ended_unpaid', ended_at: ENDED_AT })
        .success,
    ).toBe(false);
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'ended_unpaid',
        ended_at: ENDED_AT,
        reason_code: 'reklamation',
      }).success,
    ).toBe(false);
  });

  it('rejects a reason on an open order and on a handed-over order', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...PICKUP, reason_code: 'kunde_abgesagt' }).success,
    ).toBe(false);
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'handed_over',
        ended_at: ENDED_AT,
        reason_code: 'sonstiges',
      }).success,
    ).toBe(false);
  });

  it('rejects a delivery without address and a pickup with address', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...OPEN_DELIVERY, delivery_address: null }).success,
    ).toBe(false);
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        delivery_address: OPEN_DELIVERY.delivery_address,
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown status and a free-text reason', () => {
    expect(DayOrderListItemSchema.safeParse({ ...PICKUP, status: 'in_kitchen' }).success).toBe(
      false,
    );
    expect(
      DayOrderListItemSchema.safeParse({
        ...PICKUP,
        status: 'cancelled',
        ended_at: ENDED_AT,
        reason_code: 'Kunde hat sich beschwert (erfunden)',
      }).success,
    ).toBe(false);
  });

  it('rejects personal data beyond name and address line (phone, postal code)', () => {
    expect(
      DayOrderListItemSchema.safeParse({ ...PICKUP, contact_phone: '+49 30 23125 074' }).success,
    ).toBe(false);
    expect(
      DayOrderListItemSchema.safeParse({
        ...OPEN_DELIVERY,
        delivery_address: { ...OPEN_DELIVERY.delivery_address, postal_code: '99901' },
      }).success,
    ).toBe(false);
  });
});

describe('DayOrdersResponseSchema', () => {
  const RESPONSE = {
    orders: [OPEN_DELIVERY],
    incomplete: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        order_number: '0420',
        business_date: '2026-10-06',
        problem: 'end_state_without_event',
      },
    ],
    truncated: false,
    business_date: '2026-10-06',
  } as const;

  it('accepts orders, incomplete entries, the truncation flag and the business date', () => {
    expect(DayOrdersResponseSchema.safeParse(RESPONSE).success).toBe(true);
    // Gegenprobe: das Kuerzungs-Flag ist ein Wahrheitswert.
    expect(DayOrdersResponseSchema.safeParse({ ...RESPONSE, truncated: 'no' }).success).toBe(false);
  });

  it('requires the business date and rejects an invalid one', () => {
    const withoutDate = {
      orders: RESPONSE.orders,
      incomplete: RESPONSE.incomplete,
      truncated: RESPONSE.truncated,
    };
    expect(DayOrdersResponseSchema.safeParse(withoutDate).success).toBe(false);
    expect(
      DayOrdersResponseSchema.safeParse({ ...RESPONSE, business_date: '06.10.2026' }).success,
    ).toBe(false);
  });

  it('rejects additional fields on the response and on a list item', () => {
    expect(DayOrdersResponseSchema.safeParse({ ...RESPONSE, total_cents: 2340 }).success).toBe(
      false,
    );
    expect(
      DayOrdersResponseSchema.safeParse({
        ...RESPONSE,
        orders: [{ ...OPEN_DELIVERY, contact_phone: '+49 30 23125 074' }],
      }).success,
    ).toBe(false);
  });
});

describe('PhoneSuffixSearchBodySchema', () => {
  it('accepts three to fifteen digits, but not two', () => {
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '074' }).success).toBe(true);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '125074' }).success).toBe(true);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '123456789012345' }).success).toBe(
      true,
    );
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '07' }).success).toBe(false);
  });

  it('rejects fewer than three and more than fifteen digits', () => {
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '12' }).success).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '' }).success).toBe(false);
    expect(
      PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '1234567890123456' }).success,
    ).toBe(false);
  });

  it('accepts only digits — no spaces, plus sign, dashes or letters', () => {
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '12 34' }).success).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '+49302' }).success).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '125-074' }).success).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: 'abc' }).success).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: 74 }).success).toBe(false);
  });

  it('is strict: tenant_id or any other field is rejected', () => {
    expect(
      PhoneSuffixSearchBodySchema.safeParse({
        phone_suffix: '074',
        tenant_id: '66666666-6666-4666-8666-666666666666',
      }).success,
    ).toBe(false);
    expect(PhoneSuffixSearchBodySchema.safeParse({ phone_suffix: '074', query: 'x' }).success).toBe(
      false,
    );
    expect(PhoneSuffixSearchBodySchema.safeParse({}).success).toBe(false);
  });
});

describe('PhoneSuffixSearchResponseSchema', () => {
  it('accepts a list of order ids with the truncation flag, also an empty one', () => {
    expect(
      PhoneSuffixSearchResponseSchema.safeParse({ order_ids: [ORDER_ID], truncated: false })
        .success,
    ).toBe(true);
    expect(
      PhoneSuffixSearchResponseSchema.safeParse({ order_ids: [], truncated: true }).success,
    ).toBe(true);
    // Gegenprobe: ohne order_ids oder ohne Kuerzungs-Flag keine Suchantwort.
    expect(PhoneSuffixSearchResponseSchema.safeParse({ truncated: false }).success).toBe(false);
    expect(PhoneSuffixSearchResponseSchema.safeParse({ order_ids: [ORDER_ID] }).success).toBe(
      false,
    );
  });

  it('rejects non-uuid entries, a non-boolean flag and any additional field', () => {
    expect(
      PhoneSuffixSearchResponseSchema.safeParse({ order_ids: ['0419'], truncated: false }).success,
    ).toBe(false);
    expect(
      PhoneSuffixSearchResponseSchema.safeParse({ order_ids: [ORDER_ID], truncated: 'no' }).success,
    ).toBe(false);
    expect(
      PhoneSuffixSearchResponseSchema.safeParse({
        order_ids: [ORDER_ID],
        truncated: false,
        orders: [OPEN_DELIVERY],
      }).success,
    ).toBe(false);
  });
});

describe('IncompleteOrderListItemSchema — problem kinds of the day list', () => {
  const ITEM = {
    id: ORDER_ID,
    order_number: '0419',
    business_date: '2026-10-06',
  } as const;

  it('accepts an open order with an end event and a row that violates the list form', () => {
    for (const problem of ['open_with_end_event', 'invalid_list_row']) {
      expect(
        DayOrdersResponseSchema.safeParse({
          orders: [],
          incomplete: [{ ...ITEM, problem }],
          truncated: false,
          business_date: '2026-10-06',
        }).success,
      ).toBe(true);
    }
    // Gegenprobe: eine frei erfundene Problemart bleibt verboten.
    expect(
      DayOrdersResponseSchema.safeParse({
        orders: [],
        incomplete: [{ ...ITEM, problem: 'irgendwas' }],
        truncated: false,
        business_date: '2026-10-06',
      }).success,
    ).toBe(false);
  });
});
