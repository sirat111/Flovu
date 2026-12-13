import type { Tx } from '@fluvo/db';
import type {
  Actor,
  BusinessDate,
  ChosenCombos,
  CollectCharge,
  ComboChoiceError,
  ComboRejection,
  DeliveryCharge,
  OrderPreviewError,
  OrderQuote,
  OrderQuoteDraft,
  PreviewIncompleteReason,
  PricedGoods,
  QuoteDelivery,
  QuoteLine,
  RejectedGoods,
} from '@fluvo/schemas';
import { chooseCombosOn } from './combo-choice.js';
import {
  resolveDeliveryTerms,
  type DeliveryTerms,
  type DeliveryTermsError,
  type DeliveryTermsResult,
} from './delivery-terms.js';
import type { OfferDay } from './offer-pricing.js';
import { readDailyPriceOffers } from './offer-reads.js';
import { resolveOpeningState } from './opening-state.js';
import { orderBusinessDateOf, requestedScheduleOf } from './order-time.js';
import { resolveOrderLines, type OrderLinesError } from './order-lines.js';
import { isAwaitingPlace, MAX_ORDER_TOTAL_CENTS, type Cents } from '@fluvo/schemas';
import {
  applyDeliveryFee,
  exceedsOrderLimits,
  freezeOrderLines,
  itemTotalsOf,
  meetsMinimumOrder,
  type FrozenOrder,
  type FrozenOrderLine,
} from './order-pricing.js';

// Die eine Rechnung einer Bestellung: `createOrder` urteilt darueber und schreibt, die Vorschau der
// Annahme zeigt sie nur an. Beide nutzen denselben Weg, damit Vorschau und angelegte Bestellung nie
// auseinanderlaufen. Liest nur, schreibt nie.
//
// Liefer- und Warenteil werden immer beide ausgewertet, auch wenn einer scheitert: Die Annahme soll
// alle Probleme auf einmal sehen. Welche Ablehnung zaehlt, entscheidet allein `createOrderVerdict`.
//
// Die Summe (`charge`) gibt es nur, wenn sie vollstaendig ist: alle Positionen bepreist und — bei
// Lieferung — die Zone bekannt. Die Union laesst nur diese Zustaende zu, auch beim Erzeugen;
// `charge !== null` grenzt beim Lesen auf die vollstaendigen Zustaende ein.
//
// Fehlt bei einer Lieferung der Ort, wird nur der Warenteil ausgewertet: Die Zone wird nie bestimmt,
// die Gebuehr nie geraten, der Warenwert ist keine Endsumme (ADR 0040, Nachtrag 2026-11-03).
//
// Die Oeffnungszeit wird zuerst und fuer alle Bestellarten gelesen, die Antwort steht ganz oben in der
// Rechnung. Ist geschlossen, wird die Zone nie bestimmt; die Waren werden trotzdem bepreist, Abholung und
// Mitnehmen behalten ihre Summe (ADR 0040, Nachtrag 2026-11-03).
//
// Bei einer Vorbestellung zaehlt die Oeffnungszeit zur Wunschzeit statt jetzt: eine Rechnung fuer beide Pfade
// (ADR 0040, Nachtrag 2026-11-05). Fehlt noch die Uhrzeit oder liegt sie zurueck, sagt die Oeffnung nichts aus;
// die Rechnung bleibt dann offen und vollstaendig, das Urteil nennt, was fehlt.

// Eingabe der Rechnung: aus dem Schema der Vorschau (Teilmenge der createOrder-Eingabe — dieselben
// Positionen, von der Adresse nur, was die Zone bestimmt). Die volle Eingabe von `createOrder` ist
// ihr zuweisbar.
export type { OrderQuoteDraft };

