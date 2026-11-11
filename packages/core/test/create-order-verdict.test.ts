import { createOrderVerdict, type FrozenOrderLine, type OrderQuote } from '@fluvo/core';
import { MAX_ORDER_TOTAL_CENTS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Das Urteil ueber eine Rechnung waehlt die erste Ablehnung in fester Reihenfolge:
// geschlossen → Lieferablehnung → Positionsablehnung → Mindestbestellwert → Obergrenzen → gesetzter
// Betrag. Rein, ohne DB: die Rechnungen sind fertige Daten, hier wird nichts nachgerechnet. Ohne Ort gibt
// es nichts zu beurteilen: das ist keine Ablehnung, sondern `incomplete`; nur eine abgelehnte Position
// haengt nicht am Ort (ADR 0040, Nachtrag 2026-11-03).

const ITEM = '00000000-0000-4000-8000-0000000000b1';
const TERMS = {
  zone_id: '00000000-0000-4000-8000-0000000000a1',
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
} as const;

// 1500 Cent, 19 % enthalten (239 Cent).
const LINE_1500: FrozenOrderLine = {
  item_name: 'Pizza Testfall (erfunden)',
  item_number: null,
  variant_name: 'gross',
  quantity: 1,
  unit_price_cents: 1500,
  tax_rate: 'standard',
  piece_total_cents: 1500,
  line_total_cents: 1500,
  tax_cents: 239,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
};

// 1300 Cent, 19 % enthalten (208 Cent).
const LINE_1300: FrozenOrderLine = {
  ...LINE_1500,
  unit_price_cents: 1300,
  piece_total_cents: 1300,
  line_total_cents: 1300,
  tax_cents: 208,
};

const DELIVERY_OK: OrderQuote = {
  open: true,
  order_type: 'delivery',
  delivery: { ok: true, terms: TERMS },
  goods: {
    ok: true,
    lines: [LINE_1500],
    item_totals: [{ item_id: ITEM, total_cents: 1500 }],
    subtotal_cents: 1500,
    tax_cents: 239,
  },
  charge: {
    kind: 'delivery',
    computed_total_cents: 1750,
    exceeds_limits: false,
    minimum_order_shortfall_cents: 0,
  },
};

const PICKUP_OK: OrderQuote = {
  open: true,
  order_type: 'pickup',
  goods: {
    ok: true,
    lines: [LINE_1300],
    item_totals: [{ item_id: ITEM, total_cents: 1300 }],
    subtotal_cents: 1300,
    tax_cents: 208,
  },
  charge: { kind: 'collect', computed_total_cents: 1300, exceeds_limits: false },
};

const PRICED_1300 = {
  ok: true,
  lines: [LINE_1300],
  item_totals: [{ item_id: ITEM, total_cents: 1300 }],
  subtotal_cents: 1300,
  tax_cents: 208,
} as const;

describe('createOrderVerdict — first rejection in a fixed order', () => {
  it('accepts a delivery and hands over the frozen order and the zone terms', () => {
    expect(createOrderVerdict(DELIVERY_OK)).toEqual({
      ok: true,
      order_type: 'delivery',
      terms: TERMS,
      minimum_order_waived: false,
      order: {
        lines: [LINE_1500],
        subtotal_cents: 1500,
        tax_cents: 239,
        computed_total_cents: 1750,
      },
      payable_total_cents: 1750,
      manual_total: false,
    });
  });

  it('accepts a pickup without zone terms', () => {
    expect(createOrderVerdict(PICKUP_OK)).toEqual({
      ok: true,
      order_type: 'pickup',
      order: {
        lines: [LINE_1300],
        subtotal_cents: 1300,
        tax_cents: 208,
        computed_total_cents: 1300,
      },
      payable_total_cents: 1300,
      manual_total: false,
    });
  });

  it('reports outside_delivery_area before an unavailable position', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: false, error: 'outside_delivery_area' },
      goods: { ok: false, error: 'item_unavailable', item_index: 0 },
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  describe('closed comes first, for every order type', () => {
    const CLOSED = { open: false, reopens_at: '2026-10-06T15:00:00.000Z' } as const;
    const COLLECT = { kind: 'collect', computed_total_cents: 1300, exceeds_limits: false } as const;

    it('reports closed for a pickup and a takeaway that are priced in full', () => {
      for (const order_type of ['pickup', 'takeaway'] as const) {
        expect(
          createOrderVerdict({ ...CLOSED, order_type, goods: PRICED_1300, charge: COLLECT }),
        ).toEqual({ ok: false, error: 'closed' });
      }
    });

    it('reports closed before a rejected position, for all order types', () => {
      const goods = { ok: false, error: 'not_found', item_index: 2 } as const;
      expect(createOrderVerdict({ ...CLOSED, order_type: 'pickup', goods, charge: null })).toEqual({
        ok: false,
        error: 'closed',
      });
      expect(
        createOrderVerdict({ ...CLOSED, order_type: 'delivery', goods, charge: null }),
      ).toEqual({ ok: false, error: 'closed' });
    });

    it('reports closed for a delivery without a zone, where it would otherwise be incomplete', () => {
      expect(
        createOrderVerdict({ ...CLOSED, order_type: 'delivery', goods: PRICED_1300, charge: null }),
      ).toEqual({ ok: false, error: 'closed' });
    });

    it('reports closed before exceeded limits', () => {
      expect(
        createOrderVerdict({
          ...CLOSED,
          order_type: 'pickup',
          goods: PRICED_1300,
          charge: { ...COLLECT, exceeds_limits: true },
        }),
      ).toEqual({ ok: false, error: 'closed' });
    });

    it('takes neither a manual total nor a waiver as a way past closed', () => {
      const quote = {
        ...CLOSED,
        order_type: 'pickup',
        goods: PRICED_1300,
        charge: COLLECT,
      } as const;
      expect(createOrderVerdict(quote, { manualTotalCents: 900 })).toEqual({
        ok: false,
        error: 'closed',
      });
      expect(createOrderVerdict(quote, { manualTotalCents: MAX_ORDER_TOTAL_CENTS + 1 })).toEqual({
        ok: false,
        error: 'closed',
      });
      expect(
        createOrderVerdict(
          { ...CLOSED, order_type: 'delivery', goods: PRICED_1300, charge: null },
          { waiveMinimumOrder: true },
        ),
      ).toEqual({ ok: false, error: 'closed' });
    });

    it('takes no notice of when it reopens', () => {
      expect(
        createOrderVerdict({
          open: false,
          reopens_at: null,
          order_type: 'pickup',
          goods: PRICED_1300,
          charge: COLLECT,
        }),
      ).toEqual({ ok: false, error: 'closed' });
    });
  });

  it('reports a delivery rejection even when the goods are priced', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: false, error: 'delivery_unavailable' },
      goods: PRICED_1300,
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, error: 'delivery_unavailable' });
  });

  it('reports an unavailable position before the minimum order value of a known zone', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: { ...TERMS, min_order_cents: 50_000 } },
      goods: { ok: false, error: 'item_unavailable', item_index: 1 },
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, error: 'item_unavailable' });
  });

  it('reports a rejected position of a pickup', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'price_missing', item_index: 0 },
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, error: 'price_missing' });
  });

  it('reports below_minimum_order when the goods value without the fee misses the minimum', () => {
    // 1300 + 250 Gebuehr laege ueber 1500 — die Gebuehr zaehlt nicht mit.
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: TERMS },
      goods: PRICED_1300,
      charge: {
        kind: 'delivery',
        computed_total_cents: 1550,
        exceeds_limits: false,
        minimum_order_shortfall_cents: 200,
      },
    });
    expect(verdict).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  it('judges the minimum from the zone terms, not from the reported shortfall', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: TERMS },
      goods: PRICED_1300,
      charge: {
        kind: 'delivery',
        computed_total_cents: 1550,
        exceeds_limits: false,
        minimum_order_shortfall_cents: 0,
      },
    });
    expect(verdict).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  it('reports below_minimum_order before exceeded limits', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: { ...TERMS, min_order_cents: 5000 } },
      goods: PRICED_1300,
      charge: {
        kind: 'delivery',
        computed_total_cents: 1550,
        exceeds_limits: true,
        minimum_order_shortfall_cents: 3700,
      },
    });
    expect(verdict).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  it('rejects a delivery whose quote exceeds the limits with invalid_input', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: TERMS },
      goods: {
        ok: true,
        lines: [LINE_1500],
        item_totals: [{ item_id: ITEM, total_cents: 1500 }],
        subtotal_cents: 1500,
        tax_cents: 239,
      },
      charge: {
        kind: 'delivery',
        computed_total_cents: 1750,
        exceeds_limits: true,
        minimum_order_shortfall_cents: 0,
      },
    });
    expect(verdict).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('rejects a takeaway whose quote exceeds the limits with invalid_input', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'takeaway',
      goods: PRICED_1300,
      charge: { kind: 'collect', computed_total_cents: 1300, exceeds_limits: true },
    });
    expect(verdict).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('calls a delivery without a place incomplete when the goods are priced', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { awaiting_place: true },
      goods: PRICED_1300,
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, incomplete: 'delivery_place_missing' });
  });

  it('reports a rejected position of a delivery without a place with its code', () => {
    const verdict = createOrderVerdict({
      open: true,
      order_type: 'delivery',
      delivery: { awaiting_place: true },
      goods: { ok: false, error: 'item_unavailable', item_index: 0 },
      charge: null,
    });
    expect(verdict).toEqual({ ok: false, error: 'item_unavailable' });
  });

  it('stays incomplete without a place, even with a manual total over the limit', () => {
    const verdict = createOrderVerdict(
      {
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: PRICED_1300,
        charge: null,
      },
      { manualTotalCents: MAX_ORDER_TOTAL_CENTS + 1 },
    );
    expect(verdict).toEqual({ ok: false, incomplete: 'delivery_place_missing' });
  });
});
