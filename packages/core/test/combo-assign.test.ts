import { ComboOfferSchema, type ComboOffer, type ComboPart } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { assignWishedCombos, bindCombos, MAX_WISHED_COMBO_PIECES } from '../src/combo-assign.js';
import { matchCombo, type ComboPosition } from '../src/combo-match.js';
import { allocateByListPrice } from '../src/combo-pricing.js';
import type { OfferTarget } from '../src/offer-pricing.js';

// Gewuenschte Kombis ohne Stellen: Wer nur das Angebot nennt, bekommt vom Server die Positionen zugeordnet, mehrere
// Kombis gemeinsam (ADR 0065, Nachtrag zur Akteur-Art `voice`). Rein, alles erfunden, Betraege in Cent.

const PIZZA = 'ca000000-0000-4000-8000-000000000001';
const DRINK = 'ca000000-0000-4000-8000-000000000002';

const target = (item: number, category: string, price: number): OfferTarget => ({
  item_id: `da000000-0000-4000-8000-00000000000${item}`,
  category_id: category,
  size_id: null,
  price_cents: price,
});
const margherita = target(1, PIZZA, 900);
const salami = target(2, PIZZA, 1100);
const cola = target(3, DRINK, 300);

const anyOf = (category: string, quantity = 1): ComboPart => ({
  category_id: category,
  size_id: null,
  items: [],
  quantity,
  included_topping_count: 0,
  included_toppings: [],
});
const only = (dish: OfferTarget, quantity = 1): ComboPart => ({
  category_id: null,
  size_id: null,
  items: [{ item_id: dish.item_id, size_id: null, role: 'include', archived_at: null }],
  quantity,
  included_topping_count: 0,
  included_toppings: [],
});

