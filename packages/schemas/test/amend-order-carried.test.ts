import { describe, expect, it } from 'vitest';
import {
  AmendOrderBodySchema,
  AmendOrderInputSchema,
  AmendPreviewContextSchema,
  CarriedLineSchema,
  OrderPreviewBodySchema,
  OrderQuoteDraftSchema,
} from '@fluvo/schemas';

// Beim Aendern uebernimmt ein Verweis eine eingefrorene Position der genannten Fassung (ADR 0022). Der Verweis
// traegt keinen Inhalt: nur die Positionsnummer, die Menge und die Notiz. Erfundene, erkennbar unechte IDs.

const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const ITEM_ID = '77777777-7777-4777-8777-7777777777a1';
const VARIANT_ID = '77777777-7777-4777-8777-7777777777b2';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000077';

const full = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 } as const;
const carried = { from_position_no: 1, quantity: 2 } as const;
const base = {
  order_id: ORDER_ID,
  role: 'annahme',
  actor: ACTOR,
  idempotency_key: 'amend-carried-1',
} as const;

describe('CarriedLineSchema', () => {
  it('accepts position number, quantity and an optional note', () => {
    expect(CarriedLineSchema.safeParse(carried).success).toBe(true);
    expect(CarriedLineSchema.safeParse({ ...carried, note: 'gut durch' }).success).toBe(true);
  });

  it.each([
    ['item_id', ITEM_ID],
    ['variant_id', VARIANT_ID],
    ['option_ids', []],
    ['choice_ids', []],
    ['removed_ingredient_ids', []],
    ['unit_price_cents', 100],
  ])('rejects the content field %s: a reference never carries content', (field, value) => {
    expect(CarriedLineSchema.safeParse({ ...carried, [field]: value }).success).toBe(false);
  });

  it.each([[0], [-1], [1.5], ['1']])('rejects %j as a position number', (value) => {
    expect(CarriedLineSchema.safeParse({ ...carried, from_position_no: value }).success).toBe(
      false,
    );
  });

  it.each([[0], [100], [1.5]])('rejects the quantity %j', (value) => {
    expect(CarriedLineSchema.safeParse({ ...carried, quantity: value }).success).toBe(false);
  });
});

describe('AmendOrderInputSchema with carried lines', () => {
  it('accepts carried and full positions side by side with the revision they rest on', () => {
    const parsed = AmendOrderInputSchema.safeParse({
      ...base,
      expected_revision: 1,
      items: [carried, full],
    });

    expect(parsed.success).toBe(true);
  });

  it('requires expected_revision as soon as one position is carried', () => {
    expect(AmendOrderInputSchema.safeParse({ ...base, items: [carried, full] }).success).toBe(
      false,
    );
  });

  it('still accepts full positions without expected_revision', () => {
    expect(AmendOrderInputSchema.safeParse({ ...base, items: [full] }).success).toBe(true);
  });

  it('rejects two references to the same position', () => {
    const parsed = AmendOrderInputSchema.safeParse({
      ...base,
      expected_revision: 1,
      items: [
        { from_position_no: 1, quantity: 1 },
        { from_position_no: 1, quantity: 1 },
      ],
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects a position that mixes a reference with content', () => {
    const parsed = AmendOrderInputSchema.safeParse({
      ...base,
      expected_revision: 1,
      items: [{ ...full, from_position_no: 1 }],
    });

    expect(parsed.success).toBe(false);
  });

  it('carries the rule into a switch of the order type', () => {
    const toPickup = { ...base, order_type: 'pickup', items: [carried] };

    expect(AmendOrderInputSchema.safeParse(toPickup).success).toBe(false);
    expect(AmendOrderInputSchema.safeParse({ ...toPickup, expected_revision: 3 }).success).toBe(
      true,
    );
  });
});

describe('AmendOrderBodySchema with carried lines', () => {
  const body = { idempotency_key: 'amend-carried-2', expected_revision: 1 } as const;

  it('accepts a reference in the route body', () => {
    expect(AmendOrderBodySchema.safeParse({ ...body, items: [carried, full] }).success).toBe(true);
  });

  it('rejects an unknown field at the reference', () => {
    const parsed = AmendOrderBodySchema.safeParse({
      ...body,
      items: [{ ...carried, item_id: ITEM_ID }],
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects a reference without expected_revision', () => {
    expect(
      AmendOrderBodySchema.safeParse({ idempotency_key: 'amend-carried-3', items: [carried] })
        .success,
    ).toBe(false);
  });
});

describe('OrderPreviewBodySchema', () => {
  const draft = { order_type: 'pickup', items: [full, { ...full, quantity: 3 }] } as const;
  const amend = {
    order_id: ORDER_ID,
    expected_revision: 2,
    carried: [{ item_index: 1, from_position_no: 1 }],
  } as const;

  it('accepts every plain quote draft unchanged', () => {
    expect(OrderPreviewBodySchema.safeParse(draft).success).toBe(true);
    expect(OrderQuoteDraftSchema.safeParse(draft).success).toBe(true);
  });

  it('accepts the amend context: which positions are carried from which revision', () => {
    expect(OrderPreviewBodySchema.safeParse({ ...draft, amend }).success).toBe(true);
  });

  it('the plain quote draft does not know the amend context', () => {
    expect(OrderQuoteDraftSchema.safeParse({ ...draft, amend }).success).toBe(false);
  });

  it.each([
    ['an index beyond the positions', { carried: [{ item_index: 2, from_position_no: 1 }] }],
    [
      'the same index twice',
      {
        carried: [
          { item_index: 1, from_position_no: 1 },
          { item_index: 1, from_position_no: 2 },
        ],
      },
    ],
    [
      'the same position twice',
      {
        carried: [
          { item_index: 0, from_position_no: 1 },
          { item_index: 1, from_position_no: 1 },
        ],
      },
    ],
    ['an unknown field', { price_cents: 1 }],
    ['a missing revision', { expected_revision: undefined }],
  ])('rejects %s', (_label, change) => {
    expect(
      OrderPreviewBodySchema.safeParse({ ...draft, amend: { ...amend, ...change } }).success,
    ).toBe(false);
  });
});

describe('AmendPreviewContextSchema', () => {
  const context = { order_id: ORDER_ID, expected_revision: 1 } as const;

  it('accepts distinct places and distinct positions', () => {
    const carried = [
      { item_index: 0, from_position_no: 2 },
      { item_index: 1, from_position_no: 1 },
    ];

    expect(AmendPreviewContextSchema.safeParse({ ...context, carried }).success).toBe(true);
  });

  it('rejects the same place twice on its own, without the positions around it', () => {
    const carried = [
      { item_index: 0, from_position_no: 1 },
      { item_index: 0, from_position_no: 2 },
    ];

    expect(AmendPreviewContextSchema.safeParse({ ...context, carried }).success).toBe(false);
  });

  it('rejects the same position twice on its own: a frozen line counts once', () => {
    const carried = [
      { item_index: 0, from_position_no: 1 },
      { item_index: 1, from_position_no: 1 },
    ];

    expect(AmendPreviewContextSchema.safeParse({ ...context, carried }).success).toBe(false);
  });
});
