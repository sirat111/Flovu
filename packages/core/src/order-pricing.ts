import type { Cents, OptionSnapshot, TaxRate } from '@fluvo/schemas';
import { includedTax, priceLine } from './price.js';

// Einfrieren der Positionen einer Bestellung (AP-019, Plan B3; Briefing §5.2): Artikeltext, Variante,
// Einzelpreis und Steuersatz werden zum Bestellzeitpunkt aus der Karte uebernommen und danach nie
// wieder an die Karte gekoppelt. Summen entstehen ausschliesslich hier ueber `price.ts` ([FEST 5]).
// Reine Funktionen, keine DB.

// Ein gewaehltes Extra mit dem je gewaehlter Variante bereits aufgeloesten Aufpreis (AP-021) und der
// Pflege-Reihenfolge, aus der der deterministische Snapshot entsteht. Der Aufpreis ist der Pro-Einheit-
// Wert; `createOrder` loest ihn aus `menu_option_variant_prices` auf und reicht ihn hier herein.
export interface OrderLineOption {
  readonly name: string;
  readonly surcharge_cents: Cents;
  readonly sort_order: number;
  // Optionaler letzter Tiebreak fuer eine TOTALE, reproduzierbare Ordnung, falls zwei Extras dieselbe
  // sort_order UND denselben Namen tragen (die Option-id ist je Tenant eindeutig). Reiner Kern-Input,
  // steht nicht im Snapshot.
  readonly id?: string;
}

export interface OrderLineInput {
  readonly item_name: string;
  readonly variant_name: string | null;
  readonly quantity: number;
  readonly unit_price_cents: Cents;
  readonly tax_rate: TaxRate;
  // Bepreiste Extras der Position (AP-021); fehlt es, traegt die Position keine Extras.
  readonly options?: readonly OrderLineOption[];
}

export interface FrozenOrderLine extends OrderLineInput {
  readonly line_total_cents: Cents;
  readonly tax_cents: Cents;
  // Eingefrorene Extras, deterministisch sortiert (sort_order, dann name) als {name, surcharge_cents} —
  // damit `line_total = (unit_price + Σ surcharge) × quantity` jederzeit nachrechenbar bleibt (DB 4.2).
  readonly options_snapshot: readonly OptionSnapshot[];
}

// Summe der Pro-Einheit-Aufpreise einer Position (0 ohne Extras). Reine Ganzzahl-Arithmetik.
function surchargeSumCents(options: readonly OrderLineOption[] | undefined): Cents {
  return (options ?? []).reduce((sum, option) => sum + option.surcharge_cents, 0);
}

// Effektiver Einzelpreis = Grundpreis der Variante + Summe der Extra-Aufpreise. Grundlage fuer Zeile,
// Steuer und die Einzelpreis-Obergrenze (Umgehung ueber Extras ausgeschlossen).
function effectiveUnitPriceCents(line: OrderLineInput): Cents {
  return line.unit_price_cents + surchargeSumCents(line.options);
}

// Locale-UNABHAENGIGER Vergleich (UTF-16-Code-Units ueber `<`/`>`, nicht `localeCompare`): Der eingefrorene
// Snapshot ist ein GoBD-Datensatz und muss auf jedem Rechner/Locale IDENTISCH reproduzierbar sein —
// eine Locale-Collation sortiert Gross/Klein und Umlaute systemabhaengig. Ordnung: sort_order
// aufsteigend, dann Name per Code-Unit, als letzter Tiebreak die Option-id (falls vorhanden) → totale,
// stabile Ordnung auch bei gleichem Namen.
function compareOptions(a: OrderLineOption, b: OrderLineOption): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  const aId = a.id ?? '';
  const bId = b.id ?? '';
  if (aId !== bId) return aId < bId ? -1 : 1;
  return 0;
}

// Deterministisch sortierter, eingefrorener Extra-Snapshot. Die internen `sort_order`/`id` fallen weg —
// der Snapshot traegt nur {name, surcharge_cents}.
function frozenOptionsSnapshot(
  options: readonly OrderLineOption[] | undefined,
): readonly OptionSnapshot[] {
  return [...(options ?? [])]
    .sort(compareOptions)
    .map((option) => ({ name: option.name, surcharge_cents: option.surcharge_cents }));
}

export interface FrozenOrder {
  readonly lines: readonly FrozenOrderLine[];
  // Warenwert (Artikel ohne Gebuehr).
  readonly subtotal_cents: Cents;
  // Gesamtsumme = Warenwert + Liefergebuehr (bei Abholen/Mitnehmen gleich dem Warenwert).
  readonly total_cents: Cents;
  readonly tax_cents: Cents;
}

// Liefergebuehr der Zone auf die Bestellung legen (AP-020, FA-17): nur die Gesamtsumme waechst, der
// Warenwert bleibt — gegen ihn wird der Mindestbestellwert geprueft. Die Gebuehr ist ein reiner
// Betrag ohne Steueraufteilung (architect-Entscheidung 4, Frage an S1).
export function applyDeliveryFee(order: FrozenOrder, deliveryFeeCents: Cents): FrozenOrder {
  return { ...order, total_cents: order.subtotal_cents + deliveryFeeCents };
}

// Mindestbestellwert gegen den WARENWERT ohne Gebuehr (FA-01 9a); exakt gleich reicht (FA-17-T2).
export function meetsMinimumOrder(order: FrozenOrder, minOrderCents: Cents): boolean {
  return order.subtotal_cents >= minOrderCents;
}

export function freezeOrderLines(lines: readonly OrderLineInput[]): FrozenOrder {
  let subtotal = 0;
  let tax = 0;
  const frozen = lines.map((line) => {
    // line_total = (Grundpreis + Σ Extra-Aufpreis) × Menge; Steuer auf den Zeilenbetrag mit dem Satz
    // des Artikels (die Extras erben den Steuersatz der Position — keine eigene Steuer je Extra).
    const lineTotal = priceLine(effectiveUnitPriceCents(line), line.quantity);
    const lineTax = includedTax(lineTotal, line.tax_rate);
    subtotal += lineTotal;
    tax += lineTax;
    return {
      ...line,
      line_total_cents: lineTotal,
      tax_cents: lineTax,
      options_snapshot: frozenOptionsSnapshot(line.options),
    };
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
    // Obergrenze gegen den EFFEKTIVEN Einzelpreis (inkl. Extra-Aufpreise) — sonst liesse sich die
    // Grenze ueber Extras umgehen.
    order.lines.some((line) => effectiveUnitPriceCents(line) > MAX_UNIT_PRICE_CENTS)
  );
}
