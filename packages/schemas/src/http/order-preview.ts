import { z } from 'zod';
import {
  ComboChoiceErrorSchema,
  ComboRejectionSchema,
  CreateOrderDeliveryInputSchema,
  CreateOrderErrorSchema,
  CreateOrderItemSchema,
  CreateOrderPickupInputSchema,
  CreateOrderTakeawayInputSchema,
  MAX_ORDER_POSITIONS,
  MAX_ORDER_TOTAL_CENTS,
  orderPositionsSchema,
} from '../create-order.js';
import { BusinessDateSchema } from '../business-date.js';
import { hasNoRepeats, isAscending, refineComboGroupSums } from '../combo-group-rule.js';
import { DeliveryAddressSchema } from '../delivery-address.js';
import { DeliveryZoneSchema } from '../delivery-zone.js';
import { NonNegativeCentsSchema, PositiveCentsSchema } from '../money.js';
import { OfferObjectSchema } from '../offer.js';
import { MAX_COMBO_PIECES, MAX_COMBO_SUGGESTIONS } from '../offer-combo.js';
import {
  FrozenComboNameSchema,
  OfferSnapshotSchema,
  OrderItemSchema,
  refineCreditWithinExtras,
  refineOfferBelowListPrice,
  RemovalSnapshotSchema,
} from '../order.js';
import { OrderIdSchema } from '../order-id.js';
import { ComputedTotalShape } from '../order-event.js';
import { RequestedTimeDraftSchema } from '../order-time.js';
import { OrderTypeSchema } from '../order-type.js';

// Vorschau einer Bestellung (`POST /api/orders/preview`, ADR 0040): die Rechnung, die `createOrder`
// auch rechnet, ohne etwas anzulegen. Die Vorschau ist nur Hinweis — `createOrder` rechnet beim Anlegen
// immer neu, eine Rechnung des Clients geht nie ins Urteil. Diese Datei ist die eine Definition der
// Rechnung: Der Kern bezieht seine Typen (`OrderQuote` und Teile) per `z.infer` von hier.

// --- Eingabe ---------------------------------------------------------------------------------------

// Dieselben Positionen wie beim Anlegen, ohne Positionsnotiz: die Notiz ist Klasse a und fuer die
// Rechnung ohne Belang.
const QuoteItemsSchema = orderPositionsSchema(CreateOrderItemSchema.omit({ note: true }).strict());

// Von der Adresse nur, was die Zone bestimmt; Strasse, Hausnummer und Etage sind Fremdfelder.
const QuoteAddressSchema = DeliveryAddressSchema.pick({
  postal_code: true,
  city_district: true,
}).strict();

const QUOTE_FIELDS = { order_type: true, manual_total_cents: true, combos: true } as const;
const QuoteRequestedTime = RequestedTimeDraftSchema.optional();

// Die Wunschzeit einer Vorbestellung rechnet mit (Oeffnungszeit zur Wunschzeit statt jetzt, ADR 0040, Nachtrag
// 2026-11-05); die gewaehlte Dauer aendert keinen Betrag und fehlt deshalb.
// Aus der createOrder-Eingabe abgeleitet: Bestellart und gesetzter Gesamtpreis von dort, Positionen
// und Adresse enger. Alles, was der Server setzt (Tenant, Rolle, Akteur, Kanal, Uhr, Zeitzone), und
// alle Personendaten fehlen. Den gesetzten Gesamtpreis darf nur eine Person geben (ADR 0048): Die Route
// hat immer eine Sitzung einer Person. Ein kuenftiger Voice-Weg bekommt eine eigene Eingangsform ohne
// das Feld. Bei Lieferung darf die Adresse fehlen, solange kein Ort gewaehlt ist (ADR 0040, Nachtrag
// 2026-11-03); `null` ist kein Ort. Anlegen verlangt sie weiter, die volle Eingabe bleibt zuweisbar.
export const QuotePickupDraftSchema = CreateOrderPickupInputSchema.pick(QUOTE_FIELDS)
  .extend({ items: QuoteItemsSchema, requested_time: QuoteRequestedTime })
  .strict();
export const QuoteTakeawayDraftSchema = CreateOrderTakeawayInputSchema.pick(QUOTE_FIELDS)
  .extend({ items: QuoteItemsSchema, requested_time: QuoteRequestedTime })
  .strict();
export const QuoteDeliveryDraftSchema = CreateOrderDeliveryInputSchema.pick(QUOTE_FIELDS)
  .extend({
    items: QuoteItemsSchema,
    delivery_address: QuoteAddressSchema.optional(),
    requested_time: QuoteRequestedTime,
  })
  .strict();
export const OrderQuoteDraftSchema = z.discriminatedUnion('order_type', [
  QuotePickupDraftSchema,
  QuoteTakeawayDraftSchema,
  QuoteDeliveryDraftSchema,
]);
export type OrderQuoteDraft = z.infer<typeof OrderQuoteDraftSchema>;

