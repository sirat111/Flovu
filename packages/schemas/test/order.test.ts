import { describe, expect, it } from 'vitest';
// Datenformen der Bestellung (K5). Eine Definition je Datenform in `@fluvo/schemas`, Typ per
// z.infer; snake_case wie DB-Spalten, `.strict()` an jeder Form. Geld immer Ganzzahl in Cent.
//
// Der Feldsatz von OrderSchema/OrderItemSchema/OrderCustomerDetailsSchema ist aus dem
// Datenwoerterbuch (K5) abgeleitet: die Pflichtfelder der jeweiligen Tabelle, tenant_id NICHT im
// Schema (wie bei MenuItemSchema — es ist eine reine DB-Spalte).
import {
  ChannelSchema,
  OrderCustomerDetailsSchema,
  OfferSnapshotSchema,
  OrderItemSchema,
  OrderSchema,
  OrderTypeSchema,
} from '@fluvo/schemas';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';

describe('OrderTypeSchema', () => {
  it('accepts delivery, pickup and takeaway (full union; CreateOrderInput restricts it)', () => {
    for (const t of ['delivery', 'pickup', 'takeaway']) {
      expect(OrderTypeSchema.safeParse(t).success).toBe(true);
    }
  });

  it('rejects an unknown order type', () => {
    expect(OrderTypeSchema.safeParse('dinein').success).toBe(false);
    expect(OrderTypeSchema.safeParse('').success).toBe(false);
  });
});

describe('ChannelSchema', () => {
  it('accepts voice and manual', () => {
    expect(ChannelSchema.safeParse('voice').success).toBe(true);
    expect(ChannelSchema.safeParse('manual').success).toBe(true);
  });

  it('rejects an unknown channel', () => {
    expect(ChannelSchema.safeParse('website').success).toBe(false);
  });
});

describe('OrderSchema', () => {
  const valid = {
    id: ORDER_ID,
    order_number: '1',
    order_type: 'pickup',
    status: 'received',
    current_revision: 1,
    business_date: '2026-10-06',
    is_preorder: false,
    is_test: false,
    channel: 'voice',
    acknowledged: false,
    subtotal_cents: 795,
    total_cents: 795,
    created_at: '2026-10-06T10:00:00.000Z',
  };

  it('accepts a representative received pickup order', () => {
    expect(OrderSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OrderSchema.safeParse({ ...valid, surprise: 1 }).success).toBe(false);
  });

  it('rejects a non-integer money amount', () => {
    expect(OrderSchema.safeParse({ ...valid, total_cents: 7.95 }).success).toBe(false);
  });
});

