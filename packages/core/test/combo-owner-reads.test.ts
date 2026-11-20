import { describe, expect, it } from 'vitest';
import { allocateByListPrice, allocateComboPrice } from '../src/combo-pricing.js';
import {
  ownerCombosOf,
  type OwnerComboComponentRow,
  type OwnerComboEntryRow,
  type OwnerComboExtra,
  type OwnerComboRow,
  type OwnerCombosInput,
  type OwnerComboTarget,
  type OwnerComboToppingRow,
} from '../src/combo-owner-reads.js';

// Die Warnungen der Inhaber-Seite zu Kombis als reine Regel (ADR 0065, Nachtrag 2026-11-19): inklusive Belaege, die
// nicht zur Zahl passen oder auf keinem gewaehlten Gericht als Extra vorkommen, Bestandteile, die auf Entferntes zeigen
// oder nichts treffen, eine Kombi, die fuer die guenstigste Wahl nicht unter der Karte liegt, und ob sie heute gilt.
// Dazu je Bestandteil die Extras der gewaehlten Gerichte fuer die Auswahl der inklusiven Belaege. Erfundene IDs und
// Namen.

const PIZZA = '00000000-0000-4000-8000-0000000000c1';
const PASTA = '00000000-0000-4000-8000-0000000000c2';
const DRINKS = '00000000-0000-4000-8000-0000000000c3';
const S28 = '00000000-0000-4000-8000-000000000028';
const S32 = '00000000-0000-4000-8000-000000000032';
const MARGHERITA = '00000000-0000-4000-8000-0000000000b1';
const SALAMI = '00000000-0000-4000-8000-0000000000b2';
const PENNE = '00000000-0000-4000-8000-0000000000b4';
const COLA = '00000000-0000-4000-8000-0000000000b5';
const V_M28 = '00000000-0000-4000-8000-0000000000a1';
const V_M32 = '00000000-0000-4000-8000-0000000000a2';
const V_S32 = '00000000-0000-4000-8000-0000000000a3';
const V_PENNE = '00000000-0000-4000-8000-0000000000a4';
const V_COLA = '00000000-0000-4000-8000-0000000000a5';
const COMBO = '00000000-0000-4000-8000-0000000000f1';
const OTHER = '00000000-0000-4000-8000-0000000000f2';
const C0 = '00000000-0000-4000-8000-0000000000e0';
const C1 = '00000000-0000-4000-8000-0000000000e1';
const C2 = '00000000-0000-4000-8000-0000000000e2';

// Margherita in 28 und 32 cm, Salami nur in 32 cm, Penne ohne Groesse, Cola.
const TARGETS: readonly OwnerComboTarget[] = [
  { variant_id: V_M28, item_id: MARGHERITA, category_id: PIZZA, size_id: S28, price_cents: 950 },
  { variant_id: V_M32, item_id: MARGHERITA, category_id: PIZZA, size_id: S32, price_cents: 1250 },
  { variant_id: V_S32, item_id: SALAMI, category_id: PIZZA, size_id: S32, price_cents: 1350 },
  { variant_id: V_PENNE, item_id: PENNE, category_id: PASTA, size_id: null, price_cents: 890 },
  { variant_id: V_COLA, item_id: COLA, category_id: DRINKS, size_id: null, price_cents: 300 },
];

// Schinken auf beiden Pizzen (einmal anders geschrieben), Pilze nur auf der Margherita, Oliven nur auf der Salami,
// Parmesan auf der Penne. Ein Extra zaehlt nur auf einer Variante, fuer die es einen Aufpreis hat.
const EXTRAS: readonly OwnerComboExtra[] = [
  { variant_id: V_M28, name: 'Schinken' },
  { variant_id: V_M32, name: 'Schinken' },
  { variant_id: V_M32, name: 'Pilze' },
  { variant_id: V_S32, name: ' schinken' },
  { variant_id: V_S32, name: 'Oliven' },
  { variant_id: V_PENNE, name: 'Parmesan' },
];