// Vorschau beim Aendern einer Bestellung (ADR 0022, Nachtrag 2026-11-13): welche Positionen der Eingabe unberuehrt
// sind und aus welcher Zeile der genannten Fassung sie stammen. Der Server rechnet sie wie beim Speichern aus der
// eingefrorenen Zeile statt aus der Karte, damit Vorschau und Speichern dieselbe Summe nennen. Von der Position der
// Eingabe zaehlen dann nur Menge und Gericht (fuer die Summe je Gericht), nie Groesse oder Extras.
export const AmendPreviewContextSchema = z
  .object({
    order_id: OrderIdSchema,
    expected_revision: z.number().int().positive(),
    carried: z
      .array(
        z
          .object({
            // Stelle (0-basiert) in `items`.
            item_index: z
              .number()
              .int()
              .nonnegative()
              .max(MAX_ORDER_POSITIONS - 1),
            from_position_no: z.number().int().positive(),
          })
          .strict(),
      )
      .max(MAX_ORDER_POSITIONS)
      .readonly(),
  })
  .strict()
  // Am Kontext selbst, nicht erst am Body: Auch wer den Kern direkt ruft, zaehlt so nie eine eingefrorene Zeile
  // doppelt und belegt nie eine Stelle der Eingabe zweimal.
  .superRefine(({ carried }, ctx) => {
    const indexes = new Set<number>();
    const positions = new Set<number>();
    carried.forEach((line, at) => {
      if (indexes.has(line.item_index)) {
        ctx.addIssue({
          code: 'custom',
          path: ['carried', at, 'item_index'],
          message: 'position carried twice',
        });
      }
      if (positions.has(line.from_position_no)) {
        ctx.addIssue({
          code: 'custom',
          path: ['carried', at, 'from_position_no'],
          message: 'a position can be carried only once',
        });
      }
      indexes.add(line.item_index);
      positions.add(line.from_position_no);
    });
  });
export type AmendPreviewContext = z.infer<typeof AmendPreviewContextSchema>;

const PreviewAmend = AmendPreviewContextSchema.optional();

// Body von `POST /api/orders/preview`: der Entwurf der Rechnung, beim Aendern zusaetzlich mit `amend`. Jeder
// Entwurf ohne `amend` ist ein gueltiger Body; `createOrder` und die Rechnung kennen das Feld nicht.
export const OrderPreviewBodySchema = z
  .discriminatedUnion('order_type', [
    QuotePickupDraftSchema.extend({ amend: PreviewAmend }).strict(),
    QuoteTakeawayDraftSchema.extend({ amend: PreviewAmend }).strict(),
    QuoteDeliveryDraftSchema.extend({ amend: PreviewAmend }).strict(),
  ])
  .superRefine(({ items, amend }, ctx) => {
    if (amend === undefined) return;
    // Nur was die Positionen daneben braucht; Doppelte lehnt der Kontext selbst ab.
    amend.carried.forEach((carried, at) => {
      if (carried.item_index < items.length) return;
      ctx.addIssue({
        code: 'custom',
        path: ['amend', 'carried', at, 'item_index'],
        message: 'no such position',
      });
    });
  });
export type OrderPreviewBody = z.infer<typeof OrderPreviewBodySchema>;

// --- Rechnung --------------------------------------------------------------------------------------

export const DeliveryTermsErrorSchema = CreateOrderErrorSchema.extract([
  'outside_delivery_area',
  'delivery_unavailable',
]);
export type DeliveryTermsError = z.infer<typeof DeliveryTermsErrorSchema>;

export const OrderLinesErrorSchema = CreateOrderErrorSchema.extract([
  'not_found',
  'item_unavailable',
  'price_missing',
  'choice_missing',
  'choice_conflict',
]);
export type OrderLinesError = z.infer<typeof OrderLinesErrorSchema>;

// Nur die Codes, die das Urteil ueber eine Rechnung kennt. `closed` gehoert zu keinem Teil der Rechnung:
// Die Oeffnungszeit ist unabhaengig von Bestellart und Zone.
export const OrderPreviewErrorSchema = CreateOrderErrorSchema.extract([
  'closed',
  ...DeliveryTermsErrorSchema.options,
  ...OrderLinesErrorSchema.options,
  'below_minimum_order',
  'invalid_input',
  'manual_total_exceeds_limit',
  'requested_time_past',
  ...ComboChoiceErrorSchema.options,
]);
export type OrderPreviewError = z.infer<typeof OrderPreviewErrorSchema>;

// Werte der Zone: Zone, Gebuehr und Mindestbestellwert werden in die Bestellung eingefroren, Name und
// Lieferzeit nur angezeigt. Gebuehr und Mindestbestellwert sind hier immer gesetzt (sonst
// `delivery_unavailable`); eine nicht gepflegte Lieferzeit bleibt `null` („keine Angabe").
export const DeliveryTermsSchema = z
  .object({
    zone_id: DeliveryZoneSchema.shape.id,
    zone_name: DeliveryZoneSchema.shape.name,
    delivery_fee_cents: DeliveryZoneSchema.shape.delivery_fee_cents.unwrap(),
    min_order_cents: DeliveryZoneSchema.shape.min_order_cents.unwrap(),
    delivery_time_minutes: DeliveryZoneSchema.shape.delivery_time_minutes,
  })
  .strict();
