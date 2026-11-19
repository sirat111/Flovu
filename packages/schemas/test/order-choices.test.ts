import { describe, expect, it } from 'vitest';
import {
  ChoiceSnapshotSchema,
  CreateOrderErrorSchema,
  CreateOrderItemSchema,
  MAX_CHOICE_GROUPS,
  OrderDetailPositionSchema,
  OrderingMenuItemSchema,
  OrderItemSchema,
  OrderLinesErrorSchema,
  OutagePositionRowsSchema,
  OutagePositionSchema,
  QuoteLineSchema,
} from '@fluvo/schemas';

// Pflicht-Auswahl am Gericht (ADR 0055): Die Position nennt nur die Wahl, nie den Aufpreis; der eingefrorene Beleg
// rechnet `line_total = (Einzelpreis + Σ Wahl + Σ Extras − Ausgleich) × Menge`; der Ausgleich gleicht nur Extras aus.
// Erfundene Testdaten.

const ID = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const OTHER = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const ORDER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const RIGATONI = { group: 'Nudelsorte', name: 'Rigatoni', surcharge_cents: 50 };

describe('choices on a position', () => {
  const position = { item_id: ID, variant_id: OTHER, quantity: 1 };

  it('takes up to five choice ids, without duplicates', () => {
    expect(CreateOrderItemSchema.safeParse({ ...position, choice_ids: [ID] }).success).toBe(true);
    expect(CreateOrderItemSchema.safeParse({ ...position, choice_ids: [ID, ID] }).success).toBe(
      false,
    );
    const many = Array.from(
      { length: MAX_CHOICE_GROUPS + 1 },
      (_, i) => `0c0c0c0c-0c0c-4c0c-8c0c-00000000000${i}`,
    );
    expect(CreateOrderItemSchema.safeParse({ ...position, choice_ids: many }).success).toBe(false);
  });

  it('knows choice_missing and choice_conflict, also in the preview', () => {
    for (const code of ['choice_missing', 'choice_conflict']) {
      expect(CreateOrderErrorSchema.safeParse(code).success).toBe(true);
      expect(OrderLinesErrorSchema.safeParse(code).success).toBe(true);
    }
  });
});

describe('frozen choices', () => {
  const item = {
    id: ID,
    order_id: ORDER_ID,
    revision: 1,
    position_no: 1,
    item_name_snapshot: 'Pasta della Casa (erfunden)',
    quantity: 2,
    unit_price_cents: 990,
    tax_rate: 'reduced',
    tax_cents: 194,
    choices_snapshot: [RIGATONI],
    options_snapshot: [{ name: 'Parmesan', surcharge_cents: 80 }],
    removals_snapshot: [{ name: 'Basilikum', credit_cents: 200 }],
    // Ausgleich nur gegen Extras gekappt: 80, nicht 130.
    credit_cents: 80,
    line_total_cents: (990 + 50 + 80 - 80) * 2,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: null,
    combo_group_no: null,
  };

  it('adds the surcharge of the choice to the line total', () => {
    expect(OrderItemSchema.safeParse(item).success).toBe(true);
    expect(
      OrderItemSchema.safeParse({ ...item, line_total_cents: (990 + 80 - 80) * 2 }).success,
    ).toBe(false);
  });

  it('never lets the credit eat into the choice', () => {
    expect(
      OrderItemSchema.safeParse({ ...item, credit_cents: 130, line_total_cents: 990 * 2 }).success,
    ).toBe(false);
  });

  it('needs the choices of a position, even when empty, like the column', () => {
    const { choices_snapshot: _choices, ...without } = item;
    expect(OrderItemSchema.safeParse(without).success).toBe(false);
    expect(ChoiceSnapshotSchema.safeParse({ ...RIGATONI, surcharge_cents: -1 }).success).toBe(
      false,
    );
  });

  it('shows the choice in the quote, the detail and the outage view', () => {
    expect(
      QuoteLineSchema.safeParse({
        item_name: 'Pasta della Casa (erfunden)',
        item_number: '9',
        variant_name: null,
        quantity: 1,
        unit_price_cents: 990,
        tax_rate: 'reduced',
        piece_total_cents: 1040,
        line_total_cents: 1040,
        tax_cents: 97,
        choices_snapshot: [RIGATONI],
        options_snapshot: [],
        removals_snapshot: [],
        credit_cents: 0,
        offer: null,
      }).success,
    ).toBe(true);
    expect(
      OrderDetailPositionSchema.safeParse({
        position_no: 1,
        quantity: 1,
        item_number: '9',
        item_name: 'Pasta della Casa (erfunden)',
        variant_name: null,
        unit_price_cents: 990,
        line_total_cents: 1040,
        choices: [RIGATONI],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      }).success,
    ).toBe(true);
    const rows = OutagePositionRowsSchema.parse([
      {
        position_no: 1,
        quantity: 1,
        item_number: '9',
        item_name: 'Pasta della Casa (erfunden)',
        variant_name: null,
        choices: [RIGATONI],
        options: [],
        removals: [],
        note: null,
        offer_name: null,
      },
    ]);
    expect(rows[0]?.choices).toEqual(['Rigatoni']);
    // Ein Lesestand von vor der Wahl bleibt lesbar (ADR 0051).
    const { choices: _c, ...older } = OutagePositionSchema.parse({ ...rows[0] });
    expect(OutagePositionSchema.parse(older).choices).toEqual([]);
  });
});

describe('choice groups on the ordering menu', () => {
  const dish = {
    id: ID,
    name: 'Pasta della Casa (erfunden)',
    item_number: '9',
    available: true,
    variants: [{ id: OTHER, name: 'Standard', price_cents: 990 }],
    options: [],
    ingredients: [],
  };

  it('lists the groups with their choices, and none for an older reading', () => {
    const parsed = OrderingMenuItemSchema.parse({
      ...dish,
      choice_groups: [
        {
          id: ORDER_ID,
          name: 'Nudelsorte',
          choices: [
            { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000001', name: 'Spaghetti', surcharge_cents: 0 },
            { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000002', name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
      ],
    });
    expect(parsed.choice_groups[0]?.choices.map((c) => c.name)).toEqual(['Spaghetti', 'Rigatoni']);
    expect(OrderingMenuItemSchema.parse(dish).choice_groups).toEqual([]);
  });

  it('refuses a group without any choice', () => {
    expect(
      OrderingMenuItemSchema.safeParse({
        ...dish,
        choice_groups: [{ id: ORDER_ID, name: 'Nudelsorte', choices: [] }],
      }).success,
    ).toBe(false);
  });
});
