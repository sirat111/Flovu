import type { OrderDetail } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptCopy } from '../src/receipt-layout.js';
import { deliveryNow, orderWith, positionWith, restaurant, tiramisu } from './receipt-fixtures.js';
import { receiptToText } from './receipt-text.js';

// Kombi auf dem Bon (ADR 0065, Nachtrag 2026-11-19): Eine Zeile nennt die Kombi mit eingefrorenem Namen und Kombipreis,
// darunter eingerueckt ihre Bestandteile; ein Bestandteil traegt rechts nur den Betrag `on_top_cents` vom Server (was
// zum Anteil obendrauf kommt: Extras, Mehr-Belaege, Wahl, abzueglich Ausgleich), nichts bei 0. Inklusive Belaege stehen
// mit „(inkl.)“ statt eines Betrags. Die Summe bleibt die gespeicherte; der Bon rechnet nichts, die rechtsbuendigen
// Betraege des Positionsblocks ergeben zusammen den Warenwert. Reine Funktion, erfundene Werte.

const OFFER_ID = '00000000-0000-4000-8000-0000000000c1';

// Pizza 12,50 (Anteil 10,00, zwei inklusive Belaege, Extra Kaese 1,50 obendrauf), Cola 3,00 (Anteil 2,40); Kombipreis
// 12,40 bei Kartenpreisen 15,50.
const pizza = positionWith({
  position_no: 1,
  quantity: 1,
  item_number: '10',
  item_name: 'Pizza Sonnenschein',
  variant_name: '32 cm',
  unit_price_cents: 1000,
  options: [
    { name: 'Schinken', surcharge_cents: 0, included: true },
    { name: 'Pilze', surcharge_cents: 0, included: true },
    { name: 'Extra Käse', surcharge_cents: 150 },
  ],
});
const cola = positionWith({
  position_no: 2,
  quantity: 1,
  item_name: 'Cola',
  variant_name: '0,5 l',
  unit_price_cents: 240,
});

function comboGroup(
  name: string,
  [pizzaNo, colaNo]: readonly [number, number] = [1, 2],
  pizzaOnTop = 150,
) {
  return {
    group_no: 1,
    offer_id: OFFER_ID,
    name,
    combo_price_cents: 1240,
    list_price_sum_cents: 1550,
    positions: [
      { position_no: pizzaNo, share_cents: 1000, list_price_cents: 1250, on_top_cents: pizzaOnTop },
      { position_no: colaNo, share_cents: 240, list_price_cents: 300, on_top_cents: 0 },
    ],
  };
}

// Abholung, Tiramisu zuerst, dann die Kombi: Die Gruppe steht dort, wo ihre erste Position steht.
function pickupWithCombo(name = 'Pizza-Party (erfunden)'): OrderDetail {
  return orderWith(deliveryNow, {
    order_type: 'pickup',
    customer: null,
    delivery: null,
    positions: [
      { ...tiramisu, position_no: 1 },
      { ...pizza, position_no: 2 },
      { ...cola, position_no: 3 },
    ],
    combo_groups: [comboGroup(name, [2, 3])],
    subtotal_cents: 450 + 1150 + 240,
    total_cents: 450 + 1150 + 240,
  });
}

function text(order: OrderDetail, copy: ReceiptCopy = 'single'): string[] {
  return receiptToText(renderReceipt({ order, restaurant, bon_type: 'initial', copy }));
}

// Summe der rechtsbuendigen Betraege zwischen der ersten und der zweiten Trennlinie (Positionsblock), in Cent.
function positionAmounts(order: OrderDetail): number {
  const lines = renderReceipt({
    order,
    restaurant,
    bon_type: 'initial',
    copy: order.order_type === 'delivery' ? 'station' : 'single',
  });
  const rules = lines.flatMap((line, index) => (line.kind === 'rule' ? [index] : []));
  return lines
    .slice((rules[0] ?? 0) + 1, rules[1])
    .flatMap((line) => {
      if (line.kind !== 'text') return [];
      const amount = /\+?(\d{1,3}(?:\.\d{3})*),(\d{2}) €$/.exec(line.text);
      return amount === null
        ? []
        : [Number(`${(amount[1] ?? '').replace(/\./g, '')}${amount[2] ?? ''}`)];
    })
    .reduce((sum, cents) => sum + cents, 0);
}

function blockStartingWith(rendered: readonly string[], expected: readonly string[]): string[] {
  const first = expected[0];
  const start = first === undefined ? -1 : rendered.indexOf(first);
  return start < 0 ? [] : rendered.slice(start, start + expected.length);
}

const COMBO_BLOCK = [
  'HB. Kombi Pizza-Party (erfunden)             12,40 €',
  'HB.   1x 10 Pizza Sonnenschein, 32 cm        +1,50 €',
  '...        + Schinken (inkl.)',
  '...        + Pilze (inkl.)',
  '...        + Extra Käse',
  'HB.   1x Cola, 0,5 l',
] as const;

