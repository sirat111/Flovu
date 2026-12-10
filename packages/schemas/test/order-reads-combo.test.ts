import { describe, expect, it } from 'vitest';
import { FrozenComboGroupSchema, OrderDetailSchema } from '@fluvo/schemas';

// Kombi-Gruppen im Bestelldetail (ADR 0065, Nachtrag 2026-11-19): Pflichtfeld ohne Vorgabewert, leer ohne Kombi. Eine
// Gruppe nennt Nummer, Angebot, eingefrorenen Namen, Kombipreis, Summe der Kartenpreise und ihre Positionen mit Anteil
// und Kartenpreis. Die Anteile ergeben genau den Kombipreis, die Kartenpreise genau die Summe; jede Position der
// Gruppe steht im Detail, mit Menge 1, ohne Tagespreis-Angebot und mit dem Anteil als Einzelpreis. Erfundene Werte.

const OFFER_ID = '00000000-0000-4000-8000-0000000000c1';

// Kombi „Pizza-Party“: Pizza 12,50 (Anteil 10,00, ein inklusiver Belag, dazu Extra Käse 1,50), Cola 3,00 (Anteil
// 2,40); Kombipreis 12,40 bei Kartenpreisen 15,50. Dazu ein Tiramisu ausserhalb der Kombi.
const pizza = {
  position_no: 1,
  quantity: 1,
  item_number: '10',
  item_name: 'Pizza Sonnenschein (erfunden)',
  variant_name: '32 cm',
  unit_price_cents: 1000,
  line_total_cents: 1150,
  choices: [],
  options: [
    { name: 'Schinken', surcharge_cents: 0, included: true },
    { name: 'Extra Käse', surcharge_cents: 150 },
  ],
  removals: [],
  credit_cents: 0,
  note: null,
  offer: null,
};

const cola = {
  ...pizza,
  position_no: 2,
  item_number: null,
  item_name: 'Cola (erfunden)',
  variant_name: '0,5 l',
  unit_price_cents: 240,
  line_total_cents: 240,
  options: [],
};

const tiramisu = {
  ...cola,
  position_no: 3,
  item_name: 'Tiramisu (erfunden)',
  variant_name: null,
  unit_price_cents: 450,
  line_total_cents: 450,
};

const GROUP = {
  group_no: 1,
  offer_id: OFFER_ID,
  name: 'Pizza-Party (erfunden)',
  combo_price_cents: 1240,
  list_price_sum_cents: 1550,
  positions: [
    { position_no: 1, share_cents: 1000, list_price_cents: 1250, on_top_cents: 150 },
    { position_no: 2, share_cents: 240, list_price_cents: 300, on_top_cents: 0 },
  ],
};

const DETAIL = {
  id: '00000000-0000-4000-8000-000000000501',
  order_number: '501',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  current_revision: 1,
  business_date: '2026-11-16',
  received_at: '2026-11-16T11:00:00.000Z',
  due_at: null,
  confirmed_minutes: null,
  quoted_minutes: null,
  subtotal_cents: 1840,
  total_cents: 1840,
  manual_total: null,
  positions: [pizza, cola, tiramisu],
  combo_groups: [GROUP],
  customer: null,
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
};

function detailWith(change: Record<string, unknown>) {
  return { ...DETAIL, ...change };
}

function groupWith(change: Record<string, unknown>) {
  return detailWith({ combo_groups: [{ ...GROUP, ...change }] });
}

