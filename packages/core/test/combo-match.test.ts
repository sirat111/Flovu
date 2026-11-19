import type { ComboOffer, ComboPart } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
// Reine Zuordnung und Vorschlag fuer Kombi-Angebote (ADR 0065 Punkte 5 und 6, Nachtrag 2026-11-19): ob eine gewaehlte
// Zuordnung von Positionen eine Kombi erfuellt, was die Kombi auf diese Positionen bringt und welche Kombis die
// Rechnung vorschlaegt. Alles in Cent; alle Namen, Kennungen und Preise sind erfunden.
import {
  allocateByListPrice,
  type ComboAllocationStrategy,
  type IncludedToppings,
} from '../src/combo-pricing.js';
import {
  MAX_COMBO_SUGGESTIONS,
  matchCombo,
  priceCombo,
  suggestCombos,
  type ComboDay,
  type ComboPiece,
  type ComboPosition,
} from '../src/combo-match.js';
import type { OfferTarget } from '../src/offer-pricing.js';
import type { OrderLineOption } from '../src/order-pricing.js';

const PIZZA = 'cat-pizza';
const SIZE_32 = 'size-32';

const margherita: OfferTarget = {
  item_id: 'item-margherita',
  category_id: PIZZA,
  size_id: SIZE_32,
  price_cents: 900,
};
const salami: OfferTarget = {
  item_id: 'item-salami',
  category_id: PIZZA,
  size_id: SIZE_32,
  price_cents: 1100,
};
const smallSalami: OfferTarget = { ...salami, size_id: 'size-26', price_cents: 800 };
const salad: OfferTarget = {
  item_id: 'item-salad',
  category_id: 'cat-salad',
  size_id: null,
  price_cents: 600,
};
const cola: OfferTarget = {
  item_id: 'item-cola',
  category_id: 'cat-drink',
  size_id: null,
  price_cents: 300,
};
const water: OfferTarget = {
  item_id: 'item-water',
  category_id: 'cat-drink',
  size_id: null,
  price_cents: 250,
};

// 2026-11-16 ist ein Montag, 2026-11-17 ein Dienstag.
const MONDAY: ComboDay = {
  on: { business_date: '2026-11-16', order_type: 'delivery' },
  is_holiday: false,
};
const TUESDAY: ComboDay = {
  on: { business_date: '2026-11-17', order_type: 'delivery' },
  is_holiday: false,
};
const TUESDAY_HOLIDAY: ComboDay = { ...TUESDAY, is_holiday: true };

const NO_TOPPINGS: IncludedToppings = { count: 0, names: [] };

function pizzas(count: number, toppings = NO_TOPPINGS): ComboPart {
  return {
    category_id: PIZZA,
    size_id: SIZE_32,
    items: [],
    quantity: count,
    included_topping_count: toppings.count,
    included_toppings: toppings.names,
  };
}

function dish(target: OfferTarget, count = 1): ComboPart {
  return {
    category_id: null,
    size_id: null,
    items: [{ item_id: target.item_id, size_id: null, role: 'include', archived_at: null }],
    quantity: count,
    included_topping_count: NO_TOPPINGS.count,
    included_toppings: NO_TOPPINGS.names,
  };
}

function combo(overrides: Partial<ComboOffer> = {}): ComboOffer {
  return {
    id: 'offer-pizza-evening',
    name: 'Pizza-Abend',
    price_cents: 2400,
    weekdays: [1],
    holidays: false,
    order_types: ['delivery', 'pickup'],
    active: true,
    archived_at: null,
    parts: [pizzas(2, { count: 2, names: ['Schinken', 'Pilze'] }), dish(salad), dish(cola)],
    ...overrides,
  };
}

interface PositionExtras {
  readonly quantity?: number;
  readonly unit_price_cents?: number;
  readonly options?: readonly OrderLineOption[];
}

// Eine aufgeloeste Position; ohne Angabe Menge 1 zum Kartenpreis (kein Tagespreis).
function position(target: OfferTarget, extras: PositionExtras = {}): ComboPosition {
  return {
    target,
    line: {
      quantity: extras.quantity ?? 1,
      unit_price_cents: extras.unit_price_cents ?? target.price_cents,
      ...(extras.options !== undefined ? { options: extras.options } : {}),
    },
  };
}

const evening: readonly ComboPosition[] = [
  position(margherita),
  position(salami),
  position(salad),
  position(cola),
];

