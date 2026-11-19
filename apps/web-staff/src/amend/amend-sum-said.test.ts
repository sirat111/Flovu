import { describe, expect, it } from 'vitest';
import { OrderPreviewResponseSchema, type OrderPreviewResponse } from '@fluvo/schemas';
import type { OrderPreviewState } from '../new-order/use-order-preview';
import { firstSumSaid, nextAmendSumSaid, type AmendSumSaid } from './amend-sum-said';

// Ansage zur Summe beim Ändern (WCAG 4.1.3): Vorleser hören, dass neu gerechnet wurde, dass der Mindestwert
// unterschritten ist und dass die Vorschau scheiterte, nie einen Betrag. Die erste Antwort zum geladenen Zettel
// ist nichts Neues und bleibt still. Dieselbe Antwort sagt nichts ein zweites Mal.

const GOODS = { ok: true, lines: [], item_totals: [], subtotal_cents: 1234, tax_cents: 0 };
const TERMS = {
  zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
  zone_name: 'Zone Nord',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 40,
};

function ready(quote: Record<string, unknown>, verdict: unknown): OrderPreviewState {
  const preview: OrderPreviewResponse = OrderPreviewResponseSchema.parse({
    quote,
    verdict,
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { kind: 'ready', preview };
}

const ACCEPTED = ready(
  {
    open: true,
    order_type: 'delivery',
    delivery: { ok: true, terms: TERMS },
    goods: GOODS,
    charge: {
      kind: 'delivery',
      computed_total_cents: 1484,
      exceeds_limits: false,
      minimum_order_shortfall_cents: 0,
    },
  },
  { ok: true },
);
const BELOW_MINIMUM = ready(
  {
    open: true,
    order_type: 'delivery',
    delivery: { ok: true, terms: TERMS },
    goods: GOODS,
    charge: {
      kind: 'delivery',
      computed_total_cents: 1484,
      exceeds_limits: false,
      minimum_order_shortfall_cents: 266,
    },
  },
  { ok: false, error: 'below_minimum_order' },
);
const OUTSIDE = ready(
  {
    open: true,
    order_type: 'delivery',
    delivery: { ok: false, error: 'outside_delivery_area' },
    goods: GOODS,
    charge: null,
  },
  { ok: false, error: 'outside_delivery_area' },
);
const CLOSED = ready(
  {
    open: false,
    reopens_at: '2026-10-07T09:00:00.000Z',
    order_type: 'delivery',
    goods: GOODS,
    charge: null,
  },
  { ok: false, error: 'closed' },
);
const FAILED: OrderPreviewState = { kind: 'failed', failure: 'network' };

const NO_AMOUNT = /€|\d+,\d\d/;

function start(): AmendSumSaid {
  return firstSumSaid('v1');
}

describe('nextAmendSumSaid', () => {
  it('the first answer to the loaded ticket is nothing new', () => {
    const first = start();

    expect(nextAmendSumSaid(first, ACCEPTED, 'v1')).toBe(first);
    expect(first.text).toBe('');
  });

  it('while calculating, without a position and offline it stays silent', () => {
    const first = start();

    for (const state of [
      { kind: 'pending' },
      { kind: 'empty' },
      { kind: 'offline' },
      { kind: 'expired' },
    ] as const) {
      expect(nextAmendSumSaid(first, state, 'v2')).toBe(first);
    }
  });

  it('a new total after a change is said, without the amount', () => {
    const next = nextAmendSumSaid(start(), ACCEPTED, 'v2');

    expect(next.text).toBe('Neue Summe berechnet.');
    expect(next.text).not.toMatch(NO_AMOUNT);
  });

  it('every further change is said again, a repeated answer is not', () => {
    const second = nextAmendSumSaid(start(), ACCEPTED, 'v2');
    const third = nextAmendSumSaid(second, ACCEPTED, 'v3');
    const backToFirst = nextAmendSumSaid(third, ACCEPTED, 'v1');

    expect(nextAmendSumSaid(second, ACCEPTED, 'v2')).toBe(second);
    expect(third.id).not.toBe(second.id);
    expect(third.text).toBe('Neue Summe berechnet.');
    expect(backToFirst.id).not.toBe(third.id);
  });

  it('below the minimum it says so and that saving still works, without an amount', () => {
    const next = nextAmendSumSaid(start(), BELOW_MINIMUM, 'v2');

    expect(next.text).toBe(
      'Neue Summe berechnet. Unter dem Mindestbestellwert, Speichern geht trotzdem.',
    );
    expect(next.text).not.toMatch(NO_AMOUNT);
  });

  it('the same answer below the minimum is not said again, not even shorter', () => {
    const next = nextAmendSumSaid(start(), BELOW_MINIMUM, 'v2');

    expect(nextAmendSumSaid(next, BELOW_MINIMUM, 'v2')).toBe(next);
  });

  it('a loaded ticket already below the minimum says that, not that something was recalculated', () => {
    expect(nextAmendSumSaid(start(), BELOW_MINIMUM, 'v1').text).toBe(
      'Unter dem Mindestbestellwert, Speichern geht trotzdem.',
    );
  });

  it('a failed preview is said, once, and the way back as well', () => {
    const failed = nextAmendSumSaid(start(), FAILED, 'v1');

    expect(failed.text).toContain('Summe gerade nicht verfügbar');
    expect(failed.text).not.toMatch(NO_AMOUNT);
    expect(nextAmendSumSaid(failed, FAILED, 'v1')).toBe(failed);
    expect(nextAmendSumSaid(failed, ACCEPTED, 'v1').text).toBe('Summe steht wieder da.');
  });

  it('a throttled preview and a rejected ticket are said', () => {
    expect(nextAmendSumSaid(start(), { kind: 'rate_limited' }, 'v2').text).toContain('gebremst');
    expect(nextAmendSumSaid(start(), { kind: 'invalid' }, 'v2').text).toContain('Keine Summe');
    expect(nextAmendSumSaid(start(), OUTSIDE, 'v2').text).toContain('Außerhalb des Liefergebiets');
  });

  it('a closed restaurant is no problem here: only the goods value was recalculated', () => {
    const next = nextAmendSumSaid(start(), CLOSED, 'v2');

    expect(next.text).toBe('Warenwert neu berechnet.');
    expect(next.text).not.toMatch(NO_AMOUNT);
  });
});