// Die Form der Rechnung kommt aus dem Antwort-Schema der Vorschau (eine Definition, `z.infer`). Der
// Kern rechnet intern mit den aufgeloesten Extras (`FrozenOrder`); in die Rechnung gehen die Positionen
// in Beleg-Form.
export type {
  CollectCharge,
  DeliveryCharge,
  OrderQuote,
  PricedGoods,
  QuoteDelivery,
  RejectedGoods,
};

type Charge = Omit<CollectCharge, 'kind'>;
type CollectType = Exclude<OrderQuote['order_type'], 'delivery'>;
type KnownZone = Extract<QuoteDelivery, { ok: true }>;
type RejectedZone = Extract<QuoteDelivery, { ok: false }>;

// Beleg-Form der Position: ohne die aufgeloesten Extras mit ihren IDs.
function receiptLine(line: FrozenOrderLine): QuoteLine {
  return {
    item_name: line.item_name,
    item_number: line.item_number,
    variant_name: line.variant_name,
    quantity: line.quantity,
    unit_price_cents: line.unit_price_cents,
    tax_rate: line.tax_rate,
    piece_total_cents: line.piece_total_cents,
    line_total_cents: line.line_total_cents,
    tax_cents: line.tax_cents,
    choices_snapshot: line.choices_snapshot,
    options_snapshot: line.options_snapshot,
    removals_snapshot: line.removals_snapshot,
    credit_cents: line.credit_cents,
    // Der Stand, der eingefroren wuerde; eine uebernommene Zeile traegt ihren gespeicherten (ADR 0065 Punkt 4).
    offer: line.offer ?? null,
  };
}

// `resolveOrderLines` liefert je Position genau eine Zeile in derselben Reihenfolge.
function priced(order: FrozenOrder, items: OrderQuoteDraft['items']): PricedGoods {
  return {
    ok: true,
    lines: order.lines.map(receiptLine),
    item_totals: itemTotalsOf(
      items.map((item) => item.item_id),
      order.lines,
    ),
    subtotal_cents: order.subtotal_cents,
    tax_cents: order.tax_cents,
  };
}

function charge(order: FrozenOrder): Charge {
  return { computed_total_cents: order.total_cents, exceeds_limits: exceedsOrderLimits(order) };
}

// Die eingefrorenen Waren einer Rechnung oder die erste abgelehnte Position. `is_holiday`: ob der Geschaeftstag, an dem
// die Waren bepreist wurden, ein eingetragener Feiertag ist (ADR 0065, Variante B), einmal mit den Tagespreisen
// gelesen; die Kombi-Vorschlaege der Vorschau nutzen denselben Wert.
export type QuotedGoods =
  { readonly ok: true; readonly order: FrozenOrder; readonly is_holiday: boolean } | RejectedGoods;

// Die Waren einer Rechnung mit der Wahl von Kombis: Gilt die Wahl, rechnen die Waren mit den Anteilen und `combos`
// nennt alle Gruppen; sonst rechnen sie ohne die neue Wahl, und die Ablehnung steht daneben.
export type ChosenGoods = { readonly goods: QuotedGoods; readonly combos: ChosenCombos };

// Woher die Waren der Rechnung kommen. Beim Anlegen immer aus der Karte; beim Aendern teils aus den eingefrorenen
// Zeilen der Bestellung (ADR 0022). Je Position der Eingabe genau eine Zeile in derselben Reihenfolge. `on`: der
// Geschaeftstag der Bestellung und ihre Bestellart, nach denen ein Tagespreis und eine Kombi gelten (ADR 0065
// Punkt 5).
export type QuotedGoodsSource = (
  tx: Tx,
  draft: OrderQuoteDraft,
  on: OfferDay,
) => Promise<ChosenGoods>;

// Ohne Wahl, oder solange eine Position abgelehnt ist: keine Gruppe.
const NO_COMBOS: ChosenCombos = { ok: true, groups: [] };

