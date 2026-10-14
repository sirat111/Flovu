import type { Cents, TaxRate } from '@fluvo/schemas';

// Preis- und Steuerrechnung in ganzen Cent ohne Gleitkomma. Einzige Rundung ist die kaufmaennische
// (half-up) Steuerrundung je Position.

// Vorbehalt: brutto mit enthaltener USt ist die Bauannahme, bis die Steuerberaterin sie bestaetigt
// (offene Frage S1). Eine Umstellung auf netto braeuchte nur eine neue Migration, keine Neuberechnung;
// diese Zuordnung bleibt die einzige Stelle.
const BASIS_POINTS: Record<TaxRate, number> = { standard: 1900, reduced: 700 };

// Eine ungueltige Menge ist ein Programmierfehler, kein erwartbarer Fachfall, daher wird geworfen.
function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new RangeError('quantity must be a positive integer');
  }
}

export function priceLine(unitPriceCents: Cents, quantity: number): Cents {
  assertQuantity(quantity);
  return unitPriceCents * quantity;
}

// Enthaltene Steuer je Position, kaufmaennisch half-up, reine Ganzzahl-Arithmetik:
//   tax = floor((2·line_total·bp + (10000+bp)) / (2·(10000+bp)))
// Das (10000+bp) im Zaehler ist die halbe (verdoppelte) Nenner-Haelfte → half-up ohne Gleitkomma.
export function includedTax(lineTotalCents: Cents, taxRate: TaxRate): Cents {
  const bp = BASIS_POINTS[taxRate];
  const denominator = 2 * (10000 + bp);
  return Math.floor((2 * lineTotalCents * bp + (10000 + bp)) / denominator);
}

export interface PriceLineInput {
  readonly unitPriceCents: Cents;
  readonly quantity: number;
  readonly taxRate: TaxRate;
}

export interface GoodsTotal {
  readonly subtotalCents: Cents;
  readonly taxCents: Cents;
}

// Die Gesamtsteuer ist die Summe der je Zeile gerundeten Steuer, nicht auf die Gesamtsumme gerundet.
export function priceGoods(lines: readonly PriceLineInput[]): GoodsTotal {
  let subtotalCents = 0;
  let taxCents = 0;
  for (const line of lines) {
    const lineTotal = priceLine(line.unitPriceCents, line.quantity);
    subtotalCents += lineTotal;
    taxCents += includedTax(lineTotal, line.taxRate);
  }
  return { subtotalCents, taxCents };
}
