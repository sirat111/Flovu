import { describe, expect, it } from 'vitest';
// Datenformen der Bestellung (AP-019, K5). Eine Definition je Datenform in `@fluvo/schemas`, Typ per
// z.infer; snake_case wie DB-Spalten, `.strict()` an jeder Form. Geld immer Ganzzahl in Cent. Rot aus
// dem richtigen Grund, solange die Schemas fehlen (Phase 3).
//
// ANNAHME (Vertragsluecke, im Bericht vermerkt): Der genaue Feldsatz von OrderSchema/OrderItemSchema/
// OrderCustomerDetailsSchema ist im Plan nicht feldscharf festgelegt — hier aus dem Datenwoerterbuch
// (K5) abgeleitet: die Pflichtfelder der jeweiligen Tabelle, tenant_id NICHT im Schema (wie bei
// MenuItemSchema — es ist eine reine DB-Spalte).
import {
  ChannelSchema,
  OrderCustomerDetailsSchema,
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
    // Seit Pruefrunde 1 Pflichtfeld (Anforderung geaendert): leer, weil Extras erst mit AP-021 kommen.
    options_snapshot: [],
    line_total_cents: 1590,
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

  // Seit Pruefrunde 1 (AP-019) ist options_snapshot Pflichtfeld (war .optional()), damit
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
      line_total_cents: 1590,
    };
    expect(OrderItemSchema.safeParse(withoutOptions).success).toBe(false);
    expect(OrderItemSchema.safeParse({ ...withoutOptions, options_snapshot: [] }).success).toBe(
      true,
    );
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
