import {
  isBelowListPrice,
  MAX_ORDER_TOTAL_CENTS,
  normalizeToppingName,
  type Cents,
  type ChoiceSnapshot,
} from '@fluvo/schemas';
import { compareText } from './compare-text.js';
import {
  compareOptions,
  creditCentsOf,
  effectiveUnitPriceCents,
  surchargeSumCents,
  type OrderLineOption,
  type OrderLineRemoval,
} from './order-pricing.js';

// Kombi-Angebote (ADR 0065 Punkt 7): Jeder Bestandteil bleibt eine eigene Zeile mit eigenem Steuersatz, darum wird
// der Kombipreis auf die Bestandteile verteilt. Rein und deterministisch, keine Uhr, kein Zufall; das Ergebnis darf
// nicht von der Reihenfolge der Eingabe abhaengen, weil es eingefroren auf den Beleg geht.

// `key` ist eine stabile Kennung des Bestandteils (etwa die Position); sie entscheidet einen Gleichstand beim
// Rundungsrest. Kartenpreis = Preis der gewaehlten Groesse ohne Extras.
export interface ComboComponent {
  readonly key: string;
  readonly list_price_cents: Cents;
}

export interface ComboShare extends ComboComponent {
  readonly share_cents: Cents;
}

// Die Verteilmethode steht unter Vorbehalt der Steuerberaterin (Q91), darum ist sie austauschbar und wird von den
// Aufrufern hereingereicht. Vertrag: aufgerufen nur mit mindestens einem Bestandteil, eindeutigen Kennungen und
// 0 <= Kombipreis < Summe der Kartenpreise; liefert je Bestandteil in Eingabereihenfolge einen ganzzahligen Anteil
// zwischen 0 und seinem Kartenpreis, die Summe exakt gleich dem Kombipreis. `allocateComboPrice` prueft das nach.
export type ComboAllocationStrategy = (
  comboPriceCents: Cents,
  components: readonly ComboComponent[],
) => readonly Cents[];

// `list_price_sum_over_limit`: gueltige Betraege, die zusammen ueber `MAX_COMBO_LIST_PRICE_SUM_CENTS` liegen; die
// anderen Fehler heissen, die Eingabe verletzt den Vertrag.
export type ComboAllocationError =
  'no_components' | 'invalid_amount' | 'duplicate_component' | 'list_price_sum_over_limit';

// Hoechstens so viel duerfen die Kartenpreise einer Kombi zusammen ergeben: nicht mehr, als eine ganze Bestellung
// kosten darf. Die Summe wird eingefroren (`order_combo_groups.list_price_sum_cents`, eine Ganzzahl-Spalte); darueber
// ist sie kein sinnvoller Wert, sondern ein Pflegefehler der Karte.
export const MAX_COMBO_LIST_PRICE_SUM_CENTS: Cents = MAX_ORDER_TOTAL_CENTS;

// `not_cheaper`: Der Kombipreis liegt nicht unter der Summe der Kartenpreise und wirkt nicht (wie beim Tagespreis);
// jede Zeile rechnet dann mit ihrem Kartenpreis. Anteile gibt es nur, wenn die Kombi wirkt.
export type ComboAllocation =
  | { readonly ok: true; readonly effect: 'cheaper'; readonly shares: readonly ComboShare[] }
  | { readonly ok: true; readonly effect: 'not_cheaper' }
  | { readonly ok: false; readonly error: ComboAllocationError };

function isNonNegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

// Geld ist eine nicht negative Ganzzahl in Cent; eigener Name, damit eine Anzahl nicht als Betrag geprueft wird.
export function isCents(value: number): boolean {
  return isNonNegativeInteger(value);
}

// Standard-Methode: groesster Rest im Verhaeltnis der Kartenpreise. Nur ueber `allocateComboPrice` aufrufen, das die
// Eingabe nach dem Vertrag oben prueft und das Ergebnis nachrechnet.
// Gerechnet mit BigInt, damit das Produkt aus Kombipreis und Kartenpreis nie Genauigkeit verliert. Die fehlenden Cent
// gehen an die groessten Reste, bei Gleichstand nach Kennung. Ein Bestandteil mit Kartenpreis 0 hat Rest 0 und
// bekommt nie einen Cent: Die Reste summieren sich zu (fehlende Cent) x Summe, jeder Rest ist kleiner als die Summe,
// also gibt es mehr Bestandteile mit Rest > 0 als fehlende Cent. Aus demselben Grund uebersteigt kein Anteil seinen
// Kartenpreis.
export const allocateByListPrice: ComboAllocationStrategy = (comboPriceCents, components) => {
  const price = BigInt(comboPriceCents);
  const total = components.reduce((sum, component) => sum + BigInt(component.list_price_cents), 0n);
  const parts = components.map((component, index) => {
    const scaled = price * BigInt(component.list_price_cents);
    return { index, key: component.key, floor: scaled / total, rest: scaled % total };
  });
  const missing = Number(price - parts.reduce((sum, part) => sum + part.floor, 0n));
  const byRest = [...parts].sort((a, b) => {
    if (a.rest !== b.rest) return a.rest > b.rest ? -1 : 1;
    return compareText(a.key, b.key);
  });
  const roundedUp = new Set(byRest.slice(0, missing).map((part) => part.index));
  return parts.map((part) => Number(part.floor) + (roundedUp.has(part.index) ? 1 : 0));
};

