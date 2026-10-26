import type { Tx } from '@fluvo/db';
import type { Cents, CreateOrderInput } from '@fluvo/schemas';
import {
  resolveDeliveryTerms,
  type DeliveryTerms,
  type DeliveryTermsError,
  type DeliveryTermsResult,
} from './delivery-terms.js';
import { resolveOrderLines, type OrderLinesError, type OrderLinesResult } from './order-lines.js';
import {
  applyDeliveryFee,
  exceedsOrderLimits,
  freezeOrderLines,
  meetsMinimumOrder,
  type FrozenOrder,
} from './order-pricing.js';
import type { ZoneLookupAddress } from './zone-assignment.js';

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

// Teilmenge der Eingabe von `createOrder`: dieselben Positionen, von der Adresse nur, was die Zone
// bestimmt. So nimmt die Rechnung auch die volle Eingabe von `createOrder` an.
type DeliveryDraft = Pick<
  Extract<CreateOrderInput, { order_type: 'delivery' }>,
  'order_type' | 'items'
> & {
  readonly delivery_address: ZoneLookupAddress;
};
type CollectDraft = Pick<
  Extract<CreateOrderInput, { order_type: 'pickup' | 'takeaway' }>,
  'order_type' | 'items'
>;
export type OrderQuoteDraft = DeliveryDraft | CollectDraft;

// Stelle (0-basiert) und Grund der ersten abgelehnten Position.
export type RejectedGoods = Extract<OrderLinesResult, { ok: false }>;

// Bepreiste Positionen, eingefroren wie in der Bestellung; Warenwert ohne Gebuehr.
export type PricedGoods = { readonly ok: true } & Pick<
  FrozenOrder,
  'lines' | 'subtotal_cents' | 'tax_cents'
>;

// Gemeinsamer Teil beider Summen; nicht exportiert, damit kein Aufrufer eine Summe ohne Art baut.
type Charge = {
  // Warenwert plus Gebuehr der Zone (bei Abholen/Mitnehmen gleich dem Warenwert).
  readonly total_cents: Cents;
  // Obergrenzen fuer Einzelpreis und Gesamtsumme mit Gebuehr; die Vorschau zeigt es vor dem Anlegen.
  readonly exceeds_limits: boolean;
};

// Die Art ist Pflicht: Ohne sie waere eine Lieferungs-Summe ueber einen Obertyp auch einer Abholung
// zuweisbar. Ohne Zone gibt es keinen Mindestbestellwert, also auch keinen Fehlbetrag.
export type CollectCharge = Charge & { readonly kind: 'collect' };

export type DeliveryCharge = Charge & {
  readonly kind: 'delivery';
  // Fehlbetrag zum Mindestbestellwert (Warenwert ohne Gebuehr, FA-01); 0 = erreicht. Nur Anzeige —
  // das Urteil prueft den Mindestbestellwert selbst gegen die Zone.
  readonly minimum_order_shortfall_cents: Cents;
};

type KnownZone = { readonly ok: true; readonly terms: DeliveryTerms };
type RejectedZone = { readonly ok: false; readonly error: DeliveryTermsError };
export type QuoteDelivery = KnownZone | RejectedZone;

type CollectType = 'pickup' | 'takeaway';

export type OrderQuote =
  // `delivery?: never`: auch ein fertiger Wert mit Lieferteil ist keine Abholung.
  | {
      readonly order_type: CollectType;
      readonly goods: RejectedGoods;
      readonly charge: null;
      readonly delivery?: never;
    }
  | {
      readonly order_type: CollectType;
      readonly goods: PricedGoods;
      readonly charge: CollectCharge;
      readonly delivery?: never;
    }
  | {
      readonly order_type: 'delivery';
      readonly delivery: RejectedZone;
      readonly goods: PricedGoods | RejectedGoods;
      readonly charge: null;
    }
  | {
      readonly order_type: 'delivery';
      readonly delivery: KnownZone;
      readonly goods: RejectedGoods;
      readonly charge: null;
    }
  | {
      readonly order_type: 'delivery';
      readonly delivery: KnownZone;
      readonly goods: PricedGoods;
      readonly charge: DeliveryCharge;
    };

function priced(order: FrozenOrder): PricedGoods {
  return {
    ok: true,
    lines: order.lines,
    subtotal_cents: order.subtotal_cents,
    tax_cents: order.tax_cents,
  };
}

function charge(order: FrozenOrder): Charge {
  return { total_cents: order.total_cents, exceeds_limits: exceedsOrderLimits(order) };
}

