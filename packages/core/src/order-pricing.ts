import {
  MAX_ORDER_TOTAL_CENTS,
  MAX_UNIT_PRICE_CENTS,
  type Cents,
  type ChoiceSnapshot,
  type ItemTotal,
  type OfferSnapshot,
  type OptionSnapshot,
  type RemovalSnapshot,
  type TaxRate,
} from '@fluvo/schemas';
import type { OfferTarget } from './offer-pricing.js';
import { includedTax, priceLine } from './price.js';

// Einfrieren der Positionen: Artikeltext, Variante, Einzelpreis und Steuersatz werden zum
// Bestellzeitpunkt aus der Karte uebernommen und danach nie wieder an die Karte gekoppelt, damit eine
// spaetere Kartenaenderung keine bestehende Bestellung veraendert. Summen entstehen nur hier ueber
// `price.ts`.

// Aufpreis je Einheit, bereits fuer die gewaehlte Variante aufgeloest.
export interface OrderLineOption {
  readonly name: string;
  readonly surcharge_cents: Cents;
  readonly sort_order: number;
  // Letzter Tiebreak fuer eine totale Ordnung bei gleicher sort_order und gleichem Namen; steht nicht
  // im Snapshot.
  readonly id?: string;
  // Ein inklusiver Belag einer Kombi (ADR 0065, Nachtrag 2026-11-19), dann immer zu 0 €; wird mit eingefroren.
  readonly included?: true;
}

// Weggelassene Zutat mit dem Ausgleich, den der Inhaber fuer dieses Gericht festgelegt hat (ADR 0049).
export interface OrderLineRemoval {
  readonly name: string;
  readonly credit_cents: Cents;
  readonly sort_order: number;
  // Wie bei den Extras nur letzter Tiebreak der Ordnung, nie im Snapshot.
  readonly id?: string;
}

// Angebotsstand einer Position (ADR 0065 Punkt 4): ein zusammengehoeriger Wert, damit eine Zeile nie nur einen Teil
// davon traegt. Die Rechnung kennt nur den Einzelpreis; der Stand wird mit eingefroren.
export type OrderLineOffer = OfferSnapshot;

// Bindung einer Position an eine gewaehlte Kombi (ADR 0065, Nachtrag 2026-11-19): Nummer der Gruppe in der Fassung und
// der Kartenpreis der Variante. Der Einzelpreis der Zeile ist dann ihr Anteil am Kombipreis; Angebot und Name stehen
// nur an der Gruppe.
export interface OrderLineCombo {
  readonly group_no: number;
  readonly list_price_cents: Cents;
}

export interface OrderLineInput {
  readonly item_name: string;
  // Artikelnummer der Karte, eingefroren; NULL bei einem Artikel ohne Nummer. Pflichtfeld (nicht
  // optional): jeder Aufrufer entscheidet ausdruecklich `string | null`, damit die eingefrorene Nummer
  // nie versehentlich fehlt. `resolveOrderLines` setzt sie aus der Karte.
  readonly item_number: string | null;
  readonly variant_name: string | null;
  readonly quantity: number;
  readonly unit_price_cents: Cents;
  readonly tax_rate: TaxRate;
  // Pflicht-Auswahl je Gruppe, in der Reihenfolge der Gruppen, mit pauschalem Aufpreis (ADR 0055).
  readonly choices?: readonly ChoiceSnapshot[];
  readonly options?: readonly OrderLineOption[];
  readonly removals?: readonly OrderLineRemoval[];
  readonly offer?: OrderLineOffer;
  // Nie zusammen mit `offer`: Auf einer Kombi-Zeile wirkt kein Tagespreis.
  readonly combo?: OrderLineCombo;
  // Wonach ein Angebot die Position auswaehlt (Gericht, Kategorie, Kategorie-Groesse, Kartenpreis), so wie
  // `resolveOrderLines` die Variante aus der Karte gelesen hat: an jeder Zeile aus der Karte (`ResolvedOrderLine`), nie
  // an uebernommenen. Darum nimmt eine Kombi beim Aendern nur neue Positionen. Wird nie gespeichert und steht in keinem
  // Beleg.
  readonly target?: OfferTarget;
}

export interface FrozenOrderLine extends OrderLineInput {
  // Preis eines Stuecks mit Extras und Ausgleich, ohne Menge; nur fuer die Anzeige in der Rechnung, nie
  // gespeichert.
  readonly piece_total_cents: Cents;
  readonly line_total_cents: Cents;
  readonly tax_cents: Cents;
  // Mit Wahl, Aufpreisen und Ausgleich bleibt `line_total = (unit_price + Σ Wahl + Σ surcharge − credit) × quantity`
  // jederzeit nachrechenbar, ohne die Kappung erneut auszufuehren.
  readonly choices_snapshot: readonly ChoiceSnapshot[];
  readonly options_snapshot: readonly OptionSnapshot[];
  readonly removals_snapshot: readonly RemovalSnapshot[];
  // Der tatsaechlich abgezogene Ausgleich je Stueck.
  readonly credit_cents: Cents;
}