describe('renderReceipt: combo group', () => {
  it('prints the combo with name and price, its parts indented below with only what comes on top', () => {
    const rendered = text(pickupWithCombo());
    const expected = [
      '    ------------------------------------------------',
      'HB. 1x Tiramisu                               4,50 €',
      ...COMBO_BLOCK,
      '    ------------------------------------------------',
      'WB. G E S A M T                       1 8 , 4 0   €',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
  });

  it('keeps the stored total: the visible amounts add up to it, nothing is computed again', () => {
    const order = orderWith(pickupWithCombo(), {
      total_cents: 1500,
      manual_total: { computed_total_cents: 1840 },
    });

    const rendered = text(order);

    expect(rendered).toContain('WB. G E S A M T                       1 5 , 0 0   €');
    expect(rendered).toContain('... Nachlass (von Hand)                      -3,40 €');
  });

  it('prints every part of the group under the combo line, even when another position stands between them', () => {
    const order = orderWith(pickupWithCombo(), {
      positions: [
        { ...pizza, position_no: 1 },
        { ...tiramisu, position_no: 2 },
        { ...cola, position_no: 3 },
      ],
      combo_groups: [comboGroup('Pizza-Party (erfunden)', [1, 3])],
    });
    const expected = [...COMBO_BLOCK, 'HB. 1x Tiramisu                               4,50 €'];

    expect(blockStartingWith(text(order), expected)).toEqual(expected);
  });

  it('prints a part without anything on top without an amount and leaves positions outside the combo as before', () => {
    const rendered = text(pickupWithCombo());

    expect(rendered).toContain('HB.   1x Cola, 0,5 l');
    expect(rendered.filter((line) => line.includes('Kombi'))).toHaveLength(1);
    expect(rendered.some((line) => line.includes('0,00 €'))).toBe(false);
  });

  it('wraps a long combo name like an offer name, the price on the first line', () => {
    const rendered = text(
      pickupWithCombo('Familienabend mit zwei großen Pizzen, Salat und einer Flasche Cola'),
    );
    const expected = [
      'HB. Kombi Familienabend mit zwei großen      12,40 €',
      'HB.       Pizzen, Salat und einer Flasche Cola',
      'HB.   1x 10 Pizza Sonnenschein, 32 cm        +1,50 €',
    ];

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
  });

  it('prints the placeholder for a combo name of emojis only', () => {
    expect(text(pickupWithCombo('🍕🍕'))).toContain(
      'HB. Kombi (nicht druckbar)                   12,40 €',
    );
  });

  it('marks an included topping in a long name within the line width', () => {
    const long = positionWith({
      ...pizza,
      options: [
        {
          name: 'Büffelmozzarella aus der Region und frisches Basilikum',
          surcharge_cents: 0,
          included: true,
        },
      ],
      line_total_cents: 1000,
    });
    const order = orderWith(pickupWithCombo(), {
      positions: [
        { ...tiramisu, position_no: 1 },
        { ...long, position_no: 2 },
        { ...cola, position_no: 3 },
      ],
      combo_groups: [comboGroup('Pizza-Party (erfunden)', [2, 3], 0)],
      subtotal_cents: 450 + 1000 + 240,
      total_cents: 450 + 1000 + 240,
    });
    const expected = [
      '...        + Büffelmozzarella aus der Region und',
      '...          frisches Basilikum (inkl.)',
    ];

    expect(blockStartingWith(text(order), expected)).toEqual(expected);
  });

  it('prints the combo on both copies of a delivery', () => {
    const order = orderWith(deliveryNow, {
      positions: [
        { ...pizza, position_no: 1 },
        { ...cola, position_no: 2 },
      ],
      combo_groups: [comboGroup('Pizza-Party (erfunden)')],
      subtotal_cents: 1390,
      total_cents: 1640,
    });

    for (const copy of ['station', 'fahrer_kunde'] as const) {
      expect(blockStartingWith(text(order, copy), COMBO_BLOCK)).toEqual([...COMBO_BLOCK]);
    }
  });

  it('adds up the right-aligned amounts of the position block to the goods value', () => {
    const delivery = orderWith(deliveryNow, {
      positions: [
        { ...pizza, position_no: 1 },
        { ...cola, position_no: 2 },
        { ...tiramisu, position_no: 3 },
      ],
      combo_groups: [comboGroup('Pizza-Party (erfunden)')],
      subtotal_cents: 1840,
      total_cents: 2090,
    });

    for (const order of [pickupWithCombo(), delivery]) {
      expect(positionAmounts(order)).toBe(order.subtotal_cents);
    }
  });

  it('keeps the size of a part together: if it does not fit, it moves whole to the next line', () => {
    const named = positionWith({
      ...pizza,
      item_number: null,
      item_name: 'Pizza Sonnenschein (erfunden)',
    });
    const order = orderWith(pickupWithCombo(), {
      positions: [
        { ...tiramisu, position_no: 1 },
        { ...named, position_no: 2 },
        { ...cola, position_no: 3 },
      ],
    });
    const expected = ['HB.   1x Pizza Sonnenschein (erfunden),      +1,50 €', 'HB.      32 cm'];

    expect(blockStartingWith(text(order), expected)).toEqual(expected);
  });

  it('keeps the size together on a position outside a combo too', () => {
    const named = positionWith({
      position_no: 1,
      quantity: 1,
      item_name: 'Pizza Sonnenschein XL (erfunden)',
      variant_name: '32 cm',
      unit_price_cents: 1250,
    });
    const order = orderWith(pickupWithCombo(), {
      positions: [named],
      combo_groups: [],
      subtotal_cents: 1250,
      total_cents: 1250,
    });
    const expected = ['HB. 1x Pizza Sonnenschein XL (erfunden),     12,50 €', 'HB.    32 cm'];

    expect(blockStartingWith(text(order), expected)).toEqual(expected);
  });

  it('keeps every line within its width', () => {
    const order = pickupWithCombo(
      'Familienabend mit zwei großen Pizzen, Salat und einer Flasche Cola',
    );
    for (const line of renderReceipt({ order, restaurant, bon_type: 'initial', copy: 'single' })) {
      if (line.kind === 'text') {
        expect(line.text.length, line.text).toBeLessThanOrEqual(
          line.size === 'wide_tall' ? 24 : 48,
        );
      }
    }
  });
});
