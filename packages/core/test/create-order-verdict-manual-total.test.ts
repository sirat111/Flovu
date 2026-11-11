import { createOrderVerdict, type FrozenOrderLine, type OrderQuote } from '@fluvo/core';
import { MAX_ORDER_TOTAL_CENTS, type Cents } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Gesamtpreis von Hand (Q62, ADR 0046): Das Urteil nennt neben der berechneten Rechnung den zahlbaren
// Betrag (`payable_total_cents`: gesetzt, sonst berechnet) und ob er von Hand gesetzt ist
// (`manual_total`). Mindestbestellwert und Obergrenzen gelten weiter gegen die berechnete Rechnung —
// ein gesetzter Betrag hebt `below_minimum_order` weder auf noch loest er es aus. Die Summengrenze
// gilt zusaetzlich fuer den gesetzten Betrag und hat einen eigenen Code. 0 Cent ist erlaubt, auch
// unter der Liefergebuehr. Entspricht der gesetzte Betrag genau der berechneten Summe, ist er keine
// Ausnahme. Nur ein gesetzter Betrag traegt die berechnete Summe zusaetzlich neben dem zahlbaren.

const ITEM = '00000000-0000-4000-8000-0000000000b1';
const TERMS = {
  zone_id: '00000000-0000-4000-8000-0000000000a1',
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
} as const;

// 1200 Cent, 19 % enthalten (192 Cent).
const LINE_1200: FrozenOrderLine = {
  item_name: 'Pizza Testfall (erfunden)',
  item_number: null,
  variant_name: 'gross',
  quantity: 1,
  unit_price_cents: 1200,
  tax_rate: 'standard',
  piece_total_cents: 1200,
  line_total_cents: 1200,
  tax_cents: 192,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
};

// Zwei Pizzen: 2400 Cent Warenwert, mit Gebuehr 2650 Cent.
const LINE_2400: FrozenOrderLine = {
  ...LINE_1200,
  quantity: 2,
  piece_total_cents: 2400,
  line_total_cents: 2400,
  tax_cents: 383,
};

// 795 Cent: unter dem Mindestbestellwert der Zone (1500).
const LINE_795: FrozenOrderLine = {
  ...LINE_1200,
  item_name: 'Pizza klein (erfunden)',
  variant_name: 'klein',
  unit_price_cents: 795,
  piece_total_cents: 795,
  line_total_cents: 795,
  tax_cents: 127,
};

const PICKUP_1200: OrderQuote = {
  open: true,
  order_type: 'pickup',
  goods: {
    ok: true,
    lines: [LINE_1200],
    item_totals: [{ item_id: ITEM, total_cents: 1200 }],
    subtotal_cents: 1200,
    tax_cents: 192,
  },
  charge: { kind: 'collect', computed_total_cents: 1200, exceeds_limits: false },
};

const TAKEAWAY_1200: OrderQuote = { ...PICKUP_1200, open: true, order_type: 'takeaway' };

const DELIVERY_2650: OrderQuote = {
  open: true,
  order_type: 'delivery',
  delivery: { ok: true, terms: TERMS },
  goods: {
    ok: true,
    lines: [LINE_2400],
    item_totals: [{ item_id: ITEM, total_cents: 2400 }],
    subtotal_cents: 2400,
    tax_cents: 383,
  },
  charge: {
    kind: 'delivery',
    computed_total_cents: 2650,
    exceeds_limits: false,
    minimum_order_shortfall_cents: 0,
  },
};

