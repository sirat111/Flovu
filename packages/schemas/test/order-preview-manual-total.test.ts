import { describe, expect, it } from 'vitest';
// Gesamtpreis von Hand in der Vorschau (ADR 0048 §7): Der Entwurf nimmt optional einen gesetzten
// Gesamtpreis in Cent an. Die Antwort nennt die berechnete Summe der Rechnung `computed_total_cents`
// (nicht `total_cents`, damit der Name nicht zwei Bedeutungen traegt) und daneben `manual_total`:
// `{ total_cents, computed_total_cents }` mit dem zahlbaren Betrag, oder `null`, wenn kein Preis
// gesetzt ist oder er der berechneten Summe entspricht. Eine Antwort, die sich selbst widerspricht,
// wird abgelehnt. Ein gesetzter Preis ueber der Summengrenze ist eine Ablehnung im Urteil
// (`manual_total_exceeds_limit`), die erst nach allen Pruefungen der berechneten Rechnung kommt.
import {
  MAX_ORDER_TOTAL_CENTS,
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
} from '@fluvo/schemas';

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const ZONE = '33333333-3333-4333-8333-333333333333';
const POSITION = { item_id: ITEM, variant_id: VARIANT, quantity: 1 } as const;

describe('OrderQuoteDraftSchema — a manually set total', () => {
  it.each([
    ['pickup', { order_type: 'pickup', items: [POSITION] }],
    ['takeaway', { order_type: 'takeaway', items: [POSITION] }],
    [
      'delivery',
      {
        order_type: 'delivery',
        items: [POSITION],
        delivery_address: { postal_code: '99901' },
      },
    ],
  ])('accepts manual_total_cents for a %s draft', (_name, draft) => {
    const parsed = OrderQuoteDraftSchema.safeParse({ ...draft, manual_total_cents: 1000 });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ manual_total_cents: 1000 });
  });

  it('accepts 0 cents (on the house)', () => {
    const parsed = OrderQuoteDraftSchema.safeParse({
      order_type: 'pickup',
      items: [POSITION],
      manual_total_cents: 0,
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ['a negative amount', -1],
    ['fractional cents', 12.5],
    ['a euro string', '12,50'],
    ['a numeric string', '1250'],
    ['null', null],
  ])('rejects %s', (_name, value) => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'pickup',
        items: [POSITION],
        manual_total_cents: value,
      }).success,
    ).toBe(false);
  });

  it.each([
    ['actor', 'voice'],
    ['role', 'owner'],
    ['channel', 'voice'],
  ])('still rejects the server field %s next to a set total', (field, value) => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'pickup',
        items: [POSITION],
        manual_total_cents: 1000,
        [field]: value,
      }).success,
    ).toBe(false);
  });
});

const TERMS = {
  zone_id: ZONE,
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: null,
};
const LINE = {
  item_name: 'Pizza Testfall (erfunden)',
  item_number: null,
  variant_name: 'gross',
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
};
const PRICED = {
  ok: true,
  lines: [LINE],
  item_totals: [{ item_id: ITEM, total_cents: 1300 }],
  subtotal_cents: 1300,
  tax_cents: 208,
};
const REJECTED = { ok: false, error: 'item_unavailable', item_index: 0 };
const KNOWN_ZONE = { ok: true, terms: TERMS };

const COLLECT = { kind: 'collect', computed_total_cents: 1300, exceeds_limits: false };
const COLLECT_OVER = { ...COLLECT, exceeds_limits: true };
const DELIVERY_MET = {
  kind: 'delivery',
  computed_total_cents: 1550,
  exceeds_limits: false,
  minimum_order_shortfall_cents: 0,
};
const DELIVERY_SHORT = { ...DELIVERY_MET, minimum_order_shortfall_cents: 200 };

const PICKUP = { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT };
const PICKUP_OVER = { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT_OVER };
const PICKUP_REJECTED = { open: true, order_type: 'pickup', goods: REJECTED, charge: null };
const DELIVERY = (charge: unknown) => ({
  open: true,
  order_type: 'delivery',
  delivery: KNOWN_ZONE,
  goods: PRICED,
  charge,
});

const OK = { ok: true };
const fail = (error: string) => ({ ok: false, error });
const LIMIT = fail('manual_total_exceeds_limit');

function response(quote: unknown, verdict: unknown, manualTotal: unknown) {
  return {
    quote,
    verdict,
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    manual_total: manualTotal,
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  };
}

function accepts(quote: unknown, verdict: unknown, manualTotal: unknown): boolean {
  return OrderPreviewResponseSchema.safeParse(response(quote, verdict, manualTotal)).success;
}

