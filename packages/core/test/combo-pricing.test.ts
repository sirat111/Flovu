import { describe, expect, it } from 'vitest';
// Reine Rechenregel fuer Kombi-Angebote (ADR 0065 Punkt 7, ADR 0049): Verteilung des Kombipreises auf die
// Bestandteile, inklusive Belaege je Stueck und der effektive Zeilenpreis eines Bestandteils. Alles in Cent.
// Alle Namen, Kennungen und Preise sind erfunden.
import {
  allocateByListPrice,
  allocateComboPrice,
  MAX_COMBO_LIST_PRICE_SUM_CENTS,
  onTopCentsOf,
  priceComboLine,
  splitIncludedToppings,
  type ComboAllocationStrategy,
  type ComboComponent,
  type ComboLineInput,
} from '../src/combo-pricing.js';
import {
  freezeOrderLines,
  type OrderLineOption,
  type OrderLineRemoval,
} from '../src/order-pricing.js';

const pizzaA: ComboComponent = { key: 'pizza-a', list_price_cents: 1000 };
const pizzaB: ComboComponent = { key: 'pizza-b', list_price_cents: 1000 };
const salad: ComboComponent = { key: 'salad', list_price_cents: 600 };
const cola: ComboComponent = { key: 'cola', list_price_cents: 300 };

function sharesByKey(
  result: ReturnType<typeof allocateComboPrice>,
): Readonly<Record<string, number>> {
  if (!result.ok) throw new Error(`test setup: Verteilung abgelehnt (${result.error})`);
  if (result.effect !== 'cheaper') throw new Error('test setup: Kombi wirkt nicht');
  return Object.fromEntries(result.shares.map((share) => [share.key, share.share_cents]));
}

function sumOf(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

// Fester Pseudo-Zufall fuer viele Faelle (Park-Miller): jeder Lauf rechnet dieselben Zahlen, und das Produkt
// bleibt unter 2^53, also exakt.
function seededNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state;
  };
}

