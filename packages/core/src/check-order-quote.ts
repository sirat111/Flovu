import type { Tx } from '@fluvo/db';
import {
  DeliveryTermsErrorSchema,
  isAwaitingPlace,
  MAX_PLACE_CANDIDATES,
  OrderLinesErrorSchema,
  QuoteRejectionErrorSchema,
  type OrderLinesError,
  type OrderQuoteCheck,
  type OrderQuoteDraft,
  type QuoteOrderArgs,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import { checkChoices, hasForeignPart, orderableItem } from './choice-check.js';
import { checkDeliveryZone, type DeliveryZoneCheck } from './delivery-zone-check.js';
import type { OrderCheckContext } from './order-check-context.js';
import { previewOrder, type OrderPreview } from './preview-order.js';
import { readSpokenItemNames } from './spoken-item-names.js';
import { readTenantClock } from './tenant-clock.js';

// Angebot rechnen: dieselbe Rechnung und dasselbe Urteil wie die Vorschau (`previewOrder`) mit dem Akteur `voice`.
// `resolved`: die Kombis und die Wunschzeit, die der Server aus `args` bestimmt hat; was `args` selbst dazu sagt, zaehlt
// hier nicht. Nur als einziger Aufruf einer eigenen Transaktion verwenden, wie `previewOrder`.
export async function checkOrderQuote(
  tx: Tx,
  args: QuoteOrderArgs,
  ctx: Pick<OrderCheckContext, 'now'>,
  { combos, requested_time }: Pick<SavedQuoteDraft, 'combos' | 'requested_time'> = {},
): Promise<OrderQuoteCheck> {
  const draft = {
    ...quoteDraftOf(args),
    ...(combos === undefined ? {} : { combos }),
    ...(requested_time === undefined ? {} : { requested_time }),
  };
  const preview = await previewOrder(tx, draft, ctx.now, { actor: 'voice', suggestCombos: false });
  const { quote, verdict } = preview;

  if (verdict.ok) return acceptedOf(preview);
  if ('incomplete' in verdict) {
    if (verdict.incomplete === 'delivery_place_missing') {
      return { outcome: 'address_missing', next_step: 'ask_postal_code' };
    }
    // Die Wunschzeit eines Entwurfs hat immer eine Uhrzeit.
    throw new Error('checkOrderQuote: Urteil unvollstaendig trotz Uhrzeit');
  }

  const { error } = verdict;
  if (error === 'closed') {
    if (quote.open) throw new Error('checkOrderQuote: geschlossen bei offener Rechnung');
    const { timezone } = await readTenantClock(tx);
    return {
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: quote.reopens_at,
      timezone,
    };
  }
  if (DeliveryTermsErrorSchema.safeParse(error).success) {
    if (args.order_type !== 'delivery' || args.delivery_address === undefined) {
      throw new Error('checkOrderQuote: Lieferablehnung ohne Lieferadresse');
    }
    const { postal_code, city_district } = args.delivery_address;
    return rejectedPlaceOf(
      await checkDeliveryZone(tx, {
        postal_code,
        ...(city_district === undefined ? {} : { city_district }),
      }),
    );
  }
  if (OrderLinesErrorSchema.safeParse(error).success) {
    if (quote.goods.ok) throw new Error('checkOrderQuote: Position abgelehnt ohne Stelle');
    return rejectedLineOf(tx, args, quote.goods.error, quote.goods.item_index);
  }
  if (error === 'below_minimum_order') return belowMinimumOf(preview);
  const other = QuoteRejectionErrorSchema.safeParse(error);
  // Jeder Code ohne eigenen Zweig gehoert hierher; ein neuer Code des Urteils faellt laut auf.
  if (!other.success) throw new Error('checkOrderQuote: Urteil ohne Zweig');
  return { outcome: 'rejected', next_step: 'hand_to_human', error: other.data };
}

// Die Rechnung braucht weder Name noch Strasse: Von der Adresse zaehlt nur der Ort, der die Zone bestimmt.
function quoteDraftOf(args: QuoteOrderArgs): OrderQuoteDraft {
  const { order_type, items } = args;
  if (order_type !== 'delivery') return { order_type, items };
  if (args.delivery_address === undefined) return { order_type, items };
  const { postal_code, city_district } = args.delivery_address;
  return {
    order_type,
    items,
    delivery_address: { postal_code, ...(city_district === undefined ? {} : { city_district }) },
  };
}

// Der naechste Schritt haengt am Fehler: eine Alternative, die Wahl erfragen, oder eine Person (ein Extra ohne Preis
// ist Fehlpflege). Die Rechnung fasst jede fremde Teil-ID als `not_found` zusammen; steht der Artikel auf der Karte, passt
// nur eine Groessen- oder Wahl-ID nicht, und es gilt dasselbe wie in der Artikelpruefung.
async function rejectedLineOf(
  tx: Tx,
  args: QuoteOrderArgs,
  error: OrderLinesError,
  item_index: number,
): Promise<OrderQuoteCheck> {
  const outcome = 'item_rejected';
  switch (error) {
    case 'not_found': {
      const item = await orderableItem(tx, positionAt(args, item_index).item_id);
      return item === null
        ? { outcome, next_step: 'offer_alternative', error, item_index }
        : { outcome: 'part_not_on_item', next_step: 'hand_to_human', item_index };
    }
    case 'item_unavailable': {
      // Die Rechnung prueft „aus“ vor den Wahlen; eine fremde Teil-ID hat aber Vorrang, wie in der Artikelpruefung.
      const position = positionAt(args, item_index);
      const item = await orderableItem(tx, position.item_id);
      if (item !== null && hasForeignPart(item, position)) {
        return { outcome: 'part_not_on_item', next_step: 'hand_to_human', item_index };
      }
      const item_name = (await readSpokenItemNames(tx, [position.item_id])).get(position.item_id);
      return {
        outcome,
        next_step: 'offer_alternative',
        error,
        item_index,
        ...(item_name === undefined ? {} : { item_name }),
      };
    }
    case 'choice_missing':
    case 'choice_conflict': {
      const position = positionAt(args, item_index);
      const item = await orderableItem(tx, position.item_id);
      // Die Rechnung kennt die Gruppen nur von einem Artikel der Karte.
      if (item === null) throw new Error('checkOrderQuote: Wahl fehlt an einem Artikel ohne Karte');
      const choices = checkChoices(item.choice_groups, position.choice_ids ?? []);
      const [first, ...more] = choices.foreign ? [] : choices.open;
      if (first === undefined)
        throw new Error('checkOrderQuote: Wahl abgelehnt ohne offene Gruppe');
      return { outcome, next_step: 'ask_choice', error, item_index, groups: [first, ...more] };
    }
    case 'price_missing':
      return { outcome, next_step: 'hand_to_human', error, item_index };
  }
}

function positionAt(args: QuoteOrderArgs, index: number): QuoteOrderArgs['items'][number] {
  const position = args.items[index];
  if (position === undefined) throw new Error('checkOrderQuote: abgelehnte Stelle ohne Position');
  return position;
}

// Die Rechnung legt „keine Zone“ und „mehrdeutig“ zu „ausserhalb“ zusammen (FA-17). Fuer das Gespraech fragt die
// Pruefung die Zone fein nach, mit derselben Antwort und demselben naechsten Schritt wie die Adresspruefung.
function rejectedPlaceOf(zone: DeliveryZoneCheck): OrderQuoteCheck {
  switch (zone.kind) {
    case 'none':
      return { outcome: 'outside_area', next_step: 'offer_alternative' };
    case 'ambiguous':
      return {
        outcome: 'ambiguous',
        next_step: 'ask_district',
        candidates: zone.places.slice(0, MAX_PLACE_CANDIDATES),
        ...(zone.reason === undefined ? {} : { reason: zone.reason }),
      };
    case 'unavailable':
      return { outcome: 'zone_unavailable', next_step: 'hand_to_human', reason: zone.reason };
    // Die Rechnung lehnte die Adresse eben ab; eine Zone jetzt hiesse, die Pflege aenderte sich dazwischen.
    case 'zone':
      throw new Error('checkOrderQuote: abgelehnte Lieferadresse hat eine Zone');
  }
}

function acceptedOf({ quote }: OrderPreview): OrderQuoteCheck {
  if (!quote.open || !quote.goods.ok || quote.charge === null) {
    throw new Error('checkOrderQuote: angenommenes Urteil ohne Summe');
  }
  const totals = {
    outcome: 'ok',
    next_step: 'proceed',
    lines: quote.goods.lines.map((line, index) => ({
      item_index: index,
      item_name: line.item_name,
      variant_name: line.variant_name,
      quantity: line.quantity,
      line_total_cents: line.line_total_cents,
    })),
    subtotal_cents: quote.goods.subtotal_cents,
    total_cents: quote.charge.computed_total_cents,
  } as const;
  if (quote.order_type !== 'delivery') {
    return { ...totals, order_type: quote.order_type, delivery_fee_cents: null };
  }
  if (isAwaitingPlace(quote.delivery) || !quote.delivery.ok) {
    throw new Error('checkOrderQuote: angenommene Lieferung ohne Zone');
  }
  return {
    ...totals,
    order_type: 'delivery',
    delivery_fee_cents: quote.delivery.terms.delivery_fee_cents,
  };
}

// Mindestwert und Fehlbetrag aus der Rechnung, nie hier gerechnet.
function belowMinimumOf({ quote }: OrderPreview): OrderQuoteCheck {
  if (
    !quote.open ||
    quote.order_type !== 'delivery' ||
    isAwaitingPlace(quote.delivery) ||
    !quote.delivery.ok ||
    !quote.goods.ok ||
    quote.charge === null ||
    quote.charge.kind !== 'delivery' ||
    quote.charge.minimum_order_shortfall_cents <= 0
  ) {
    throw new Error('checkOrderQuote: Mindestbestellwert ohne Fehlbetrag');
  }
  return {
    outcome: 'below_minimum_order',
    next_step: 'offer_alternative',
    subtotal_cents: quote.goods.subtotal_cents,
    min_order_cents: quote.delivery.terms.min_order_cents,
    shortfall_cents: quote.charge.minimum_order_shortfall_cents,
  };
}