function quoteDelivery(zone: DeliveryTermsResult, lines: OrderLinesResult): OrderQuote {
  if (!zone.ok) {
    const delivery: RejectedZone = { ok: false, error: zone.error };
    const goods = lines.ok ? priced(freezeOrderLines(lines.lines)) : lines;
    return { order_type: 'delivery', delivery, goods, charge: null };
  }
  const delivery: KnownZone = { ok: true, terms: zone.terms };
  if (!lines.ok) return { order_type: 'delivery', delivery, goods: lines, charge: null };

  const frozen = freezeOrderLines(lines.lines);
  const { min_order_cents: minimum, delivery_fee_cents: fee } = zone.terms;
  return {
    order_type: 'delivery',
    delivery,
    goods: priced(frozen),
    charge: {
      kind: 'delivery',
      ...charge(applyDeliveryFee(frozen, fee)),
      minimum_order_shortfall_cents: meetsMinimumOrder(frozen, minimum)
        ? 0
        : minimum - frozen.subtotal_cents,
    },
  };
}

export async function quoteOrder(
  tx: Tx,
  draft: OrderQuoteDraft,
  timezone: string,
  now: Date,
): Promise<OrderQuote> {
  if (draft.order_type === 'delivery') {
    // Lieferteil zuerst, wie bisher in `createOrder`.
    const zone = await resolveDeliveryTerms(tx, draft.delivery_address, timezone, now);
    const lines = await resolveOrderLines(tx, draft.items);
    return quoteDelivery(zone, lines);
  }
  const lines = await resolveOrderLines(tx, draft.items);
  if (!lines.ok) return { order_type: draft.order_type, goods: lines, charge: null };
  const frozen = freezeOrderLines(lines.lines);
  return {
    order_type: draft.order_type,
    goods: priced(frozen),
    charge: { kind: 'collect', ...charge(frozen) },
  };
}

export type CreateOrderVerdictError =
  DeliveryTermsError | OrderLinesError | 'below_minimum_order' | 'invalid_input';

export type CreateOrderVerdict =
  // `order` ist eingefroren und traegt die Gebuehr, so wie die Bestellung geschrieben wird.
  | {
      readonly ok: true;
      readonly order_type: 'delivery';
      readonly order: FrozenOrder;
      readonly terms: DeliveryTerms;
    }
  | { readonly ok: true; readonly order_type: CollectType; readonly order: FrozenOrder }
  | { readonly ok: false; readonly error: CreateOrderVerdictError };

// Ohne Summe ist immer die Lieferung oder eine Position abgelehnt; zuerst zaehlt die Lieferung.
function rejectionOf(
  quote: Extract<OrderQuote, { charge: null }>,
): DeliveryTermsError | OrderLinesError {
  if (quote.order_type !== 'delivery') return quote.goods.error;
  if (!quote.delivery.ok) return quote.delivery.error;
  if (!quote.goods.ok) return quote.goods.error;
  // Bekannte Zone, bepreiste Waren und keine Summe: Beim Erzeugen schliesst die Union das aus;
  // TypeScript engt die aeussere Union nur nicht ueber die verschachtelten `ok`-Felder ein.
  throw new Error('createOrderVerdict: Rechnung ohne Summe und ohne Ablehnung');
}

// Erste Ablehnung in fester Reihenfolge: Lieferung → Position → Mindestbestellwert → Obergrenzen. Den
// Mindestbestellwert prueft das Urteil selbst gegen die Zone (der Fehlbetrag der Rechnung ist nur
// Anzeige); die Obergrenzen nimmt es aus der Rechnung, damit es genau eine Pruefung gibt.
export function createOrderVerdict(quote: OrderQuote): CreateOrderVerdict {
  if (quote.charge === null) return { ok: false, error: rejectionOf(quote) };

  const order: FrozenOrder = {
    lines: quote.goods.lines,
    subtotal_cents: quote.goods.subtotal_cents,
    total_cents: quote.charge.total_cents,
    tax_cents: quote.goods.tax_cents,
  };
  if (quote.order_type === 'delivery') {
    const { terms } = quote.delivery;
    if (!meetsMinimumOrder(order, terms.min_order_cents)) {
      return { ok: false, error: 'below_minimum_order' };
    }
    if (quote.charge.exceeds_limits) return { ok: false, error: 'invalid_input' };
    return { ok: true, order_type: 'delivery', order, terms };
  }
  if (quote.charge.exceeds_limits) return { ok: false, error: 'invalid_input' };
  return { ok: true, order_type: quote.order_type, order };
}