describe('matchCombo', () => {
  it('accepts positions that fill every piece of the combo exactly once', () => {
    expect(matchCombo(combo(), evening, [0, 1, 2, 3], MONDAY)).toEqual({
      ok: true,
      pieces: [
        { item_index: 0, part_index: 0 },
        { item_index: 1, part_index: 0 },
        { item_index: 2, part_index: 1 },
        { item_index: 3, part_index: 2 },
      ],
    });
  });

  it('gives the same assignment whatever order the positions are named in', () => {
    expect(matchCombo(combo(), evening, [3, 1, 2, 0], MONDAY)).toEqual(
      matchCombo(combo(), evening, [0, 1, 2, 3], MONDAY),
    );
  });

  it('finds a real assignment when a general part also covers the dish of a special part', () => {
    // Ein Gierverfahren gaebe die Margherita der beliebigen Pizza und haette fuer „nur Margherita“ nichts mehr.
    const overlap = combo({ parts: [pizzas(1), dish(margherita)] });
    const positions = [position(margherita), position(salami)];
    expect(matchCombo(overlap, positions, [0, 1], MONDAY)).toEqual({
      ok: true,
      pieces: [
        { item_index: 0, part_index: 1 },
        { item_index: 1, part_index: 0 },
      ],
    });
  });

  it('rejects a combo on a weekday it is not valid on', () => {
    expect(matchCombo(combo(), evening, [0, 1, 2, 3], TUESDAY)).toEqual({
      ok: false,
      error: 'not_valid_today',
    });
  });

  it('accepts a combo on an entered holiday only when it is marked for holidays', () => {
    expect(matchCombo(combo({ holidays: true }), evening, [0, 1, 2, 3], TUESDAY_HOLIDAY).ok).toBe(
      true,
    );
    expect(matchCombo(combo(), evening, [0, 1, 2, 3], TUESDAY_HOLIDAY)).toEqual({
      ok: false,
      error: 'not_valid_today',
    });
  });

  it('rejects a combo that is not released for the order type', () => {
    expect(matchCombo(combo({ order_types: ['pickup'] }), evening, [0, 1, 2, 3], MONDAY)).toEqual({
      ok: false,
      error: 'wrong_order_type',
    });
  });

  it('rejects a switched-off or archived combo', () => {
    const inactive = { ok: false, error: 'inactive' };
    expect(matchCombo(combo({ active: false }), evening, [0, 1, 2, 3], MONDAY)).toEqual(inactive);
    expect(
      matchCombo(combo({ archived_at: '2026-11-10T09:00:00.000Z' }), evening, [0, 1, 2, 3], MONDAY),
    ).toEqual(inactive);
  });

  it('checks the combo itself before the positions', () => {
    expect(matchCombo(combo({ active: false }), evening, [0, 0], TUESDAY)).toEqual({
      ok: false,
      error: 'inactive',
    });
    expect(matchCombo(combo(), evening, [0, 0], TUESDAY)).toEqual({
      ok: false,
      error: 'not_valid_today',
    });
  });

  it('rejects a position named twice', () => {
    expect(matchCombo(combo(), evening, [0, 0, 2, 3], MONDAY)).toEqual({
      ok: false,
      error: 'position_used_twice',
    });
  });

  it('rejects a position index that is not in the order', () => {
    for (const index of [4, -1, 1.5]) {
      expect(matchCombo(combo(), evening, [0, 1, 2, index], MONDAY)).toEqual({
        ok: false,
        error: 'position_unknown',
      });
    }
  });

  it('rejects a position with more than one piece', () => {
    const positions = [position(margherita, { quantity: 2 }), position(salad), position(cola)];
    expect(matchCombo(combo(), positions, [0, 1, 2], MONDAY)).toEqual({
      ok: false,
      error: 'position_not_single',
    });
  });

  it('rejects positions that do not fit the parts', () => {
    const mismatch = { ok: false, error: 'mismatch' };
    // Zu wenige, zu viele, ein falsches Getraenk, eine falsche Groesse.
    expect(matchCombo(combo(), evening, [0, 1, 2], MONDAY)).toEqual(mismatch);
    const withWater = [...evening, position(water)];
    expect(matchCombo(combo(), withWater, [0, 1, 2, 3, 4], MONDAY)).toEqual(mismatch);
    expect(matchCombo(combo(), withWater, [0, 1, 2, 4], MONDAY)).toEqual(mismatch);
    const smallPizza = [
      position(margherita),
      position(smallSalami),
      position(salad),
      position(cola),
    ];
    expect(matchCombo(combo(), smallPizza, [0, 1, 2, 3], MONDAY)).toEqual(mismatch);
  });

  it('assigns the pieces so that the guest pays least when parts include different toppings', () => {
    // Bestandteil 0 mit zwei inklusiven Belaegen, Bestandteil 1 ohne; nur eine Pizza hat Belaege.
    const toppingCombo = combo({
      price_cents: 1500,
      parts: [pizzas(1, { count: 2, names: ['Schinken', 'Pilze'] }), pizzas(1)],
    });
    const topped = position(margherita, {
      options: [
        { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
        { name: 'Pilze', surcharge_cents: 100, sort_order: 2 },
      ],
    });
    const cases: readonly (readonly [readonly ComboPosition[], readonly ComboPiece[]])[] = [
      [
        [position(salami), topped],
        [
          { item_index: 0, part_index: 1 },
          { item_index: 1, part_index: 0 },
        ],
      ],
      [
        [topped, position(salami)],
        [
          { item_index: 0, part_index: 0 },
          { item_index: 1, part_index: 1 },
        ],
      ],
    ];
    for (const [positions, expected] of cases) {
      const match = matchCombo(toppingCombo, positions, [0, 1], MONDAY);
      expect(match).toEqual({ ok: true, pieces: expected });
      if (!match.ok) throw new Error('expected a match');
      const price = priceCombo(toppingCombo, positions, match.pieces, allocateByListPrice);
      expect(price).toMatchObject({ ok: true, combo_total_cents: 1500 });
    }
  });

  it('finds an assignment that needs more than one piece to move', () => {
    // In Reihenfolge vergeben: beliebige Pizza nimmt Margherita, „Margherita oder Salami“ nimmt Salami, „nur
    // Margherita“ bliebe leer. Richtig ist nur: Funghi beliebig, Salami „oder“, Margherita „nur“.
    const funghi: OfferTarget = { ...margherita, item_id: 'item-funghi', price_cents: 1000 };
    const either: ComboPart = {
      ...dish(margherita),
      items: [...dish(margherita).items, ...dish(salami).items],
    };
    const chain = combo({ price_cents: 2000, parts: [pizzas(1), either, dish(margherita)] });
    const positions = [position(margherita), position(salami), position(funghi)];
    expect(matchCombo(chain, positions, [0, 1, 2], MONDAY)).toEqual({
      ok: true,
      pieces: [
        { item_index: 0, part_index: 2 },
        { item_index: 1, part_index: 1 },
        { item_index: 2, part_index: 0 },
      ],
    });
  });

  it('rejects a combo whose part counts are not whole positive numbers or too many', () => {
    for (const count of [0, -1, Number.NaN, 1.5, 21]) {
      const broken = combo({ parts: [pizzas(count), dish(salad), dish(cola)] });
      expect(matchCombo(broken, evening, [0, 1, 2, 3], MONDAY)).toEqual({
        ok: false,
        error: 'invalid_count',
      });
    }
  });

  it('rejects more named positions than a combo can have before looking at them', () => {
    const many = Array.from({ length: 21 }, (_, index) => index);
    expect(matchCombo(combo(), evening, many, MONDAY)).toEqual({ ok: false, error: 'mismatch' });
  });

  it('passes on invalid amounts and topping counts as a typed result', () => {
    const negative = [
      position(margherita, { options: [{ name: 'Pilze', surcharge_cents: -1, sort_order: 1 }] }),
      ...evening.slice(1),
    ];
    expect(matchCombo(combo(), negative, [0, 1, 2, 3], MONDAY)).toEqual({
      ok: false,
      error: 'invalid_amount',
    });
    const badToppings = combo({
      parts: [pizzas(2, { count: -1, names: [] }), dish(salad), dish(cola)],
    });
    expect(matchCombo(badToppings, evening, [0, 1, 2, 3], MONDAY)).toEqual({
      ok: false,
      error: 'invalid_count',
    });
  });

  it('gives the earlier position the smaller part when the parts cost the same', () => {
    const same = combo({ price_cents: 2000, parts: [pizzas(1), pizzas(1), pizzas(1)] });
    const positions = [position(margherita), position(salami), position(margherita)];
    expect(matchCombo(same, positions, [2, 0, 1], MONDAY)).toEqual({
      ok: true,
      pieces: [
        { item_index: 0, part_index: 0 },
        { item_index: 1, part_index: 1 },
        { item_index: 2, part_index: 2 },
      ],
    });
  });

  it('rejects a position whose prices are not whole cents', () => {
    const halfCent = { ...salami, price_cents: 1100.5 };
    for (const positions of [
      [position(margherita, { unit_price_cents: 899.5 }), ...evening.slice(1)],
      [position(margherita), position(halfCent), ...evening.slice(2)],
    ]) {
      expect(matchCombo(combo(), positions, [0, 1, 2, 3], MONDAY)).toEqual({
        ok: false,
        error: 'invalid_amount',
      });
    }
  });

  it('never matches a combo without parts', () => {
    expect(matchCombo(combo({ parts: [] }), evening, [], MONDAY)).toEqual({
      ok: false,
      error: 'mismatch',
    });
  });
});

describe('priceCombo', () => {
  const pieces = [
    { item_index: 0, part_index: 0 },
    { item_index: 1, part_index: 0 },
    { item_index: 2, part_index: 1 },
    { item_index: 3, part_index: 2 },
  ];

  it('spreads the combo price over the pieces and compares with the regular price', () => {
    // 2400 auf 900/1100/600/300 (Summe 2900) nach groesstem Rest.
    const result = priceCombo(combo(), evening, pieces, allocateByListPrice);
    if (!result.ok || result.effect !== 'cheaper') throw new Error('expected a cheaper combo');
    expect(result.combo_total_cents).toBe(2400);
    expect(result.regular_total_cents).toBe(2900);
    expect(
      result.pieces.map((piece) => [piece.item_index, piece.list_price_cents, piece.share_cents]),
    ).toEqual([
      [0, 900, 745],
      [1, 1100, 910],
      [2, 600, 497],
      [3, 300, 248],
    ]);
  });

  it('prices included toppings at zero and other extras at the menu surcharge', () => {
    const options: readonly OrderLineOption[] = [
      { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
      { name: 'Pilze', surcharge_cents: 100, sort_order: 2 },
      { name: 'Oliven', surcharge_cents: 120, sort_order: 3 },
    ];
    const positions = [position(margherita, { options }), ...evening.slice(1)];
    const result = priceCombo(combo(), positions, pieces, allocateByListPrice);
    if (!result.ok || result.effect !== 'cheaper') throw new Error('expected a cheaper combo');
    expect(result.regular_total_cents).toBe(2900 + 370);
    expect(result.combo_total_cents).toBe(2400 + 120);
    expect(result.pieces[0]).toMatchObject({
      item_index: 0,
      piece_total_cents: 745 + 120,
      paid_extras_cents: 120,
    });
  });

  it('uses the allocation it is given', () => {
    const allToFirst: ComboAllocationStrategy = (price, components) =>
      components.map((component, index) =>
        index === 0 ? Math.min(price, component.list_price_cents) : 0,
      );
    const cheap = combo({ price_cents: 500 });
    const result = priceCombo(cheap, evening, pieces, allToFirst);
    if (!result.ok || result.effect !== 'cheaper') throw new Error('expected a cheaper combo');
    expect(result.pieces.map((piece) => piece.share_cents)).toEqual([500, 0, 0, 0]);
  });

  it('has no effect when the combo price is not below the list prices', () => {
    expect(priceCombo(combo({ price_cents: 2900 }), evening, pieces, allocateByListPrice)).toEqual({
      ok: true,
      effect: 'not_cheaper',
    });
  });

  it('passes on invalid amounts and counts as a typed result', () => {
    const negative = [
      position(margherita, { options: [{ name: 'Pilze', surcharge_cents: -1, sort_order: 1 }] }),
      ...evening.slice(1),
    ];
    expect(priceCombo(combo(), negative, pieces, allocateByListPrice)).toEqual({
      ok: false,
      error: 'invalid_amount',
    });
    const badCount = combo({
      parts: [pizzas(2, { count: -1, names: [] }), dish(salad), dish(cola)],
    });
    expect(priceCombo(badCount, evening, pieces, allocateByListPrice)).toEqual({
      ok: false,
      error: 'invalid_count',
    });
    expect(priceCombo(combo(), evening, [], allocateByListPrice)).toEqual({
      ok: false,
      error: 'no_components',
    });
  });

  it('rejects a unit price that is not whole cents', () => {
    const halfCent = [position(margherita, { unit_price_cents: 899.5 }), ...evening.slice(1)];
    expect(priceCombo(combo(), halfCent, pieces, allocateByListPrice)).toEqual({
      ok: false,
      error: 'invalid_amount',
    });
  });

  it('treats a piece outside the order or the combo as a programming error', () => {
    expect(() =>
      priceCombo(combo(), evening, [{ item_index: 9, part_index: 0 }], allocateByListPrice),
    ).toThrow(/priceCombo: piece outside/);
    expect(() =>
      priceCombo(combo(), evening, [{ item_index: 0, part_index: 9 }], allocateByListPrice),
    ).toThrow(/priceCombo: piece outside/);
  });
});

describe('suggestCombos', () => {
  it('suggests a combo that is cheaper than the positions on their own', () => {
    expect(suggestCombos([combo()], evening, MONDAY, allocateByListPrice)).toEqual([
      {
        offer_id: 'offer-pizza-evening',
        name: 'Pizza-Abend',
        item_indexes: [0, 1, 2, 3],
        needs_split: false,
        combo_total_cents: 2400,
        regular_total_cents: 2900,
        saving_cents: 500,
      },
    ]);
  });

  it('suggests nothing when the combo is not cheaper', () => {
    for (const price of [2900, 3000]) {
      expect(
        suggestCombos([combo({ price_cents: price })], evening, MONDAY, allocateByListPrice),
      ).toEqual([]);
    }
  });

  it('compares with the daily price of a position, which the combo replaces', () => {
    // Margherita zum Tagespreis 700: ohne Kombi 2700.
    const daily = [position(margherita, { unit_price_cents: 700 }), ...evening.slice(1)];
    expect(suggestCombos([combo()], daily, MONDAY, allocateByListPrice)).toMatchObject([
      { regular_total_cents: 2700, combo_total_cents: 2400, saving_cents: 300 },
    ]);
    // Unter den Kartenpreisen (2900), aber nicht unter dem Preis mit Tagespreis (2700).
    expect(
      suggestCombos([combo({ price_cents: 2750 })], daily, MONDAY, allocateByListPrice),
    ).toEqual([]);
  });

  it('counts the free toppings as part of the saving', () => {
    const options: readonly OrderLineOption[] = [
      { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
    ];
    const positions = [position(margherita, { options }), ...evening.slice(1)];
    // Kombipreis gleich der Summe der Kartenpreise wirkt nicht, auch wenn ein Belag gratis waere.
    expect(
      suggestCombos([combo({ price_cents: 2900 })], positions, MONDAY, allocateByListPrice),
    ).toEqual([]);
    expect(
      suggestCombos([combo({ price_cents: 2800 })], positions, MONDAY, allocateByListPrice),
    ).toMatchObject([{ regular_total_cents: 3050, combo_total_cents: 2800, saving_cents: 250 }]);
  });

  it('suggests nothing on a wrong day, for a wrong order type or when switched off', () => {
    expect(suggestCombos([combo()], evening, TUESDAY, allocateByListPrice)).toEqual([]);
    expect(
      suggestCombos([combo({ order_types: ['pickup'] })], evening, MONDAY, allocateByListPrice),
    ).toEqual([]);
    expect(suggestCombos([combo({ active: false })], evening, MONDAY, allocateByListPrice)).toEqual(
      [],
    );
    expect(
      suggestCombos([combo({ holidays: true })], evening, TUESDAY_HOLIDAY, allocateByListPrice),
    ).toHaveLength(1);
  });

  it('suggests nothing when the positions do not fill the combo', () => {
    expect(suggestCombos([combo()], evening.slice(0, 3), MONDAY, allocateByListPrice)).toEqual([]);
  });

  it('finds a real assignment when a general part also covers the dish of a special part', () => {
    // Die Salami ist die teuerste Pizza und wird zuerst der beliebigen Pizza angeboten.
    const overlap = combo({ price_cents: 1500, parts: [pizzas(1), dish(salami)] });
    const positions = [position(margherita), position(salami)];
    expect(suggestCombos([overlap], positions, MONDAY, allocateByListPrice)).toMatchObject([
      { item_indexes: [0, 1], saving_cents: 500 },
    ]);
  });

  it('keeps several suggestions disjoint in the positions', () => {
    const drinkDeal = combo({
      id: 'offer-salad-deal',
      name: 'Salat-Deal',
      price_cents: 800,
      parts: [dish(salad), dish(cola)],
    });
    const positions = [...evening, position(salad), position(cola)];
    const suggestions = suggestCombos([drinkDeal, combo()], positions, MONDAY, allocateByListPrice);
    expect(suggestions.map((s) => [s.offer_id, s.item_indexes, s.saving_cents])).toEqual([
      ['offer-pizza-evening', [0, 1, 2, 3], 500],
      ['offer-salad-deal', [4, 5], 100],
    ]);
  });

  it('suggests the same combo again on further positions', () => {
    const positions = [...evening, ...evening];
    const suggestions = suggestCombos([combo()], positions, MONDAY, allocateByListPrice);
    // Groesste Ersparnis zuerst: beide Salami in die erste Kombi, beide Margherita in die zweite.
    expect(suggestions.map((s) => [s.item_indexes, s.saving_cents])).toEqual([
      [[1, 2, 3, 5], 700],
      [[0, 4, 6, 7], 300],
    ]);
  });

  it('prefers the larger saving when two combos compete for the same positions', () => {
    const small = combo({ id: 'offer-a', name: 'A-Kombi', price_cents: 2800 });
    const large = combo({ id: 'offer-z', name: 'Z-Kombi', price_cents: 2500 });
    expect(
      suggestCombos([small, large], evening, MONDAY, allocateByListPrice).map((s) => s.offer_id),
    ).toEqual(['offer-z']);
  });

  it('breaks an equal saving by name and then by id, whatever the input order', () => {
    const beta = combo({ id: 'offer-1', name: 'Beta' });
    const alpha = combo({ id: 'offer-2', name: 'Alpha' });
    const alphaTwin = combo({ id: 'offer-3', name: 'Alpha' });
    for (const offers of [
      [beta, alpha, alphaTwin],
      [alphaTwin, alpha, beta],
      [alpha, beta, alphaTwin],
    ]) {
      expect(
        suggestCombos(offers, evening, MONDAY, allocateByListPrice).map((s) => s.offer_id),
      ).toEqual(['offer-2']);
    }
  });

  it('orders the suggestions by saving, then name, then id, then positions', () => {
    const lemonade: OfferTarget = { ...cola, item_id: 'item-lemonade', price_cents: 400 };
    const offers = [
      combo({ id: 'offer-0', name: 'Zuletzt', price_cents: 300, parts: [dish(lemonade)] }),
      combo({ id: 'offer-b', name: 'Gleich', price_cents: 800, parts: [dish(salad), dish(cola)] }),
      combo({
        id: 'offer-a',
        name: 'Gleich',
        price_cents: 1050,
        parts: [dish(margherita), dish(water)],
      }),
      combo({ id: 'offer-c', name: 'Anders', price_cents: 950, parts: [dish(salami)] }),
    ];
    const positions = [
      position(salad),
      position(cola),
      position(margherita),
      position(water),
      position(salami),
      position(salad),
      position(cola),
      position(lemonade),
    ];
    const suggestions = suggestCombos(offers, positions, MONDAY, allocateByListPrice);
    expect(suggestions.map((s) => [s.offer_id, s.item_indexes, s.saving_cents])).toEqual([
      ['offer-c', [4], 150],
      ['offer-a', [2, 3], 100],
      ['offer-b', [0, 1], 100],
      ['offer-b', [5, 6], 100],
      ['offer-0', [7], 100],
    ]);
  });

  it('counts a position with several pieces as single pieces and marks it for splitting', () => {
    const positions = [position(margherita, { quantity: 2 }), position(salad), position(cola)];
    expect(suggestCombos([combo()], positions, MONDAY, allocateByListPrice)).toEqual([
      {
        offer_id: 'offer-pizza-evening',
        name: 'Pizza-Abend',
        item_indexes: [0, 0, 1, 2],
        needs_split: true,
        combo_total_cents: 2400,
        regular_total_cents: 2700,
        saving_cents: 300,
      },
    ]);
  });

  it('lets a position with several pieces give its pieces to several suggestions', () => {
    const positions = [
      position(margherita, { quantity: 4 }),
      position(salad, { quantity: 2 }),
      position(cola, { quantity: 2 }),
    ];
    expect(
      suggestCombos([combo()], positions, MONDAY, allocateByListPrice).map((s) => [
        s.item_indexes,
        s.needs_split,
        s.saving_cents,
      ]),
    ).toEqual([
      [[0, 0, 1, 2], true, 300],
      [[0, 0, 1, 2], true, 300],
    ]);
  });

  it('prefers positions with one piece when the price is the same', () => {
    const twoPizzas = combo({ price_cents: 1800, parts: [pizzas(2), dish(cola)] });
    const positions = [
      position(margherita, { quantity: 2 }),
      position(margherita),
      position(margherita),
      position(cola),
    ];
    expect(suggestCombos([twoPizzas], positions, MONDAY, allocateByListPrice)).toMatchObject([
      { item_indexes: [1, 2, 3], needs_split: false, saving_cents: 300 },
    ]);
  });

  it('assigns the free toppings to the piece that saves the guest most', () => {
    const toppingCombo = combo({
      price_cents: 1500,
      parts: [pizzas(1, { count: 2, names: ['Schinken', 'Pilze'] }), pizzas(1)],
    });
    const positions = [
      position(margherita),
      position(margherita, {
        options: [
          { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
          { name: 'Pilze', surcharge_cents: 100, sort_order: 2 },
        ],
      }),
    ];
    expect(suggestCombos([toppingCombo], positions, MONDAY, allocateByListPrice)).toMatchObject([
      {
        item_indexes: [0, 1],
        combo_total_cents: 1500,
        regular_total_cents: 2050,
        saving_cents: 550,
      },
    ]);
  });

  it('chooses the position by its saving, not by its price with extras', () => {
    // Pizza A: Karte 1100, Tagespreis 600, Extra 400, also ohne Kombi 1000 und mit Kombi 850 + 400. Pizza B: 900.
    const onePizza = combo({ price_cents: 850, parts: [pizzas(1)] });
    const positions = [
      position(salami, {
        unit_price_cents: 600,
        options: [{ name: 'Oliven', surcharge_cents: 400, sort_order: 1 }],
      }),
      position(margherita),
    ];
    expect(suggestCombos([onePizza], positions, MONDAY, allocateByListPrice)).toMatchObject([
      { item_indexes: [1], saving_cents: 50 },
    ]);
  });

  it('skips a combo whose part counts are invalid', () => {
    const broken = combo({ price_cents: 1500, parts: [pizzas(1.5), dish(salad), dish(cola)] });
    expect(suggestCombos([broken], evening, MONDAY, allocateByListPrice)).toEqual([]);
  });

  it('handles an order with the largest number of positions', () => {
    const positions = [
      ...Array.from({ length: 12 }, () => evening).flat(),
      position(water),
      position(water, { quantity: 3 }),
    ];
    expect(positions).toHaveLength(50);
    const suggestions = suggestCombos([combo()], positions, MONDAY, allocateByListPrice);
    // Zwoelf Kombis passen, nach der Obergrenze kommen die zehn mit der groessten Ersparnis.
    expect(suggestions.map((s) => s.saving_cents)).toEqual([
      ...Array.from({ length: 6 }, () => 700),
      ...Array.from({ length: 4 }, () => 300),
    ]);
    const used = suggestions.flatMap((s) => s.item_indexes);
    expect(new Set(used).size).toBe(40);
  });

  it('still suggests the combo when the cheapest choice would not make it take effect', () => {
    // Margherita mit zwei inklusiven Belaegen spart am meisten, aber 1000 liegt nicht unter ihrem Kartenpreis 900;
    // mit der Salami (Karte 1100) wirkt die Kombi und spart 100.
    const onePizza = combo({
      price_cents: 1000,
      parts: [pizzas(1, { count: 2, names: ['Schinken', 'Pilze'] })],
    });
    const positions = [
      position(margherita, {
        options: [
          { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
          { name: 'Pilze', surcharge_cents: 100, sort_order: 2 },
        ],
      }),
      position(salami),
    ];
    expect(suggestCombos([onePizza], positions, MONDAY, allocateByListPrice)).toMatchObject([
      { item_indexes: [1], combo_total_cents: 1000, regular_total_cents: 1100, saving_cents: 100 },
    ]);
  });

  it('decides between equal list prices by the saving when the cheapest choice does not take effect', () => {
    // Die Margherita wirkt nicht (Karte 900); beide Salami haben Karte 1100, aber nur die ohne Tagespreis spart.
    const onePizza = combo({
      price_cents: 1000,
      parts: [pizzas(1, { count: 2, names: ['Schinken', 'Pilze'] })],
    });
    const positions = [
      position(margherita, {
        options: [
          { name: 'Schinken', surcharge_cents: 150, sort_order: 1 },
          { name: 'Pilze', surcharge_cents: 100, sort_order: 2 },
        ],
      }),
      position(salami, { unit_price_cents: 600 }),
      position(salami),
    ];
    expect(suggestCombos([onePizza], positions, MONDAY, allocateByListPrice)).toMatchObject([
      { item_indexes: [2], saving_cents: 100 },
    ]);
  });

  it('skips a combo on positions whose prices are not whole cents', () => {
    const halfCent = [position(margherita, { unit_price_cents: 899.5 }), ...evening.slice(1)];
    expect(suggestCombos([combo()], halfCent, MONDAY, allocateByListPrice)).toEqual([]);
  });

  it('stops after the largest number of suggestions', () => {
    const pizzaRange = Array.from({ length: 50 }, (_, index) =>
      position(
        { ...margherita, item_id: `item-pizza-${index}`, price_cents: 800 + index },
        { quantity: 99 },
      ),
    );
    const offers = Array.from({ length: 10 }, (_, index) =>
      combo({
        id: `offer-${index}`,
        name: 'Zwei Pizzen',
        price_cents: 1000 + index,
        parts: [pizzas(2)],
      }),
    );
    const suggestions = suggestCombos(offers, pizzaRange, MONDAY, allocateByListPrice);
    expect(suggestions).toHaveLength(MAX_COMBO_SUGGESTIONS);
    // Die teuerste Pizza (849) zweimal, mit dem guenstigsten Angebot: 2 x 849 - 1000.
    for (const suggestion of suggestions) {
      expect(suggestion).toMatchObject({
        offer_id: 'offer-0',
        item_indexes: [49, 49],
        needs_split: true,
        saving_cents: 698,
      });
    }
  });

  it('keeps the places a narrow part needs when a general part prefers other positions', () => {
    // „Beliebige Pizza x 2" und „nur Margherita x 1" ueberschneiden sich in der Margherita (Menge 3). Je Bestandteil
    // zaehlen nur seine drei besten Plaetze: Die beliebige Pizza nimmt Salami, 1050 und 1000, die Margherita ihre drei
    // Stuecke; 950 faellt weg.
    const onlyMargherita = combo({ price_cents: 2500, parts: [pizzas(2), dish(margherita)] });
    const pizza = (index: number, price: number) =>
      position({ ...margherita, item_id: `item-pizza-${index}`, price_cents: price });
    const cheapMargherita = [
      position({ ...margherita, price_cents: 800 }, { quantity: 3 }),
      position(salami),
      pizza(2, 1050),
      pizza(3, 1000),
      pizza(4, 950),
    ];
    // 800 + 1100 + 1050 = 2950. Danach nimmt die beliebige Pizza 1000 und 950 zu einer weiteren Margherita:
    // 800 + 1000 + 950 = 2750. Die letzte Margherita allein fuellt keine Kombi mehr.
    expect(
      suggestCombos([onlyMargherita], cheapMargherita, MONDAY, allocateByListPrice),
    ).toMatchObject([
      { item_indexes: [0, 1, 2], needs_split: true, regular_total_cents: 2950, saving_cents: 450 },
      { item_indexes: [0, 3, 4], needs_split: true, regular_total_cents: 2750, saving_cents: 250 },
    ]);

    // Ist die Margherita die teuerste Pizza, sind ihre drei Stuecke die besten Plaetze beider Bestandteile; alle
    // anderen fallen weg, und die Kombi nimmt alle drei: 3 x 1200 = 3600. Ohne Margherita passt keine zweite.
    const dearMargherita = [
      position({ ...margherita, price_cents: 1200 }, { quantity: 3 }),
      position(salami),
      pizza(2, 1050),
      pizza(3, 1000),
      pizza(4, 950),
      pizza(5, 900),
    ];
    expect(
      suggestCombos(
        [combo({ price_cents: 3000, parts: [pizzas(2), dish(margherita)] })],
        dearMargherita,
        MONDAY,
        allocateByListPrice,
      ),
    ).toMatchObject([
      { item_indexes: [0, 0, 0], needs_split: true, regular_total_cents: 3600, saving_cents: 600 },
    ]);
  });

  it('handles twenty combos of twenty pieces on fifty positions of 99 pieces each', () => {
    const pizzaRange = Array.from({ length: 50 }, (_, index) =>
      position(
        { ...margherita, item_id: `item-pizza-${index}`, price_cents: 800 + index },
        { quantity: 99 },
      ),
    );
    const offers = Array.from({ length: 20 }, (_, index) =>
      combo({
        id: `offer-${String(index).padStart(2, '0')}`,
        name: 'Zwanzig Pizzen',
        price_cents: 12000 + index,
        parts: [pizzas(20, { count: 2, names: ['Schinken', 'Pilze'] })],
      }),
    );
    const suggestions = suggestCombos(offers, pizzaRange, MONDAY, allocateByListPrice);
    const twenty = (index: number) => Array.from({ length: 20 }, () => index);
    // Immer die guenstigste Kombi auf den teuersten freien Pizzen: viermal 20 x 849, dann die letzten 19 dieser Pizza
    // mit einer zu 848, viermal 20 x 848, dann die letzten 18 mit zwei zu 847.
    expect(
      suggestions.map((s) => [s.offer_id, s.item_indexes, s.needs_split, s.saving_cents]),
    ).toEqual([
      ...Array.from({ length: 4 }, () => ['offer-00', twenty(49), true, 20 * 849 - 12000]),
      ['offer-00', [48, ...twenty(49).slice(1)], true, 19 * 849 + 848 - 12000],
      ...Array.from({ length: 4 }, () => ['offer-00', twenty(48), true, 20 * 848 - 12000]),
      ['offer-00', [47, 47, ...twenty(48).slice(2)], true, 18 * 848 + 2 * 847 - 12000],
    ]);
  });

  it('still suggests a combo of twenty different parts on positions of 99 pieces each', () => {
    const dishes = Array.from({ length: 20 }, (_, index) => ({
      ...salad,
      item_id: `item-dish-${index}`,
      price_cents: 800 + index,
    }));
    const positions = [
      ...dishes.map((target) => position(target, { quantity: 99 })),
      ...Array.from({ length: 30 }, () => position(water, { quantity: 99 })),
    ];
    const offers = Array.from({ length: 20 }, (_, index) =>
      combo({
        id: `offer-${String(index).padStart(2, '0')}`,
        name: 'Zwanzig Gerichte',
        price_cents: 15000 + index,
        parts: dishes.map((target) => dish(target)),
      }),
    );
    const suggestions = suggestCombos(offers, positions, MONDAY, allocateByListPrice);
    // Je Gericht ein Stueck; 800 + 801 + ... + 819 = 16190.
    expect(suggestions).toHaveLength(MAX_COMBO_SUGGESTIONS);
    for (const suggestion of suggestions) {
      expect(suggestion).toEqual({
        offer_id: 'offer-00',
        name: 'Zwanzig Gerichte',
        item_indexes: dishes.map((_, index) => index),
        needs_split: true,
        combo_total_cents: 15000,
        regular_total_cents: 16190,
        saving_cents: 1190,
      });
    }
  });

  it('skips a combo whose pieces cannot be priced', () => {
    const negative = [
      position(margherita, { options: [{ name: 'Pilze', surcharge_cents: -1, sort_order: 1 }] }),
      ...evening.slice(1),
    ];
    expect(suggestCombos([combo()], negative, MONDAY, allocateByListPrice)).toEqual([]);
  });

  it('suggests nothing without offers or positions', () => {
    expect(suggestCombos([], evening, MONDAY, allocateByListPrice)).toEqual([]);
    expect(suggestCombos([combo()], [], MONDAY, allocateByListPrice)).toEqual([]);
  });
});
