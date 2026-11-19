import { describe, expect, it } from 'vitest';
import {
  AmendOrderInputSchema,
  CreateOrderInputSchema,
  incompleteMenuItemKey,
  MAX_POSITION_REMOVALS,
  OrderDetailPositionSchema,
  OrderHistoryEntrySchema,
  OrderItemSchema,
  OrderingMenuSchema,
  OrderQuoteDraftSchema,
  QuoteLineSchema,
  RemovalSnapshotSchema,
  type IncompleteMenuItem,
} from '@fluvo/schemas';

// Die Auswahl „Ohne“ an der Systemgrenze (ADR 0049): Der Eingang kennt nur die IDs der Zutaten, nie einen
// Betrag; die eingefrorene Form trägt Name und Ausgleich. Erfundene Testdaten.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

const position = (extra: Record<string, unknown>) => ({
  item_id: id(1),
  variant_id: id(2),
  quantity: 1,
  ...extra,
});

const order = (actor: string, items: readonly unknown[]) => ({
  order_type: 'pickup',
  channel: 'manual',
  actor,
  idempotency_key: 'removals-key',
  items,
});

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000049';

function without(
  source: Readonly<Record<string, unknown>>,
  field: string,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(source).filter(([key]) => key !== field));
}

describe('removed_ingredient_ids on a position', () => {
  it('accepts a list of ingredient ids', () => {
    const parsed = CreateOrderInputSchema.safeParse(
      order(STAFF, [position({ removed_ingredient_ids: [id(3), id(4)] })]),
    );
    expect(parsed.success).toBe(true);
  });

  it('stays optional, a position without it is valid', () => {
    expect(CreateOrderInputSchema.safeParse(order(STAFF, [position({})])).success).toBe(true);
  });

  it('rejects the same ingredient twice', () => {
    const parsed = CreateOrderInputSchema.safeParse(
      order(STAFF, [position({ removed_ingredient_ids: [id(3), id(3)] })]),
    );
    expect(parsed.success).toBe(false);
  });

  it('rejects anything but ids', () => {
    const parsed = CreateOrderInputSchema.safeParse(
      order(STAFF, [position({ removed_ingredient_ids: ['Champignons'] })]),
    );
    expect(parsed.success).toBe(false);
  });

  it('caps the list at the limit', () => {
    const at = Array.from({ length: MAX_POSITION_REMOVALS }, (_, n) => id(100 + n));
    expect(
      CreateOrderInputSchema.safeParse(order(STAFF, [position({ removed_ingredient_ids: at })]))
        .success,
    ).toBe(true);
    expect(
      CreateOrderInputSchema.safeParse(
        order(STAFF, [position({ removed_ingredient_ids: [...at, id(999)] })]),
      ).success,
    ).toBe(false);
  });

  it('is no exception for a person: voice and device actors may send it too', () => {
    for (const actor of ['voice', `device:${id(9)}`]) {
      const parsed = CreateOrderInputSchema.safeParse({
        ...order(actor, [position({ removed_ingredient_ids: [id(3)] })]),
        channel: actor === 'voice' ? 'voice' : 'manual',
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('never takes an amount from the caller', () => {
    const parsed = CreateOrderInputSchema.safeParse(
      order(STAFF, [position({ removed_ingredient_ids: [id(3)], credit_cents: 500 })]),
    );
    expect(parsed.success).toBe(false);
  });

  it('reaches the preview and the amendment through the same position form', () => {
    const items = [position({ removed_ingredient_ids: [id(3)] })];
    expect(OrderQuoteDraftSchema.safeParse({ order_type: 'pickup', items }).success).toBe(true);
    expect(
      AmendOrderInputSchema.safeParse({
        order_id: id(7),
        role: 'annahme',
        actor: STAFF,
        idempotency_key: 'amend-removals-key',
        items,
      }).success,
    ).toBe(true);
  });
});

describe('frozen removals', () => {
  it('keeps name and credit, and nothing else', () => {
    expect(
      RemovalSnapshotSchema.safeParse({ name: 'Champignons (erfunden)', credit_cents: 50 }).success,
    ).toBe(true);
    expect(RemovalSnapshotSchema.safeParse({ name: '', credit_cents: 50 }).success).toBe(false);
    expect(
      RemovalSnapshotSchema.safeParse({ name: 'Champignons (erfunden)', credit_cents: -1 }).success,
    ).toBe(false);
    expect(
      RemovalSnapshotSchema.safeParse({
        name: 'Champignons (erfunden)',
        credit_cents: 50,
        id: id(3),
      }).success,
    ).toBe(false);
  });

  const line = {
    id: id(10),
    order_id: id(11),
    revision: 1,
    position_no: 1,
    item_name_snapshot: 'Pizza (erfunden)',
    quantity: 1,
    unit_price_cents: 850,
    tax_rate: 'reduced',
    choices_snapshot: [],
    options_snapshot: [],
    line_total_cents: 850,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: null,
    combo_group_no: null,
  };

  it('reads a stored position with removals and credit', () => {
    const parsed = OrderItemSchema.parse({
      ...line,
      choices_snapshot: [],
      options_snapshot: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
      removals_snapshot: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
      credit_cents: 50,
    });
    expect(parsed.credit_cents).toBe(50);
  });

  // Ein vergessener Ausgleich würde sonst still zu 0, und der Beleg stünde falsch da.
  it.each(['removals_snapshot', 'credit_cents'])(
    'rejects a stored position without %s',
    (field) => {
      const complete = { ...line, removals_snapshot: [], credit_cents: 0 };
      expect(OrderItemSchema.safeParse(complete).success).toBe(true);
      expect(OrderItemSchema.safeParse(without(complete, field)).success).toBe(false);
    },
  );

  it('carries removals and credit on a line of the quote', () => {
    const parsed = QuoteLineSchema.parse({
      item_name: 'Pizza (erfunden)',
      item_number: null,
      variant_name: 'klein',
      quantity: 1,
      unit_price_cents: 850,
      tax_rate: 'reduced',
      piece_total_cents: 850,
      line_total_cents: 850,
      tax_cents: 56,
      choices_snapshot: [],
      options_snapshot: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
      removals_snapshot: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
      credit_cents: 50,
      offer: null,
    });
    expect(parsed.removals_snapshot).toEqual([
      { name: 'Champignons (erfunden)', credit_cents: 50 },
    ]);
    expect(parsed.credit_cents).toBe(50);
  });

  it('carries removals and credit on a position of the detail', () => {
    const parsed = OrderDetailPositionSchema.parse({
      position_no: 1,
      quantity: 1,
      item_number: null,
      item_name: 'Pizza (erfunden)',
      variant_name: 'klein',
      unit_price_cents: 850,
      line_total_cents: 850,
      choices: [],
      options: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
      removals: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
      credit_cents: 50,
      note: null,
      offer: null,
    });
    expect(parsed.removals).toEqual([{ name: 'Champignons (erfunden)', credit_cents: 50 }]);
    expect(parsed.credit_cents).toBe(50);
  });

  const quoteLine = {
    item_name: 'Pizza (erfunden)',
    item_number: null,
    variant_name: 'klein',
    quantity: 1,
    unit_price_cents: 850,
    tax_rate: 'reduced',
    piece_total_cents: 850,
    line_total_cents: 850,
    tax_cents: 56,
    choices_snapshot: [],
    options_snapshot: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
    removals_snapshot: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
    credit_cents: 50,
    offer: null,
  };

  it.each(['removals_snapshot', 'credit_cents'])(
    'rejects a line of the quote without %s',
    (field) => {
      expect(QuoteLineSchema.safeParse(without(quoteLine, field)).success).toBe(false);
    },
  );

  const detailPosition = {
    position_no: 1,
    quantity: 2,
    item_number: null,
    item_name: 'Pizza (erfunden)',
    variant_name: 'klein',
    unit_price_cents: 850,
    line_total_cents: 1700,
    choices: [],
    options: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
    removals: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
    credit_cents: 50,
    note: null,
    offer: null,
  };

  it.each(['removals', 'credit_cents'])('rejects a position of the detail without %s', (field) => {
    expect(OrderDetailPositionSchema.safeParse(without(detailPosition, field)).success).toBe(false);
  });

  describe('a frozen line has to add up', () => {
    const storedLine = {
      ...line,
      quantity: 2,
      unit_price_cents: 850,
      line_total_cents: 1700,
      choices_snapshot: [],
      options_snapshot: [{ name: 'Zwiebeln (erfunden)', surcharge_cents: 50 }],
      removals_snapshot: [{ name: 'Champignons (erfunden)', credit_cents: 50 }],
      credit_cents: 50,
    };

    it('accepts what the rule yields', () => {
      expect(OrderItemSchema.safeParse(storedLine).success).toBe(true);
      expect(OrderDetailPositionSchema.safeParse(detailPosition).success).toBe(true);
      expect(QuoteLineSchema.safeParse(quoteLine).success).toBe(true);
    });

    it('rejects a credit above the extras, on every form', () => {
      expect(
        OrderItemSchema.safeParse({ ...storedLine, credit_cents: 51, line_total_cents: 1698 })
          .success,
      ).toBe(false);
      expect(
        OrderDetailPositionSchema.safeParse({
          ...detailPosition,
          credit_cents: 51,
          line_total_cents: 1698,
        }).success,
      ).toBe(false);
      expect(QuoteLineSchema.safeParse({ ...quoteLine, credit_cents: 51 }).success).toBe(false);
    });

    it('rejects a credit without any extra', () => {
      expect(
        OrderItemSchema.safeParse({ ...storedLine, options_snapshot: [], line_total_cents: 1600 })
          .success,
      ).toBe(false);
      expect(QuoteLineSchema.safeParse({ ...quoteLine, options_snapshot: [] }).success).toBe(false);
    });

    it('rejects a line total the parts do not give', () => {
      expect(OrderItemSchema.safeParse({ ...storedLine, line_total_cents: 1800 }).success).toBe(
        false,
      );
      expect(
        OrderDetailPositionSchema.safeParse({ ...detailPosition, line_total_cents: 1800 }).success,
      ).toBe(false);
    });

    it('counts extras and credit per piece, then multiplies by the quantity', () => {
      expect(
        OrderDetailPositionSchema.safeParse({
          ...detailPosition,
          removals: [],
          credit_cents: 0,
          line_total_cents: (850 + 50) * 2,
        }).success,
      ).toBe(true);
      expect(
        OrderDetailPositionSchema.safeParse({
          ...detailPosition,
          removals: [],
          credit_cents: 0,
          line_total_cents: 850 * 2 + 50,
        }).success,
      ).toBe(false);
    });
  });
});

describe('ingredients on the ordering menu', () => {
  const pizza = {
    id: id(1),
    item_number: '23',
    name: 'Pizza Funghi (erfunden)',
    available: true,
    variants: [{ id: id(2), name: 'klein', price_cents: 850 }],
    options: [],
  };
  const menu = (item: unknown, incomplete: readonly unknown[] = []) => ({
    categories: [{ id: id(100), name: 'Pizza (erfunden)', items: [item] }],
    incomplete,
  });
  const CHAMPIGNONS = { id: id(3), name: 'Champignons (erfunden)', credit_cents: 50 };

  it('lists an item with its ingredients and their credit', () => {
    const parsed = OrderingMenuSchema.parse(menu({ ...pizza, ingredients: [CHAMPIGNONS] }));
    expect(parsed.categories[0]?.items[0]?.ingredients).toEqual([CHAMPIGNONS]);
  });

  it('needs the field: a dish without ingredients says so with an empty list', () => {
    expect(OrderingMenuSchema.safeParse(menu({ ...pizza, ingredients: [] })).success).toBe(true);
    expect(OrderingMenuSchema.safeParse(menu(pizza)).success).toBe(false);
  });

  it('rejects the same ingredient listed twice', () => {
    expect(
      OrderingMenuSchema.safeParse(menu({ ...pizza, ingredients: [CHAMPIGNONS, CHAMPIGNONS] }))
        .success,
    ).toBe(false);
  });

  it('rejects a negative credit', () => {
    expect(
      OrderingMenuSchema.safeParse(
        menu({ ...pizza, ingredients: [{ ...CHAMPIGNONS, credit_cents: -1 }] }),
      ).success,
    ).toBe(false);
  });

  it('reports a broken ingredient by id and reason only', () => {
    const entry = { item_id: id(1), ingredient_id: id(3), problem: 'invalid_ingredient' };
    expect(OrderingMenuSchema.safeParse(menu({ ...pizza, ingredients: [] }, [entry])).success).toBe(
      true,
    );
    expect(
      OrderingMenuSchema.safeParse(
        menu({ ...pizza, ingredients: [] }, [{ ...entry, name: 'Champignons (erfunden)' }]),
      ).success,
    ).toBe(false);
    expect(
      OrderingMenuSchema.safeParse(
        menu({ ...pizza, ingredients: [] }, [{ item_id: id(1), problem: 'invalid_ingredient' }]),
      ).success,
    ).toBe(false);
  });

  it('keeps one log key per broken ingredient', () => {
    const entry = (ingredient: string): IncompleteMenuItem => ({
      item_id: id(1),
      ingredient_id: ingredient,
      problem: 'invalid_ingredient',
    });
    expect(incompleteMenuItemKey(entry(id(3)))).not.toBe(incompleteMenuItemKey(entry(id(4))));
  });
});

describe('removed ingredients in the history', () => {
  const entry = {
    type: 'order.created',
    occurred_at: '2026-11-05T12:00:00.000Z',
    actor_kind: 'staff',
    reason_code: null,
    manual_total: false,
  };

  it('names the removed ingredients of a revision without any amount', () => {
    const parsed = OrderHistoryEntrySchema.parse({
      ...entry,
      removed_ingredients: ['Champignons (erfunden)'],
    });
    expect(parsed).toMatchObject({ removed_ingredients: ['Champignons (erfunden)'] });
  });

  it('leaves the field out when nothing was removed', () => {
    expect(OrderHistoryEntrySchema.safeParse(entry).success).toBe(true);
    expect(OrderHistoryEntrySchema.safeParse({ ...entry, removed_ingredients: [] }).success).toBe(
      false,
    );
  });
});
