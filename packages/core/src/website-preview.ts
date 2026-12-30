import { sql, type Tx } from '@fluvo/db';
import { DeliveryTermsErrorSchema, isAwaitingPlace, OrderLinesErrorSchema } from '@fluvo/schemas';
import {
  WebsitePreviewInputSchema,
  type WebsitePreviewInput,
  type WebsitePreviewResult,
} from '@fluvo/schemas/site';
import { checkOpeningState } from './check-opening-state.js';
import type { Clock } from './deps.js';
import { isIntakeDeviceReachable } from './intake-device.js';
import { largeOrderVerdict } from './large-order-rule.js';
import { readLargeOrderSettings } from './large-order-settings.js';
import { previewOrder, suggestedMinutesOf, type OrderPreview } from './preview-order.js';
import { TENANT } from './sql-helpers.js';
import { readWebsiteOrderLimits } from './website-order-limits.js';

// Vorschau der Website (ADR 0081 Punkte 5 bis 8): dieselbe Rechnung wie die Vorschau der Annahme und wie das Anlegen,
// dazu, was am Warenkorb oder am Restaurant liegt und die Bestellung spaeter verhindern wuerde. Der Gast soll es
// erfahren, bevor er Name und Rufnummer eintippt. Ein Nein nennt genau einen Grund.
//
// Die Vorschau ist nur Hinweis: `createWebsiteOrder` prueft alles neu. Nicht hier stehen die Grenzen, die an anderen
// Bestellungen haengen (offene je Rufnummer, wartende je Restaurant): Sie aendern sich bis zum Absenden.
//
// Liest nur. Als einziger Aufruf einer eigenen Transaktion verwenden, wie `previewOrder`.
export async function previewWebsiteOrder(
  tx: Tx,
  input: WebsitePreviewInput,
  { now: clock }: Clock,
): Promise<WebsitePreviewResult> {
  const parsed = WebsitePreviewInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const draft = parsed.data;
  const now = clock();

  // Vor dem Tablet: Ausserhalb der Oeffnungszeit ist es ohnehin still, und der Gast soll lesen, wann geoeffnet wird.
  const opening = await checkOpeningState(tx, { now });
  if (opening.outcome === 'closed') {
    const { reopens_at, timezone } = opening;
    return { ok: false, error: 'closed', reopens_at, timezone };
  }
  if (!(await isIntakeDeviceReachable(tx, now))) return { ok: false, error: 'intake_unreachable' };
  // Die Website kennt keine Wunschzeit, der Vorlauf einer Grossbestellung hilft hier also nie.
  const size = { items: draft.items, requestedAt: null };
  if (largeOrderVerdict(size, await readLargeOrderSettings(tx), now) === 'needs_human') {
    return { ok: false, error: 'large_order' };
  }

  const preview = await previewOrder(tx, draft, now, { actor: 'website', suggestCombos: false });
  const { verdict } = preview;
  if (!verdict.ok) {
    // Die Form verlangt bei einer Lieferung den Ort und kennt keine Wunschzeit.
    if ('incomplete' in verdict) throw new Error('previewWebsiteOrder: unvollstaendiges Urteil');
    return refusalOf(preview, verdict.error);
  }
  const priced = pricedOf(preview, await readPickupMinutes(tx));
  const { max_total_cents } = await readWebsiteOrderLimits(tx);
  return priced.total_cents > max_total_cents
    ? { ok: false, error: 'total_limit_exceeded', max_total_cents }
    : priced;
}

async function readPickupMinutes(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pickup_time_minutes: number }>(
    sql`select pickup_time_minutes from tenants where id = ${TENANT}`,
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error('previewWebsiteOrder: Tenant nicht lesbar (kein Tenant-Kontext?)');
  }
  return row.pickup_time_minutes;
}

type Priced = Extract<WebsitePreviewResult, { ok: true }>;
type Refused = Extract<WebsitePreviewResult, { ok: false }>;
type VerdictError = Extract<OrderPreview['verdict'], { error: unknown }>['error'];

// Betraege nur aus der Rechnung. Die Zeit ist die, die das Anlegen zusagt (`suggestedMinutesOf` und das Anlegen nutzen
// beide `promisedMinutesOf`), nicht `time.preselected_minutes`: Dort fehlt, was neben dem Raster der Annahme liegt.
function pricedOf({ quote }: OrderPreview, pickupMinutes: number): Priced {
  if (!quote.open || !quote.goods.ok || quote.charge === null) {
    throw new Error('previewWebsiteOrder: angenommenes Urteil ohne Summe');
  }
  const priced = {
    ok: true,
    lines: quote.goods.lines.map((line) => ({
      item_name: line.item_name,
      variant_name: line.variant_name,
      quantity: line.quantity,
      line_total_cents: line.line_total_cents,
    })),
    subtotal_cents: quote.goods.subtotal_cents,
    total_cents: quote.charge.computed_total_cents,
    promised_minutes: suggestedMinutesOf(quote, pickupMinutes),
  } as const;
  if (quote.order_type !== 'delivery') {
    return { ...priced, order_type: 'pickup', delivery_fee_cents: null };
  }
  if (isAwaitingPlace(quote.delivery) || !quote.delivery.ok) {
    throw new Error('previewWebsiteOrder: angenommene Lieferung ohne Zone');
  }
  const { delivery_fee_cents } = quote.delivery.terms;
  return { ...priced, order_type: 'delivery', delivery_fee_cents };
}

function refusalOf(preview: OrderPreview, error: VerdictError): Refused {
  const { quote } = preview;
  const place = DeliveryTermsErrorSchema.safeParse(error);
  if (place.success) return { ok: false, error: place.data };
  if (OrderLinesErrorSchema.safeParse(error).success) {
    if (quote.goods.ok) throw new Error('previewWebsiteOrder: Position abgelehnt ohne Stelle');
    return { ok: false, error: quote.goods.error, item_index: quote.goods.item_index };
  }
  if (error === 'below_minimum_order') return belowMinimumOf(preview);
  // Preise ausserhalb dessen, was eine Bestellung tragen kann.
  if (error === 'invalid_input') return { ok: false, error };
  // Geschlossen steht oben fest; Kombi, Wunschzeit und Handsumme kennt die Form nicht. Ein neuer Code faellt laut auf.
  throw new Error('previewWebsiteOrder: Urteil ohne Zweig');
}

// Mindestwert und Fehlbetrag aus der Rechnung, nie hier gerechnet.
function belowMinimumOf({ quote }: OrderPreview): Refused {
  if (
    !quote.open ||
    quote.order_type !== 'delivery' ||
    isAwaitingPlace(quote.delivery) ||
    !quote.delivery.ok ||
    !quote.goods.ok ||
    quote.charge?.kind !== 'delivery'
  ) {
    throw new Error('previewWebsiteOrder: Mindestbestellwert ohne Lieferung');
  }
  return {
    ok: false,
    error: 'below_minimum_order',
    subtotal_cents: quote.goods.subtotal_cents,
    min_order_cents: quote.delivery.terms.min_order_cents,
    shortfall_cents: quote.charge.minimum_order_shortfall_cents,
  };
}
