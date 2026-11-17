import { freezeOrderLines, type OrderLineInput, type OrderLineOffer } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// Angebotsstand einer Position (ADR 0065 Punkte 3 und 4): Gerechnet wird allein mit dem Einzelpreis; Angebotsname,
// Angebots-ID und Kartenpreis werden nur mit eingefroren und aendern die Rechnung nicht. Erfundene Testdaten.

const offer: OrderLineOffer = {
  offer_id: '0ffe0000-0000-4000-8000-000000000001',
  name: 'Pizzatag (erfunden)',
  list_price_cents: 900,
};

function line(overrides: Partial<OrderLineInput> = {}): OrderLineInput {
  return {
    item_name: 'Pizza Nr. 7 (erfunden)',
    item_number: '7',
    variant_name: '28 cm',
    quantity: 3,
    unit_price_cents: 700,
    tax_rate: 'reduced',
    choices: [{ group: 'Teig (erfunden)', name: 'dünn', surcharge_cents: 20 }],
    options: [{ name: 'Extra Käse (erfunden)', surcharge_cents: 100, sort_order: 0 }],
    removals: [{ name: 'Zwiebeln (erfunden)', credit_cents: 50, sort_order: 0 }],
    ...overrides,
  };
}

describe('freezeOrderLines with an offer snapshot', () => {
  it('computes the same sums with and without the offer snapshot', () => {
    const withOffer = freezeOrderLines([line({ offer }), line({ quantity: 1 })]);
    const without = freezeOrderLines([line(), line({ quantity: 1 })]);

    // (700 + 20 + 100 − 50) × 3 + (700 + 20 + 100 − 50) × 1
    expect(withOffer.subtotal_cents).toBe(3080);
    expect(withOffer.subtotal_cents).toBe(without.subtotal_cents);
    expect(withOffer.total_cents).toBe(without.total_cents);
    expect(withOffer.tax_cents).toBe(without.tax_cents);
    // (700 + 20 + 100 − 50) × 3
    expect(withOffer.lines[0]).toMatchObject({
      piece_total_cents: 770,
      line_total_cents: 2310,
      // 7 % enthalten in 2310
      tax_cents: 151,
      credit_cents: 50,
    });
  });

  it('carries the offer snapshot unchanged on the frozen line', () => {
    const [frozen] = freezeOrderLines([line({ offer })]).lines;

    expect(frozen?.offer).toEqual(offer);
    expect(frozen?.unit_price_cents).toBe(700);
  });

  it('leaves a line without an offer without a snapshot', () => {
    const [frozen] = freezeOrderLines([line()]).lines;

    expect(frozen?.offer).toBeUndefined();
  });
});
