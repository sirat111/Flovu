import type { OrderDetail, TenantProfile } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { diffPositions, type PreviousRevision } from '../src/receipt-diff.js';
import { renderReceipt, type ReceiptCopy } from '../src/receipt-layout.js';
import { encodeStarPrnt } from '../src/starprnt.js';
import {
  deliveryNow,
  orderWith,
  pizzaSalami,
  positionWith,
  restaurant,
  restaurantWith,
  takeawayWithoutTime,
  tiramisu,
} from './receipt-fixtures.js';
import { decodeCp1252, parseStarPrnt, printedLines } from './starprnt-stream.js';
import { receiptToText } from './receipt-text.js';

// Geänderter Bon (FA-06 4e, Bon-Muster Nr. 7, E4): die ganze neue Fassung, im Kopf deutlich „GEAENDERT“ mit Fassung
// und Uhrzeit der Änderung; was gegenüber der früheren Fassung neu ist, trägt „NEU“, was wegfiel, steht unter
// „ENTFAELLT“. Verglichen wird der Inhalt einer Zeile, nicht ihre Positionsnummer; eine Kombi als Ganzes. Reine
// Funktion, erfundene Werte.

const OFFER_ID = '00000000-0000-4000-8000-0000000000c1';
const CHANGED_AT = '2026-11-11T19:58:00.000Z';

const BAR = `WBI${' '.repeat(17)}G E Ä N D E R T`;
const REVISION_LINE = `...${' '.repeat(12)}Fassung 2 · geändert 20:58`;
const NEW_MARK = 'HB.      NEU';

const tiramisu41 = positionWith({ ...tiramisu, item_number: '41' });
const cola50 = positionWith({
  position_no: 2,
  quantity: 1,
  item_number: '50',
  item_name: 'Cola',
  variant_name: '0,33 l',
  unit_price_cents: 250,
});

// Fassung 1: Pizza Salami und Tiramisu, 30,00 €.
const before: OrderDetail = orderWith(deliveryNow, { positions: [pizzaSalami, tiramisu41] });
const previous: PreviousRevision = revisionOf(before);

// Fassung 2: Tiramisu raus, Cola rein, 28,00 €.
const after: OrderDetail = orderWith(deliveryNow, {
  current_revision: 2,
  positions: [pizzaSalami, cola50],
  subtotal_cents: 2300 + 250,
  total_cents: 2300 + 250 + 250,
});

function revisionOf(order: OrderDetail): PreviousRevision {
  return {
    positions: order.positions,
    combo_groups: order.combo_groups,
    total_cents: order.total_cents,
  };
}

function changedText(
  order: OrderDetail,
  copy: ReceiptCopy,
  prior: PreviousRevision | null,
  profile: TenantProfile = restaurant,
): string[] {
  return receiptToText(
    renderReceipt({
      order,
      restaurant: profile,
      copy,
      bon_type: 'changed',
      changed: { changed_at: CHANGED_AT, previous: prior },
    }),
  );
}

function initialText(order: OrderDetail, copy: ReceiptCopy): string[] {
  return receiptToText(renderReceipt({ order, restaurant, copy, bon_type: 'initial' }));
}

function blockStartingWith(rendered: readonly string[], expected: readonly string[]): string[] {
  const first = expected[0];
  const start = first === undefined ? -1 : rendered.indexOf(first);
  return start < 0 ? [] : rendered.slice(start, start + expected.length);
}

function marks(rendered: readonly string[]): string[] {
  return rendered.filter(
    (line) => line === NEW_MARK || line.includes('ENTFÄLLT') || line.includes('vorher'),
  );
}

