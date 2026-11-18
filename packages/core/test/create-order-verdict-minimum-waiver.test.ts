import { createOrderVerdict, type OrderQuote } from '@fluvo/core';
import type { QuoteLine } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// FA-05 Ausnahme 4b: Mit der Ausnahme nimmt das Urteil eine Lieferung unter dem Mindestbestellwert an
// und vermerkt das (`minimum_order_waived`). Liefer- und Positionsablehnung sowie die Obergrenzen
// gehen weiter vor. Ohne Ausnahme bleibt alles wie bisher; die Vorschau ruft ohne Optionen auf.

const ITEM = '00000000-0000-4000-8000-0000000000b1';
const TERMS = {
  zone_id: '00000000-0000-4000-8000-0000000000a1',
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
} as const;

// 795 Cent, 19 % enthalten (127 Cent).
const LINE_795: QuoteLine = {
  item_name: 'Pizza klein (erfunden)',
  item_number: null,
  variant_name: 'klein',
  quantity: 1,
  unit_price_cents: 795,
  tax_rate: 'standard',
  piece_total_cents: 795,
  line_total_cents: 795,
  tax_cents: 127,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
  offer: null,
};

const LINE_1500: QuoteLine = {
  ...LINE_795,
  unit_price_cents: 1500,
  piece_total_cents: 1500,
  line_total_cents: 1500,
  tax_cents: 239,
};

const BELOW: OrderQuote = {
  open: true,
  order_type: 'delivery',
  delivery: { ok: true, terms: TERMS },
  goods: {
    ok: true,
    lines: [LINE_795],
    item_totals: [{ item_id: ITEM, total_cents: 795 }],
    subtotal_cents: 795,
    tax_cents: 127,
  },
  charge: {
    kind: 'delivery',
    computed_total_cents: 1045,
    exceeds_limits: false,
    minimum_order_shortfall_cents: 705,
  },
};

const REACHED: OrderQuote = {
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

const WAIVE = { waiveMinimumOrder: true } as const;

describe('createOrderVerdict — waiving the minimum order value', () => {
  it('rejects a delivery below the minimum without the waiver', () => {
    expect(createOrderVerdict(BELOW)).toEqual({ ok: false, error: 'below_minimum_order' });
  });

  it('accepts a delivery below the minimum with the waiver and marks it as waived', () => {
    expect(createOrderVerdict(BELOW, WAIVE)).toEqual({
      ok: true,
      order_type: 'delivery',
      terms: TERMS,
      minimum_order_waived: true,
      order: {
        lines: [LINE_795],
        subtotal_cents: 795,
        tax_cents: 127,
        computed_total_cents: 1045,
      },
      payable_total_cents: 1045,
      manual_total: false,
    });
  });

  it('does not mark the waiver when the minimum is reached anyway', () => {
    const verdict = createOrderVerdict(REACHED, WAIVE);
    expect(verdict).toMatchObject({
      ok: true,
      order_type: 'delivery',
      minimum_order_waived: false,
    });
  });

  it('marks a delivery without the waiver as not waived', () => {
    expect(createOrderVerdict(REACHED)).toMatchObject({ ok: true, minimum_order_waived: false });
  });

  it('still rejects exceeded limits with invalid_input', () => {
    const verdict = createOrderVerdict(
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: true, terms: TERMS },
        goods: {
          ok: true,
          lines: [LINE_795],
          item_totals: [{ item_id: ITEM, total_cents: 795 }],
          subtotal_cents: 795,
          tax_cents: 127,
        },
        charge: {
          kind: 'delivery',
          computed_total_cents: 1045,
          exceeds_limits: true,
          minimum_order_shortfall_cents: 705,
        },
      },
      WAIVE,
    );
    expect(verdict).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('lets a delivery rejection go first', () => {
    const verdict = createOrderVerdict(
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: false, error: 'outside_delivery_area' },
        goods: BELOW.goods,
        charge: null,
      },
      WAIVE,
    );
    expect(verdict).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('lets a position rejection go first', () => {
    const verdict = createOrderVerdict(
      {
        open: true,
        order_type: 'delivery',
        delivery: { ok: true, terms: TERMS },
        goods: { ok: false, error: 'item_unavailable', item_index: 0 },
        charge: null,
      },
      WAIVE,
    );
    expect(verdict).toEqual({ ok: false, error: 'item_unavailable' });
  });
});
