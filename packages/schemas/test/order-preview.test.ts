import { describe, expect, it } from 'vitest';
// Vorschau einer Bestellung (ADR 0040): Der Body ist eine Teilmenge der createOrder-Eingabe —
// dieselben Positionen und Grenzen, von der Adresse nur PLZ und Ortsteil. Strasse, Hausnummer, Name,
// Rufnummer, Notizen und alles, was der Server setzt, sind Fremdfelder. Die Antwort traegt die flache
// Rechnung und das Urteil (ok oder ein Fehlercode); unmoegliche Kombinationen sind ausgeschlossen.
// Daneben steht, ob fuer die Bestellart ein Name erwartet wird — nur ein Hinweis, kein Urteil (Q62).
// Eine Lieferung ohne Ort ist ein eigener Zustand: Warenwert ja, Gebuehr und Summe nie (ADR 0040,
// Nachtrag 2026-11-03).
import {
  CreateOrderBodySchema,
  CreateOrderErrorSchema,
  isAwaitingPlace,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_QUANTITY,
  OrderPreviewErrorSchema,
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
  type CreateOrderInput,
  type OrderQuoteDraft,
} from '@fluvo/schemas';

const ITEM = '11111111-1111-4111-8111-111111111111';
const VARIANT = '22222222-2222-4222-8222-222222222222';
const ZONE = '33333333-3333-4333-8333-333333333333';
const option = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

const POSITION = { item_id: ITEM, variant_id: VARIANT, quantity: 1 } as const;