describe('renderReceipt: changed receipt', () => {
  it('prints the bar with revision and time of change, marks new lines, lists dropped ones and the old total', () => {
    const rendered = changedText(after, 'station', previous);

    expect(rendered.slice(0, 7)).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 2',
      'WB.               L I E F E R U N G',
      '...            Exemplar Station · 1 von 2',
      BAR,
      REVISION_LINE,
      'WB. F ü r                         2 0 : 2 7   U h r',
    ]);
    const expected = [
      '    ------------------------------------------------',
      'HB. 2x Pizza Salami, groß                    23,00 €',
      '...      Teig: dünn',
      '...      + Extra Käse',
      '...      - ohne Zwiebeln',
      '...      Notiz: gut durchbacken',
      `HB. 1x 50 Cola, 0,33 l${' '.repeat(24)}2,50 €`,
      NEW_MARK,
      'HB. ENTFÄLLT: 1x 41 Tiramisu',
      '    ------------------------------------------------',
      '... Liefergebühr Zone Nord                    2,50 €',
      'WB. G E S A M T                       2 8 , 0 0   €',
      `... vorher${' '.repeat(35)}30,00 €`,
      '    ------------------------------------------------',
    ];
    expect(blockStartingWith(rendered, expected)).toEqual(expected);
  });

  it('prints the copy line on both copies of a delivery, as on the initial receipt', () => {
    expect(changedText(after, 'fahrer_kunde', previous).slice(3, 5)).toEqual([
      '...         Exemplar Fahrer/Kunde · 2 von 2',
      BAR,
    ]);
    expect(changedText(after, 'station', previous).slice(3, 5)).toEqual([
      '...            Exemplar Station · 1 von 2',
      BAR,
    ]);
  });

  it('prints no copy line for a single copy', () => {
    const order = orderWith(takeawayWithoutTime, { current_revision: 2 });
    const rendered = changedText(order, 'single', revisionOf(takeawayWithoutTime));

    expect(rendered.some((line) => line.includes('Exemplar'))).toBe(false);
    expect(rendered.slice(3, 5)).toEqual([BAR, REVISION_LINE]);
  });

  it('without an earlier revision prints only the bar and revision line on top of the initial receipt', () => {
    const rendered = changedText(after, 'station', null);

    expect(rendered.filter((line) => line === BAR)).toHaveLength(1);
    expect(rendered.filter((line) => line === REVISION_LINE)).toHaveLength(1);
    expect(rendered.filter((line) => line !== BAR && line !== REVISION_LINE)).toEqual(
      initialText(after, 'station'),
    );
  });

  it('marks nothing when the positions are the same, even if their numbers moved', () => {
    const reordered = orderWith(before, {
      current_revision: 2,
      positions: [
        { ...tiramisu41, position_no: 1 },
        { ...pizzaSalami, position_no: 2 },
      ],
    });

    const rendered = changedText(reordered, 'station', previous);

    expect(rendered).toContain(BAR);
    expect(marks(rendered)).toEqual([]);
    expect(rendered.filter((line) => line !== BAR && line !== REVISION_LINE)).toEqual(
      initialText(reordered, 'station'),
    );
  });

  it('marks nothing when only the order type changed', () => {
    const pickup = orderWith(takeawayWithoutTime, { order_type: 'pickup', current_revision: 2 });

    const rendered = changedText(pickup, 'single', revisionOf(takeawayWithoutTime));

    expect(rendered).toContain(BAR);
    expect(marks(rendered)).toEqual([]);
    expect(rendered).toContain('WB.                 A B H O L U N G');
  });

  it('prints a changed quantity as the old line dropped and the new line marked new', () => {
    const more = orderWith(before, {
      current_revision: 2,
      positions: [pizzaSalami, positionWith({ ...tiramisu41, quantity: 2, line_total_cents: 900 })],
      subtotal_cents: 2300 + 900,
      total_cents: 2300 + 900 + 250,
    });
    const expected = [
      `HB. 2x 41 Tiramisu${' '.repeat(28)}9,00 €`,
      NEW_MARK,
      'HB. ENTFÄLLT: 1x 41 Tiramisu',
      '    ------------------------------------------------',
    ];

    const rendered = changedText(more, 'station', previous);

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered).toContain(`... vorher${' '.repeat(35)}30,00 €`);
  });

  it('treats a changed extra, choice, removal or note as a dropped and a new line', () => {
    const variants: Partial<OrderDetail['positions'][number]>[] = [
      {
        options: [
          { name: 'Extra Käse', surcharge_cents: 100 },
          { name: 'Peperoni', surcharge_cents: 0 },
        ],
      },
      { choices: [{ group: 'Teig', name: 'dick', surcharge_cents: 0 }] },
      { removals: [] },
      { note: 'extra knusprig' },
    ];
    for (const change of variants) {
      const pizza = positionWith({ ...pizzaSalami, ...change });
      const order = orderWith(before, {
        current_revision: 2,
        positions: [pizza, tiramisu41],
        subtotal_cents: pizza.line_total_cents + 450,
        total_cents: pizza.line_total_cents + 450 + 250,
      });

      const rendered = changedText(order, 'station', previous);

      expect(rendered.filter((line) => line === NEW_MARK)).toHaveLength(1);
      expect(rendered).toContain('HB. ENTFÄLLT: 2x Pizza Salami, groß');
    }
  });

  it('leaves out the old total when the total stayed the same', () => {
    const swapped = orderWith(before, {
      current_revision: 2,
      positions: [pizzaSalami, positionWith({ ...tiramisu41, item_name: 'Panna cotta' })],
    });

    const rendered = changedText(swapped, 'station', previous);

    expect(rendered.some((line) => line.includes('vorher'))).toBe(false);
    expect(rendered).toContain('HB. ENTFÄLLT: 1x 41 Tiramisu');
  });

  it('shows the time of change in the time zone of the restaurant', () => {
    const london = restaurantWith({ timezone: 'Europe/London' });

    expect(changedText(after, 'station', previous, london)[5]).toBe(
      `...${' '.repeat(12)}Fassung 2 · geändert 19:58`,
    );
  });

  it('never prints "NACHDRUCK" on a changed receipt', () => {
    const rendered = changedText(after, 'station', previous);

    expect(rendered).toContain(BAR);
    expect(rendered.some((line) => line.includes('NACHDRUCK'))).toBe(false);
  });

  it('keeps every line within its width, also a long dropped line', () => {
    const long = positionWith({
      ...tiramisu41,
      item_name: 'Tiramisu nach Art des Hauses mit extra viel Mascarpone (erfunden)',
    });
    const prior = { ...previous, positions: [pizzaSalami, long] };
    const lines = renderReceipt({
      order: after,
      restaurant,
      copy: 'station',
      bon_type: 'changed',
      changed: { changed_at: CHANGED_AT, previous: prior },
    });
    const rendered = receiptToText(lines);

    expect(
      blockStartingWith(rendered, ['HB. ENTFÄLLT: 1x 41 Tiramisu nach Art des Hauses mit']),
    ).toEqual(['HB. ENTFÄLLT: 1x 41 Tiramisu nach Art des Hauses mit']);
    for (const line of lines) {
      if (line.kind === 'text') {
        expect(line.text.length, line.text).toBeLessThanOrEqual(
          line.size === 'wide_tall' ? 24 : 48,
        );
      }
    }
  });
});

