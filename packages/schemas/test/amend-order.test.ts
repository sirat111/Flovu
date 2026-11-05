import { describe, expect, it } from 'vitest';
// Eingabe/Ergebnis des Kern-Befehls `amendOrder` (Bestellung aendern — Positionen,
// Bestellart, Fassungen; FA-11, K3, K5, ADR 0022). Verhaltenstest an der
// Schemagrenze. `.strict()`, Pflicht-`idempotency_key`, optionale `items`/`order_type`, bei Wechsel zu
// `delivery` Pflicht-`delivery_address`. Ergebnis-Union mit `warnings` (Literal-Union) und fester
// Fehlermenge.
//
// ADR 0023 Punkt 2: `payment_recorded` ist KEIN Eingabefeld mehr — der Kern leitet den
// Zahlungsstand serverseitig aus `order_collections` ab. Dass ein mitgegebenes `payment_recorded`
// abgelehnt und das Fehlen akzeptiert wird, prueft `payment-recorded-removed.test.ts`.
import {
  AmendOrderErrorSchema,
  AmendOrderInputSchema,
  AmendOrderResultSchema,
  AmendOrderWarningSchema,
} from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs (keine Personendaten).
const ORDER_ID = '66666666-6666-4666-8666-666666666666';
const ITEM_ID = '66666666-6666-4666-8666-6666666666a1';
const VARIANT_ID = '66666666-6666-4666-8666-6666666666b2';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000066';

const line = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2 } as const;
const base = {
  order_id: ORDER_ID,
  role: 'annahme',
  actor: ACTOR,
  idempotency_key: 'amend-dev-1',
} as const;

describe('AmendOrderInputSchema — accepts the valid amend shapes', () => {
  it('accepts a positions-only amend (new item set, no order_type change)', () => {
    expect(AmendOrderInputSchema.safeParse({ ...base, items: [line] }).success).toBe(true);
  });

  it('accepts a pure order-type switch to pickup without new items', () => {
    expect(AmendOrderInputSchema.safeParse({ ...base, order_type: 'pickup' }).success).toBe(true);
  });

  it('accepts a switch to delivery WITH a delivery_address', () => {
    expect(
      AmendOrderInputSchema.safeParse({
        ...base,
        order_type: 'delivery',
        delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
      }).success,
    ).toBe(true);
  });

  it('accepts items together with an order-type switch', () => {
    expect(
      AmendOrderInputSchema.safeParse({ ...base, order_type: 'pickup', items: [line] }).success,
    ).toBe(true);
  });
});

describe('AmendOrderInputSchema — rejects invalid shapes', () => {
  it('requires idempotency_key (same key twice -> one revision, FA-11-T13)', () => {
    const { idempotency_key, ...withoutKey } = base;
    void idempotency_key;
    expect(AmendOrderInputSchema.safeParse({ ...withoutKey, items: [line] }).success).toBe(false);
  });

  it('requires a delivery_address when switching to delivery', () => {
    expect(AmendOrderInputSchema.safeParse({ ...base, order_type: 'delivery' }).success).toBe(
      false,
    );
  });

  it('rejects a delivery_address when NOT switching to delivery (strict)', () => {
    expect(
      AmendOrderInputSchema.safeParse({
        ...base,
        order_type: 'pickup',
        delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown field (strict)', () => {
    expect(
      AmendOrderInputSchema.safeParse({ ...base, items: [line], surprise: true }).success,
    ).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(
      AmendOrderInputSchema.safeParse({ ...base, role: 'driver', items: [line] }).success,
    ).toBe(false);
  });

  it('rejects an invalid actor (name instead of id)', () => {
    expect(
      AmendOrderInputSchema.safeParse({ ...base, actor: 'Mustermann', items: [line] }).success,
    ).toBe(false);
  });
});

describe('expected_revision', () => {
  it('is optional and takes a positive whole number', () => {
    expect(AmendOrderInputSchema.safeParse(base).success).toBe(true);
    expect(AmendOrderInputSchema.safeParse({ ...base, expected_revision: 3 }).success).toBe(true);
  });

  it.each([[0], [-1], [1.5], ['1'], [null]])('rejects %j', (expected_revision) => {
    expect(AmendOrderInputSchema.safeParse({ ...base, expected_revision }).success).toBe(false);
  });
});

describe('AmendOrderErrorSchema — fixed error set (ADR 0022)', () => {
  const ERRORS = [
    'not_found',
    'not_amendable',
    'invalid_input',
    'outside_delivery_area',
    'delivery_unavailable',
    'price_missing',
    'item_unavailable',
    'revision_changed',
  ] as const;

  it.each(ERRORS)('accepts error %s', (error) => {
    expect(AmendOrderErrorSchema.safeParse(error).success).toBe(true);
  });

  it('rejects an unknown error', () => {
    expect(AmendOrderErrorSchema.safeParse('below_minimum_order').success).toBe(false);
  });
});

describe('AmendOrderWarningSchema — below_minimum_order is a warning, not an error', () => {
  it('accepts below_minimum_order as a warning', () => {
    expect(AmendOrderWarningSchema.safeParse('below_minimum_order').success).toBe(true);
  });

  it('rejects an unknown warning', () => {
    expect(AmendOrderWarningSchema.safeParse('closed').success).toBe(false);
  });
});

describe('AmendOrderResultSchema — ok carries revision + warnings, err carries the error', () => {
  it('accepts an ok result with a new revision and a warnings list', () => {
    expect(
      AmendOrderResultSchema.safeParse({
        ok: true,
        order_id: ORDER_ID,
        revision: 2,
        status: 'received',
        changed: true,
        warnings: ['below_minimum_order'],
      }).success,
    ).toBe(true);
  });

  it('accepts an ok result with an empty warnings list (changed:false on idempotent replay)', () => {
    expect(
      AmendOrderResultSchema.safeParse({
        ok: true,
        order_id: ORDER_ID,
        revision: 2,
        status: 'received',
        changed: false,
        warnings: [],
      }).success,
    ).toBe(true);
  });

  it('accepts a typed error result', () => {
    expect(AmendOrderResultSchema.safeParse({ ok: false, error: 'not_amendable' }).success).toBe(
      true,
    );
  });
});