describe('OrderQuoteDraftSchema — preview body', () => {
  it('accepts a delivery with postal code and district only', () => {
    const parsed = OrderQuoteDraftSchema.safeParse({
      order_type: 'delivery',
      items: [{ ...POSITION, option_ids: [option(1)] }],
      delivery_address: { postal_code: '99901', city_district: 'Testviertel (erfunden)' },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts pickup and takeaway without an address', () => {
    for (const order_type of ['pickup', 'takeaway'] as const) {
      expect(OrderQuoteDraftSchema.safeParse({ order_type, items: [POSITION] }).success).toBe(true);
    }
  });

  it.each([
    ['street', { street: 'Teststraße' }],
    ['house_number', { house_number: '7a' }],
    ['floor', { floor: '2' }],
  ])('rejects %s in the delivery address', (_name, extra) => {
    const parsed = OrderQuoteDraftSchema.safeParse({
      order_type: 'delivery',
      items: [POSITION],
      delivery_address: { postal_code: '99901', ...extra },
    });
    expect(parsed.success).toBe(false);
  });

  it.each([
    ['contact_name', 'Testkunde (erfunden)'],
    ['contact_phone', '+49 30 23125 001'],
    ['note', 'Hinweis (erfunden)'],
    ['idempotency_key', 'preview-key'],
    ['channel', 'manual'],
    ['actor', 'voice'],
    ['acknowledged', true],
    ['tenant_id', ZONE],
    ['role', 'owner'],
  ])('rejects the foreign field %s', (field, value) => {
    const parsed = OrderQuoteDraftSchema.safeParse({
      order_type: 'pickup',
      items: [POSITION],
      [field]: value,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a position note', () => {
    const parsed = OrderQuoteDraftSchema.safeParse({
      order_type: 'pickup',
      items: [{ ...POSITION, note: 'ohne Zwiebeln' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts a delivery without an address: no place has been chosen yet', () => {
    expect(
      OrderQuoteDraftSchema.safeParse({ order_type: 'delivery', items: [POSITION] }).success,
    ).toBe(true);
  });

  it('rejects a delivery whose address is null', () => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'delivery',
        items: [POSITION],
        delivery_address: null,
      }).success,
    ).toBe(false);
  });

  it('keeps the address mandatory for creating a delivery', () => {
    const body = {
      order_type: 'delivery',
      items: [POSITION],
      idempotency_key: 'kein-ort-erfunden',
    };
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(false);
    expect(
      CreateOrderBodySchema.safeParse({
        ...body,
        delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: '99901' },
      }).success,
    ).toBe(true);
  });

  it('keeps the full createOrder input assignable to the preview input', () => {
    // Typpruefung: `quoteOrder` bekommt die volle Eingabe von `createOrder`.
    const asDraft = (input: CreateOrderInput): OrderQuoteDraft => input;
    expect(asDraft).toBeTypeOf('function');
  });

  it('rejects a pickup with an address', () => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'pickup',
        items: [POSITION],
        delivery_address: { postal_code: '99901' },
      }).success,
    ).toBe(false);
  });

  it('keeps the limits of the order input: positions, quantity, extras, duplicate extras', () => {
    const tooMany = Array.from({ length: MAX_ORDER_POSITIONS + 1 }, () => POSITION);
    const extras = (count: number) => Array.from({ length: count }, (_, i) => option(i + 1));
    const cases = [
      { order_type: 'pickup', items: [] },
      { order_type: 'pickup', items: tooMany },
      {
        order_type: 'pickup',
        items: [{ ...POSITION, quantity: MAX_POSITION_QUANTITY + 1 }],
      },
      { order_type: 'pickup', items: [{ ...POSITION, quantity: 0 }] },
      { order_type: 'pickup', items: [{ ...POSITION, option_ids: extras(11) }] },
      {
        order_type: 'pickup',
        items: [{ ...POSITION, option_ids: [option(1), option(1)] }],
      },
    ];
    for (const body of cases) expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(false);
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'pickup',
        items: Array.from({ length: MAX_ORDER_POSITIONS }, () => ({
          ...POSITION,
          quantity: MAX_POSITION_QUANTITY,
          option_ids: extras(10),
        })),
      }).success,
    ).toBe(true);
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
  options_snapshot: [{ name: 'Basilikum (erfunden)', surcharge_cents: 0 }],
  removals_snapshot: [],
  credit_cents: 0,
  offer: null,
};
const PRICED_ITEM = '44444444-4444-4444-8444-444444444444';
const PRICED = {
  ok: true,
  lines: [LINE],
  item_totals: [{ item_id: PRICED_ITEM, total_cents: 1300 }],
  subtotal_cents: 1300,
  tax_cents: 208,
};
const REJECTED = { ok: false, error: 'item_unavailable', item_index: 0 };
const KNOWN_ZONE = { ok: true, terms: TERMS };
const OUTSIDE = { ok: false, error: 'outside_delivery_area' };
const AWAITING_PLACE = { awaiting_place: true };
const COLLECT = { kind: 'collect', computed_total_cents: 1300, exceeds_limits: false };
const COLLECT_OVER = { ...COLLECT, exceeds_limits: true };
const DELIVERY_MET = {
  kind: 'delivery',
  computed_total_cents: 1550,
  exceeds_limits: false,
  minimum_order_shortfall_cents: 0,
};
const DELIVERY_SHORT = { ...DELIVERY_MET, minimum_order_shortfall_cents: 200 };
const DELIVERY_OVER = { ...DELIVERY_MET, exceeds_limits: true };

const OK = { ok: true };
const fail = (error: string) => ({ ok: false, error });
const INCOMPLETE = { ok: false, incomplete: 'delivery_place_missing' };

function accepts(quote: unknown, verdict: unknown): boolean {
  return OrderPreviewResponseSchema.safeParse({
    quote,
    verdict,
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  }).success;
}