describe('renderReceipt: changed receipt with a combo', () => {
  const pizza = positionWith({
    position_no: 1,
    quantity: 1,
    item_number: '10',
    item_name: 'Pizza Sonnenschein',
    variant_name: '32 cm',
    unit_price_cents: 1000,
    options: [{ name: 'Extra Käse', surcharge_cents: 150 }],
  });
  const cola = positionWith({
    position_no: 2,
    quantity: 1,
    item_name: 'Cola',
    variant_name: '0,5 l',
    unit_price_cents: 240,
  });

  function group(pizzaOnTop: number) {
    return {
      group_no: 1,
      offer_id: OFFER_ID,
      name: 'Pizza-Party (erfunden)',
      combo_price_cents: 1240,
      list_price_sum_cents: 1550,
      positions: [
        { position_no: 1, share_cents: 1000, list_price_cents: 1250, on_top_cents: pizzaOnTop },
        { position_no: 2, share_cents: 240, list_price_cents: 300, on_top_cents: 0 },
      ],
    };
  }

  const withCombo = orderWith(deliveryNow, {
    order_type: 'pickup',
    customer: null,
    delivery: null,
    positions: [pizza, cola],
    combo_groups: [group(150)],
    subtotal_cents: 1390,
    total_cents: 1390,
  });

  it('marks nothing when the combo is the same', () => {
    const order = orderWith(withCombo, { current_revision: 2 });

    const rendered = changedText(order, 'single', revisionOf(withCombo));

    expect(rendered).toContain(BAR);
    expect(marks(rendered)).toEqual([]);
  });

  it('drops and marks the whole combo when one of its parts changed, the mark below its last part', () => {
    const plain = positionWith({ ...pizza, options: [], line_total_cents: 1000 });
    const order = orderWith(withCombo, {
      current_revision: 2,
      positions: [plain, cola],
      combo_groups: [group(0)],
      subtotal_cents: 1240,
      total_cents: 1240,
    });
    const expected = [
      'HB. Kombi Pizza-Party (erfunden)             12,40 €',
      'HB.   1x 10 Pizza Sonnenschein, 32 cm',
      'HB.   1x Cola, 0,5 l',
      NEW_MARK,
      'HB. ENTFÄLLT: Kombi Pizza-Party (erfunden)',
      '    ------------------------------------------------',
    ];

    const rendered = changedText(order, 'single', revisionOf(withCombo));

    expect(blockStartingWith(rendered, expected)).toEqual(expected);
    expect(rendered.filter((line) => line === NEW_MARK)).toHaveLength(1);
  });

  it('does not match a combo with the same dishes ordered on their own', () => {
    const single = orderWith(withCombo, {
      combo_groups: [],
      subtotal_cents: 1150 + 240,
      total_cents: 1150 + 240,
    });
    const order = orderWith(withCombo, { current_revision: 2 });

    const rendered = changedText(order, 'single', revisionOf(single));

    expect(rendered.filter((line) => line === NEW_MARK)).toHaveLength(1);
    expect(rendered).toContain('HB. ENTFÄLLT: 1x 10 Pizza Sonnenschein, 32 cm');
    expect(rendered).toContain('HB. ENTFÄLLT: 1x Cola, 0,5 l');
  });
});

