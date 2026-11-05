import {
  exceedsOrderLimits,
  freezeOrderLines,
  includedTax,
  type OrderLineInput,
  type OrderLineRemoval,
} from '@fluvo/core';
import { MAX_UNIT_PRICE_CENTS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Rechnung „Ohne“ (ADR 0049, Q62 Variante A), rein und in Cent: Reines Weglassen macht nicht billiger,
// eine weggelassene Zutat gleicht Extras höchstens bis zu deren Wert aus. Effektiver Stückpreis =
// Variantenpreis + Σ Aufpreise − min(Σ Ausgleich, Σ Aufpreise). Erfundene Testdaten.

const onions = { name: 'Zwiebeln (erfunden)', surcharge_cents: 50, sort_order: 1 } as const;
const cheese = { name: 'Extra Käse (erfunden)', surcharge_cents: 100, sort_order: 0 } as const;
const mushrooms: OrderLineRemoval = {
  name: 'Champignons (erfunden)',
  credit_cents: 50,
  sort_order: 1,
};
const sauce: OrderLineRemoval = { name: 'Soße (erfunden)', credit_cents: 0, sort_order: 0 };

function line(overrides: Partial<OrderLineInput> = {}): OrderLineInput {
  return {
    item_name: 'Pizza Funghi (erfunden)',
    item_number: '23',
    variant_name: 'klein',
    quantity: 1,
    unit_price_cents: 850,
    tax_rate: 'reduced',
    ...overrides,
  };
}

function frozenLine(input: OrderLineInput) {
  const [first] = freezeOrderLines([input]).lines;
  if (first === undefined) throw new Error('test setup: keine Zeile');
  return first;
}

describe('freezeOrderLines with removals', () => {
  it('does not get cheaper from removing alone', () => {
    const frozen = frozenLine(line({ removals: [mushrooms] }));
    expect(frozen.credit_cents).toBe(0);
    expect(frozen.piece_total_cents).toBe(850);
    expect(frozen.line_total_cents).toBe(850);
    // Eingefroren bleibt trotzdem, was weggelassen wurde und was es wert gewesen wäre.
    expect(frozen.removals_snapshot).toEqual([{ name: mushrooms.name, credit_cents: 50 }]);
  });

  it('offsets an extra of the same value exactly', () => {
    const frozen = frozenLine(line({ options: [onions], removals: [mushrooms] }));
    expect(frozen.credit_cents).toBe(50);
    expect(frozen.piece_total_cents).toBe(850);
    expect(frozen.line_total_cents).toBe(850);
  });

  it('caps the credit at the value of the extras', () => {
    const frozen = frozenLine(
      line({ options: [onions], removals: [{ ...mushrooms, credit_cents: 500 }] }),
    );
    expect(frozen.credit_cents).toBe(50);
    expect(frozen.piece_total_cents).toBe(850);
  });

  it('leaves the rest of a dearer extra to pay', () => {
    const frozen = frozenLine(line({ options: [cheese], removals: [mushrooms] }));
    expect(frozen.credit_cents).toBe(50);
    expect(frozen.piece_total_cents).toBe(900);
  });

  it('adds up the credit of several removals, then caps it', () => {
    const removals = [mushrooms, { ...sauce, credit_cents: 30 }];
    expect(frozenLine(line({ options: [cheese], removals })).credit_cents).toBe(80);
    expect(frozenLine(line({ options: [onions], removals })).credit_cents).toBe(50);
  });

  it('gives no credit for a removal the owner set to 0', () => {
    const frozen = frozenLine(line({ options: [onions], removals: [sauce] }));
    expect(frozen.credit_cents).toBe(0);
    expect(frozen.piece_total_cents).toBe(900);
  });

  it('depends on the size only through the capping against its surcharges', () => {
    // Derselbe flache Ausgleich: bei „klein“ geht der Aufpreis auf, bei „groß“ bleibt ein Rest.
    const small = frozenLine(
      line({ unit_price_cents: 850, options: [onions], removals: [mushrooms] }),
    );
    const large = frozenLine(
      line({
        variant_name: 'groß',
        unit_price_cents: 1150,
        options: [{ ...onions, surcharge_cents: 80 }],
        removals: [mushrooms],
      }),
    );
    expect(small.piece_total_cents).toBe(850);
    expect(large.credit_cents).toBe(50);
    expect(large.piece_total_cents).toBe(1180);
  });

  it('never goes below the price of the variant', () => {
    const frozen = frozenLine(
      line({
        unit_price_cents: 850,
        options: [onions, cheese],
        removals: [{ ...mushrooms, credit_cents: 100_000 }],
      }),
    );
    expect(frozen.piece_total_cents).toBe(850);
  });

  it('applies the credit per piece and takes the tax on the line that is paid', () => {
    const frozen = frozenLine(line({ quantity: 3, options: [cheese], removals: [mushrooms] }));
    expect(frozen.credit_cents).toBe(50);
    expect(frozen.line_total_cents).toBe((850 + 100 - 50) * 3);
    expect(frozen.tax_cents).toBe(includedTax(frozen.line_total_cents, 'reduced'));
  });

  it('keeps the line recomputable from what is frozen', () => {
    const frozen = frozenLine(line({ quantity: 2, options: [onions], removals: [mushrooms] }));
    const surcharges = frozen.options_snapshot.reduce((sum, o) => sum + o.surcharge_cents, 0);
    expect((frozen.unit_price_cents + surcharges - frozen.credit_cents) * frozen.quantity).toBe(
      frozen.line_total_cents,
    );
  });

  it('freezes removals in a fixed order, whatever order they came in', () => {
    const frozen = frozenLine(line({ removals: [mushrooms, sauce] }));
    expect(frozen.removals_snapshot).toEqual([
      { name: sauce.name, credit_cents: 0 },
      { name: mushrooms.name, credit_cents: 50 },
    ]);
  });

  it('freezes an empty list and no credit when nothing was removed', () => {
    const frozen = frozenLine(line({ options: [onions] }));
    expect(frozen.removals_snapshot).toEqual([]);
    expect(frozen.credit_cents).toBe(0);
    expect(frozen.piece_total_cents).toBe(900);
  });

  it('counts the credit in the goods value', () => {
    const frozen = freezeOrderLines([line({ options: [onions], removals: [mushrooms] })]);
    expect(frozen.subtotal_cents).toBe(850);
    expect(frozen.total_cents).toBe(850);
  });
});

describe('exceedsOrderLimits with removals', () => {
  it('checks the unit price after the credit', () => {
    const justOver = line({
      unit_price_cents: MAX_UNIT_PRICE_CENTS,
      options: [onions],
    });
    expect(exceedsOrderLimits({ lines: [justOver], total_cents: 0 })).toBe(true);
    expect(
      exceedsOrderLimits({ lines: [{ ...justOver, removals: [mushrooms] }], total_cents: 0 }),
    ).toBe(false);
  });
});