const MONDAY = { business_date: '2026-11-16', upcoming_holidays: [] } as const;
const TUESDAY = { business_date: '2026-11-17', upcoming_holidays: [] } as const;

function comboRow(change: Partial<OwnerComboRow> = {}): OwnerComboRow {
  return {
    id: COMBO,
    name: 'Pizza-Abend (erfunden)',
    price_cents: 2800,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup', 'delivery'],
    active: true,
    ...change,
  };
}

const NO_CATEGORY = {
  category_id: null,
  size_id: null,
  category_name: null,
  category_archived: null,
  size_name: null,
  size_archived: null,
} as const;

// Zwei Pizzen in 32 cm, je zwei Belaege inklusive (Schinken, Pilze).
function pizzas(change: Partial<OwnerComboComponentRow> = {}): OwnerComboComponentRow {
  return {
    id: C0,
    offer_id: COMBO,
    sort_order: 0,
    quantity: 2,
    included_topping_count: 2,
    category_id: PIZZA,
    size_id: S32,
    category_name: 'Pizza',
    category_archived: false,
    size_name: '32 cm',
    size_archived: false,
    ...change,
  };
}

function listed(id: string, sortOrder: number, offerId = COMBO): OwnerComboComponentRow {
  return {
    id,
    offer_id: offerId,
    sort_order: sortOrder,
    quantity: 1,
    included_topping_count: 0,
    ...NO_CATEGORY,
  };
}

function entry(
  componentId: string,
  itemId: string,
  change: Partial<OwnerComboEntryRow> = {},
): OwnerComboEntryRow {
  const target = TARGETS.find((t) => t.item_id === itemId);
  return {
    component_id: componentId,
    item_id: itemId,
    size_id: null,
    role: 'include',
    item_name: `Gericht ${itemId.slice(-2)} (erfunden)`,
    item_number: null,
    item_archived: false,
    item_category_id: target?.category_id ?? PIZZA,
    size_name: null,
    size_archived: null,
    size_category_id: null,
    ...change,
  };
}

function toppings(componentId: string, ...names: string[]): OwnerComboToppingRow[] {
  return names.map((name) => ({ component_id: componentId, name }));
}

// „Pizza-Abend“: zwei Pizzen 32 cm (Schinken, Pilze inklusive), Penne, Cola fuer 28,00 €. Die guenstigste Wahl kostet
// auf der Karte 2 × 12,50 + 8,90 + 3,00 = 36,90 €.
function pizzaEvening(change: Partial<OwnerCombosInput> = {}): OwnerCombosInput {
  return {
    combos: [comboRow()],
    components: [pizzas(), listed(C1, 1), listed(C2, 2)],
    entries: [entry(C1, PENNE), entry(C2, COLA)],
    toppings: toppings(C0, 'pilze', 'schinken'),
    targets: TARGETS,
    extras: EXTRAS,
    ...change,
  };
}

function onlyCombo(input: OwnerCombosInput, day: typeof MONDAY | typeof TUESDAY = MONDAY) {
  const read = ownerCombosOf(input, day);
  const [combo] = read.combos;
  if (combo === undefined || read.combos.length !== 1) throw new Error('test: one combo expected');
  return combo;
}