// Aus der Karte, dann die ausdrueckliche Wahl von Kombis (ADR 0065 Punkt 6) darauf. Wer waehlen darf, sagt
// `mayChooseCombos`; `actor` kommt aus Sitzung oder Befehl.
function goodsFromMenu(actor: Actor | undefined): QuotedGoodsSource {
  return async (tx, draft, on) => {
    const offers = await readDailyPriceOffers(tx, on.business_date);
    const lines = await resolveOrderLines(tx, draft.items, { ...offers, on });
    if (!lines.ok) return { goods: lines, combos: NO_COMBOS };
    const order = freezeOrderLines(lines.lines);
    const chosen = await chooseCombosOn(tx, order, {
      choices: draft.combos ?? [],
      actor,
      day: { on, is_holiday: offers.is_holiday },
      carried: [],
    });
    return chosen.ok
      ? {
          goods: { ok: true, order: chosen.order, is_holiday: offers.is_holiday },
          combos: { ok: true, groups: chosen.groups },
        }
      : { goods: { ok: true, order, is_holiday: offers.is_holiday }, combos: chosen };
  };
}

// Warenteil ohne Summe, wenn die Zone fehlt oder abgelehnt ist.
function goodsValue(
  lines: QuotedGoods,
  items: OrderQuoteDraft['items'],
): PricedGoods | RejectedGoods {
  return lines.ok ? priced(lines.order, items) : lines;
}

function quoteDelivery(
  zone: DeliveryTermsResult,
  lines: QuotedGoods,
  items: OrderQuoteDraft['items'],
): OrderQuote {
  if (!zone.ok) {
    const delivery: RejectedZone = { ok: false, error: zone.error };
    return {
      open: true,
      order_type: 'delivery',
      delivery,
      goods: goodsValue(lines, items),
      charge: null,
    };
  }
  const delivery: KnownZone = { ok: true, terms: zone.terms };
  if (!lines.ok) {
    return { open: true, order_type: 'delivery', delivery, goods: lines, charge: null };
  }

  const frozen = lines.order;
  const { min_order_cents: minimum, delivery_fee_cents: fee } = zone.terms;
  return {
    open: true,
    order_type: 'delivery',
    delivery,
    goods: priced(frozen, items),
    charge: {
      kind: 'delivery',
      ...charge(applyDeliveryFee(frozen, fee)),
      minimum_order_shortfall_cents: meetsMinimumOrder(frozen, minimum)
        ? 0
        : minimum - frozen.subtotal_cents,
    },
  };
}

// Die Rechnung und die eingefrorenen Waren, aus denen sie entstand. `createOrder` schreibt die Waren, weil nur sie den
// Angebotsstand je Position tragen; die Rechnung zeigt die Positionen in Beleg-Form. `combos`: die gewaehlten Gruppen,
// mit denen die Waren rechnen, oder die abgelehnte Wahl; dann rechnen die Waren ohne Kombi.
export type QuotedOrder = {
  readonly quote: OrderQuote;
  readonly goods: QuotedGoods;
  readonly combos: ChosenCombos;
};

// `goodsOf`: woher die Waren kommen, ohne Angabe aus der Karte. `actor`: wer rechnet, aus der Sitzung oder dem Befehl,
// nie aus dem Body; nach ihm entscheidet sich, ob eine Kombi gewaehlt werden darf (`mayChooseCombos`).
export interface QuoteGoodsOptions {
  readonly goodsOf?: QuotedGoodsSource;
  readonly actor?: Actor;
}

