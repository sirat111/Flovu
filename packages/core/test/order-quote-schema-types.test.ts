import type {
  CollectCharge,
  CreateOrderVerdict,
  DeliveryCharge,
  DeliveryTerms,
  DeliveryTermsError,
  OpeningState,
  OrderLinesError,
  OrderPreview,
  OrderQuote,
  PricedGoods,
  QuoteDelivery,
  RejectedGoods,
  VerdictOrder,
} from '@fluvo/core';
import type {
  AwaitingPlace,
  OpeningState as OpeningStateView,
  OrderPreviewResponse,
  OrderQuote as OrderQuoteView,
  PreviewIncompleteReason,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Eine Definition der Rechnung: Die Kern-Typen sind genau die Typen der Antwort-Schemas, nicht nur
// zueinander zuweisbar. `Equal` ist wahr nur bei Gleichheit in beide Richtungen; sonst schlaegt die
// Typpruefung (`pnpm typecheck`) an der Zuweisung von `true` fehl.

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type Variant<K extends string> = Extract<OrderQuoteView, Record<K, unknown>>;

const CHECKS = {
  quote: true satisfies Equal<OrderQuote, OrderQuoteView>,
  preview: true satisfies Equal<OrderPreview, OrderPreviewResponse>,
  delivery: true satisfies Equal<QuoteDelivery, Variant<'delivery'>['delivery']>,
  terms: true satisfies Equal<DeliveryTerms, Extract<QuoteDelivery, { ok: true }>['terms']>,
  deliveryError: true satisfies Equal<
    DeliveryTermsError,
    Extract<QuoteDelivery, { ok: false }>['error']
  >,
  priced: true satisfies Equal<PricedGoods, Extract<OrderQuoteView['goods'], { ok: true }>>,
  rejected: true satisfies Equal<RejectedGoods, Extract<OrderQuoteView['goods'], { ok: false }>>,
  linesError: true satisfies Equal<OrderLinesError, RejectedGoods['error']>,
  collectCharge: true satisfies Equal<
    CollectCharge,
    Extract<NonNullable<OrderQuoteView['charge']>, { kind: 'collect' }>
  >,
  deliveryCharge: true satisfies Equal<
    DeliveryCharge,
    Extract<NonNullable<OrderQuoteView['charge']>, { kind: 'delivery' }>
  >,
  // Der Öffnungszustand des Kerns ist genau das Schema, und die Rechnung trägt dieselben Teile.
  openingState: true satisfies Equal<OpeningState, OpeningStateView>,
  openingInQuote: true satisfies Equal<
    Pick<Extract<OrderQuoteView, { open: false }>, 'open' | 'reopens_at'>,
    Extract<OpeningStateView, { open: false }>
  >,
  // Kein Ort: Der Zustand steht im Lieferteil und im Urteil, nie als Fehlercode.
  awaitingPlace: true satisfies Equal<AwaitingPlace, Exclude<QuoteDelivery, { ok: boolean }>>,
  incomplete: true satisfies Equal<
    PreviewIncompleteReason,
    Extract<OrderPreviewResponse['verdict'], { incomplete: unknown }>['incomplete']
  >,
  // Stückpreis und Summe je Gericht sind nur Anzeige: Was `createOrder` schreibt, kennt sie nicht.
  verdictLineWithoutPiece: true satisfies Equal<
    Extract<keyof VerdictOrder['lines'][number], 'piece_total_cents'>,
    never
  >,
  verdictOrderWithoutItemTotals: true satisfies Equal<
    Extract<keyof VerdictOrder, 'item_totals'>,
    never
  >,
  verdictIncomplete: true satisfies Equal<
    PreviewIncompleteReason,
    Extract<CreateOrderVerdict, { incomplete: unknown }>['incomplete']
  >,
} as const;

describe('OrderQuote — one definition with the response schema', () => {
  it('keeps every kernel type equal to its schema type', () => {
    expect(Object.values(CHECKS).every(Boolean)).toBe(true);
  });
});
