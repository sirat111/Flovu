import { describe, expect, it } from 'vitest';
// Eingabe-Schema des Kern-Befehls `createOrder`. Eine Definition je Datenform
// in `@fluvo/schemas`, Typ per z.infer; snake_case wie die uebrigen Schemas. `.strict()` lehnt
// unbekannte Felder ab. Obergrenzen am Eingang: <= 50 Positionen, Menge positive Ganzzahl <= 99.
//
// `CreateOrderInput` ist eine DISKRIMINIERTE UNION auf `order_type` — die Variante `delivery`
// verlangt `delivery_address` (Pflicht), die Varianten `pickup`/`takeaway` verbieten es (`.strict()`).
// Die vier typisierten Liefer-Ablehnungen stehen in `CreateOrderErrorSchema`.
import {
  CreateOrderInputSchema,
  CreateOrderErrorSchema,
  CreateOrderResultSchema,
} from '@fluvo/schemas';

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

const valid = {
  order_type: 'pickup',
  channel: 'voice',
  actor: USER,
  idempotency_key: 'call-abholung-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

const ADDRESS = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: '10115',
} as const;

const validDelivery = {
  order_type: 'delivery',
  channel: 'voice',
  actor: USER,
  idempotency_key: 'call-lieferung-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  contact_name: 'Testkunde',
  delivery_address: ADDRESS,
} as const;

describe('CreateOrderInputSchema — valid shapes', () => {
  it('accepts a minimal valid pickup order', () => {
    expect(CreateOrderInputSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts takeaway over the manual channel', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, order_type: 'takeaway', channel: 'manual' })
        .success,
    ).toBe(true);
  });

  it('accepts optional contact_name, contact_phone and note', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...valid,
        contact_name: 'Testkunde',
        contact_phone: '+49 30 23125 111',
        note: 'ohne Zwiebeln (erfunden)',
      }).success,
    ).toBe(true);
  });

  it('accepts up to 50 positions', () => {
    const items = Array.from({ length: 50 }, () => ({
      item_id: ITEM_ID,
      variant_id: VARIANT_ID,
      quantity: 1,
    }));
    expect(CreateOrderInputSchema.safeParse({ ...valid, items }).success).toBe(true);
  });

  it('accepts a quantity of 99 (upper bound)', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...valid,
        items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 99 }],
      }).success,
    ).toBe(true);
  });
});

describe('CreateOrderInputSchema — delivery variant (discriminated union)', () => {
  it('accepts a delivery order that carries a delivery_address', () => {
    expect(CreateOrderInputSchema.safeParse(validDelivery).success).toBe(true);
  });

  it('rejects a delivery order WITHOUT a delivery_address', () => {
    const { delivery_address: _omit, ...noAddress } = validDelivery;
    expect(CreateOrderInputSchema.safeParse(noAddress).success).toBe(false);
  });

  it('rejects a pickup/takeaway order that carries a delivery_address (.strict)', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, delivery_address: ADDRESS }).success).toBe(
      false,
    );
    expect(
      CreateOrderInputSchema.safeParse({
        ...valid,
        order_type: 'takeaway',
        channel: 'manual',
        delivery_address: ADDRESS,
      }).success,
    ).toBe(false);
  });

  it('accepts a delivery_address with optional city_district and floor', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...validDelivery,
        delivery_address: {
          ...ADDRESS,
          city_district: 'Testviertel-Nord (erfunden)',
          floor: '2. OG (erfunden)',
        },
      }).success,
    ).toBe(true);
  });

  it('rejects a delivery_address missing the required postal_code', () => {
    const { postal_code: _omit, ...noPostal } = ADDRESS;
    expect(
      CreateOrderInputSchema.safeParse({ ...validDelivery, delivery_address: noPostal }).success,
    ).toBe(false);
  });
});

describe('CreateOrderErrorSchema — delivery rejections', () => {
  it('includes the four new typed delivery rejections', () => {
    for (const error of [
      'outside_delivery_area',
      'below_minimum_order',
      'closed',
      'delivery_unavailable',
    ] as const) {
      expect(CreateOrderErrorSchema.safeParse(error).success).toBe(true);
    }
  });

  it('still carries the earlier createOrder errors', () => {
    for (const error of ['invalid_input', 'not_found', 'item_unavailable'] as const) {
      expect(CreateOrderErrorSchema.safeParse(error).success).toBe(true);
    }
  });

  // Q62: Ein fehlender Name ist ein Hinweis der Oberflaeche, keine Ablehnung des Kerns.
  it('has no rejection for a missing contact name', () => {
    expect(CreateOrderErrorSchema.safeParse('name_required').success).toBe(false);
    expect(CreateOrderResultSchema.safeParse({ ok: false, error: 'name_required' }).success).toBe(
      false,
    );
  });
});