// `businessDate`: der Geschaeftstag der Bestellung, nach dem ein Tagespreis und eine Kombi gelten (ADR 0065 Punkt 5).
// Der Aufrufer bestimmt ihn genau einmal und nutzt denselben Wert fuer alles Weitere: `createOrder` fuer das Tor des
// Tagesabschlusses und `orders.business_date`, die Vorschau (`previewOrder`) fuer die Kombi-Vorschlaege.
export async function quoteOrderGoods(
  tx: Tx,
  draft: OrderQuoteDraft,
  timezone: string,
  now: Date,
  businessDate: BusinessDate,
  options: QuoteGoodsOptions = {},
): Promise<QuotedOrder> {
  const schedule = requestedScheduleOf(draft.requested_time, timezone, now);
  const on: OfferDay = { business_date: businessDate, order_type: draft.order_type };
  const goodsOf = options.goodsOf ?? goodsFromMenu(options.actor);
  // Die Waren mit der Wahl, an jeder Stelle unten gleich.
  const chosenGoods = () => goodsOf(tx, draft, on);
  const opening =
    schedule.kind === 'none'
      ? await resolveOpeningState(tx, timezone, now)
      : schedule.kind === 'at'
        ? await resolveOpeningState(tx, timezone, schedule.instant)
        : ({ open: true } as const);
  // Abholung und Mitnehmen: offen wie geschlossen dieselbe Rechnung, ohne Zone.
  if (draft.order_type !== 'delivery') {
    const { goods, combos } = await chosenGoods();
    if (!goods.ok) {
      return {
        goods,
        combos,
        quote: { ...opening, order_type: draft.order_type, goods, charge: null },
      };
    }
    const frozen = goods.order;
    return {
      goods,
      combos,
      quote: {
        ...opening,
        order_type: draft.order_type,
        goods: priced(frozen, draft.items),
        charge: { kind: 'collect', ...charge(frozen) },
      },
    };
  }
  if (!opening.open) {
    const { goods, combos } = await chosenGoods();
    return {
      goods,
      combos,
      quote: {
        ...opening,
        order_type: 'delivery',
        goods: goodsValue(goods, draft.items),
        charge: null,
      },
    };
  }
  if (draft.delivery_address === undefined) {
    const { goods, combos } = await chosenGoods();
    return {
      goods,
      combos,
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: goodsValue(goods, draft.items),
        charge: null,
      },
    };
  }
  // Lieferteil zuerst, wie bisher in `createOrder`.
  const zone = await resolveDeliveryTerms(tx, draft.delivery_address);
  const { goods, combos } = await chosenGoods();
  return { goods, combos, quote: quoteDelivery(zone, goods, draft.items) };
}

// `cutoff`: die Tagesgrenze des Restaurants. Bestimmt den Geschaeftstag mit derselben Regel wie `orders.business_date`.
// Ohne Akteur: Eine Wahl von Kombis im Entwurf wird nie angewendet (`mayChooseCombos`), die Rechnung
// rechnet dann ohne sie. Wer eine Kombi gewaehlt rechnen will, geht ueber `quoteOrderGoods` mit Akteur.
export async function quoteOrder(
  tx: Tx,
  draft: OrderQuoteDraft,
  timezone: string,
  now: Date,
  cutoff: string,
): Promise<OrderQuote> {
  const schedule = requestedScheduleOf(draft.requested_time, timezone, now);
  const businessDate = orderBusinessDateOf(schedule, timezone, now, cutoff);
  return (await quoteOrderGoods(tx, draft, timezone, now, businessDate)).quote;
}

// Die Codes des Urteils kommen aus dem Schema der Vorschau (eine Definition), einschliesslich des
// Codes fuer einen gesetzten Gesamtpreis ueber der Summengrenze. Eine abgelehnte Kombi-Wahl kommt mit ihren Stellen
// als eigene Form (`ComboRejection`).
export type CreateOrderVerdictError = Exclude<OrderPreviewError, ComboChoiceError>;

// Eingefroren mit Gebuehr, so wie die Bestellung geschrieben wird — die Positionen in Beleg-Form, ohne
// die aufgeloesten Extras: Grenzen rechnet allein die Rechnung (`exceeds_limits`), nie das Urteil
// auf diesen Zeilen. Die berechnete Summe heisst hier `computed_total_cents`, nie `total_cents`, damit
// sie niemand mit dem zahlbaren Betrag verwechselt (ADR 0048). Der Stueckpreis ist nur Anzeige und gehoert
// nicht zu dem, was `createOrder` schreibt.
export type VerdictOrder = Omit<FrozenOrder, 'lines' | 'total_cents'> & {
  readonly lines: readonly Omit<QuoteLine, 'piece_total_cents'>[];
  readonly computed_total_cents: Cents;
};