export type DeliveryTerms = z.infer<typeof DeliveryTermsSchema>;

const KnownZoneSchema = z.object({ ok: z.literal(true), terms: DeliveryTermsSchema }).strict();
const RejectedZoneSchema = z
  .object({ ok: z.literal(false), error: DeliveryTermsErrorSchema })
  .strict();
// Noch kein Ort gewaehlt: Die Zone wurde nie bestimmt, das ist keine Ablehnung. Ohne Zone gibt es weder
// Gebuehr noch Mindestbestellwert (ADR 0040, Nachtrag 2026-11-03).
export const AwaitingPlaceSchema = z.object({ awaiting_place: z.literal(true) }).strict();
export type AwaitingPlace = z.infer<typeof AwaitingPlaceSchema>;
export const QuoteDeliverySchema = z.union([
  KnownZoneSchema,
  RejectedZoneSchema,
  AwaitingPlaceSchema,
]);
export type QuoteDelivery = z.infer<typeof QuoteDeliverySchema>;

export function isAwaitingPlace(delivery: QuoteDelivery): delivery is AwaitingPlace {
  return 'awaiting_place' in delivery;
}

// Bepreiste Position in Beleg-Form, wie sie eingefroren wird. Gleiche Felder kommen aus der
// gespeicherten Position (`OrderItemSchema`). Die Namen ohne `_snapshot` sind die des Kerns
// (`FrozenOrderLine`): die Vorschau zeigt, was eingefroren wuerde, noch keinen gespeicherten Beleg.
// Strenger als die Zeile: Artikelnummer, Variante und Steuer sind in der Rechnung immer bestimmt
// (`null` heisst „keine"), nie nur optional.
const ITEM = OrderItemSchema.shape;
export const QuoteLineSchema = z
  .object({
    item_name: ITEM.item_name_snapshot,
    item_number: z.string().nullable(),
    variant_name: z.string().nullable(),
    quantity: ITEM.quantity,
    unit_price_cents: ITEM.unit_price_cents,
    tax_rate: ITEM.tax_rate,
    // Preis eines Stuecks mit Extras und Ausgleich, ohne Menge. Nur Anzeige, nie Teil der gespeicherten
    // Position: Der Einzelpreis oben enthaelt die Extras nicht (ADR 0040, Nachtrag 2026-11-03).
    piece_total_cents: NonNegativeCentsSchema,
    line_total_cents: ITEM.line_total_cents,
    tax_cents: NonNegativeCentsSchema,
    // Die Wahl je Gruppe mit ihrem Aufpreis; der Stueckpreis oben enthaelt ihn (ADR 0055).
    choices_snapshot: ITEM.choices_snapshot.readonly(),
    options_snapshot: ITEM.options_snapshot.readonly(),
    // Weggelassenes mit dem Ausgleich je Stueck, gekappt gegen die Extras der Groesse. Der Stueckpreis oben
    // ist schon um ihn gemindert (ADR 0049).
    removals_snapshot: z.array(RemovalSnapshotSchema).readonly(),
    credit_cents: NonNegativeCentsSchema,
    // Angebot, das den Einzelpreis bestimmt, mit Kopie des Namens und dem Kartenpreis der Variante; `null` ohne
    // Angebot. Pflicht ohne Vorgabewert wie im Detail (ADR 0065 Punkt 4): Vorschau und Beleg nennen denselben Stand.
    offer: OfferSnapshotSchema.nullable(),
  })
  .strict()
  // Nur die Kappung und das Angebot, nicht die ganze Zeile: Diese Antwort rechnet der Server eben erst und friert sie
  // nicht ein. Den Beleg sichern `OrderItemSchema` und das Detail. Die Annahme zeigt die Beträge hier nur an.
  .superRefine((line, ctx) => {
    refineCreditWithinExtras(line.options_snapshot, line.credit_cents, ctx);
    refineOfferBelowListPrice(
      line.unit_price_cents,
      line.offer?.list_price_cents ?? null,
      ['offer', 'list_price_cents'],
      ctx,
    );
  });
export type QuoteLine = z.infer<typeof QuoteLineSchema>;

// Summe der Zeilenbetraege eines Gerichts. Nur Anzeige (ADR 0040, Nachtrag 2026-11-03).
export const ItemTotalSchema = z
  .object({ item_id: z.uuid(), total_cents: NonNegativeCentsSchema })
  .strict();
export type ItemTotal = z.infer<typeof ItemTotalSchema>;

export const PricedGoodsSchema = z
  .object({
    ok: z.literal(true),
    lines: z.array(QuoteLineSchema).readonly(),
    // Je Gericht einmal, in der Reihenfolge des ersten Auftretens.
    item_totals: z.array(ItemTotalSchema).readonly(),
    // Warenwert ohne Gebuehr.
    subtotal_cents: NonNegativeCentsSchema,
    tax_cents: NonNegativeCentsSchema,
  })
  .strict();
