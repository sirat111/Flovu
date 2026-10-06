import type { Cents, TaxRate } from '@fluvo/schemas';
import { includedTax, priceLine } from './price.js';

// Einfrieren der Positionen einer Bestellung (AP-019, Plan B3; Briefing §5.2): Artikeltext, Variante,
// Einzelpreis und Steuersatz werden zum Bestellzeitpunkt aus der Karte uebernommen und danach nie
// wieder an die Karte gekoppelt. Summen entstehen ausschliesslich hier ueber `price.ts` ([FEST 5]).
// Reine Funktionen, keine DB.

export interface OrderLineInput {
  readonly item_name: string;
  readonly variant_name: string | null;
  readonly quantity: number;
  readonly unit_price_cents: Cents;
  readonly tax_rate: TaxRate;
}

export interface FrozenOrderLine extends OrderLineInput {
  readonly line_total_cents: Cents;
  readonly tax_cents: Cents;
}

export interface FrozenOrder {
  readonly lines: readonly FrozenOrderLine[];
  // Warenwert (Artikel ohne Gebuehr).
  readonly subtotal_cents: Cents;
  // Gesamtsumme. In dieser Scheibe (Abholen/Mitnehmen) ohne Liefergebuehr → gleich dem Warenwert;
  // die Liefergebuehr kommt mit AP-020 hier dazu.
  readonly total_cents: Cents;
  readonly tax_cents: Cents;
}

export function freezeOrderLines(lines: readonly OrderLineInput[]): FrozenOrder {
  let subtotal = 0;
  let tax = 0;
  const frozen = lines.map((line) => {
    const lineTotal = priceLine(line.unit_price_cents, line.quantity);
    const lineTax = includedTax(lineTotal, line.tax_rate);
    subtotal += lineTotal;
    tax += lineTax;
    return { ...line, line_total_cents: lineTotal, tax_cents: lineTax };
  });
  return { lines: frozen, subtotal_cents: subtotal, total_cents: subtotal, tax_cents: tax };
}

// Obergrenzen an der Bestellgrenze (Sirat 2026-10-06, Q35/Q36; architect-Entscheidung 6) — bewusst
// NICHT in price.ts: Einzelpreis hoechstens 1 000 EUR, gerechnete Summe hoechstens 10 000 EUR.
// Schutz gegen Tippfehler der Annahme und Fehlgriffe der KI, nicht gegen Betrug.
export const MAX_UNIT_PRICE_CENTS: Cents = 100_000;
export const MAX_ORDER_TOTAL_CENTS: Cents = 1_000_000;

export function exceedsOrderLimits(order: FrozenOrder): boolean {
  return (
    order.total_cents > MAX_ORDER_TOTAL_CENTS ||
    order.lines.some((line) => line.unit_price_cents > MAX_UNIT_PRICE_CENTS)
  );
}