describe('OrderPreviewResponseSchema — flat quote', () => {
  it.each([
    ['a priced pickup', { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT }, OK],
    [
      'a rejected takeaway',
      { open: true, order_type: 'takeaway', goods: REJECTED, charge: null },
      fail('item_unavailable'),
    ],
    [
      'a complete delivery',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: PRICED,
        charge: DELIVERY_MET,
      },
      OK,
    ],
    [
      'a known zone with a rejected position',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: REJECTED,
        charge: null,
      },
      fail('item_unavailable'),
    ],
    [
      'a delivery rejection with priced goods',
      {
        open: true,
        order_type: 'delivery',
        delivery: OUTSIDE,
        goods: PRICED,
        charge: null,
      },
      fail('outside_delivery_area'),
    ],
    [
      'a delivery rejection with a rejected position',
      {
        open: true,
        order_type: 'delivery',
        delivery: OUTSIDE,
        goods: REJECTED,
        charge: null,
      },
      fail('outside_delivery_area'),
    ],
  ])('accepts %s', (_name, quote, verdict) => {
    expect(accepts(quote, verdict)).toBe(true);
  });

  it('rejects kernel-only details of a line', () => {
    const goods = {
      ...PRICED,
      lines: [
        {
          ...LINE,
          options: [{ id: option(1), name: 'x', surcharge_cents: 0 }],
        },
      ],
    };
    expect(accepts({ open: true, order_type: 'pickup', goods, charge: COLLECT }, OK)).toBe(false);
  });

  it.each([
    [
      'a charge on a delivery rejection',
      {
        open: true,
        order_type: 'delivery',
        delivery: OUTSIDE,
        goods: PRICED,
        charge: DELIVERY_MET,
      },
    ],
    [
      'a shortfall on a pickup',
      { open: true, order_type: 'pickup', goods: PRICED, charge: DELIVERY_MET },
    ],
    [
      'a charge on rejected goods',
      { open: true, order_type: 'pickup', goods: REJECTED, charge: COLLECT },
    ],
    [
      'priced goods without a charge',
      { open: true, order_type: 'pickup', goods: PRICED, charge: null },
    ],
    [
      'a delivery part on a pickup',
      {
        open: true,
        order_type: 'pickup',
        delivery: KNOWN_ZONE,
        goods: PRICED,
        charge: COLLECT,
      },
    ],
    [
      'a known zone with priced goods but no charge',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: PRICED,
        charge: null,
      },
    ],
    [
      'a delivery with a pickup charge',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: PRICED,
        charge: COLLECT,
      },
    ],
    [
      'a delivery without a delivery part',
      { open: true, order_type: 'delivery', goods: PRICED, charge: DELIVERY_MET },
    ],
    [
      'a known zone with a rejected position and a charge',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: REJECTED,
        charge: DELIVERY_MET,
      },
    ],
    [
      'negative cents',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, subtotal_cents: -1 },
        charge: COLLECT,
      },
    ],
    [
      'fractional cents',
      {
        open: true,
        order_type: 'pickup',
        goods: PRICED,
        charge: { ...COLLECT, total_cents: 12.5 },
      },
    ],
    [
      'a line without the price of one piece',
      {
        open: true,
        order_type: 'pickup',
        goods: {
          ...PRICED,
          lines: [
            {
              item_name: LINE.item_name,
              item_number: LINE.item_number,
              variant_name: LINE.variant_name,
              quantity: LINE.quantity,
              unit_price_cents: LINE.unit_price_cents,
              tax_rate: LINE.tax_rate,
              line_total_cents: LINE.line_total_cents,
              tax_cents: LINE.tax_cents,
              choices_snapshot: [],
              options_snapshot: LINE.options_snapshot,
              removals_snapshot: [],
              credit_cents: 0,
            },
          ],
        },
        charge: COLLECT,
      },
    ],
    [
      'a negative price of one piece',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, lines: [{ ...LINE, piece_total_cents: -1 }] },
        charge: COLLECT,
      },
    ],
    [
      'a fractional price of one piece',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, lines: [{ ...LINE, piece_total_cents: 12.5 }] },
        charge: COLLECT,
      },
    ],
    [
      'priced goods without totals per item',
      {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines: [LINE],
          subtotal_cents: PRICED.subtotal_cents,
          tax_cents: PRICED.tax_cents,
        },
        charge: COLLECT,
      },
    ],
    [
      'a total per item without an item id',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, item_totals: [{ total_cents: 1300 }] },
        charge: COLLECT,
      },
    ],
    [
      'a total per item for something that is no item id',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, item_totals: [{ item_id: 'gericht', total_cents: 1300 }] },
        charge: COLLECT,
      },
    ],
    [
      'a negative total per item',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...PRICED, item_totals: [{ item_id: PRICED_ITEM, total_cents: -1 }] },
        charge: COLLECT,
      },
    ],
    [
      'an unknown field in a total per item',
      {
        open: true,
        order_type: 'pickup',
        goods: {
          ...PRICED,
          item_totals: [{ item_id: PRICED_ITEM, total_cents: 1300, name: 'Pizza (erfunden)' }],
        },
        charge: COLLECT,
      },
    ],
    [
      'a negative position index',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...REJECTED, item_index: -1 },
        charge: null,
      },
    ],
    [
      'a position index beyond the position limit',
      {
        open: true,
        order_type: 'pickup',
        goods: { ...REJECTED, item_index: MAX_ORDER_POSITIONS },
        charge: null,
      },
    ],
  ])('rejects %s', (_name, quote) => {
    // Mit jedem denkbaren Urteil abgelehnt — der Fehler liegt in der Rechnung selbst.
    for (const verdict of [OK, fail('item_unavailable'), fail('outside_delivery_area')]) {
      expect(accepts(quote, verdict)).toBe(false);
    }
  });
});