// Liefert die Anteile nur, wenn die Methode ihren Vertrag einhaelt, sonst `null`.
function checkedShares(
  shares: readonly Cents[],
  comboPriceCents: Cents,
  components: readonly ComboComponent[],
): readonly ComboShare[] | null {
  const checked = components.flatMap((component, index) => {
    const share = shares[index];
    return share !== undefined && isCents(share) && share <= component.list_price_cents
      ? [{ ...component, share_cents: share }]
      : [];
  });
  const exact =
    shares.length === components.length &&
    checked.length === components.length &&
    checked.reduce((sum, share) => sum + share.share_cents, 0) === comboPriceCents;
  return exact ? checked : null;
}

export function allocateComboPrice(
  comboPriceCents: Cents,
  components: readonly ComboComponent[],
  strategy: ComboAllocationStrategy,
): ComboAllocation {
  if (components.length === 0) return { ok: false, error: 'no_components' };
  if (
    !isCents(comboPriceCents) ||
    !components.every((component) => isCents(component.list_price_cents))
  ) {
    return { ok: false, error: 'invalid_amount' };
  }
  if (new Set(components.map((component) => component.key)).size !== components.length) {
    return { ok: false, error: 'duplicate_component' };
  }
  const listSum = components.reduce((sum, component) => sum + component.list_price_cents, 0);
  if (listSum > MAX_COMBO_LIST_PRICE_SUM_CENTS) {
    return { ok: false, error: 'list_price_sum_over_limit' };
  }
  if (!isBelowListPrice(comboPriceCents, listSum)) return { ok: true, effect: 'not_cheaper' };
  const shares = checkedShares(strategy(comboPriceCents, components), comboPriceCents, components);
  // Eine Methode, die ihren Vertrag bricht, ist ein Programmierfehler; ein falscher Anteil darf nie auf den Beleg.
  if (shares === null) {
    throw new Error('allocateComboPrice: allocation strategy broke its contract');
  }
  return { ok: true, effect: 'cheaper', shares };
}

// Inklusive Belaege je Stueck eines Bestandteils (je Pizza, nicht je Kombi). Welche Extras als Belag zaehlen, legt
// der Inhaber ueber den Namen fest; verglichen wird ohne Rand-Leerzeichen, Unicode-Zerlegung und Gross-/Kleinschreibung.
export interface IncludedToppings {
  readonly count: number;
  readonly names: readonly string[];
}

// Ein inklusiver Belag steht so in der Zeile, wie er eingefroren wird: ohne Aufpreis, als inklusive gekennzeichnet.
// Damit kann er beim Einfrieren nie versehentlich mitbezahlt werden.
export interface IncludedTopping extends OrderLineOption {
  readonly surcharge_cents: 0;
  readonly included: true;
}

// Jede Liste in der Ordnung des Belegs (`compareOptions`), unabhaengig von der Eingabe.
export interface ToppingSplit {
  readonly free_toppings: readonly IncludedTopping[];
  readonly paid_toppings: readonly OrderLineOption[];
  readonly other_extras: readonly OrderLineOption[];
  // Bezahlte Belaege plus andere Extras: genau die Aufpreise, gegen die ein „Ohne“-Ausgleich wirken darf.
  readonly paid_extras_cents: Cents;
}

export type ComboPricingError = 'invalid_amount' | 'invalid_count';

export type ToppingSplitResult =
  | ({ readonly ok: true } & ToppingSplit)
  | { readonly ok: false; readonly error: ComboPricingError };

// Billigster zuerst; bei gleichem Aufpreis nach Name (Code-Unit, ADR 0065 Nachtrag 2026-11-19), dann sort_order, dann
// Kennung — eine totale Ordnung, auch fuer gleichnamige Extras.
function compareCheapestFirst(a: OrderLineOption, b: OrderLineOption): number {
  return (
    a.surcharge_cents - b.surcharge_cents ||
    compareText(a.name, b.name) ||
    a.sort_order - b.sort_order ||
    compareText(a.id ?? '', b.id ?? '')
  );
}