// Zahlbarer Betrag: der gesetzte Gesamtpreis, sonst die berechnete Summe. Nur wenn der gesetzte
// Betrag von der berechneten Summe abweicht, ist er eine Ausnahme und die berechnete Summe steht
// daneben — dieselbe Form wie `ManualTotalSchema` im Ereignis.
type Payable =
  | { readonly manual_total: false; readonly payable_total_cents: Cents }
  | {
      readonly manual_total: true;
      readonly payable_total_cents: Cents;
      readonly computed_total_cents: Cents;
    };

export type CreateOrderVerdict =
  | ({
      readonly ok: true;
      readonly order_type: 'delivery';
      readonly order: VerdictOrder;
      readonly terms: DeliveryTerms;
      // Nur `true`, wenn die Ausnahme den unterschrittenen Mindestbestellwert tatsaechlich aufhebt.
      readonly minimum_order_waived: boolean;
    } & Payable)
  | ({
      readonly ok: true;
      readonly order_type: CollectType;
      readonly order: VerdictOrder;
    } & Payable)
  | { readonly ok: false; readonly error: CreateOrderVerdictError }
  | ComboRejection
  // Lieferung ohne Ort mit bepreisten Waren: noch nicht beurteilbar, keine Ablehnung. Nur die Vorschau
  // erreicht das; `createOrder` verlangt die Adresse schon im Schema.
  | { readonly ok: false; readonly incomplete: PreviewIncompleteReason };

// Offen und ohne Summe ist die Lieferung oder eine Position abgelehnt; zuerst zaehlt die Lieferung. Ohne
// Ort gibt es keine Lieferablehnung, dann bleibt nur die Position.
function rejectionOf(
  quote: Extract<OrderQuote, { open: true; charge: null }>,
): DeliveryTermsError | OrderLinesError {
  if (quote.order_type !== 'delivery') return quote.goods.error;
  if (!isAwaitingPlace(quote.delivery) && !quote.delivery.ok) return quote.delivery.error;
  if (!quote.goods.ok) return quote.goods.error;
  // Bepreiste Waren und keine Summe, bei bekannter Zone oder ohne Ort: Die Union schliesst das erste
  // beim Erzeugen aus, das zweite faengt `createOrderVerdict` vorher ab; TypeScript engt die aeussere
  // Union nur nicht ueber die verschachtelten Felder ein.
  throw new Error('createOrderVerdict: Rechnung ohne Summe und ohne Ablehnung');
}

// Personen-Ausnahmen an `createOrder`: Ausnahme vom Mindestbestellwert (FA-05 Ausnahme 4b) und
// Gesamtpreis von Hand (ADR 0046). Wer sie geben darf, prueft das Eingabe-Schema von `createOrder`;
// die Vorschau reicht nur den gesetzten Gesamtpreis durch und meldet weiter den Fehlbetrag.
export interface CreateOrderVerdictOptions {
  readonly waiveMinimumOrder?: true;
  readonly manualTotalCents?: Cents;
  // Die Wunschzeit liegt nicht in der Zukunft (`requestedScheduleOf`).
  readonly requestedTimePast?: true;
  // Die Wahl einer Kombi ist abgelehnt; die Rechnung rechnet dann ohne Kombi.
  readonly comboRejection?: ComboRejection;
}