describe('OrderPreviewResponseSchema — verdict matches the quote', () => {
  const pickup = { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT };
  const pickupOver = {
    open: true,
    order_type: 'pickup',
    goods: PRICED,
    charge: COLLECT_OVER,
  };
  const pickupRejected = {
    open: true,
    order_type: 'pickup',
    goods: REJECTED,
    charge: null,
  };
  const delivered = (charge: unknown) => ({
    open: true,
    order_type: 'delivery',
    delivery: KNOWN_ZONE,
    goods: PRICED,
    charge,
  });
  const outsidePriced = {
    open: true,
    order_type: 'delivery',
    delivery: OUTSIDE,
    goods: PRICED,
    charge: null,
  };
  const zoneRejectedGoods = {
    open: true,
    order_type: 'delivery',
    delivery: KNOWN_ZONE,
    goods: REJECTED,
    charge: null,
  };

  it.each([
    ['ok for a complete pickup', pickup, OK],
    ['ok for a complete delivery that meets the minimum', delivered(DELIVERY_MET), OK],
    [
      'below_minimum_order for a delivery with a shortfall',
      delivered(DELIVERY_SHORT),
      fail('below_minimum_order'),
    ],
    ['invalid_input for a pickup over the limits', pickupOver, fail('invalid_input')],
    [
      'invalid_input for a delivery over the limits',
      delivered(DELIVERY_OVER),
      fail('invalid_input'),
    ],
    ['the delivery code for a delivery rejection', outsidePriced, fail('outside_delivery_area')],
    ['the position code for a rejected position', zoneRejectedGoods, fail('item_unavailable')],
    ['the position code for a rejected pickup', pickupRejected, fail('item_unavailable')],
  ])('accepts %s', (_name, quote, verdict) => {
    expect(accepts(quote, verdict)).toBe(true);
  });

  it.each([
    ['ok without a charge', pickupRejected, OK],
    ['ok for a delivery rejection', outsidePriced, OK],
    ['ok over the limits', pickupOver, OK],
    ['ok for a delivery over the limits', delivered(DELIVERY_OVER), OK],
    ['ok with a shortfall', delivered(DELIVERY_SHORT), OK],
    ['below_minimum_order for a pickup', pickup, fail('below_minimum_order')],
    ['a delivery code for a pickup', pickupRejected, fail('delivery_unavailable')],
    ['a delivery code for a known zone', zoneRejectedGoods, fail('delivery_unavailable')],
    ['another delivery code than the quote', outsidePriced, fail('delivery_unavailable')],
    ['a position code for priced goods', outsidePriced, fail('item_unavailable')],
    ['another position code than the quote', zoneRejectedGoods, fail('not_found')],
    [
      'below_minimum_order when the minimum is met',
      delivered(DELIVERY_MET),
      fail('below_minimum_order'),
    ],
    ['below_minimum_order without a charge', zoneRejectedGoods, fail('below_minimum_order')],
    ['below_minimum_order for a delivery rejection', outsidePriced, fail('below_minimum_order')],
    ['invalid_input within the limits', pickup, fail('invalid_input')],
    [
      'invalid_input for a delivery within the limits',
      delivered(DELIVERY_MET),
      fail('invalid_input'),
    ],
    ['invalid_input without a charge', pickupRejected, fail('invalid_input')],
    [
      'a position code when the delivery is rejected',
      { open: true, order_type: 'delivery', delivery: OUTSIDE, goods: REJECTED, charge: null },
      fail('item_unavailable'),
    ],
  ])('rejects %s', (_name, quote, verdict) => {
    expect(accepts(quote, verdict)).toBe(false);
  });

  it('rejects codes that are no verdict codes', () => {
    for (const error of ['name_required', 'unknown']) {
      expect(accepts(pickupRejected, fail(error))).toBe(false);
    }
  });
});

