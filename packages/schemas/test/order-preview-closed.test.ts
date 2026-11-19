import { describe, expect, it } from 'vitest';
import {
  AmendOrderErrorSchema,
  CreateOrderErrorSchema,
  DeliveryTermsErrorSchema,
  OrderPreviewErrorSchema,
  OrderPreviewResponseSchema,
  OrderQuoteSchema,
  OpeningStateSchema,
  OPENING_LOOKAHEAD_DAYS,
} from '@fluvo/schemas';

// Geschlossen als oberste Unterscheidung der Rechnung (ADR 0040, Nachtrag 2026-11-03): Bei `open: false`
// steht, wann wieder geoeffnet wird, die Waren sind bepreist, Abholung und Mitnehmen tragen ihre Summe,
// eine Lieferung nie einen Lieferteil. Das Urteil heisst dann genau `closed`, und `closed` gibt es nur
// dann. `closed` ist kein Fehler der Zone mehr.

const LINE = {
  item_name: 'Pizza Testfall (erfunden)',
  item_number: null,
  variant_name: null,
  quantity: 1,
  unit_price_cents: 1300,
  tax_rate: 'standard',
  piece_total_cents: 1300,
  line_total_cents: 1300,
  tax_cents: 208,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
  offer: null,
} as const;
const PRICED = {
  ok: true,
  lines: [LINE],
  item_totals: [{ item_id: '11111111-1111-4111-8111-111111111111', total_cents: 1300 }],
  subtotal_cents: 1300,
  tax_cents: 208,
} as const;
const REJECTED = { ok: false, error: 'item_unavailable', item_index: 0 } as const;
const COLLECT = { kind: 'collect', computed_total_cents: 1300, exceeds_limits: false } as const;
const COLLECT_OVER = { ...COLLECT, exceeds_limits: true } as const;
const TERMS = {
  zone_id: '33333333-3333-4333-8333-333333333333',
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
} as const;
const DELIVERY_CHARGE = {
  kind: 'delivery',
  computed_total_cents: 1550,
  exceeds_limits: false,
  minimum_order_shortfall_cents: 0,
} as const;

const CLOSED = { open: false, reopens_at: '2026-10-06T15:00:00.000Z' } as const;
const NO_TIME = { open: false, reopens_at: null } as const;
const OPEN = { open: true } as const;

const closedPickup = { ...CLOSED, order_type: 'pickup', goods: PRICED, charge: COLLECT };
const closedTakeaway = { ...NO_TIME, order_type: 'takeaway', goods: PRICED, charge: COLLECT };
const closedPickupOver = { ...CLOSED, order_type: 'pickup', goods: PRICED, charge: COLLECT_OVER };
const closedPickupRejected = { ...CLOSED, order_type: 'pickup', goods: REJECTED, charge: null };
const closedDelivery = { ...CLOSED, order_type: 'delivery', goods: PRICED, charge: null };
const closedDeliveryRejected = { ...CLOSED, order_type: 'delivery', goods: REJECTED, charge: null };

const openPickup = { ...OPEN, order_type: 'pickup', goods: PRICED, charge: COLLECT };
const openPickupRejected = { ...OPEN, order_type: 'pickup', goods: REJECTED, charge: null };
const openPickupOver = { ...OPEN, order_type: 'pickup', goods: PRICED, charge: COLLECT_OVER };
const openAwaiting = {
  ...OPEN,
  order_type: 'delivery',
  delivery: { awaiting_place: true },
  goods: PRICED,
  charge: null,
};
const openOutside = {
  ...OPEN,
  order_type: 'delivery',
  delivery: { ok: false, error: 'outside_delivery_area' },
  goods: PRICED,
  charge: null,
};

const CLOSED_VERDICT = { ok: false, error: 'closed' } as const;
const fail = (error: string) => ({ ok: false, error });

function accepts(quote: unknown, verdict: unknown, manualTotal: unknown = null): boolean {
  return OrderPreviewResponseSchema.safeParse({
    quote,
    verdict,
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: manualTotal,
  }).success;
}

describe('error codes: closed is no longer a delivery rejection', () => {
  it('takes closed out of the delivery rejections', () => {
    expect(DeliveryTermsErrorSchema.options).toEqual([
      'outside_delivery_area',
      'delivery_unavailable',
    ]);
  });

  it('keeps closed as a verdict of the preview and of createOrder', () => {
    expect(OrderPreviewErrorSchema.safeParse('closed').success).toBe(true);
    expect(CreateOrderErrorSchema.safeParse('closed').success).toBe(true);
  });

  it('takes closed out of the errors of amendOrder: opening hours never block a change', () => {
    expect(AmendOrderErrorSchema.safeParse('closed').success).toBe(false);
  });
});

