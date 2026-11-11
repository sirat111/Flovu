import {
  exceedsOrderLimits,
  freezeOrderLines,
  includedTax,
  type OrderLineInput,
} from '@fluvo/core';
import { MAX_UNIT_PRICE_CENTS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Preis mit Pflicht-Auswahl (ADR 0055): Der pauschale Aufpreis der Wahl kommt je Stück zum Einzelpreis und zählt mit
// der Menge; der Ausgleich weggelassener Zutaten mindert nur die Extras, nie die Wahl; die Obergrenze des
// Einzelpreises gilt mit der Wahl. Erfundene Testdaten.

const pasta = (extra: Partial<OrderLineInput> = {}): OrderLineInput => ({
  item_name: 'Pasta della Casa (erfunden)',
  item_number: '9',
  variant_name: null,
  quantity: 3,
  unit_price_cents: 990,
  tax_rate: 'reduced',
  choices: [{ group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 }],
  ...extra,
});

describe('freezeOrderLines with a mandatory choice', () => {
  it('adds the surcharge of the choice per piece and freezes it', () => {
    const frozen = freezeOrderLines([pasta()]);
    const line = frozen.lines[0];
    expect(line?.piece_total_cents).toBe(1040);
    expect(line?.line_total_cents).toBe(1040 * 3);
    expect(line?.tax_cents).toBe(includedTax(1040 * 3, 'reduced'));
    expect(line?.choices_snapshot).toEqual([
      { group: 'Nudelsorte', name: 'Tagliatelle', surcharge_cents: 50 },
    ]);
    expect(frozen.subtotal_cents).toBe(1040 * 3);
  });

  it('lets the credit offset the extras only, never the choice', () => {
    const line = freezeOrderLines([
      pasta({
        quantity: 1,
        options: [{ name: 'Parmesan', surcharge_cents: 80, sort_order: 0 }],
        removals: [{ name: 'Basilikum', credit_cents: 500, sort_order: 0 }],
      }),
    ]).lines[0];
    expect(line?.credit_cents).toBe(80);
    expect(line?.line_total_cents).toBe(990 + 50);
  });

  it('counts the choice against the unit price limit', () => {
    const atLimit = freezeOrderLines([
      pasta({
        quantity: 1,
        unit_price_cents: MAX_UNIT_PRICE_CENTS - 50,
      }),
    ]);
    expect(exceedsOrderLimits(atLimit)).toBe(false);
    const over = freezeOrderLines([
      pasta({
        quantity: 1,
        unit_price_cents: MAX_UNIT_PRICE_CENTS - 49,
      }),
    ]);
    expect(exceedsOrderLimits(over)).toBe(true);
  });
});