describe('ownerCombosOf', () => {
  it('lists a combo with its components, the names of what they select and no warning when all fits', () => {
    const read = ownerCombosOf(pizzaEvening(), MONDAY);
    expect(read).toEqual({
      combos: [
        {
          id: COMBO,
          name: 'Pizza-Abend (erfunden)',
          price_cents: 2800,
          weekdays: [1],
          holidays: false,
          order_types: ['pickup', 'delivery'],
          active: true,
          components: [
            {
              quantity: 2,
              included_topping_count: 2,
              selection: {
                mode: 'category',
                category: { id: PIZZA, name: 'Pizza', archived: false },
                size: { id: S32, name: '32 cm', archived: false },
              },
              entries: [],
              matched_item_count: 2,
              included_toppings: [
                { name: 'pilze', offered: true },
                { name: 'schinken', offered: true },
              ],
              available_toppings: [
                { key: 'oliven', name: 'Oliven' },
                { key: 'pilze', name: 'Pilze' },
                { key: 'schinken', name: 'Schinken' },
              ],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              selection: { mode: 'items' },
              entries: [
                {
                  item: {
                    id: PENNE,
                    name: 'Gericht b4 (erfunden)',
                    item_number: null,
                    archived: false,
                  },
                  size: null,
                  role: 'include',
                },
              ],
              matched_item_count: 1,
              included_toppings: [],
              available_toppings: [{ key: 'parmesan', name: 'Parmesan' }],
            },
            {
              quantity: 1,
              included_topping_count: 0,
              selection: { mode: 'items' },
              entries: [
                {
                  item: {
                    id: COLA,
                    name: 'Gericht b5 (erfunden)',
                    item_number: null,
                    archived: false,
                  },
                  size: null,
                  role: 'include',
                },
              ],
              matched_item_count: 1,
              included_toppings: [],
              available_toppings: [],
            },
          ],
          cheapest_list_price_sum_cents: 3690,
          applies_today: true,
          warnings: [],
        },
      ],
      unreadable: [],
    });
  });

  it('orders the components by their place, whatever order the rows come in', () => {
    const combo = onlyCombo(pizzaEvening({ components: [listed(C2, 2), pizzas(), listed(C1, 1)] }));
    expect(combo.components.map((c) => c.quantity)).toEqual([2, 1, 1]);
    expect(combo.components[2]?.entries[0]?.item.id).toBe(COLA);
  });

  it('orders the combos by name, then id, and keeps each to its own components', () => {
    const read = ownerCombosOf(
      pizzaEvening({
        combos: [comboRow(), comboRow({ id: OTHER, name: 'Abend-Kombi (erfunden)' })],
        components: [
          pizzas(),
          listed(C1, 1),
          listed(C2, 2),
          listed(C1.replace('e1', 'd1'), 0, OTHER),
        ],
        entries: [entry(C1, PENNE), entry(C2, COLA), entry(C1.replace('e1', 'd1'), COLA)],
      }),
      MONDAY,
    );
    expect(read.combos.map((c) => c.id)).toEqual([OTHER, COMBO]);
    expect(read.combos[0]?.components).toHaveLength(1);
    expect(read.combos[1]?.components).toHaveLength(3);
  });

  describe('included toppings', () => {
    it('warns when fewer topping names are set than the included count', () => {
      const combo = onlyCombo(
        pizzaEvening({
          components: [pizzas({ included_topping_count: 4 }), listed(C1, 1), listed(C2, 2)],
        }),
      );
      expect(combo.warnings).toEqual([
        { code: 'toppings_fewer_than_included', component_index: 0 },
      ]);
    });

    it('does not warn when more names are set than the count', () => {
      const combo = onlyCombo(
        pizzaEvening({
          components: [pizzas({ included_topping_count: 1 }), listed(C1, 1), listed(C2, 2)],
        }),
      );
      expect(combo.warnings).toEqual([]);
    });

    it('warns when names are set but no topping is included', () => {
      const combo = onlyCombo(
        pizzaEvening({
          toppings: [...toppings(C0, 'pilze', 'schinken'), ...toppings(C1, 'parmesan')],
        }),
      );
      expect(combo.warnings).toEqual([{ code: 'toppings_without_included', component_index: 1 }]);
    });

    it('warns when a name is an extra of none of the selected dishes, for example after renaming it', () => {
      const renamed = EXTRAS.map((e) => (e.name === 'Pilze' ? { ...e, name: 'Champignons' } : e));
      const combo = onlyCombo(pizzaEvening({ extras: renamed }));
      expect(combo.warnings).toEqual([{ code: 'topping_not_offered', component_index: 0 }]);
      expect(combo.components[0]?.included_toppings).toEqual([
        { name: 'pilze', offered: false },
        { name: 'schinken', offered: true },
      ]);
      expect(combo.components[0]?.available_toppings.map((t) => t.key)).toEqual([
        'champignons',
        'oliven',
        'schinken',
      ]);
    });

    it('a name on one of the selected dishes is enough; an excluded dish does not count', () => {
      const olives = pizzaEvening({ toppings: toppings(C0, 'oliven', 'schinken') });
      expect(onlyCombo(olives).warnings).toEqual([]);
      const withoutSalami = onlyCombo({
        ...olives,
        entries: [...olives.entries, entry(C0, SALAMI, { role: 'exclude' })],
      });
      expect(withoutSalami.warnings).toEqual([{ code: 'topping_not_offered', component_index: 0 }]);
      expect(withoutSalami.components[0]?.available_toppings.map((t) => t.key)).toEqual([
        'pilze',
        'schinken',
      ]);
      expect(withoutSalami.components[0]?.matched_item_count).toBe(1);
    });

    it('counts an extra only on a variant the component selects', () => {
      // Schinken gibt es auf der Margherita in 28 cm, der Bestandteil waehlt nur 32 cm: Pilze nur in 32 cm.
      const only28 = EXTRAS.filter((e) => e.variant_id === V_M28);
      const combo = onlyCombo(pizzaEvening({ extras: only28 }));
      expect(combo.components[0]?.available_toppings).toEqual([]);
      expect(combo.warnings).toEqual([{ code: 'topping_not_offered', component_index: 0 }]);
    });
  });

  describe('references that no longer fit', () => {
    it('a removed dish of a list', () => {
      // Ein entferntes Gericht hat keine bestellbare Variante mehr.
      const combo = onlyCombo(
        pizzaEvening({
          entries: [entry(C1, PENNE, { item_archived: true }), entry(C2, COLA)],
          targets: TARGETS.filter((t) => t.item_id !== PENNE),
        }),
      );
      expect(combo.warnings).toEqual([{ code: 'item_archived', component_index: 1 }]);
      expect(combo.components[1]?.matched_item_count).toBe(0);
    });

    it('a removed category or size of a component', () => {
      const gone = onlyCombo(
        pizzaEvening({
          components: [
            pizzas({ category_archived: true, size_archived: true }),
            listed(C1, 1),
            listed(C2, 2),
          ],
        }),
      );
      expect(gone.warnings).toEqual(
        expect.arrayContaining([
          { code: 'category_archived', component_index: 0 },
          { code: 'size_archived', component_index: 0 },
        ]),
      );
    });

    it('a component that selects no dish of today’s menu says so and does not count for the price check', () => {
      // Die Salami gibt es nicht in 28 cm: Der Bestandteil trifft nichts.
      const combo = onlyCombo(
        pizzaEvening({
          entries: [
            entry(C1, SALAMI, {
              size_id: S28,
              size_name: '28 cm',
              size_archived: false,
              size_category_id: PIZZA,
            }),
            entry(C2, COLA),
          ],
        }),
      );
      expect(combo.warnings).toEqual([{ code: 'no_effective_item', component_index: 1 }]);
      expect(combo.components[1]?.matched_item_count).toBe(0);
      expect(combo.cheapest_list_price_sum_cents).toBeNull();
    });

    it('does not warn about toppings of a component that selects nothing', () => {
      const combo = onlyCombo(
        pizzaEvening({
          components: [pizzas({ size_archived: true }), listed(C1, 1), listed(C2, 2)],
          targets: TARGETS.filter((t) => t.size_id !== S32),
        }),
      );
      expect(combo.warnings).toEqual([{ code: 'size_archived', component_index: 0 }]);
    });
  });

  describe('not cheaper than the menu', () => {
    it('warns when the combo price is not below the cheapest choice on the menu', () => {
      const equal = onlyCombo(pizzaEvening({ combos: [comboRow({ price_cents: 3690 })] }));
      expect(equal.warnings).toEqual([{ code: 'not_cheaper', component_index: null }]);
      expect(equal.cheapest_list_price_sum_cents).toBe(3690);
      const below = onlyCombo(pizzaEvening({ combos: [comboRow({ price_cents: 3689 })] }));
      expect(below.warnings).toEqual([]);
    });

    it('takes the cheapest size when the component allows every size', () => {
      // Pizza in jeder Groesse: die Margherita in 28 cm zu 9,50 € ist die guenstigste.
      const combo = onlyCombo(
        pizzaEvening({
          components: [
            pizzas({ size_id: null, size_name: null, size_archived: null }),
            listed(C1, 1),
            listed(C2, 2),
          ],
        }),
      );
      expect(combo.cheapest_list_price_sum_cents).toBe(2 * 950 + 890 + 300);
    });

    it('says the same as the bill would for the cheapest choice', () => {
      for (const price of [1, 2800, 3689, 3690, 5000]) {
        const combo = onlyCombo(pizzaEvening({ combos: [comboRow({ price_cents: price })] }));
        const bill = allocateComboPrice(
          price,
          [1250, 1250, 890, 300].map((cents, i) => ({ key: String(i), list_price_cents: cents })),
          allocateByListPrice,
        );
        if (!bill.ok) throw new Error('test: allocation failed');
        expect(combo.warnings.some((w) => w.code === 'not_cheaper')).toBe(
          bill.effect === 'not_cheaper',
        );
      }
    });
  });

  describe('today', () => {
    it('applies on its weekday, not on another', () => {
      expect(onlyCombo(pizzaEvening(), MONDAY).applies_today).toBe(true);
      expect(onlyCombo(pizzaEvening(), TUESDAY).applies_today).toBe(false);
    });

    it('applies on an entered holiday and warns when a holidays-only combo has none ahead', () => {
      const holidaysOnly = pizzaEvening({ combos: [comboRow({ weekdays: [], holidays: true })] });
      const holiday = { id: OTHER, holiday_date: '2026-11-17', label: null };
      const onHoliday = ownerCombosOf(holidaysOnly, { ...TUESDAY, upcoming_holidays: [holiday] });
      expect(onHoliday.combos[0]?.applies_today).toBe(true);
      expect(onHoliday.combos[0]?.warnings).toEqual([]);
      const none = onlyCombo(holidaysOnly, TUESDAY);
      expect(none.applies_today).toBe(false);
      expect(none.warnings).toEqual([{ code: 'no_upcoming_holiday', component_index: null }]);
    });

    it('a switched-off combo is listed as off, with its warnings', () => {
      const combo = onlyCombo(
        pizzaEvening({
          combos: [comboRow({ active: false })],
          components: [pizzas({ included_topping_count: 3 }), listed(C1, 1), listed(C2, 2)],
        }),
      );
      expect(combo.active).toBe(false);
      expect(combo.warnings).toEqual([
        { code: 'toppings_fewer_than_included', component_index: 0 },
      ]);
    });
  });

  describe('combos the bill cannot use', () => {
    it('a combo without a component is listed, flagged, and does not apply', () => {
      const combo = onlyCombo(pizzaEvening({ components: [], entries: [], toppings: [] }));
      expect(combo.components).toEqual([]);
      expect(combo.warnings).toEqual([{ code: 'invalid_offer', component_index: null }]);
      expect(combo.applies_today).toBe(false);
    });

    it('a combo that cannot be read at all is named only by id and reported with field paths', () => {
      const seen: [string, readonly { path: string; code: string }[]][] = [];
      const read = ownerCombosOf(
        pizzaEvening({ combos: [comboRow({ price_cents: 'kaputt' }), comboRow({ id: OTHER })] }),
        MONDAY,
        { onInvalid: (offerId, issues) => seen.push([offerId, issues]) },
      );
      expect(read.unreadable).toEqual([COMBO]);
      expect(read.combos.map((c) => c.id)).toEqual([OTHER]);
      // Die zweite Kombi hat hier keinen Bestandteil und wird darum ebenfalls gemeldet.
      const forCombo = seen.filter(([offerId]) => offerId === COMBO);
      expect(forCombo).toHaveLength(1);
      expect(forCombo[0]?.[1].map((i) => i.path)).toContain('price_cents');
      expect(JSON.stringify(seen)).not.toContain('kaputt');
    });
  });
});