// Der gesetzte Betrag kommt erst nach allen Pruefungen der berechneten Rechnung: er hebt keine
// Ablehnung auf und loest keine aus. Die Tippfehler-Bremse fuer die Summe gilt auch fuer ihn.
function payableOf(computedTotalCents: Cents, manualTotalCents: Cents | undefined): Payable | null {
  if (manualTotalCents === undefined || manualTotalCents === computedTotalCents) {
    return { manual_total: false, payable_total_cents: computedTotalCents };
  }
  if (manualTotalCents > MAX_ORDER_TOTAL_CENTS) return null;
  return {
    manual_total: true,
    payable_total_cents: manualTotalCents,
    computed_total_cents: computedTotalCents,
  };
}

// Erste Ablehnung in fester Reihenfolge: geschlossen → Wunschzeit vorbei → noch kein Ort → Lieferung → Position →
// Kombi-Wahl → Mindestbestellwert → Obergrenzen → gesetzter Betrag. Eine Kombi-Wahl gibt es nur auf bepreisten
// Waren, und den Mindestbestellwert prueft das Urteil gegen den Warenwert nach Kombipreis (ADR 0065 Punkt 8).
// Geschlossen braucht die Zone nicht, und keine Ausnahme hebt es auf (ADR 0040, Nachtrag 2026-11-03). Den
// Mindestbestellwert prueft das Urteil selbst gegen die Zone (der Fehlbetrag der Rechnung ist nur Anzeige); die
// Obergrenzen nimmt es aus der Rechnung, damit es genau eine Pruefung gibt. Die Ausnahme hebt nur den
// Mindestbestellwert auf, nie eine andere Ablehnung. Ohne Ort gibt es nichts weiter zu pruefen: bepreiste Waren sind
// `incomplete`, nur eine abgelehnte Position bleibt Ablehnung, weil sie nicht am Ort haengt.
export function createOrderVerdict(
  quote: Extract<OrderQuote, { open: false }>,
  options?: CreateOrderVerdictOptions,
): { readonly ok: false; readonly error: 'closed' };
export function createOrderVerdict(
  quote: OrderQuote,
  options?: CreateOrderVerdictOptions,
): CreateOrderVerdict;
export function createOrderVerdict(
  quote: OrderQuote,
  options: CreateOrderVerdictOptions = {},
): CreateOrderVerdict {
  if (!quote.open) return { ok: false, error: 'closed' };
  if (options.requestedTimePast === true) return { ok: false, error: 'requested_time_past' };
  if (quote.order_type === 'delivery' && isAwaitingPlace(quote.delivery) && quote.goods.ok) {
    return { ok: false, incomplete: 'delivery_place_missing' };
  }
  if (quote.charge === null) return { ok: false, error: rejectionOf(quote) };
  if (options.comboRejection !== undefined) return options.comboRejection;

  const order: VerdictOrder = {
    lines: quote.goods.lines,
    subtotal_cents: quote.goods.subtotal_cents,
    computed_total_cents: quote.charge.computed_total_cents,
    tax_cents: quote.goods.tax_cents,
  };
  if (quote.order_type === 'delivery') {
    const { terms } = quote.delivery;
    const belowMinimum = !meetsMinimumOrder(order, terms.min_order_cents);
    if (belowMinimum && options.waiveMinimumOrder !== true) {
      return { ok: false, error: 'below_minimum_order' };
    }
    if (quote.charge.exceeds_limits) return { ok: false, error: 'invalid_input' };
    const payable = payableOf(order.computed_total_cents, options.manualTotalCents);
    if (payable === null) return { ok: false, error: 'manual_total_exceeds_limit' };
    return {
      ok: true,
      order_type: 'delivery',
      order,
      terms,
      minimum_order_waived: belowMinimum,
      ...payable,
    };
  }
  if (quote.charge.exceeds_limits) return { ok: false, error: 'invalid_input' };
  const payable = payableOf(order.computed_total_cents, options.manualTotalCents);
  if (payable === null) return { ok: false, error: 'manual_total_exceeds_limit' };
  return { ok: true, order_type: quote.order_type, order, ...payable };
}