describe('diffPositions', () => {
  it('names the new positions of the current revision and the dropped ones of the earlier, in their order', () => {
    const diff = diffPositions(previous, { positions: after.positions, combo_groups: [] });

    expect(diff.added).toEqual({ positions: [2], combo_groups: [] });
    expect(diff.removed).toEqual([{ kind: 'position', position: tiramisu41 }]);
  });

  it('pairs equal lines one by one: two equal lines before and one after drop one', () => {
    const twice = [pizzaSalami, { ...pizzaSalami, position_no: 2 }];

    const diff = diffPositions(
      { positions: twice, combo_groups: [] },
      { positions: [pizzaSalami], combo_groups: [] },
    );

    expect(diff.added).toEqual({ positions: [], combo_groups: [] });
    expect(diff.removed).toEqual([
      { kind: 'position', position: { ...pizzaSalami, position_no: 2 } },
    ]);
  });

  it('ignores prices: the same dish at another price is not new', () => {
    const cheaper = positionWith({ ...tiramisu41, unit_price_cents: 400 });

    const diff = diffPositions(previous, { positions: [pizzaSalami, cheaper], combo_groups: [] });

    expect(diff).toEqual({ added: { positions: [], combo_groups: [] }, removed: [] });
  });
});

describe('encodeStarPrnt: changed receipt', () => {
  it('prints the bar white on black and the umlauts in code page 1252', () => {
    const bytes = encodeStarPrnt(
      renderReceipt({
        order: after,
        restaurant,
        copy: 'station',
        bon_type: 'changed',
        changed: { changed_at: CHANGED_AT, previous },
      }),
    );
    const lines = printedLines(parseStarPrnt(bytes));

    expect(lines).toContainEqual({
      text: '        GEÄNDERT        ',
      size: 'wide_tall',
      bold: true,
      invert: true,
    });
    // „GEÄNDERT“ mit Ä als 0xC4 der Codepage 1252, nicht als zwei UTF-8-Bytes.
    expect(
      Buffer.from(bytes).includes(Buffer.from([0x47, 0x45, 0xc4, 0x4e, 0x44, 0x45, 0x52, 0x54])),
    ).toBe(true);
    expect(lines.map((line) => line.text)).toContain('ENTFÄLLT: 1x 41 Tiramisu');
    expect(decodeCp1252(bytes)).not.toContain('NACHDRUCK');
  });
});