describe('allocateComboPrice with allocateByListPrice', () => {
  it('splits in proportion to the list prices and gives the rest to the largest remainders', () => {
    // 2200 auf 1000/1000/600/300 (Summe 2900): gerundet 758,6 / 758,6 / 455,2 / 227,6.
    const result = allocateComboPrice(2200, [pizzaA, pizzaB, salad, cola], allocateByListPrice);
    expect(result).toEqual({
      ok: true,
      effect: 'cheaper',
      shares: [
        { key: 'pizza-a', list_price_cents: 1000, share_cents: 759 },
        { key: 'pizza-b', list_price_cents: 1000, share_cents: 759 },
        { key: 'salad', list_price_cents: 600, share_cents: 455 },
        { key: 'cola', list_price_cents: 300, share_cents: 227 },
      ],
    });
  });

  it('keeps an exact split without rounding', () => {
    const shares = sharesByKey(
      allocateComboPrice(
        900,
        [
          { key: 'a', list_price_cents: 800 },
          { key: 'b', list_price_cents: 400 },
        ],
        allocateByListPrice,
      ),
    );
    expect(shares).toEqual({ a: 600, b: 300 });
  });

  it('breaks a tie of equal remainders by key, whatever the input order', () => {
    const parts = [
      { key: 'c', list_price_cents: 500 },
      { key: 'a', list_price_cents: 500 },
      { key: 'b', list_price_cents: 500 },
    ];
    const forward = sharesByKey(allocateComboPrice(1000, parts, allocateByListPrice));
    const backward = sharesByKey(
      allocateComboPrice(1000, [...parts].reverse(), allocateByListPrice),
    );
    expect(forward).toEqual({ a: 334, b: 333, c: 333 });
    expect(backward).toEqual(forward);
  });

  it('never gives a share to a component with list price 0', () => {
    // 500 auf 0/333/667 (Summe 1000): exakt 0 / 166,5 / 333,5, ein Cent Rest bei Gleichstand.
    const shares = sharesByKey(
      allocateComboPrice(
        500,
        [
          { key: 'water', list_price_cents: 0 },
          { key: 'pasta', list_price_cents: 333 },
          { key: 'burger', list_price_cents: 667 },
        ],
        allocateByListPrice,
      ),
    );
    expect(shares).toEqual({ water: 0, burger: 334, pasta: 166 });
  });

  it('gives every component 0 for a combo price of 0', () => {
    const shares = sharesByKey(allocateComboPrice(0, [pizzaA, cola], allocateByListPrice));
    expect(shares).toEqual({ 'pizza-a': 0, cola: 0 });
  });

  it('keeps the sum exact and every share between 0 and its list price in many crooked cases', () => {
    const next = seededNumbers(4711);
    const counts = new Set<number>();
    for (let round = 0; round < 500; round += 1) {
      const count = 1 + (next() % 6);
      counts.add(count);
      const components = Array.from({ length: count }, (_, index) => ({
        key: `part-${String(index)}`,
        // Jeder siebte Bestandteil kostet 0, damit dieser Rand regelmaessig vorkommt.
        list_price_cents: next() % 7 === 0 ? 0 : 1 + (next() % 2999),
      }));
      const listSum = sumOf(components.map((component) => component.list_price_cents));
      if (listSum === 0) continue;
      const comboPrice = next() % listSum;
      const result = allocateComboPrice(comboPrice, components, allocateByListPrice);
      if (!result.ok || result.effect !== 'cheaper')
        throw new Error('test setup: Kombi wirkt nicht');
      expect(sumOf(result.shares.map((share) => share.share_cents))).toBe(comboPrice);
      for (const share of result.shares) {
        expect(Number.isInteger(share.share_cents)).toBe(true);
        expect(share.share_cents).toBeGreaterThanOrEqual(0);
        expect(share.share_cents).toBeLessThanOrEqual(share.list_price_cents);
        // Groesster Rest weicht hoechstens um weniger als einen Cent vom exakten Anteil ab.
        const exact = (comboPrice * share.list_price_cents) / listSum;
        expect(Math.abs(share.share_cents - exact)).toBeLessThan(1);
      }
      const reversed = allocateComboPrice(
        comboPrice,
        [...components].reverse(),
        allocateByListPrice,
      );
      expect(sharesByKey(reversed)).toEqual(sharesByKey(result));
    }
    expect([...counts].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('returns the shares in the input order', () => {
    const result = allocateComboPrice(2200, [cola, salad, pizzaB, pizzaA], allocateByListPrice);
    if (!result.ok || result.effect !== 'cheaper') throw new Error('test setup: Kombi wirkt nicht');
    expect(result.shares.map((share) => share.key)).toEqual([
      'cola',
      'salad',
      'pizza-b',
      'pizza-a',
    ]);
  });
});

describe('allocateComboPrice when the combo is not cheaper', () => {
  // Anteile gibt es nur, wenn die Kombi wirkt; sonst rechnet jede Zeile mit ihrem Kartenpreis.
  it.each([
    ['exactly the sum of the list prices', 1300, [pizzaA, cola]],
    ['above the sum of the list prices', 1500, [pizzaA, cola]],
    ['a sum of 0', 0, [{ key: 'water', list_price_cents: 0 }]],
  ])('does not take effect at %s', (_label, comboPrice, components) => {
    expect(allocateComboPrice(comboPrice, components, allocateByListPrice)).toEqual({
      ok: true,
      effect: 'not_cheaper',
    });
  });
});

describe('allocateComboPrice rejects invalid input', () => {
  it('rejects a combo without components', () => {
    expect(allocateComboPrice(1000, [], allocateByListPrice)).toEqual({
      ok: false,
      error: 'no_components',
    });
  });

  it.each([
    ['a negative combo price', -1, [pizzaA]],
    ['a fractional combo price', 99.5, [pizzaA]],
    ['a negative list price', 500, [{ key: 'x', list_price_cents: -100 }]],
    ['a fractional list price', 500, [{ key: 'x', list_price_cents: 100.25 }]],
    ['an unsafe list price', 500, [{ key: 'x', list_price_cents: Number.MAX_SAFE_INTEGER + 1 }]],
  ])('rejects %s', (_label, comboPrice, components) => {
    expect(allocateComboPrice(comboPrice, components, allocateByListPrice)).toEqual({
      ok: false,
      error: 'invalid_amount',
    });
  });

  it('rejects the same component key twice', () => {
    expect(allocateComboPrice(1000, [pizzaA, { ...pizzaA }], allocateByListPrice)).toEqual({
      ok: false,
      error: 'duplicate_component',
    });
  });

  it('rejects list prices that together exceed what a whole order may cost', () => {
    const half = MAX_COMBO_LIST_PRICE_SUM_CENTS / 2;
    const atLimit = [
      { key: 'a', list_price_cents: half },
      { key: 'b', list_price_cents: half },
    ];
    expect(allocateComboPrice(1000, atLimit, allocateByListPrice)).toMatchObject({
      ok: true,
      effect: 'cheaper',
    });
    const above = [...atLimit, { key: 'c', list_price_cents: 1 }];
    expect(allocateComboPrice(1000, above, allocateByListPrice)).toEqual({
      ok: false,
      error: 'list_price_sum_over_limit',
    });
  });
});

describe('allocateComboPrice with another strategy', () => {
  // Eine andere zulaessige Methode, wie sie eine Steuerberaterin verlangen koennte: der Reihe nach nach
  // Kennung auffuellen, jeder Bestandteil bis zu seinem Kartenpreis.
  const fillByKey: ComboAllocationStrategy = (comboPrice, components) => {
    let left = comboPrice;
    const filled = new Map<string, number>();
    for (const component of [...components].sort((a, b) => (a.key < b.key ? -1 : 1))) {
      const share = Math.min(left, component.list_price_cents);
      filled.set(component.key, share);
      left -= share;
    }
    return components.map((component) => filled.get(component.key) ?? 0);
  };

  it('uses the strategy handed in', () => {
    const shares = sharesByKey(allocateComboPrice(1200, [salad, pizzaA, cola], fillByKey));
    expect(shares).toEqual({ cola: 300, 'pizza-a': 900, salad: 0 });
  });

  it.each<[string, ComboAllocationStrategy]>([
    ['a wrong sum', (_price, components) => components.map(() => 0)],
    ['a share above the list price', (price) => [0, price]],
    ['a negative share', (price) => [price + 1, -1]],
    ['a fractional share', (price) => [price - 0.5, 0.5]],
    ['too few shares', (price) => [price]],
    ['too many shares', (price) => [price, 0, 0]],
  ])('throws when a strategy breaks its contract with %s', (_label, broken) => {
    // 900 auf 1000/300: jeder Fall verletzt genau eine Bedingung.
    expect(() => allocateComboPrice(900, [pizzaA, cola], broken)).toThrow(/strategy/);
  });
});

function option(
  name: string,
  surcharge: number,
  extra: Partial<OrderLineOption> = {},
): OrderLineOption {
  return { name, surcharge_cents: surcharge, sort_order: 0, ...extra };
}

// So steht ein inklusiver Belag in der Ausgabe: ohne Aufpreis, wie er eingefroren wird, und als inklusive erkennbar.
function included(topping: OrderLineOption) {
  return { ...topping, surcharge_cents: 0, included: true };
}

const toppingNames = [
  'Salami (erfunden)',
  'Oliven (erfunden)',
  'Mais (erfunden)',
  'Paprika (erfunden)',
  'Rucola (erfunden)',
];

describe('splitIncludedToppings', () => {
  it('makes the cheapest toppings free and charges the others at their list surcharge', () => {
    const options = [
      option('Salami (erfunden)', 150),
      option('Oliven (erfunden)', 100),
      option('Rucola (erfunden)', 200),
      option('Mais (erfunden)', 50),
      option('Paprika (erfunden)', 100),
    ];
    const split = splitIncludedToppings(options, { count: 4, names: toppingNames });
    if (!split.ok) throw new Error('test setup: abgelehnt');
    expect(split.free_toppings.map((o) => o.name)).toEqual([
      'Mais (erfunden)',
      'Oliven (erfunden)',
      'Paprika (erfunden)',
      'Salami (erfunden)',
    ]);
    expect(split.free_toppings.every((o) => o.surcharge_cents === 0 && o.included)).toBe(true);
    expect(split.paid_toppings).toEqual([option('Rucola (erfunden)', 200)]);
    expect(split.other_extras).toEqual([]);
    expect(split.paid_extras_cents).toBe(200);
  });

  it('breaks a price tie by name, whatever the input order', () => {
    const olives = option('Oliven (erfunden)', 100);
    const corn = option('Mais (erfunden)', 100);
    for (const options of [
      [olives, corn],
      [corn, olives],
    ]) {
      const split = splitIncludedToppings(options, { count: 1, names: toppingNames });
      expect(split).toMatchObject({
        ok: true,
        free_toppings: [included(corn)],
        paid_toppings: [olives],
        paid_extras_cents: 100,
      });
    }
  });

  it('breaks a tie of price and name by id', () => {
    const first = option('Mais (erfunden)', 100, { id: 'opt-1' });
    const second = option('Mais (erfunden)', 100, { id: 'opt-2' });
    const split = splitIncludedToppings([second, first], { count: 1, names: toppingNames });
    expect(split).toMatchObject({
      ok: true,
      free_toppings: [included(first)],
      paid_toppings: [second],
    });
  });

  it('breaks a tie of price and name by sort_order before id', () => {
    const front = option('Mais (erfunden)', 100, { sort_order: 0, id: 'opt-9' });
    const back = option('Mais (erfunden)', 100, { sort_order: 1, id: 'opt-1' });
    for (const options of [
      [front, back],
      [back, front],
    ]) {
      expect(splitIncludedToppings(options, { count: 1, names: toppingNames })).toMatchObject({
        ok: true,
        free_toppings: [included(front)],
        paid_toppings: [back],
      });
    }
  });

  it('puts a topping without id before an identical one with id', () => {
    const withoutId = option('Mais (erfunden)', 100);
    const withId = option('Mais (erfunden)', 100, { id: 'opt-1' });
    for (const options of [
      [withId, withoutId],
      [withoutId, withId],
    ]) {
      expect(splitIncludedToppings(options, { count: 1, names: toppingNames })).toMatchObject({
        ok: true,
        free_toppings: [included(withoutId)],
        paid_toppings: [withId],
        paid_extras_cents: 100,
      });
    }
  });

  it('matches topping names regardless of case', () => {
    const split = splitIncludedToppings([option('SALAMI (ERFUNDEN)', 150)], {
      count: 1,
      names: ['salami (erfunden)'],
    });
    expect(split).toMatchObject({ ok: true, paid_extras_cents: 0, other_extras: [] });
  });

  it('matches topping names regardless of surrounding spaces and Unicode composition', () => {
    // „Käse“ einmal zerlegt (a + Trema) und mit Leerzeichen, einmal zusammengesetzt.
    const split = splitIncludedToppings([option(' Käse-Belag (erfunden) ', 80)], {
      count: 1,
      names: ['käse-belag (erfunden)'],
    });
    expect(split).toMatchObject({ ok: true, paid_extras_cents: 0, other_extras: [] });
  });

  it('charges other extras normally, even when toppings are left over', () => {
    const cheese = option('Extra Käse (erfunden)', 120);
    const split = splitIncludedToppings([cheese, option('Mais (erfunden)', 50)], {
      count: 4,
      names: toppingNames,
    });
    expect(split).toMatchObject({
      ok: true,
      free_toppings: [included(option('Mais (erfunden)', 50))],
      paid_toppings: [],
      other_extras: [cheese],
      paid_extras_cents: 120,
    });
  });

  it('charges every topping when none is included', () => {
    const split = splitIncludedToppings(
      [option('Mais (erfunden)', 50), option('Salami (erfunden)', 150)],
      { count: 0, names: toppingNames },
    );
    expect(split).toMatchObject({ ok: true, free_toppings: [], paid_extras_cents: 200 });
  });

  it.each([
    ['a negative count', -1],
    ['a fractional count', 1.5],
  ])('rejects %s', (_label, count) => {
    expect(splitIncludedToppings([], { count, names: toppingNames })).toEqual({
      ok: false,
      error: 'invalid_count',
    });
  });

  it('rejects a negative surcharge', () => {
    expect(
      splitIncludedToppings([option('Mais (erfunden)', -50)], { count: 1, names: toppingNames }),
    ).toEqual({ ok: false, error: 'invalid_amount' });
  });
});

function removal(name: string, credit: number): OrderLineRemoval {
  return { name, credit_cents: credit, sort_order: 0 };
}

function comboLine(overrides: Partial<ComboLineInput> = {}): ComboLineInput {
  return {
    share_cents: 759,
    choices: [],
    options: [],
    removals: [],
    included_toppings: { count: 4, names: toppingNames },
    ...overrides,
  };
}

const fiveToppings = [
  option('Mais (erfunden)', 50),
  option('Oliven (erfunden)', 100),
  option('Paprika (erfunden)', 100),
  option('Salami (erfunden)', 150),
  option('Rucola (erfunden)', 200),
];

describe('priceComboLine', () => {
  it('is the share alone without extras', () => {
    expect(priceComboLine(comboLine())).toMatchObject({
      ok: true,
      piece_total_cents: 759,
      credit_cents: 0,
    });
  });

  it('adds the fifth topping, other extras and the surcharge of a required choice on top of the share', () => {
    const result = priceComboLine(
      comboLine({
        choices: [{ group: 'Rand (erfunden)', name: 'Käserand (erfunden)', surcharge_cents: 50 }],
        options: [
          option('Mais (erfunden)', 50),
          option('Oliven (erfunden)', 100),
          option('Paprika (erfunden)', 100),
          option('Salami (erfunden)', 150),
          option('Rucola (erfunden)', 200),
          option('Extra Käse (erfunden)', 120),
        ],
      }),
    );
    // 759 Anteil + 200 fuenfter Belag + 120 anderes Extra + 50 Wahl.
    expect(result).toMatchObject({ ok: true, piece_total_cents: 1129, credit_cents: 0 });
  });

  it('offsets a removal against paid surcharges', () => {
    const result = priceComboLine(
      comboLine({
        options: [option('Extra Käse (erfunden)', 120)],
        removals: [removal('Zwiebeln (erfunden)', 80)],
      }),
    );
    expect(result).toMatchObject({ ok: true, piece_total_cents: 799, credit_cents: 80 });
  });

  it('caps the offset at the paid surcharges, never below the share', () => {
    const result = priceComboLine(
      comboLine({
        options: [option('Extra Käse (erfunden)', 120), option('Mais (erfunden)', 50)],
        removals: [removal('Zwiebeln (erfunden)', 300), removal('Soße (erfunden)', 100)],
      }),
    );
    expect(result).toMatchObject({ ok: true, piece_total_cents: 759, credit_cents: 120 });
  });

  it('offsets a removal against a paid fifth topping', () => {
    const result = priceComboLine(
      comboLine({
        options: fiveToppings,
        removals: [removal('Zwiebeln (erfunden)', 80)],
      }),
    );
    // 759 Anteil + 200 fuenfter Belag − 80 Ausgleich.
    expect(result).toMatchObject({ ok: true, piece_total_cents: 879, credit_cents: 80 });
  });

  it('does not offset a removal against free toppings', () => {
    const result = priceComboLine(
      comboLine({
        options: [option('Salami (erfunden)', 150)],
        removals: [removal('Zwiebeln (erfunden)', 80)],
      }),
    );
    expect(result).toMatchObject({ ok: true, piece_total_cents: 759, credit_cents: 0 });
  });

  it('does not offset a removal against the surcharge of a required choice', () => {
    const result = priceComboLine(
      comboLine({
        choices: [{ group: 'Rand (erfunden)', name: 'Käserand (erfunden)', surcharge_cents: 50 }],
        removals: [removal('Zwiebeln (erfunden)', 80)],
      }),
    );
    expect(result).toMatchObject({ ok: true, piece_total_cents: 809, credit_cents: 0 });
  });

  it('reports which toppings were free and which were paid', () => {
    const result = priceComboLine(
      comboLine({
        options: [option('Salami (erfunden)', 150), option('Mais (erfunden)', 50)],
        included_toppings: { count: 1, names: toppingNames },
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      free_toppings: [included(option('Mais (erfunden)', 50))],
      paid_toppings: [option('Salami (erfunden)', 150)],
      other_extras: [],
      piece_total_cents: 909,
    });
  });

  it.each<[string, Partial<ComboLineInput>]>([
    ['a negative share', { share_cents: -1 }],
    ['a fractional share', { share_cents: 10.5 }],
    ['a negative removal credit', { removals: [removal('Zwiebeln (erfunden)', -80)] }],
    [
      'a negative choice surcharge',
      { choices: [{ group: 'Rand (erfunden)', name: 'Dünn (erfunden)', surcharge_cents: -50 }] },
    ],
    ['a negative extra surcharge', { options: [option('Extra Käse (erfunden)', -120)] }],
  ])('rejects %s', (_label, overrides) => {
    expect(priceComboLine(comboLine(overrides))).toEqual({ ok: false, error: 'invalid_amount' });
  });

  it.each<[string, Partial<ComboLineInput>]>([
    ['without extras', {}],
    ['with a fifth topping', { options: fiveToppings }],
    [
      'with a fifth topping, another extra, a choice and a removal',
      {
        options: [...fiveToppings, option('Extra Käse (erfunden)', 120)],
        choices: [{ group: 'Rand (erfunden)', name: 'Käserand (erfunden)', surcharge_cents: 50 }],
        removals: [removal('Zwiebeln (erfunden)', 80), removal('Soße (erfunden)', 300)],
      },
    ],
    [
      'with only free toppings and a removal',
      {
        options: [option('Salami (erfunden)', 150)],
        removals: [removal('Zwiebeln (erfunden)', 80)],
      },
    ],
  ])(
    'prices a line %s exactly as the frozen line with the share as unit price',
    (_label, overrides) => {
      const input = comboLine(overrides);
      const result = priceComboLine(input);
      if (!result.ok) throw new Error('test setup: abgelehnt');
      const [frozen] = freezeOrderLines([
        {
          item_name: 'Pizza Kombi (erfunden)',
          item_number: null,
          variant_name: null,
          quantity: 1,
          unit_price_cents: input.share_cents,
          tax_rate: 'reduced',
          choices: input.choices,
          options: [...result.free_toppings, ...result.paid_toppings, ...result.other_extras],
          removals: input.removals,
        },
      ]).lines;
      expect(frozen?.line_total_cents).toBe(result.piece_total_cents);
      expect(frozen?.credit_cents).toBe(result.credit_cents);
    },
  );

  it('rejects an invalid included count', () => {
    expect(
      priceComboLine(comboLine({ included_toppings: { count: -1, names: toppingNames } })),
    ).toEqual({ ok: false, error: 'invalid_count' });
  });
});

// Was eine gebundene Zeile zum Anteil obendrauf traegt, rechnen Vorschau und Lesewege an einer Stelle: Zeilenbetrag
// minus Anteil (Menge 1). Ein Zeilenbetrag unter dem Anteil ist ein Fehler im Code, kein erwartbarer Fall.
describe('onTopCentsOf', () => {
  it('is the line total minus the share', () => {
    expect(onTopCentsOf({ line_total_cents: 1104, share_cents: 834 })).toBe(270);
  });

  it('is zero when the line costs exactly its share', () => {
    expect(onTopCentsOf({ line_total_cents: 922, share_cents: 922 })).toBe(0);
  });

  it('throws when the line costs less than its share', () => {
    expect(() => onTopCentsOf({ line_total_cents: 900, share_cents: 922 })).toThrow();
  });
});