describe('OrderPreviewResponseSchema — delivery without a place', () => {
  const awaitingPriced = {
    open: true,
    order_type: 'delivery',
    delivery: AWAITING_PLACE,
    goods: PRICED,
    charge: null,
  };
  const awaitingRejected = { ...awaitingPriced, goods: REJECTED };

  it('accepts priced goods without a charge as incomplete, not as a rejection', () => {
    expect(accepts(awaitingPriced, INCOMPLETE)).toBe(true);
  });

  it('accepts a rejected position with its code: it does not depend on the place', () => {
    expect(accepts(awaitingRejected, fail('item_unavailable'))).toBe(true);
    expect(accepts(awaitingRejected, fail('not_found'))).toBe(false);
  });

  it.each([
    ['a charge next to no place', { ...awaitingPriced, charge: DELIVERY_MET }],
    ['a collect charge next to no place', { ...awaitingPriced, charge: COLLECT }],
    ['a charge on rejected goods next to no place', { ...awaitingRejected, charge: DELIVERY_MET }],
    ['a wrong marker', { ...awaitingPriced, delivery: { awaiting_place: false } }],
    [
      'an extra field in the marker',
      { ...awaitingPriced, delivery: { ...AWAITING_PLACE, ok: true } },
    ],
    ['terms in the marker', { ...awaitingPriced, delivery: { ...AWAITING_PLACE, terms: TERMS } }],
    [
      'no place on a pickup',
      { open: true, order_type: 'pickup', delivery: AWAITING_PLACE, goods: PRICED, charge: null },
    ],
  ])('rejects %s, whatever the verdict', (_name, quote) => {
    for (const verdict of [OK, INCOMPLETE, fail('item_unavailable'), fail('below_minimum_order')]) {
      expect(accepts(quote, verdict)).toBe(false);
    }
  });

  it.each([
    ['ok', OK],
    ['closed', fail('closed')],
    ['outside_delivery_area', fail('outside_delivery_area')],
    ['delivery_unavailable', fail('delivery_unavailable')],
    ['a position code', fail('item_unavailable')],
    ['below_minimum_order', fail('below_minimum_order')],
    ['invalid_input', fail('invalid_input')],
    ['manual_total_exceeds_limit', fail('manual_total_exceeds_limit')],
  ])('rejects %s for priced goods without a place', (_name, verdict) => {
    expect(accepts(awaitingPriced, verdict)).toBe(false);
  });

  it.each([
    ['a priced pickup', { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT }],
    ['a rejected pickup', { open: true, order_type: 'pickup', goods: REJECTED, charge: null }],
    [
      'a known zone with a charge',
      {
        open: true,
        order_type: 'delivery',
        delivery: KNOWN_ZONE,
        goods: PRICED,
        charge: DELIVERY_MET,
      },
    ],
    [
      'a known zone with a rejected position',
      { open: true, order_type: 'delivery', delivery: KNOWN_ZONE, goods: REJECTED, charge: null },
    ],
    [
      'a delivery rejection',
      { open: true, order_type: 'delivery', delivery: OUTSIDE, goods: PRICED, charge: null },
    ],
    ['rejected goods without a place', awaitingRejected],
  ])('rejects incomplete on %s', (_name, quote) => {
    expect(accepts(quote, INCOMPLETE)).toBe(false);
  });

  it('rejects a verdict that carries both a code and incomplete', () => {
    expect(accepts(awaitingPriced, { ...INCOMPLETE, error: 'closed' })).toBe(false);
  });

  it('rejects an unknown incomplete reason', () => {
    expect(accepts(awaitingPriced, { ok: false, incomplete: 'street_missing' })).toBe(false);
  });

  it('rejects a manual total next to incomplete', () => {
    const parsed = OrderPreviewResponseSchema.safeParse({
      quote: awaitingPriced,
      verdict: INCOMPLETE,
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: { total_cents: 900, computed_total_cents: 1300 },
    });
    expect(parsed.success).toBe(false);
  });

  it('keeps incomplete out of the error codes: createOrder never utters it', () => {
    expect(CreateOrderErrorSchema.safeParse('delivery_place_missing').success).toBe(false);
    expect(OrderPreviewErrorSchema.safeParse('delivery_place_missing').success).toBe(false);
  });

  it('tells the three states of the delivery part apart', () => {
    expect(isAwaitingPlace({ awaiting_place: true })).toBe(true);
    expect(isAwaitingPlace({ ok: true, terms: { ...TERMS, delivery_time_minutes: null } })).toBe(
      false,
    );
    expect(isAwaitingPlace({ ok: false, error: 'outside_delivery_area' })).toBe(false);
  });
});