const DELIVERY_BELOW_MINIMUM: OrderQuote = {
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

function manual(cents: Cents) {
  return { manualTotalCents: cents } as const;
}

// Die berechnete Rechnung heisst im Urteil `order.computed_total_cents`, nie `total_cents`: so kann
// kein Leser die berechnete mit der zahlbaren Summe verwechseln.
function expectNoAmbiguousTotal(verdict: ReturnType<typeof createOrderVerdict>): void {
  if (!verdict.ok) throw new Error('test: expected an accepted verdict');
  expect(verdict.order).not.toHaveProperty('total_cents');
  expect(verdict).not.toHaveProperty('total_cents');
}

describe('createOrderVerdict — the payable total without a set total', () => {
  it('reports the computed total as payable on a pickup and marks it as not set', () => {
    const verdict = createOrderVerdict(PICKUP_1200);
    expect(verdict).toEqual({
      ok: true,
      order_type: 'pickup',
      order: {
        lines: [LINE_1200],
        subtotal_cents: 1200,
        tax_cents: 192,
        computed_total_cents: 1200,
      },
      payable_total_cents: 1200,
      manual_total: false,
    });
    expectNoAmbiguousTotal(verdict);
  });

  it('reports subtotal plus fee as payable on a delivery', () => {
    const verdict = createOrderVerdict(DELIVERY_2650);
    expect(verdict).toEqual({
      ok: true,
      order_type: 'delivery',
      terms: TERMS,
      minimum_order_waived: false,
      order: {
        lines: [LINE_2400],
        subtotal_cents: 2400,
        tax_cents: 383,
        computed_total_cents: 2650,
      },
      payable_total_cents: 2650,
      manual_total: false,
    });
    expectNoAmbiguousTotal(verdict);
  });
});

describe('createOrderVerdict — a manually set total', () => {
  it('a lower set total on a pickup is payable; the computed total stays beside it', () => {
    const verdict = createOrderVerdict(PICKUP_1200, manual(1000));
    expect(verdict).toEqual({
      ok: true,
      order_type: 'pickup',
      order: {
        lines: [LINE_1200],
        subtotal_cents: 1200,
        tax_cents: 192,
        computed_total_cents: 1200,
      },
      payable_total_cents: 1000,
      manual_total: true,
      computed_total_cents: 1200,
    });
    expectNoAmbiguousTotal(verdict);
  });

  it('a higher set total on a takeaway is payable', () => {
    expect(createOrderVerdict(TAKEAWAY_1200, manual(1500))).toMatchObject({
      ok: true,
      order_type: 'takeaway',
      payable_total_cents: 1500,
      manual_total: true,
      computed_total_cents: 1200,
      order: { subtotal_cents: 1200, computed_total_cents: 1200 },
    });
  });

  it('on a delivery the set total includes the fee; computed stays subtotal plus fee', () => {
    const verdict = createOrderVerdict(DELIVERY_2650, manual(2000));
    expect(verdict).toEqual({
      ok: true,
      order_type: 'delivery',
      terms: TERMS,
      minimum_order_waived: false,
      order: {
        lines: [LINE_2400],
        subtotal_cents: 2400,
        tax_cents: 383,
        computed_total_cents: 2650,
      },
      payable_total_cents: 2000,
      manual_total: true,
      computed_total_cents: 2650,
    });
    expectNoAmbiguousTotal(verdict);
  });

  it('accepts 0 cents — on the house', () => {
    expect(createOrderVerdict(PICKUP_1200, manual(0))).toMatchObject({
      ok: true,
      payable_total_cents: 0,
      manual_total: true,
      computed_total_cents: 1200,
    });
  });

  it('accepts a set total below the delivery fee', () => {
    expect(createOrderVerdict(DELIVERY_2650, manual(100))).toMatchObject({
      ok: true,
      payable_total_cents: 100,
      manual_total: true,
      computed_total_cents: 2650,
      order: { computed_total_cents: 2650 },
    });
  });

  it('a set total equal to the computed total is not an exception and carries no second total', () => {
    const verdict = createOrderVerdict(DELIVERY_2650, manual(2650));
    expect(verdict).toMatchObject({
      ok: true,
      payable_total_cents: 2650,
      manual_total: false,
    });
    expect(verdict).not.toHaveProperty('computed_total_cents');
  });

  it('without a set total the verdict carries no second total', () => {
    expect(createOrderVerdict(PICKUP_1200)).not.toHaveProperty('computed_total_cents');
  });
});

describe('createOrderVerdict — the minimum order value is judged on the computed goods value', () => {
  it('a set total above the minimum does not lift below_minimum_order', () => {
    expect(createOrderVerdict(DELIVERY_BELOW_MINIMUM, manual(2000))).toEqual({
      ok: false,
      error: 'below_minimum_order',
    });
  });

  it('a set total below the minimum does not trigger below_minimum_order', () => {
    expect(createOrderVerdict(DELIVERY_2650, manual(500))).toMatchObject({
      ok: true,
      payable_total_cents: 500,
      manual_total: true,
      computed_total_cents: 2650,
      minimum_order_waived: false,
    });
  });

  it('the set total and the minimum waiver apply independently', () => {
    expect(
      createOrderVerdict(DELIVERY_BELOW_MINIMUM, {
        waiveMinimumOrder: true,
        manualTotalCents: 500,
      }),
    ).toEqual({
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
      payable_total_cents: 500,
      manual_total: true,
      computed_total_cents: 1045,
    });
  });
});

describe('createOrderVerdict — limits', () => {
  it('a computed total over the limits stays invalid_input even with a small set total', () => {
    expect(
      createOrderVerdict(
        {
          ...PICKUP_1200,
          charge: { kind: 'collect', computed_total_cents: 1200, exceeds_limits: true },
        },
        manual(1000),
      ),
    ).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('a set total over the order limit is rejected with its own code', () => {
    expect(createOrderVerdict(PICKUP_1200, manual(MAX_ORDER_TOTAL_CENTS + 1))).toEqual({
      ok: false,
      error: 'manual_total_exceeds_limit',
    });
  });

  it('a set total over the order limit on a delivery is rejected with its own code', () => {
    expect(createOrderVerdict(DELIVERY_2650, manual(MAX_ORDER_TOTAL_CENTS + 1))).toEqual({
      ok: false,
      error: 'manual_total_exceeds_limit',
    });
  });

  it('the largest safe integer as set total is rejected with its own code', () => {
    expect(createOrderVerdict(PICKUP_1200, manual(Number.MAX_SAFE_INTEGER))).toEqual({
      ok: false,
      error: 'manual_total_exceeds_limit',
    });
  });

  it('a set total exactly at the order limit is accepted', () => {
    expect(createOrderVerdict(PICKUP_1200, manual(MAX_ORDER_TOTAL_CENTS))).toMatchObject({
      ok: true,
      payable_total_cents: MAX_ORDER_TOTAL_CENTS,
      manual_total: true,
      computed_total_cents: 1200,
    });
  });

  it('below_minimum_order still goes before a set total over the limit', () => {
    expect(createOrderVerdict(DELIVERY_BELOW_MINIMUM, manual(MAX_ORDER_TOTAL_CENTS + 1))).toEqual({
      ok: false,
      error: 'below_minimum_order',
    });
  });

  it('a delivery or position rejection goes before the set total', () => {
    expect(
      createOrderVerdict(
        {
          open: true,
          order_type: 'delivery',
          delivery: { ok: false, error: 'outside_delivery_area' },
          goods: DELIVERY_2650.goods,
          charge: null,
        },
        manual(1000),
      ),
    ).toEqual({ ok: false, error: 'outside_delivery_area' });
    expect(
      createOrderVerdict(
        {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'item_unavailable', item_index: 0 },
          charge: null,
        },
        manual(1000),
      ),
    ).toEqual({ ok: false, error: 'item_unavailable' });
  });
});