export type PricedGoods = z.infer<typeof PricedGoodsSchema>;

export const RejectedGoodsSchema = z
  .object({
    ok: z.literal(false),
    error: OrderLinesErrorSchema,
    // Stelle (0-basiert) der ersten abgelehnten Position.
    item_index: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_ORDER_POSITIONS - 1),
  })
  .strict();
export type RejectedGoods = z.infer<typeof RejectedGoodsSchema>;

const ChargeShape = {
  // Warenwert plus Gebuehr der Zone (bei Abholen/Mitnehmen gleich dem Warenwert). Berechnet, nie der
  // zahlbare Betrag: der steht bei einem gesetzten Gesamtpreis in `manual_total` (ADR 0048).
  ...ComputedTotalShape,
  // Obergrenzen fuer Einzelpreis und Gesamtsumme mit Gebuehr ueberschritten.
  exceeds_limits: z.boolean(),
} as const;
// Die Art ist Pflicht: ohne sie waere eine Lieferungs-Summe auch einer Abholung zuweisbar. Ohne Zone
// gibt es keinen Mindestbestellwert, also keinen Fehlbetrag.
export const CollectChargeSchema = z
  .object({ kind: z.literal('collect'), ...ChargeShape })
  .strict();
export type CollectCharge = z.infer<typeof CollectChargeSchema>;
export const DeliveryChargeSchema = z
  .object({
    kind: z.literal('delivery'),
    ...ChargeShape,
    // Fehlbetrag zum Mindestbestellwert (Warenwert ohne Gebuehr, FA-01); 0 = erreicht. Nur Anzeige —
    // das Urteil prueft den Mindestbestellwert selbst gegen die Zone.
    minimum_order_shortfall_cents: NonNegativeCentsSchema,
  })
  .strict();
export type DeliveryCharge = z.infer<typeof DeliveryChargeSchema>;

const CollectTypeSchema = OrderTypeSchema.exclude(['delivery']);
const CLOCK = /^\d{2}:\d{2}$/;
// Auch ein fertiger Wert mit Lieferteil ist keine Abholung.
const NoDelivery = z.never().optional();

const Open = { open: z.literal(true) } as const;
// Geschlossen ist die oberste Unterscheidung (ADR 0040, Nachtrag 2026-11-03). `reopens_at`: UTC, die
// Anzeige rechnet in die Zeitzone des Tenants um; `null`, wenn im Vorausblick keine Oeffnung liegt.
const Closed = { open: z.literal(false), reopens_at: z.iso.datetime().nullable() } as const;

// Der geschlossene Zweig auch einzeln, damit andere Lesewege dieselbe Form nutzen (Inhaber-Uebersicht).
export const ClosedOpeningStateSchema = z.object(Closed).strict();
export const OpeningStateSchema = z.union([z.object(Open).strict(), ClosedOpeningStateSchema]);
export type OpeningState = z.infer<typeof OpeningStateSchema>;

// Die flache Rechnung: Summe (`charge`) nur, wenn sie vollstaendig ist — alle Positionen bepreist und
// bei Lieferung die Zone bekannt. `charge !== null` grenzt beim Lesen auf die vollstaendigen Zustaende
// ein; die Union laesst andere Zustaende auch beim Erzeugen nicht zu. Ohne Ort bleibt vom Betrag nur der
// Warenwert in `goods`; er ist keine Endsumme. Ist geschlossen, wird die Zone nie bestimmt: Eine Lieferung
// hat dann keinen Lieferteil und keine Summe, Abholung und Mitnehmen behalten ihre.
export const OrderQuoteSchema = z.union([
  z
    .object({
      ...Closed,
      order_type: CollectTypeSchema,
      goods: RejectedGoodsSchema,
      charge: z.null(),
      delivery: NoDelivery,
    })
    .strict(),
  z
    .object({
      ...Closed,
      order_type: CollectTypeSchema,
      goods: PricedGoodsSchema,
      charge: CollectChargeSchema,
      delivery: NoDelivery,
    })
    .strict(),
  z
    .object({
      ...Closed,
      order_type: z.literal('delivery'),
      goods: z.union([PricedGoodsSchema, RejectedGoodsSchema]),
      charge: z.null(),
      delivery: NoDelivery,
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: CollectTypeSchema,
      goods: RejectedGoodsSchema,
      charge: z.null(),
      delivery: NoDelivery,
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: CollectTypeSchema,
      goods: PricedGoodsSchema,
      charge: CollectChargeSchema,
      delivery: NoDelivery,
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: z.literal('delivery'),
      delivery: RejectedZoneSchema,
      goods: z.union([PricedGoodsSchema, RejectedGoodsSchema]),
      charge: z.null(),
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: z.literal('delivery'),
      delivery: AwaitingPlaceSchema,
      goods: z.union([PricedGoodsSchema, RejectedGoodsSchema]),
      charge: z.null(),
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: z.literal('delivery'),
      delivery: KnownZoneSchema,
      goods: RejectedGoodsSchema,
      charge: z.null(),
    })
    .strict(),
  z
    .object({
      ...Open,
      order_type: z.literal('delivery'),
      delivery: KnownZoneSchema,
      goods: PricedGoodsSchema,
      charge: DeliveryChargeSchema,
    })
    .strict(),
]);
export type OrderQuote = z.infer<typeof OrderQuoteSchema>;