// Das Ergebnis-Schema von createOrder traegt bei einer verspaeteten Wiederholung den
// AKTUELLEN Status der bestehenden Bestellung, nicht mehr fest `received`. `status` ist deshalb die
// Status-Union (OrderStatusSchema), kein Literal. Ein unbekannter Status wird weiter abgelehnt.
describe('CreateOrderResultSchema — ok result carries the current order status', () => {
  const ok = {
    ok: true,
    order_id: '33333333-3333-4333-8333-333333333333',
    order_number: '42',
  } as const;

  it('accepts an ok result with status received (new order)', () => {
    expect(CreateOrderResultSchema.safeParse({ ...ok, status: 'received' }).success).toBe(true);
  });

  it('accepts an ok result with status delivered (late replay)', () => {
    expect(CreateOrderResultSchema.safeParse({ ...ok, status: 'delivered' }).success).toBe(true);
  });

  it('accepts an ok result with status cancelled (late replay)', () => {
    expect(CreateOrderResultSchema.safeParse({ ...ok, status: 'cancelled' }).success).toBe(true);
  });

  it('rejects an ok result with an unknown status', () => {
    expect(CreateOrderResultSchema.safeParse({ ...ok, status: 'shipped' }).success).toBe(false);
  });
});

describe('CreateOrderInputSchema — rejected shapes', () => {
  it('rejects an unknown order_type and an unknown channel', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, order_type: 'dinein' }).success).toBe(
      false,
    );
    expect(CreateOrderInputSchema.safeParse({ ...valid, channel: 'sms' }).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, surprise: 1 }).success).toBe(false);
  });

  it('rejects an empty items list (at least one position)', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, items: [] }).success).toBe(false);
  });

  it('rejects more than 50 positions', () => {
    const items = Array.from({ length: 51 }, () => ({
      item_id: ITEM_ID,
      variant_id: VARIANT_ID,
      quantity: 1,
    }));
    expect(CreateOrderInputSchema.safeParse({ ...valid, items }).success).toBe(false);
  });

  it('rejects a non-positive, fractional or too-large quantity', () => {
    for (const quantity of [0, -1, 1.5, 100]) {
      expect(
        CreateOrderInputSchema.safeParse({
          ...valid,
          items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity }],
        }).success,
      ).toBe(false);
    }
  });

  it('rejects a position missing item_id or variant_id', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        ...valid,
        items: [{ variant_id: VARIANT_ID, quantity: 1 }],
      }).success,
    ).toBe(false);
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, items: [{ item_id: ITEM_ID, quantity: 1 }] })
        .success,
    ).toBe(false);
  });

  it('rejects an invalid actor and a missing/empty idempotency_key', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, actor: 'Testkunde' }).success).toBe(false);
    const { idempotency_key: _omit, ...withoutKey } = valid;
    expect(CreateOrderInputSchema.safeParse(withoutKey).success).toBe(false);
    expect(CreateOrderInputSchema.safeParse({ ...valid, idempotency_key: '' }).success).toBe(false);
  });
});

// Obergrenzen und Zeichensatz an idempotency_key, contact_name, contact_phone, note: Grenzwert
// gueltig, Grenzwert+1 ungueltig; der Idempotenz-Schluessel darf nur [A-Za-z0-9._:-] enthalten,
// damit nie eine Rufnummer oder Freitext als Schluessel landet.
describe('CreateOrderInputSchema — length and format limits', () => {
  it('accepts an idempotency_key of 200 chars but rejects 201', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, idempotency_key: 'a'.repeat(200) }).success,
    ).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, idempotency_key: 'a'.repeat(201) }).success,
    ).toBe(false);
  });

  it('rejects an idempotency_key with spaces or + (no phone number / free text as key)', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, idempotency_key: '+49 30 23125 111' }).success,
    ).toBe(false);
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, idempotency_key: 'bestellung bitte' }).success,
    ).toBe(false);
    expect(
      CreateOrderInputSchema.safeParse({
        ...valid,
        idempotency_key: 'call-0a11ce00-0000-4000-8000-000000000001',
      }).success,
    ).toBe(true);
  });

  it('accepts a contact_name of 100 chars but rejects 101', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, contact_name: 'a'.repeat(100) }).success,
    ).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, contact_name: 'a'.repeat(101) }).success,
    ).toBe(false);
  });

  it('accepts a contact_phone of 50 chars but rejects 51', () => {
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, contact_phone: '0'.repeat(50) }).success,
    ).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse({ ...valid, contact_phone: '0'.repeat(51) }).success,
    ).toBe(false);
  });

  it('accepts a note of 500 chars but rejects 501', () => {
    expect(CreateOrderInputSchema.safeParse({ ...valid, note: 'a'.repeat(500) }).success).toBe(
      true,
    );
    expect(CreateOrderInputSchema.safeParse({ ...valid, note: 'a'.repeat(501) }).success).toBe(
      false,
    );
  });
});