// Was die Stueckpreis-Formel von einer Zeile braucht; auch eine Kombi-Zeile rechnet damit, mit ihrem Anteil als
// Einzelpreis, damit es nur eine Fassung der Formel gibt.
export type PricedPiece = Pick<
  OrderLineInput,
  'unit_price_cents' | 'choices' | 'options' | 'removals'
>;

export function surchargeSumCents(options: readonly OrderLineOption[] | undefined): Cents {
  return (options ?? []).reduce((sum, option) => sum + option.surcharge_cents, 0);
}

// Reines Weglassen macht nicht billiger (Q62, Variante A): Der Ausgleich ist gegen die Aufpreise der gewaehlten
// Groesse gekappt, der Preis faellt nie unter den der Variante. Der flache Wert kennt keine Groesse; die
// Abhaengigkeit von ihr entsteht allein ueber diese Kappung (ADR 0049).
export function creditCentsOf(line: PricedPiece): Cents {
  const offered = (line.removals ?? []).reduce((sum, removal) => sum + removal.credit_cents, 0);
  return Math.min(offered, surchargeSumCents(line.options));
}

function choiceSumCents(choices: readonly ChoiceSnapshot[] | undefined): Cents {
  return (choices ?? []).reduce((sum, choice) => sum + choice.surcharge_cents, 0);
}

// Grundlage auch fuer die Einzelpreis-Obergrenze, damit sie sich nicht ueber Extras oder die Wahl umgehen laesst.
// Der Ausgleich mindert nur die Extras, nie die Wahl (ADR 0055).
export function effectiveUnitPriceCents(line: PricedPiece): Cents {
  return (
    line.unit_price_cents +
    choiceSumCents(line.choices) +
    surchargeSumCents(line.options) -
    creditCentsOf(line)
  );
}

// Vergleich per UTF-16-Code-Unit statt `localeCompare`: der Snapshot ist ein GoBD-Datensatz und muss
// auf jedem Rechner identisch entstehen, eine Locale-Collation sortiert Gross/Klein und Umlaute aber
// systemabhaengig.
// Auch die Karte zum Bestellen sortiert ihre Extras hiermit, damit Karte und Beleg dieselbe Reihenfolge
// zeigen; darum nur die Felder, die die Ordnung bestimmen.
type OptionOrder = Pick<OrderLineOption, 'sort_order' | 'name' | 'id'>;
export function compareOptions(a: OptionOrder, b: OptionOrder): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  const aId = a.id ?? '';
  const bId = b.id ?? '';
  if (aId !== bId) return aId < bId ? -1 : 1;
  return 0;
}

function frozenOptionsSnapshot(
  options: readonly OrderLineOption[] | undefined,
): readonly OptionSnapshot[] {
  return [...(options ?? [])].sort(compareOptions).map((option) => ({
    name: option.name,
    surcharge_cents: option.surcharge_cents,
    ...(option.included === true ? { included: true } : {}),
  }));
}

function frozenRemovalsSnapshot(
  removals: readonly OrderLineRemoval[] | undefined,
): readonly RemovalSnapshot[] {
  return [...(removals ?? [])]
    .sort(compareOptions)
    .map((removal) => ({ name: removal.name, credit_cents: removal.credit_cents }));
}

export interface FrozenOrder {
  readonly lines: readonly FrozenOrderLine[];
  // Warenwert (Artikel ohne Gebuehr).
  readonly subtotal_cents: Cents;
  // Berechnete Summe = Warenwert + Liefergebuehr (bei Abholen/Mitnehmen gleich dem Warenwert); der
  // zahlbare Betrag kann davon abweichen (Gesamtpreis von Hand, ADR 0048).
  readonly total_cents: Cents;
  readonly tax_cents: Cents;
}

// Nur die Gesamtsumme waechst, der Warenwert bleibt, denn gegen ihn wird der Mindestbestellwert
// geprueft. Die Gebuehr ist vorerst ein reiner Betrag ohne Steueraufteilung (offene Frage S1).
export function applyDeliveryFee(order: FrozenOrder, deliveryFeeCents: Cents): FrozenOrder {
  return {
    ...order,
    total_cents: computedTotalOf({
      subtotal_cents: order.subtotal_cents,
      delivery_fee_cents: deliveryFeeCents,
    }),
  };
}