let nextId = 1;
const offer = (price: number, parts: readonly ComboPart[]): ComboOffer =>
  ComboOfferSchema.parse({
    id: `ea000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
    name: 'Testkombi (erfunden)',
    price_cents: price,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup'],
    active: true,
    archived_at: null,
    parts,
  });

const position = (dish: OfferTarget, quantity = 1): ComboPosition => ({
  target: dish,
  line: { quantity, unit_price_cents: dish.price_cents },
});

const MONDAY = {
  on: { business_date: '2026-11-16', order_type: 'pickup' },
  is_holiday: false,
} as const;

const assign = (offers: readonly ComboOffer[], positions: readonly ComboPosition[]) =>
  assignWishedCombos(offers, positions, allocateByListPrice);

describe('assignWishedCombos', () => {
  const pizzaAndDrink = offer(1000, [anyOf(PIZZA), anyOf(DRINK)]);

  it('finds the positions of a combo', () => {
    expect(assign([pizzaAndDrink], [position(cola), position(margherita)])).toEqual({
      ok: true,
      groups: [[0, 1]],
    });
  });

  it('takes pieces of one position with a quantity above one', () => {
    const twoPizzas = offer(1500, [anyOf(PIZZA, 2), anyOf(DRINK)]);
    expect(assign([twoPizzas], [position(margherita, 3), position(cola)])).toEqual({
      ok: true,
      groups: [[0, 0, 1]],
    });
  });

  // Einzeln nacheinander naehme die erste Kombi die Margherita, die nur die zweite braucht.
  it('serves two combos together when both could take the same dish', () => {
    const margheritaAndDrink = offer(950, [only(margherita), anyOf(DRINK)]);
    const positions = [position(margherita), position(salami), position(cola, 2)];
    for (const wished of [
      [pizzaAndDrink, margheritaAndDrink],
      [margheritaAndDrink, pizzaAndDrink],
    ]) {
      const result = assign(wished, positions);
      if (!result.ok) throw new Error('test: not assigned');
      const byOffer = new Map(wished.map((o, i) => [o, result.groups[i]]));
      expect(byOffer.get(margheritaAndDrink)).toEqual([0, 2]);
      expect(byOffer.get(pizzaAndDrink)).toEqual([1, 2]);
    }
  });

  it('serves the same combo twice', () => {
    const result = assign(
      [pizzaAndDrink, pizzaAndDrink],
      [position(salami), position(margherita), position(cola, 2)],
    );
    if (!result.ok) throw new Error('test: not assigned');
    expect(result.groups.flat().length).toBe(4);
    expect(result.groups.map((group) => group?.filter((i) => i === 2).length)).toEqual([1, 1]);
  });

  it('never invents a piece that is missing', () => {
    expect(assign([pizzaAndDrink], [position(margherita)])).toEqual({
      ok: false,
      error: 'mismatch',
    });
    expect(assign([pizzaAndDrink, pizzaAndDrink], [position(margherita), position(cola)])).toEqual({
      ok: false,
      error: 'mismatch',
    });
  });

  it('leaves a combo out that costs no less than its menu prices', () => {
    const dear = offer(1400, [anyOf(PIZZA), anyOf(DRINK)]);
    expect(assign([dear], [position(salami), position(cola)])).toEqual({
      ok: true,
      groups: [null],
    });
  });

  // Nach Ersparnis faellt die Wahl auf die Margherita, dort wirkt die Kombi nicht; die Salami hat heute einen
  // Tagespreis, zaehlt fuer die Kombi aber mit ihrem Kartenpreis.
  it('tries the dearest dishes when the combo has no effect on the first choice', () => {
    const combo = offer(1250, [anyOf(PIZZA), anyOf(DRINK)]);
    const cheapToday: ComboPosition = {
      target: salami,
      line: { quantity: 1, unit_price_cents: 500 },
    };
    expect(assign([combo], [position(margherita), cheapToday, position(cola)])).toEqual({
      ok: true,
      groups: [[1, 2]],
    });
  });

  it('refuses more pieces than it may assign', () => {
    const large = offer(5000, [anyOf(PIZZA, 11)]);
    expect(MAX_WISHED_COMBO_PIECES).toBe(20);
    expect(assign([large, large], [position(salami, 99)])).toEqual({
      ok: false,
      error: 'over_limit',
    });
  });

  it('assigns the largest allowed case in well under a second', () => {
    const parts = Array.from({ length: 20 }, () => anyOf(PIZZA));
    const positions = Array.from({ length: 50 }, (_, i) =>
      position({ ...salami, price_cents: 900 + i }, 99),
    );
    // Rechenzeit in Mikrosekunden, nicht die Uhr: Ein ausgelasteter Rechner lässt den Test nur warten.
    const before = process.threadCpuUsage();
    expect(assign([offer(1000, parts)], positions).ok).toBe(true);
    expect(process.threadCpuUsage(before).user).toBeLessThan(1_500_000);
  });
});

describe('bindCombos', () => {
  const item = (dish: OfferTarget, quantity: number) => ({
    item_id: dish.item_id,
    variant_id: dish.item_id,
    quantity,
    option_ids: ['ba000000-0000-4000-8000-000000000001'],
  });
  const FIRST = 'ea000000-0000-4000-8000-0000000000a1';
  const SECOND = 'ea000000-0000-4000-8000-0000000000a2';

  it('splits bound pieces off and keeps the rest together', () => {
    const bound = bindCombos(
      [item(margherita, 3), item(cola, 1)],
      [{ offer_id: FIRST, item_indexes: [0, 0, 1] }],
    );
    expect(bound).toEqual({
      items: [item(margherita, 1), item(margherita, 1), item(margherita, 1), item(cola, 1)],
      combos: [{ offer_id: FIRST, item_indexes: [0, 1, 3] }],
    });
  });

  it('gives every combo its own pieces', () => {
    const bound = bindCombos(
      [item(salami, 5), item(cola, 2)],
      [
        { offer_id: FIRST, item_indexes: [0, 1] },
        { offer_id: SECOND, item_indexes: [0, 1] },
      ],
    );
    expect(bound?.items.map((i) => i.quantity)).toEqual([1, 1, 3, 1, 1]);
    expect(bound?.combos).toEqual([
      { offer_id: FIRST, item_indexes: [0, 3] },
      { offer_id: SECOND, item_indexes: [1, 4] },
    ]);
  });

  it('leaves the order alone without a combo', () => {
    const items = [item(salami, 2)];
    expect(bindCombos(items, [])).toEqual({ items, combos: [] });
  });

  it('gives up beyond the positions an order may have', () => {
    const items = Array.from({ length: 50 }, () => item(salami, 2));
    expect(bindCombos(items, [{ offer_id: FIRST, item_indexes: [0] }])).toBeUndefined();
  });

  it('makes a choice the matching accepts', () => {
    const combo = offer(1500, [anyOf(PIZZA, 2), anyOf(DRINK)]);
    const positions = [position(margherita, 3), position(cola)];
    const assigned = assign([combo], positions);
    if (!assigned.ok) throw new Error('test: not assigned');
    const bound = bindCombos(
      [item(margherita, 3), item(cola, 1)],
      [{ offer_id: combo.id, item_indexes: assigned.groups[0] ?? [] }],
    );
    const split = (bound?.items ?? []).map((i) =>
      position(i.item_id === cola.item_id ? cola : margherita, i.quantity),
    );
    expect(matchCombo(combo, split, bound?.combos[0]?.item_indexes ?? [], MONDAY).ok).toBe(true);
  });
});