// --- Antwort ---------------------------------------------------------------------------------------

// Warum noch nicht geurteilt werden kann. Kein Fehlercode: `createOrder` spricht das nie aus, seine
// Eingabe traegt immer eine Adresse.
export const PreviewIncompleteReasonSchema = z.enum([
  'delivery_place_missing',
  // Vorbestellung, zu der erst der Tag gewaehlt ist: Alles uebrige waere angenommen.
  'requested_time_missing',
]);
export type PreviewIncompleteReason = z.infer<typeof PreviewIncompleteReasonSchema>;

// Urteil ueber die Rechnung: ok, der Code, mit dem `createOrder` jetzt ablehnen wuerde, oder noch nicht
// beurteilbar. Keine diskriminierte Union: zwei Glieder tragen `ok: false`.
export const OrderPreviewVerdictSchema = z.union([
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), error: OrderPreviewErrorSchema }).strict(),
  z.object({ ok: z.literal(false), incomplete: PreviewIncompleteReasonSchema }).strict(),
]);
export type OrderPreviewVerdict = z.infer<typeof OrderPreviewVerdictSchema>;

function isDeliveryTermsError(code: OrderPreviewError): code is DeliveryTermsError {
  return DeliveryTermsErrorSchema.safeParse(code).success;
}
function isOrderLinesError(code: OrderPreviewError): code is OrderLinesError {
  return OrderLinesErrorSchema.safeParse(code).success;
}

// --- Zeit -------------------------------------------------------------------------------------------

// Ein Oeffnungsfenster als Wanduhr des Restaurants, `close` vor `open` geht ueber Mitternacht.
export const OpeningWindowTextSchema = z
  .object({ open: z.string().regex(CLOCK), close: z.string().regex(CLOCK) })
  .strict();
export type OpeningWindowText = z.infer<typeof OpeningWindowTextSchema>;

// Ein Tag ohne Fenster: was das Datum sperrt. Eine Sonderzeit ohne Fenster heisst wie der Ruhetag.
export const RestDayReasonSchema = z.enum(['ruhetag', 'urlaub', 'feiertag']);
export type RestDayReason = z.infer<typeof RestDayReasonSchema>;

// Was der Server zu Datum und Uhrzeit sagt; das Tablet zeigt nur an (FA-05 1c).
export const RequestedTimeStateSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('ok'),
      // Das Fenster, das die Wunschzeit traegt; es kann vom Vortag kommen.
      window: OpeningWindowTextSchema,
      due_at: z.iso.datetime(),
      business_date: BusinessDateSchema,
    })
    .strict(),
  z
    .object({ state: z.literal('time_missing'), hours: z.array(OpeningWindowTextSchema).min(1) })
    .strict(),
  z.object({ state: z.literal('rest_day'), reason: RestDayReasonSchema }).strict(),
  z.object({ state: z.literal('closed'), hours: z.array(OpeningWindowTextSchema).min(1) }).strict(),
  z
    .object({
      state: z.literal('past'),
      field: z.enum(['date', 'time']),
      server_time: z.iso.datetime(),
    })
    .strict(),
]);
export type RequestedTimeState = z.infer<typeof RequestedTimeStateSchema>;

// Zeit-Abschnitt der Annahme: Raster der Bestellart und der Wert zum Vorauswaehlen, dazu die Oeffnung JETZT,
// getrennt von der Oeffnung in der Rechnung: Bei einer Vorbestellung gilt dort die Wunschzeit.
// `preselected_minutes`: der Zonenwert bzw. der Abhol-Zeitwert, wenn er auf dem Raster liegt; nie gerundet, sonst
// `null`.
export const OrderTimeChoiceSchema = z
  .object({
    now: OpeningStateSchema,
    raster_minutes: z.array(z.number().int().positive()),
    preselected_minutes: z.number().int().positive().nullable(),
    requested: RequestedTimeStateSchema.nullable(),
  })
  .strict();
export type OrderTimeChoice = z.infer<typeof OrderTimeChoiceSchema>;

// Gesetzter Gesamtpreis neben der berechneten Summe: `total_cents` ist der zahlbare Betrag.
export const PreviewManualTotalSchema = z
  .object({ total_cents: NonNegativeCentsSchema, ...ComputedTotalShape })
  .strict();
export type PreviewManualTotal = z.infer<typeof PreviewManualTotalSchema>;

