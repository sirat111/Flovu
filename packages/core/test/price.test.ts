import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer die reine Preis-/Steuerrechnung im Kern (AP-018, architect-Entscheidung 4,
// [FEST 5/8] „Gehirn vs. Haende"). Alles Ganzzahl in Cent, kein Gleitkomma. `line_total =
// unit_price_cents × quantity` exakt; enthaltene Steuer je Position kaufmaennisch half-up mit reiner
// Ganzzahl-Arithmetik, Satz in Basispunkten (1900 = 19 %, 700 = 7 %):
//   tax_cents = floor((2·line_total·bp + (10000+bp)) / (2·(10000+bp)))
// Gesamtsteuer = Summe der Zeilen (je Zeile gerundet, NICHT je Summe). Rot aus dem richtigen Grund,
// solange `@fluvo/core` `priceLine`/`includedTax`/`priceGoods` noch nicht exportiert (Phase 3).
import { includedTax, priceGoods, priceLine } from '@fluvo/core';

describe('priceLine', () => {
  it('multiplies unit price by quantity exactly (integer cents)', () => {
    expect(priceLine(795, 2)).toBe(1590);
    expect(priceLine(100, 1)).toBe(100);
    expect(priceLine(0, 5)).toBe(0);
  });

  it('always returns an integer', () => {
    expect(Number.isInteger(priceLine(333, 3))).toBe(true);
  });

  it('rejects a quantity that is not a positive integer (0, negative, fractional)', () => {
    expect(() => priceLine(795, 0)).toThrow();
    expect(() => priceLine(795, -1)).toThrow();
    expect(() => priceLine(795, 1.5)).toThrow();
  });
});

describe('includedTax (half-up, integer arithmetic)', () => {
  // Tabellengetrieben. Die Faelle sind so gewaehlt, dass reines Abschneiden (floor der rohen
  // Division) ein ANDERES Ergebnis gaebe als kaufmaennisch half-up — so beweist der Test die Regel.
  const CASES: ReadonlyArray<{
    readonly rate: 'standard' | 'reduced';
    readonly lineTotal: number;
    readonly expected: number;
    readonly note: string;
  }> = [
    // standard 19 % (19000/119 … = L·19/119)
    {
      rate: 'standard',
      lineTotal: 1000,
      expected: 160,
      note: '159.66 → auf (Abschneiden gaebe 159)',
    },
    { rate: 'standard', lineTotal: 100, expected: 16, note: '15.97 → auf (Abschneiden 15)' },
    { rate: 'standard', lineTotal: 119, expected: 19, note: 'exakt 19.0' },
    { rate: 'standard', lineTotal: 63, expected: 10, note: '10.06 → ab' },
    {
      rate: 'standard',
      lineTotal: 1590,
      expected: 254,
      note: '2× Pizza klein (795): 253.86 → auf',
    },
    // reduced 7 % (L·7/107)
    { rate: 'reduced', lineTotal: 100, expected: 7, note: '6.54 → auf (Abschneiden 6)' },
    { rate: 'reduced', lineTotal: 107, expected: 7, note: 'exakt 7.0' },
    { rate: 'reduced', lineTotal: 50, expected: 3, note: '3.27 → ab' },
    { rate: 'reduced', lineTotal: 1000, expected: 65, note: '65.42 → ab' },
  ];

  it.each(CASES)(
    'included tax of $lineTotal at $rate is $expected cents ($note)',
    ({ rate, lineTotal, expected }) => {
      const tax = includedTax(lineTotal, rate);
      expect(tax).toBe(expected);
      expect(Number.isInteger(tax)).toBe(true);
    },
  );
});

describe('priceGoods', () => {
  it('sums line totals and rounds tax PER LINE, not on the combined sum', () => {
    // Zwei Zeilen zu je 50 Cent (7 %): je Zeile 3 Cent → Summe 6. Wuerde man erst summieren (100)
    // und DANN runden, kaeme 7 heraus. Der Test legt „je Zeile" fest.
    const result = priceGoods([
      { unitPriceCents: 50, quantity: 1, taxRate: 'reduced' },
      { unitPriceCents: 50, quantity: 1, taxRate: 'reduced' },
    ]);
    expect(result.subtotalCents).toBe(100);
    expect(result.taxCents).toBe(6);
    expect(result.taxCents).not.toBe(7);
  });

  it('computes warenwert and included tax for 2× Pizza klein (795, standard)', () => {
    const result = priceGoods([{ unitPriceCents: 795, quantity: 2, taxRate: 'standard' }]);
    expect(result.subtotalCents).toBe(1590);
    expect(result.taxCents).toBe(254);
  });

  it('rejects a line with a non-positive-integer quantity', () => {
    expect(() => priceGoods([{ unitPriceCents: 795, quantity: 0, taxRate: 'standard' }])).toThrow();
    expect(() =>
      priceGoods([{ unitPriceCents: 795, quantity: 1.5, taxRate: 'standard' }]),
    ).toThrow();
  });

  it('mixes tax rates, summing each line independently', () => {
    const result = priceGoods([
      { unitPriceCents: 795, quantity: 2, taxRate: 'standard' }, // 1590 → 254
      { unitPriceCents: 50, quantity: 1, taxRate: 'reduced' }, // 50 → 3
    ]);
    expect(result.subtotalCents).toBe(1640);
    expect(result.taxCents).toBe(257);
  });
});