describe('OrderPreviewResponseSchema — contact name hint', () => {
  const quote = { open: true, order_type: 'takeaway', goods: PRICED, charge: COLLECT };

  it('carries whether a contact name is expected, next to the verdict', () => {
    for (const expected of [true, false]) {
      expect(
        OrderPreviewResponseSchema.safeParse({
          quote,
          verdict: OK,
          contact_name_expected: expected,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: {
            now: { open: true },
            raster_minutes: [],
            preselected_minutes: null,
            requested: null,
          },
          manual_total: null,
        }).success,
      ).toBe(true);
    }
  });

  it('requires the hint as a boolean', () => {
    expect(
      OrderPreviewResponseSchema.safeParse({ quote, verdict: OK, manual_total: null }).success,
    ).toBe(false);
    for (const value of [null, 'yes', 1]) {
      expect(
        OrderPreviewResponseSchema.safeParse({
          quote,
          verdict: OK,
          contact_name_expected: value,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: {
            now: { open: true },
            raster_minutes: [],
            preselected_minutes: null,
            requested: null,
          },
          manual_total: null,
        }).success,
      ).toBe(false);
    }
  });

  it('keeps a missing name out of the verdict, also when a name is expected', () => {
    expect(
      OrderPreviewResponseSchema.safeParse({
        quote,
        verdict: fail('name_required'),
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: {
          now: { open: true },
          raster_minutes: [],
          preselected_minutes: null,
          requested: null,
        },
        manual_total: null,
      }).success,
    ).toBe(false);
  });
});