// Waehlt der Gast mehr Belaege als inklusive, sind die billigsten gratis (ADR 0065, Nachtrag 2026-11-19); die uebrigen kosten den
// Kartenaufpreis. Gleichstand nach fester Ordnung, damit dieselbe Wahl immer denselben Beleg ergibt. Namen vergleicht
// `normalizeToppingName`, dieselbe Regel, nach der die Belaege gespeichert sind.
export function splitIncludedToppings(
  options: readonly OrderLineOption[],
  included: IncludedToppings,
): ToppingSplitResult {
  if (!isNonNegativeInteger(included.count)) return { ok: false, error: 'invalid_count' };
  if (!options.every((option) => isCents(option.surcharge_cents))) {
    return { ok: false, error: 'invalid_amount' };
  }
  const toppingNames = new Set(included.names.map(normalizeToppingName));
  const isTopping = (option: OrderLineOption): boolean =>
    toppingNames.has(normalizeToppingName(option.name));
  const toppings = options.filter(isTopping).sort(compareCheapestFirst);
  const paidToppings = toppings.slice(included.count).sort(compareOptions);
  const otherExtras = options.filter((option) => !isTopping(option)).sort(compareOptions);
  return {
    ok: true,
    free_toppings: toppings
      .slice(0, included.count)
      .sort(compareOptions)
      .map((topping) => ({ ...topping, surcharge_cents: 0, included: true })),
    paid_toppings: paidToppings,
    other_extras: otherExtras,
    paid_extras_cents: surchargeSumCents(paidToppings) + surchargeSumCents(otherExtras),
  };
}

export interface ComboLineInput {
  // Anteil am Kombipreis aus `allocateComboPrice`.
  readonly share_cents: Cents;
  readonly choices: readonly ChoiceSnapshot[];
  readonly options: readonly OrderLineOption[];
  readonly removals: readonly OrderLineRemoval[];
  readonly included_toppings: IncludedToppings;
}

export type ComboLinePrice =
  | ({
      readonly ok: true;
      // Preis eines Stuecks: Anteil + Pflichtauswahl + bezahlte Belaege und Extras − Ausgleich.
      readonly piece_total_cents: Cents;
      // Der tatsaechlich abgezogene Ausgleich.
      readonly credit_cents: Cents;
    } & ToppingSplit)
  | { readonly ok: false; readonly error: ComboPricingError };

// Gerechnet mit derselben Formel wie jede andere Zeile (`order-pricing.ts`), mit dem Anteil als Einzelpreis und den
// Gratis-Belaegen zu 0. Dadurch wirkt der „Ohne“-Ausgleich wie ausserhalb der Kombi (ADR 0049) nur gegen bezahlte
// Aufpreise, nie gegen Gratis-Belaege oder die Pflichtauswahl (ADR 0055), und das Stueck faellt nie unter seinen
// Anteil.
export function priceComboLine(input: ComboLineInput): ComboLinePrice {
  if (
    !isCents(input.share_cents) ||
    !input.choices.every((choice) => isCents(choice.surcharge_cents)) ||
    !input.removals.every((removal) => isCents(removal.credit_cents))
  ) {
    return { ok: false, error: 'invalid_amount' };
  }
  const split = splitIncludedToppings(input.options, input.included_toppings);
  if (!split.ok) return split;
  const piece = {
    unit_price_cents: input.share_cents,
    choices: input.choices,
    options: [...split.free_toppings, ...split.paid_toppings, ...split.other_extras],
    removals: input.removals,
  };
  return {
    ...split,
    piece_total_cents: effectiveUnitPriceCents(piece),
    credit_cents: creditCentsOf(piece),
  };
}

// Was eine gebundene Zeile (Menge 1) zu ihrem Anteil obendrauf traegt: Wahl, bezahlte Belaege und Extras, abzueglich
// Ausgleich. Eine Stelle fuer Vorschau und Lesewege, damit Zettel, Detail und Bon denselben Betrag nennen. Der
// Ausgleich drueckt eine Zeile nie unter ihren Anteil; geschieht es doch, ist das ein Fehler im Code.
export function onTopCentsOf(line: {
  readonly line_total_cents: Cents;
  readonly share_cents: Cents;
}): Cents {
  const onTop = line.line_total_cents - line.share_cents;
  if (onTop < 0) throw new Error('onTopCentsOf: Zeile unter ihrem Anteil (Invariante)');
  return onTop;
}