describe('combo groups in the order detail', () => {
  it('carries the frozen group with its positions, shares and menu prices', () => {
    expect(OrderDetailSchema.parse(DETAIL).combo_groups).toEqual([GROUP]);
  });

  it('keeps the included topping marked on the position', () => {
    expect(OrderDetailSchema.parse(DETAIL).positions[0]?.options).toEqual([
      { name: 'Schinken', surcharge_cents: 0, included: true },
      { name: 'Extra Käse', surcharge_cents: 150 },
    ]);
  });

  it('accepts an order without combo as an empty list', () => {
    const plain = detailWith({
      positions: [tiramisu],
      combo_groups: [],
      subtotal_cents: 450,
      total_cents: 450,
    });

    expect(OrderDetailSchema.parse(plain).combo_groups).toEqual([]);
  });

  it('requires the field: a detail without combo_groups is refused', () => {
    const { combo_groups: _dropped, ...older } = DETAIL;

    expect(OrderDetailSchema.safeParse(older).success).toBe(false);
  });

  it.each([
    ['shares that miss the combo price', groupWith({ combo_price_cents: 1239 })],
    ['menu prices that miss the stored sum', groupWith({ list_price_sum_cents: 1600 })],
    [
      'a combo price not below the menu prices',
      groupWith({
        combo_price_cents: 1550,
        positions: [
          { position_no: 1, share_cents: 1250, list_price_cents: 1250, on_top_cents: 150 },
          { position_no: 2, share_cents: 300, list_price_cents: 300, on_top_cents: 0 },
        ],
      }),
    ],
    ['a group without positions', groupWith({ positions: [] })],
    [
      'a share above the menu price of its position',
      groupWith({
        positions: [
          { position_no: 1, share_cents: 1000, list_price_cents: 1250, on_top_cents: 150 },
          { position_no: 2, share_cents: 240, list_price_cents: 200, on_top_cents: 0 },
        ],
        list_price_sum_cents: 1450,
      }),
    ],
    ['a blank name', groupWith({ name: '   ' })],
    ['an unknown field', groupWith({ offer_name_snapshot: 'Pizza-Party (erfunden)' })],
  ])('refuses %s', (_label, detail) => {
    expect(OrderDetailSchema.safeParse(detail).success).toBe(false);
  });

  it.each([
    [
      'a group position that is not in the detail',
      groupWith({
        positions: [
          { position_no: 1, share_cents: 1000, list_price_cents: 1250, on_top_cents: 150 },
          { position_no: 9, share_cents: 240, list_price_cents: 300, on_top_cents: 0 },
        ],
      }),
    ],
    [
      'a share that is not the unit price of the position',
      detailWith({
        positions: [pizza, { ...cola, unit_price_cents: 250, line_total_cents: 250 }, tiramisu],
        subtotal_cents: 1850,
        total_cents: 1850,
      }),
    ],
    [
      'a group position with a quantity above 1',
      detailWith({
        positions: [pizza, { ...cola, quantity: 2, line_total_cents: 480 }, tiramisu],
        subtotal_cents: 2080,
        total_cents: 2080,
      }),
    ],
    [
      'a group position that also carries a daily-price offer',
      detailWith({
        positions: [
          pizza,
          {
            ...cola,
            offer: { offer_id: OFFER_ID, name: 'Colatag (erfunden)', list_price_cents: 300 },
          },
          tiramisu,
        ],
      }),
    ],
    [
      'one position in two groups',
      detailWith({
        combo_groups: [
          GROUP,
          {
            ...GROUP,
            group_no: 2,
          },
        ],
      }),
    ],
    [
      'two groups with the same number',
      detailWith({
        positions: [pizza, cola, { ...pizza, position_no: 4 }, { ...cola, position_no: 5 }],
        combo_groups: [
          GROUP,
          {
            ...GROUP,
            positions: [
              { position_no: 4, share_cents: 1000, list_price_cents: 1250, on_top_cents: 150 },
              { position_no: 5, share_cents: 240, list_price_cents: 300, on_top_cents: 0 },
            ],
          },
        ],
        subtotal_cents: 2780,
        total_cents: 2780,
      }),
    ],
  ])('refuses %s', (_label, detail) => {
    expect(OrderDetailSchema.safeParse(detail).success).toBe(false);
  });
});

describe('what comes on top of a share', () => {
  it('names per position what its line adds to the share, from the server', () => {
    expect(
      OrderDetailSchema.parse(DETAIL).combo_groups[0]?.positions.map((p) => p.on_top_cents),
    ).toEqual([150, 0]);
  });

  it.each([
    ['an amount that is not the line total minus the share', 100],
    ['a negative amount', -150],
  ])('refuses %s', (_label, onTop) => {
    const positions = [{ ...GROUP.positions[0], on_top_cents: onTop }, GROUP.positions[1]];
    expect(OrderDetailSchema.safeParse(groupWith({ positions })).success).toBe(false);
  });

  it('requires the field', () => {
    const positions = GROUP.positions.map(({ on_top_cents: _dropped, ...part }) => part);
    expect(OrderDetailSchema.safeParse(groupWith({ positions })).success).toBe(false);
  });
});

describe('a frozen combo group on its own', () => {
  it('holds at most as many positions as a combo has pieces', () => {
    const parts = Array.from({ length: 21 }, (_unused, index) => ({
      position_no: index + 1,
      share_cents: 100,
      list_price_cents: 200,
      on_top_cents: 0,
    }));
    const big = { ...GROUP, positions: parts, combo_price_cents: 2100, list_price_sum_cents: 4200 };
    const allowed = {
      ...big,
      positions: parts.slice(0, 20),
      combo_price_cents: 2000,
      list_price_sum_cents: 4000,
    };

    expect(FrozenComboGroupSchema.safeParse(allowed).success).toBe(true);
    expect(FrozenComboGroupSchema.safeParse(big).success).toBe(false);
  });

  it('lists its positions in ascending order, each once', () => {
    const swapped = {
      ...GROUP,
      positions: [GROUP.positions[1], GROUP.positions[0]],
    };
    const twice = {
      ...GROUP,
      positions: [GROUP.positions[0], GROUP.positions[0]],
      list_price_sum_cents: 2500,
      combo_price_cents: 2000,
    };

    expect(FrozenComboGroupSchema.safeParse(GROUP).success).toBe(true);
    expect(FrozenComboGroupSchema.safeParse(swapped).success).toBe(false);
    expect(FrozenComboGroupSchema.safeParse(twice).success).toBe(false);
  });
});