// Ein Kombi-Vorschlag (ADR 0065 Punkt 6): nur ein Hinweis fuer die Annahme, er aendert keinen Preis; gewaehlt wird
// eine Kombi ausdruecklich. `item_indexes`: je Stueck der Kombi die Stelle (0-basiert) der Position in der Rechnung,
// aufsteigend; eine Position steht so oft darin, wie die Kombi Stuecke von ihr nimmt. `needs_split`: Eine benutzte
// Position hat Menge > 1 und muss vor der Wahl aufgeteilt werden. `combo_total_cents`: was diese Stuecke mit Kombi
// kosten (Kombipreis plus Wahl, bezahlte Belaege und Extras, minus Ausgleich); `regular_total_cents`: was sie ohne
// Kombi kosten (mit Tagespreis); `saving_cents` die Differenz, immer positiv.
export const ComboSuggestionSchema = z
  .object({
    offer_id: OfferObjectSchema.shape.id,
    name: OfferObjectSchema.shape.name,
    item_indexes: z
      .array(
        z
          .number()
          .int()
          .nonnegative()
          .max(MAX_ORDER_POSITIONS - 1),
      )
      .min(1)
      .max(MAX_COMBO_PIECES)
      .readonly(),
    needs_split: z.boolean(),
    combo_total_cents: NonNegativeCentsSchema,
    regular_total_cents: NonNegativeCentsSchema,
    saving_cents: PositiveCentsSchema,
  })
  .strict()
  .refine((s) => isAscending(s.item_indexes), {
    message: 'positions out of order',
    path: ['item_indexes'],
  })
  .refine((s) => s.regular_total_cents - s.combo_total_cents === s.saving_cents, {
    message: 'saving is not the difference of the totals',
    path: ['saving_cents'],
  });
export type ComboSuggestion = z.infer<typeof ComboSuggestionSchema>;

// Die Vorschlaege muessen zu den Positionen der Rechnung passen: nur bei bepreisten Waren, jede Stelle eine Position,
// von keiner mehr Stuecke als ihre Menge, und `needs_split` genau dann, wenn eine benutzte Position Menge > 1 hat.
function suggestionMismatch(
  suggestions: readonly ComboSuggestion[],
  goods: OrderQuote['goods'],
): string | null {
  if (suggestions.length === 0) return null;
  if (!goods.ok) return 'combo suggestion next to a rejected position';
  const used = new Map<number, number>();
  for (const suggestion of suggestions) {
    for (const index of suggestion.item_indexes) used.set(index, (used.get(index) ?? 0) + 1);
    const lines = suggestion.item_indexes.map((index) => goods.lines[index]);
    if (lines.some((line) => line === undefined)) return 'combo suggestion for an unknown position';
    if (suggestion.needs_split !== lines.some((line) => line?.quantity !== 1)) {
      return 'split flag does not match the positions';
    }
  }
  for (const [index, pieces] of used) {
    if (pieces > (goods.lines[index]?.quantity ?? 0)) return 'more pieces than the position has';
  }
  return null;
}

// Ein Stueck einer gewaehlten Kombi auf seiner Position: Kartenpreis der Variante und Anteil am Kombipreis, der auf der
// Zeile der Rechnung als Einzelpreis steht. Ein Gericht mit Kartenpreis 0 bekommt nie einen Anteil.
const ChosenComboPieceShape = {
  item_index: z
    .number()
    .int()
    .nonnegative()
    .max(MAX_ORDER_POSITIONS - 1),
  list_price_cents: NonNegativeCentsSchema,
  share_cents: NonNegativeCentsSchema,
} as const;

// Kopf einer gewaehlten Kombi: Gruppe je Fassung mit Angebot, Kopie des Namens, Kombipreis und Summe der Kartenpreise.
const ChosenComboHeadShape = {
  group_no: z.number().int().positive(),
  offer_id: OfferObjectSchema.shape.id,
  name: FrozenComboNameSchema,
  combo_price_cents: PositiveCentsSchema,
  list_price_sum_cents: PositiveCentsSchema,
} as const;

// Die Anteile ergeben genau den Kombipreis, die Kartenpreise genau die Summe, der Kombipreis liegt darunter, und jede
// Position steht einmal, aufsteigend.
function refineChosenGroup(
  group: z.infer<z.ZodObject<typeof ChosenComboHeadShape>> & {
    readonly pieces: readonly z.infer<z.ZodObject<typeof ChosenComboPieceShape>>[];
  },
  ctx: z.core.$RefinementCtx,
): void {
  refineComboGroupSums(group, group.pieces, 'pieces', ctx);
  const indexes = group.pieces.map((p) => p.item_index);
  if (!isAscending(indexes) || !hasNoRepeats(indexes)) {
    ctx.addIssue({
      code: 'custom',
      path: ['pieces'],
      message: 'positions out of order or twice',
    });
  }
}

// Eine gewaehlte Kombi, wie `createOrder` sie einfriert (ADR 0065, Nachtrag 2026-11-19), mit ihren Stuecken nach
// Position. Die Form des Kerns beim Waehlen und Einfrieren.
export const ChosenComboGroupSchema = z
  .object({
    ...ChosenComboHeadShape,
    pieces: z
      .array(z.object(ChosenComboPieceShape).strict())
      .min(1)
      .max(MAX_COMBO_PIECES)
      .readonly(),
  })
  .strict()
  .superRefine(refineChosenGroup);