// Die einzige Stelle der Formel Warenwert + Liefergebuehr: das Einfrieren, die Rechnung
// (`applyDeliveryFee`), `amendOrder` und jeder Leser eingefrorener Teile bilden die berechnete Summe
// nur hier. In `orders`
// und `order_revisions` ist `total_cents` der zahlbare Betrag (ADR 0048), nicht die berechnete Summe.
export function computedTotalOf(parts: {
  readonly subtotal_cents: Cents;
  readonly delivery_fee_cents: Cents | null;
}): Cents {
  return parts.subtotal_cents + (parts.delivery_fee_cents ?? 0);
}

// Warenwert ohne Gebuehr; exakt gleich reicht (FA-01, FA-17).
export function meetsMinimumOrder(
  order: Pick<FrozenOrder, 'subtotal_cents'>,
  minOrderCents: Cents,
): boolean {
  return order.subtotal_cents >= minOrderCents;
}

export function freezeOrderLines(lines: readonly OrderLineInput[]): FrozenOrder {
  let subtotal = 0;
  let tax = 0;
  const frozen = lines.map((line) => {
    // Extras erben den Steuersatz der Position, es gibt keine eigene Steuer je Extra (Bauannahme,
    // offene Frage S1).
    const pieceTotal = effectiveUnitPriceCents(line);
    const lineTotal = priceLine(pieceTotal, line.quantity);
    const lineTax = includedTax(lineTotal, line.tax_rate);
    subtotal += lineTotal;
    tax += lineTax;
    return {
      ...line,
      piece_total_cents: pieceTotal,
      line_total_cents: lineTotal,
      tax_cents: lineTax,
      choices_snapshot: (line.choices ?? []).map((choice) => ({ ...choice })),
      options_snapshot: frozenOptionsSnapshot(line.options),
      removals_snapshot: frozenRemovalsSnapshot(line.removals),
      credit_cents: creditCentsOf(line),
    };
  });
  return {
    lines: frozen,
    subtotal_cents: subtotal,
    total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
    tax_cents: tax,
  };
}

// Ersetzt einzelne Zeilen einer schon eingefrorenen Bestellung durch neu eingefrorene (etwa an eine gewaehlte Kombi
// gebundene) und rechnet die Summen neu; alle anderen bleiben wortgleich. Nie die ganze Bestellung neu einfrieren: Eine
// beim Aendern uebernommene Zeile traegt ihre Extras nur noch als Beleg, nicht als Eingabe der Formel.
export function freezeReplacing(
  order: FrozenOrder,
  replaced: ReadonlyMap<number, OrderLineInput>,
): FrozenOrder {
  const lines = order.lines.map((line, index) => {
    const input = replaced.get(index);
    if (input === undefined) return line;
    const [fresh] = freezeOrderLines([input]).lines;
    if (fresh === undefined) throw new Error('freezeReplacing: line lost while freezing');
    return fresh;
  });
  if ([...replaced.keys()].some((index) => index >= order.lines.length)) {
    throw new Error('freezeReplacing: replacement outside the order');
  }
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  return {
    lines,
    subtotal_cents: subtotal,
    total_cents: computedTotalOf({ subtotal_cents: subtotal, delivery_fee_cents: null }),
    tax_cents: lines.reduce((sum, line) => sum + line.tax_cents, 0),
  };
}

// Summe der Zeilenbetraege je Gericht, nur fuer die Anzeige in der Rechnung; je Gericht einmal, in der
// Reihenfolge des ersten Auftretens. `itemIds`: je Zeile ihr Gericht, in derselben Reihenfolge. Die Zeile
// kennt ihr Gericht nicht, weil auch die Kopie einer gespeicherten Fassung sie bildet.
export function itemTotalsOf(
  itemIds: readonly string[],
  lines: readonly Pick<FrozenOrderLine, 'line_total_cents'>[],
): readonly ItemTotal[] {
  if (itemIds.length !== lines.length) {
    throw new Error('itemTotalsOf: Positionen und Zeilen passen nicht zusammen');
  }
  const totals = new Map<string, Cents>();
  lines.forEach((line, index) => {
    const itemId = itemIds[index];
    if (itemId === undefined) throw new Error('itemTotalsOf: Position ohne Gericht');
    totals.set(itemId, (totals.get(itemId) ?? 0) + line.line_total_cents);
  });
  return Array.from(totals, ([item_id, total_cents]) => ({ item_id, total_cents }));
}

// Was die Obergrenzen brauchen: die Einzelpreise mit Extras und die Summe.
export interface LimitCheckedOrder {
  readonly lines: readonly OrderLineInput[];
  readonly total_cents: Cents;
}

// Obergrenzen an der Bestellgrenze, nicht in price.ts; ihre eine Quelle ist das Schema.
export function exceedsOrderLimits(order: LimitCheckedOrder): boolean {
  return (
    order.total_cents > MAX_ORDER_TOTAL_CENTS ||
    order.lines.some((line) => effectiveUnitPriceCents(line) > MAX_UNIT_PRICE_CENTS)
  );
}