describe('OpeningStateSchema — the part of the quote that says open or closed', () => {
  it.each([
    ['open', OPEN],
    ['closed with a known opening', CLOSED],
    ['closed without a known opening', NO_TIME],
  ])('accepts %s', (_name, state) => {
    expect(OpeningStateSchema.safeParse(state).success).toBe(true);
  });

  it.each([
    ['open with an opening', { open: true, reopens_at: null }],
    ['closed without the field', { open: false }],
    ['an opening that is no moment in time', { open: false, reopens_at: 'heute um 17:00' }],
    ['a foreign field', { open: true, order_type: 'pickup' }],
  ])('rejects %s', (_name, state) => {
    expect(OpeningStateSchema.safeParse(state).success).toBe(false);
  });

  it('names the look-ahead once, for the rule and for the words on the page', () => {
    expect(OPENING_LOOKAHEAD_DAYS).toBe(14);
  });
});

describe('OrderQuoteSchema — open and closed', () => {
  it.each([
    ['a priced pickup with its total', closedPickup],
    ['a priced takeaway without a known opening', closedTakeaway],
    ['a rejected pickup without a total', closedPickupRejected],
    ['a delivery with priced goods', closedDelivery],
    ['a delivery with a rejected position', closedDeliveryRejected],
  ])('accepts closed: %s', (_name, quote) => {
    expect(OrderQuoteSchema.safeParse(quote).success).toBe(true);
  });

  it.each([
    ['open without the mark', { order_type: 'pickup', goods: PRICED, charge: COLLECT }],
    [
      'closed without reopens_at',
      { open: false, order_type: 'pickup', goods: PRICED, charge: COLLECT },
    ],
    ['open with reopens_at', { ...openPickup, reopens_at: CLOSED.reopens_at }],
    ['a reopening that is no moment in time', { ...closedPickup, reopens_at: 'heute um 17:00' }],
    ['a delivery with a zone', { ...closedDelivery, delivery: { ok: true, terms: TERMS } }],
    [
      'a delivery with a rejected zone',
      { ...closedDelivery, delivery: { ok: false, error: 'outside_delivery_area' } },
    ],
    ['a delivery waiting for a place', { ...closedDelivery, delivery: { awaiting_place: true } }],
    ['a delivery with a total', { ...closedDelivery, charge: DELIVERY_CHARGE }],
    ['a delivery with a collect total', { ...closedDelivery, charge: COLLECT }],
    ['priced goods of a pickup without a total', { ...closedPickup, charge: null }],
    ['a rejected pickup with a total', { ...closedPickupRejected, charge: COLLECT }],
    ['a pickup with a delivery total', { ...closedPickup, charge: DELIVERY_CHARGE }],
    [
      'closed as a rejection of the zone',
      {
        ...OPEN,
        order_type: 'delivery',
        delivery: { ok: false, error: 'closed' },
        goods: PRICED,
        charge: null,
      },
    ],
  ])('rejects %s', (_name, quote) => {
    expect(OrderQuoteSchema.safeParse(quote).success).toBe(false);
  });
});

describe('OrderPreviewResponseSchema — closed and the verdict belong together', () => {
  it.each([
    ['a priced pickup', closedPickup],
    ['a priced takeaway', closedTakeaway],
    ['a pickup over the limits', closedPickupOver],
    ['a rejected pickup', closedPickupRejected],
    ['a delivery', closedDelivery],
    ['a delivery with a rejected position', closedDeliveryRejected],
  ])('accepts the verdict closed for %s', (_name, quote) => {
    expect(accepts(quote, CLOSED_VERDICT)).toBe(true);
  });

  it.each([
    ['ok', { ok: true }],
    ['incomplete', { ok: false, incomplete: 'delivery_place_missing' }],
    ['a position code', fail('item_unavailable')],
    ['the limits', fail('invalid_input')],
    ['a code of the zone', fail('outside_delivery_area')],
    ['the minimum', fail('below_minimum_order')],
    ['a manual total over the limit', fail('manual_total_exceeds_limit')],
  ])('rejects %s while closed', (_name, verdict) => {
    expect(accepts(closedPickup, verdict)).toBe(false);
    expect(accepts(closedPickupOver, verdict)).toBe(false);
    expect(accepts(closedPickupRejected, verdict)).toBe(false);
    expect(accepts(closedDelivery, verdict)).toBe(false);
    expect(accepts(closedDeliveryRejected, verdict)).toBe(false);
  });

  it.each([
    ['a priced pickup', openPickup],
    ['a rejected pickup', openPickupRejected],
    ['a pickup over the limits', openPickupOver],
    ['a delivery without a place', openAwaiting],
    ['a delivery outside the area', openOutside],
  ])('rejects the verdict closed on an open quote: %s', (_name, quote) => {
    expect(accepts(quote, CLOSED_VERDICT)).toBe(false);
  });

  it('keeps incomplete to an open quote', () => {
    expect(accepts(openAwaiting, { ok: false, incomplete: 'delivery_place_missing' })).toBe(true);
    expect(accepts(closedDelivery, { ok: false, incomplete: 'delivery_place_missing' })).toBe(
      false,
    );
  });

  it('takes no manual total next to closed', () => {
    expect(
      accepts(closedPickup, CLOSED_VERDICT, { total_cents: 900, computed_total_cents: 1300 }),
    ).toBe(false);
  });

  it('still reads the rejection of the zone for an open delivery', () => {
    expect(accepts(openOutside, fail('outside_delivery_area'))).toBe(true);
    expect(accepts(openOutside, fail('delivery_unavailable'))).toBe(false);
  });
});