export type ChosenComboGroup = z.infer<typeof ChosenComboGroupSchema>;

// Ergebnis der Wahl im Kern: die Gruppen in der Reihenfolge der Wahl (Nummer ab 1), leer ohne Wahl, oder die erste
// abgelehnte Wahl. Gerechnet wird eine Wahl nur, wenn alle Positionen bepreist sind.
export const ChosenCombosSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      groups: z.array(ChosenComboGroupSchema).max(MAX_ORDER_POSITIONS).readonly(),
    })
    .strict(),
  ComboRejectionSchema,
]);
export type ChosenCombos = z.infer<typeof ChosenCombosSchema>;

// Wie die Vorschau eine gewaehlte Kombi nennt: je Stueck dazu `on_top_cents`, was seine Zeile zum Anteil obendrauf
// traegt (Wahl, bezahlte Belaege und Extras, abzueglich Ausgleich), also `line_total_cents − share_cents` der Zeile —
// wie das Detail (`FrozenComboPartSchema`). Der Server nennt es, damit der Zettel nichts rechnet.
export const PreviewComboGroupSchema = z
  .object({
    ...ChosenComboHeadShape,
    pieces: z
      .array(z.object({ ...ChosenComboPieceShape, on_top_cents: NonNegativeCentsSchema }).strict())
      .min(1)
      .max(MAX_COMBO_PIECES)
      .readonly(),
  })
  .strict()
  .superRefine(refineChosenGroup);
export type PreviewComboGroup = z.infer<typeof PreviewComboGroupSchema>;

export const PreviewChosenCombosSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      groups: z.array(PreviewComboGroupSchema).max(MAX_ORDER_POSITIONS).readonly(),
    })
    .strict(),
  ComboRejectionSchema,
]);
export type PreviewChosenCombos = z.infer<typeof PreviewChosenCombosSchema>;

function isComboChoiceError(code: OrderPreviewError): boolean {
  return ComboChoiceErrorSchema.safeParse(code).success;
}

// Die gewaehlten Gruppen muessen zu den Zeilen der Rechnung passen und das Urteil zur Wahl: Jedes Stueck liegt auf
// einer eigenen Zeile mit Menge 1, ohne Tagespreis, mit dem Anteil als Einzelpreis; eine abgelehnte Wahl steht nur
// neben bepreisten Waren und nie neben einem angenommenen Urteil.
function chosenMismatch(
  chosen: PreviewChosenCombos,
  goods: OrderQuote['goods'],
  verdict: OrderPreviewVerdict,
): string | null {
  if (!chosen.ok) {
    if (!goods.ok) return 'combo rejection next to a rejected position';
    if (verdict.ok) return 'combo rejection next to an accepted verdict';
  }
  if (!verdict.ok && 'error' in verdict && isComboChoiceError(verdict.error)) {
    if (chosen.ok || chosen.error !== verdict.error) return 'combo verdict without the rejection';
  }
  if (!chosen.ok || chosen.groups.length === 0) return null;
  if (!goods.ok) return 'combo groups next to a rejected position';
  const bound = new Set<number>();
  for (const [at, group] of chosen.groups.entries()) {
    if (group.group_no !== at + 1) return 'combo groups not numbered in order';
    for (const piece of group.pieces) {
      const line = goods.lines[piece.item_index];
      if (line === undefined) return 'combo piece for an unknown position';
      if (bound.has(piece.item_index)) return 'position in two combo groups';
      bound.add(piece.item_index);
      if (
        line.quantity !== 1 ||
        line.offer !== null ||
        line.unit_price_cents !== piece.share_cents ||
        line.line_total_cents - piece.share_cents !== piece.on_top_cents
      ) {
        return 'combo piece does not match its line';
      }
    }
  }
  return null;
}

