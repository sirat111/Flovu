import type { Cents, TaxRate } from '@fluvo/schemas';

// Reine Preis-/Steuerrechnung ([FEST 5/8] „Gehirn vs. Haende", AP-018, architect-Entscheidung 4).
// Alles Ganzzahl in Cent, reine Ganzzahl-Arithmetik — kein Gleitkomma, keine Rundung ausser der
// einen kaufmaennischen (half-up) Steuerrundung je Position. Keine DB, keine Seiteneffekte.

// Steuersatz in Basispunkten (1900 = 19 %, 700 = 7 %). Zuordnung an EINER Stelle.
// S1-VORBEHALT: brutto + enthaltene USt ist die Bauannahme bis zur Freigabe durch die Steuerberaterin
// (S1, angefragt 2026-10-06). Eine Umstellung auf netto bliebe eine neue Migration ohne Neuberechnung
// (AP-018 Abnahmekriterium); die Satz→Basispunkte-Zuordnung bleibt hier die einzige Stelle.
const BASIS_POINTS: Record<TaxRate, number> = { standard: 1900, reduced: 700 };

// Menge ist eine positive Ganzzahl (kein 0, negativ oder 1.5). Eine ungueltige Menge ist ein
// Programmierfehler an der Grenze, kein erwartbarer Fachfall → laut werfen (typescript.md).
function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new RangeError('quantity must be a positive integer');
  }
}

// line_total = unit_price_cents × quantity (exakt).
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

// Warenwert = Summe der line_totals; Gesamtsteuer = Summe der JE ZEILE gerundeten Steuer (nicht auf
// die Gesamtsumme gerundet — „je Zeile", nicht „je Summe").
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