describe('OrderPreviewResponseSchema — computed total and manual total', () => {
  it('names the computed sum of the charge computed_total_cents', () => {
    expect(accepts(PICKUP, OK, null)).toBe(true);
    expect(accepts(DELIVERY(DELIVERY_MET), OK, null)).toBe(true);
    expect(accepts(PICKUP_REJECTED, fail('item_unavailable'), null)).toBe(true);
  });

  it('no longer accepts total_cents on the charge', () => {
    const oldCharge = { kind: 'collect', total_cents: 1300, exceeds_limits: false };
    expect(accepts({ ...PICKUP, charge: oldCharge }, OK, null)).toBe(false);
    const both = { ...COLLECT, total_cents: 1300 };
    expect(accepts({ ...PICKUP, charge: both }, OK, null)).toBe(false);
  });

  it('requires manual_total, null when nothing is set', () => {
    expect(
      OrderPreviewResponseSchema.safeParse({
        quote: PICKUP,
        verdict: OK,
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: {
          now: { open: true },
          raster_minutes: [],
          preselected_minutes: null,
          requested: null,
        },
      }).success,
    ).toBe(false);
  });

  it('accepts a set total next to the computed total of the charge', () => {
    const parsed = OrderPreviewResponseSchema.safeParse(
      response(PICKUP, OK, { total_cents: 1000, computed_total_cents: 1300 }),
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({
      manual_total: { total_cents: 1000, computed_total_cents: 1300 },
    });
  });

  it('accepts a set total of 0 cents and one below the delivery fee', () => {
    expect(
      accepts(DELIVERY(DELIVERY_MET), OK, { total_cents: 0, computed_total_cents: 1550 }),
    ).toBe(true);
    expect(
      accepts(DELIVERY(DELIVERY_MET), OK, { total_cents: 100, computed_total_cents: 1550 }),
    ).toBe(true);
  });

  it('accepts a set total above the computed total', () => {
    expect(accepts(PICKUP, OK, { total_cents: 2000, computed_total_cents: 1300 })).toBe(true);
  });

  it('rejects a manual total whose computed total differs from the charge', () => {
    expect(accepts(PICKUP, OK, { total_cents: 1000, computed_total_cents: 1200 })).toBe(false);
    expect(
      accepts(DELIVERY(DELIVERY_MET), OK, { total_cents: 1000, computed_total_cents: 1300 }),
    ).toBe(false);
  });

  it('rejects a manual total without a charge', () => {
    expect(
      accepts(PICKUP_REJECTED, fail('item_unavailable'), {
        total_cents: 1000,
        computed_total_cents: 1300,
      }),
    ).toBe(false);
    expect(
      accepts(
        { open: true, order_type: 'delivery', delivery: KNOWN_ZONE, goods: REJECTED, charge: null },
        fail('item_unavailable'),
        { total_cents: 1000, computed_total_cents: 1550 },
      ),
    ).toBe(false);
  });

  it('rejects a manual total equal to the computed total — that is no exception', () => {
    expect(accepts(PICKUP, OK, { total_cents: 1300, computed_total_cents: 1300 })).toBe(false);
  });

  it.each([
    ['true', true],
    ['false', false],
    ['a bare amount', 1000],
    ['only the set total', { total_cents: 1000 }],
    ['only the computed total', { computed_total_cents: 1300 }],
    ['a negative set total', { total_cents: -1, computed_total_cents: 1300 }],
    ['fractional cents', { total_cents: 999.5, computed_total_cents: 1300 }],
    [
      'a foreign field',
      { total_cents: 1000, computed_total_cents: 1300, actor: 'user:0a11ce00-0000-4000-8000-0' },
    ],
  ])('rejects %s as manual total', (_name, manualTotal) => {
    expect(accepts(PICKUP, OK, manualTotal)).toBe(false);
  });
});

describe('OrderPreviewResponseSchema — a set total above the limit', () => {
  it('accepts an ok verdict with a set total exactly at the limit', () => {
    expect(
      accepts(PICKUP, OK, { total_cents: MAX_ORDER_TOTAL_CENTS, computed_total_cents: 1300 }),
    ).toBe(true);
  });

  it('rejects an ok verdict with a set total above the limit', () => {
    expect(
      accepts(PICKUP, OK, { total_cents: MAX_ORDER_TOTAL_CENTS + 1, computed_total_cents: 1300 }),
    ).toBe(false);
  });

  it('accepts manual_total_exceeds_limit for a complete pickup within the limits', () => {
    expect(accepts(PICKUP, LIMIT, null)).toBe(true);
  });

  it('accepts manual_total_exceeds_limit for a delivery that meets the minimum', () => {
    expect(accepts(DELIVERY(DELIVERY_MET), LIMIT, null)).toBe(true);
  });

  it.each([
    ['without a charge', PICKUP_REJECTED],
    ['when the computed total is over the limits', PICKUP_OVER],
    ['when the minimum order value is not met', DELIVERY(DELIVERY_SHORT)],
    [
      'when the delivery is rejected',
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: false, error: 'outside_delivery_area' },
        goods: PRICED,
        charge: null,
      },
    ],
  ])('rejects manual_total_exceeds_limit %s', (_name, quote) => {
    expect(accepts(quote, LIMIT, null)).toBe(false);
  });

  it('rejects manual_total_exceeds_limit next to an accepted manual total', () => {
    expect(accepts(PICKUP, LIMIT, { total_cents: 1_000_001, computed_total_cents: 1300 })).toBe(
      false,
    );
  });
});