// Das Urteil muss zur Rechnung passen, sonst widerspraeche die Antwort sich selbst (z. B. „angenommen"
// ohne Summe). Geprueft werden nur notwendige Bedingungen — die Rechenregeln selbst stehen allein im
// Kern (`createOrderVerdict`).
// `contact_name_expected`: ob fuer diese Bestellart bei diesem Tenant ein Name erwartet wird. Nur
// Hinweis fuer die Oberflaeche, nie Teil des Urteils — ein fehlender Name sperrt nicht (Q62).
// `manual_total`: der gesetzte Gesamtpreis, nur wenn er angenommen ist und von der berechneten Summe
// abweicht; sonst `null` (auch bei jeder Ablehnung).
export const OrderPreviewResponseSchema = z
  .object({
    quote: OrderQuoteSchema,
    verdict: OrderPreviewVerdictSchema,
    contact_name_expected: z.boolean(),
    manual_total: PreviewManualTotalSchema.nullable(),
    time: OrderTimeChoiceSchema,
    combo_suggestions: z.array(ComboSuggestionSchema).max(MAX_COMBO_SUGGESTIONS).readonly(),
    // Die ausdrueckliche Wahl (ADR 0065 Punkt 6): die Gruppen, mit denen die Rechnung oben rechnet, oder die abgelehnte
    // Wahl; dann rechnet die Rechnung ohne Kombi.
    chosen_combos: PreviewChosenCombosSchema,
  })
  .strict()
  .superRefine(({ quote, combo_suggestions: suggestions }, ctx) => {
    const problem = suggestionMismatch(suggestions, quote.goods);
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', path: ['combo_suggestions'], message: problem });
    }
  })
  .superRefine(({ quote, verdict, chosen_combos: chosen }, ctx) => {
    const problem = chosenMismatch(chosen, quote.goods, verdict);
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', path: ['chosen_combos'], message: problem });
    }
  })
  .superRefine(({ quote, verdict, manual_total: manualTotal }, ctx) => {
    const mismatch = (message: string) =>
      ctx.addIssue({ code: 'custom', path: ['verdict'], message });
    if (manualTotal !== null) {
      const manualMismatch = (message: string) =>
        ctx.addIssue({ code: 'custom', path: ['manual_total'], message });
      // Fehlt nur noch die Uhrzeit, ist alles uebrige angenommen; der Betrag bleibt stehen.
      const onlyTimeMissing =
        !verdict.ok && 'incomplete' in verdict && verdict.incomplete === 'requested_time_missing';
      if (!verdict.ok && !onlyTimeMissing) manualMismatch('manual total next to a rejection');
      if (quote.charge === null) manualMismatch('manual total without a charge');
      else if (manualTotal.computed_total_cents !== quote.charge.computed_total_cents) {
        manualMismatch('computed total differs from the charge');
      }
      if (manualTotal.total_cents === manualTotal.computed_total_cents) {
        manualMismatch('manual total equal to the computed total');
      }
      if (manualTotal.total_cents > MAX_ORDER_TOTAL_CENTS) {
        manualMismatch('manual total over the limit');
      }
    }
    // Geschlossen und das Urteil `closed` gehen nur zusammen, und kein anderer Code steht daneben.
    if (!quote.open) {
      if (verdict.ok || 'incomplete' in verdict || verdict.error !== 'closed') {
        mismatch('closed with another verdict');
      }
      return;
    }
    if (!verdict.ok && 'error' in verdict && verdict.error === 'closed') {
      mismatch('closed verdict on an open quote');
      return;
    }
    if (verdict.ok) {
      if (quote.charge === null) mismatch('accepted without a charge');
      else if (quote.charge.exceeds_limits) mismatch('accepted over the limits');
      else if (quote.charge.kind === 'delivery' && quote.charge.minimum_order_shortfall_cents > 0) {
        mismatch('accepted below the minimum order value');
      }
      return;
    }
    const awaitingPlace = quote.order_type === 'delivery' && isAwaitingPlace(quote.delivery);
    // Ohne Ort mit bepreisten Waren, und nur dann: Es gibt immer einen Warenwert zum Anzeigen.
    if ('incomplete' in verdict) {
      if (verdict.incomplete === 'requested_time_missing') {
        if (quote.charge === null) mismatch('only the time missing, but no charge');
      } else if (!awaitingPlace || !quote.goods.ok) {
        mismatch('incomplete without a place to wait for');
      }
      return;
    }
    const { error } = verdict;
    // Liegt die Wunschzeit in der Vergangenheit, zaehlt das vor allem anderen an einer offenen Rechnung.
    if (error === 'requested_time_past') return;
    const deliveryRejected =
      quote.order_type === 'delivery' && !isAwaitingPlace(quote.delivery) && !quote.delivery.ok;
    if (
      error === 'below_minimum_order' &&
      !(quote.charge?.kind === 'delivery' && quote.charge.minimum_order_shortfall_cents > 0)
    ) {
      mismatch('minimum order value without a shortfall');
    }
    if (error === 'invalid_input' && quote.charge?.exceeds_limits !== true) {
      mismatch('limits rejection within the limits');
    }
    // Der gesetzte Betrag wird zuletzt geprueft: nur bei vollstaendiger Rechnung ohne andere Ablehnung.
    if (
      error === 'manual_total_exceeds_limit' &&
      (quote.charge === null ||
        quote.charge.exceeds_limits ||
        (quote.charge.kind === 'delivery' && quote.charge.minimum_order_shortfall_cents > 0))
    ) {
      mismatch('manual total rejection next to another rejection');
    }
    if (isDeliveryTermsError(error)) {
      const delivery = quote.order_type === 'delivery' ? quote.delivery : undefined;
      if (
        delivery === undefined ||
        isAwaitingPlace(delivery) ||
        delivery.ok ||
        delivery.error !== error
      ) {
        mismatch('delivery rejection that the quote does not show');
      }
    }
    // Ist die Lieferung abgelehnt, meldet der Kern immer zuerst den Liefer-Code.
    if (
      isOrderLinesError(error) &&
      (deliveryRejected || quote.goods.ok || quote.goods.error !== error)
    ) {
      mismatch('position rejection that the quote does not show first');
    }
  });
export type OrderPreviewResponse = z.infer<typeof OrderPreviewResponseSchema>;