describe('OrderItemSchema', () => {
  const valid = {
    id: '44444444-4444-4444-8444-444444444444',
    order_id: ORDER_ID,
    revision: 1,
    position_no: 1,
    item_name_snapshot: 'Pizza Margherita (erfunden)',
    quantity: 2,
    unit_price_cents: 795,
    tax_rate: 'standard',
    tax_cents: 254,
    // Pflichtfeld; leer, weil diese Position keine Extras traegt.
    choices_snapshot: [],
    options_snapshot: [],
    removals_snapshot: [],
    credit_cents: 0,
    line_total_cents: 1590,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: null,
  };

  it('accepts a representative frozen position', () => {
    expect(OrderItemSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OrderItemSchema.safeParse({ ...valid, surprise: 1 }).success).toBe(false);
  });

  it('rejects a fractional unit price (money is integer cents)', () => {
    expect(OrderItemSchema.safeParse({ ...valid, unit_price_cents: 7.95 }).success).toBe(false);
  });

  // options_snapshot ist Pflichtfeld, damit
  // `line_total` immer nachrechenbar ist und keine Position ohne das Feld in die DB kommt. Eigener,
  // vom gemeinsamen `valid` unabhaengiger Datensatz, damit eine spaetere Aenderung an `valid` diesen
  // Test nicht verfaelscht.
  it('rejects a position missing options_snapshot (required) but accepts an empty array', () => {
    const withoutOptions = {
      id: '44444444-4444-4444-8444-444444444444',
      order_id: ORDER_ID,
      revision: 1,
      position_no: 1,
      item_name_snapshot: 'Pizza Margherita (erfunden)',
      quantity: 2,
      unit_price_cents: 795,
      tax_rate: 'standard',
      tax_cents: 254,
      choices_snapshot: [],
      removals_snapshot: [],
      credit_cents: 0,
      line_total_cents: 1590,
      offer_id: null,
      offer_name_snapshot: null,
      list_price_cents: null,
    };
    expect(OrderItemSchema.safeParse(withoutOptions).success).toBe(false);
    expect(OrderItemSchema.safeParse({ ...withoutOptions, options_snapshot: [] }).success).toBe(
      true,
    );
  });

  // Angebotsstand (ADR 0065 Punkt 4): Pflicht ohne Vorgabewert wie die uebrigen eingefrorenen Felder (Muster
  // ADR 0049 Punkt 10); alle drei gemeinsam oder keines, der Einzelpreis unter dem Kartenpreis.
  describe('offer snapshot', () => {
    const withOffer = {
      ...valid,
      quantity: 2,
      unit_price_cents: 700,
      line_total_cents: 1400,
      offer_id: '0ffe0000-0000-4000-8000-000000000001',
      offer_name_snapshot: 'Pizzatag (erfunden)',
      list_price_cents: 900,
    };

    it('accepts a position frozen at an offer price', () => {
      expect(OrderItemSchema.safeParse(withOffer).success).toBe(true);
    });

    it.each(['offer_id', 'offer_name_snapshot', 'list_price_cents'])(
      'rejects a position without %s (required, no default)',
      (field) => {
        const without = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));
        expect(OrderItemSchema.safeParse(without).success).toBe(false);
      },
    );

    it.each<[string, Record<string, null>]>([
      ['only the offer id', { offer_name_snapshot: null, list_price_cents: null }],
      ['only the name', { offer_id: null, list_price_cents: null }],
      ['only the menu price', { offer_id: null, offer_name_snapshot: null }],
      ['no menu price', { list_price_cents: null }],
      ['no name', { offer_name_snapshot: null }],
      ['no offer id', { offer_id: null }],
    ])('rejects a position with %s', (_case, missing) => {
      expect(OrderItemSchema.safeParse({ ...withOffer, ...missing }).success).toBe(false);
    });

    it.each([700, 650])('rejects a menu price of %i at an offer price of 700', (listPrice) => {
      expect(OrderItemSchema.safeParse({ ...withOffer, list_price_cents: listPrice }).success).toBe(
        false,
      );
    });

    it.each(['', '   '])('rejects a blank offer name %j', (name) => {
      expect(OrderItemSchema.safeParse({ ...withOffer, offer_name_snapshot: name }).success).toBe(
        false,
      );
    });

    it('rejects a fractional menu price', () => {
      expect(OrderItemSchema.safeParse({ ...withOffer, list_price_cents: 900.5 }).success).toBe(
        false,
      );
    });
  });
});

describe('OrderCustomerDetailsSchema', () => {
  it('accepts a row with a null contact_name (takeaway, name optional)', () => {
    expect(
      OrderCustomerDetailsSchema.safeParse({ order_id: ORDER_ID, contact_name: null }).success,
    ).toBe(true);
  });

  it('accepts a row with contact name, phone and note', () => {
    expect(
      OrderCustomerDetailsSchema.safeParse({
        order_id: ORDER_ID,
        contact_name: 'Testkunde',
        contact_phone: '+49 30 23125 111',
        note: 'Tor 2 (erfunden)',
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OrderCustomerDetailsSchema.safeParse({ order_id: ORDER_ID, surprise: 1 }).success).toBe(
      false,
    );
  });
});

// Der eingefrorene Angebotsstand als ein Wert (ADR 0065 Punkt 4); dieselben Feldregeln gelten an der gespeicherten
// Position.
describe('OfferSnapshotSchema', () => {
  const snapshot = {
    offer_id: '0ffe0000-0000-4000-8000-000000000001',
    name: 'Pizzatag (erfunden)',
    list_price_cents: 900,
  };

  it('accepts a complete offer snapshot', () => {
    expect(OfferSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a missing offer id', { offer_id: undefined }],
    ['an offer id that is no uuid', { offer_id: 'pizzatag' }],
    ['a missing name', { name: undefined }],
    ['a blank name', { name: '   ' }],
    ['a missing menu price', { list_price_cents: undefined }],
    ['a menu price of 0', { list_price_cents: 0 }],
    ['a fractional menu price', { list_price_cents: 900.5 }],
    ['an unknown field', { surprise: 1 }],
  ])('rejects %s', (_case, change) => {
    expect(OfferSnapshotSchema.safeParse({ ...snapshot, ...change }).success).toBe(false);
  });
});
