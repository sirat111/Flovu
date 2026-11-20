import { describe, expect, it } from 'vitest';
// Ausdrueckliche Wahl einer Kombi (ADR 0065 Punkt 6, Nachtrag 2026-11-19): Anlegen und Vorschau nehmen je Wahl nur
// Angebot und Positionen, nie einen Betrag, in begrenzter Zahl. Eine abgelehnte Wahl nennt Code, Wahl und Position,
// nie einen Namen. Ein inklusiver Belag steht mit 0 € und Kennzeichen im eingefrorenen Extra; alte Zeilen ohne
// Kennzeichen bleiben lesbar. Die Antwort der Vorschau nennt die gewaehlten Gruppen so, wie sie eingefroren wuerden,
// und widerspricht sich nie mit Rechnung und Urteil.
import {
  AmendOrderInputSchema,
  AmendOrderResultSchema,
  CreateOrderInputSchema,
  CreateOrderResultSchema,
  MAX_COMBO_PIECES,
  MAX_ORDER_POSITIONS,
  OptionSnapshotSchema,
  OrderItemSchema,
  OrderPreviewBodySchema,
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
} from '@fluvo/schemas';

const OFFER = '55555555-5555-4555-8555-555555555555';
const ITEM = '44444444-4444-4444-8444-444444444444';
const VARIANT = '33333333-3333-4333-8333-333333333333';
const ORDER = '22222222-2222-4222-8222-222222222222';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000182';

const position = { item_id: ITEM, variant_id: VARIANT, quantity: 1 };
const positions = [position, position, position];
const choice = { offer_id: OFFER, item_indexes: [0, 1, 2] };

function order(combos: unknown, actor = STAFF) {
  return {
    order_type: 'pickup',
    channel: 'manual',
    actor,
    idempotency_key: 'combo-choice-schema-1',
    items: positions,
    combos,
  };
}

describe('the combo choice at the input', () => {
  it('takes an offer and positions, for createOrder and the preview', () => {
    expect(CreateOrderInputSchema.safeParse(order([choice])).success).toBe(true);
    const draft = { order_type: 'pickup', items: positions, combos: [choice] };
    expect(OrderQuoteDraftSchema.safeParse(draft).success).toBe(true);
    expect(OrderPreviewBodySchema.safeParse(draft).success).toBe(true);
  });

  it('is optional', () => {
    const { combos: _omitted, ...without } = order([]);
    expect(CreateOrderInputSchema.safeParse(without).success).toBe(true);
  });

  it.each([
    ['a price', { ...choice, price_cents: 100 }],
    ['a share', { ...choice, combo_price_cents: 100 }],
    ['no positions', { ...choice, item_indexes: [] }],
    ['a negative position', { ...choice, item_indexes: [-1] }],
    ['a broken position', { ...choice, item_indexes: [0.5] }],
    ['a position beyond the order limit', { ...choice, item_indexes: [MAX_ORDER_POSITIONS] }],
    [
      'more pieces than a combo has',
      { ...choice, item_indexes: Array(MAX_COMBO_PIECES + 1).fill(0) },
    ],
    ['no offer', { item_indexes: [0] }],
    ['an offer that is no ID', { ...choice, offer_id: 'combo-1' }],
  ])('rejects a choice with %s', (_name, wrong) => {
    expect(CreateOrderInputSchema.safeParse(order([wrong])).success).toBe(false);
    const draft = { order_type: 'pickup', items: positions, combos: [wrong] };
    expect(OrderQuoteDraftSchema.safeParse(draft).success).toBe(false);
  });

  it('rejects more choices than an order has positions', () => {
    const many = Array.from({ length: MAX_ORDER_POSITIONS + 1 }, () => choice);
    expect(CreateOrderInputSchema.safeParse(order(many)).success).toBe(false);
  });

  it('takes a choice next to an amendment in the preview body', () => {
    const body = {
      order_type: 'pickup',
      items: positions,
      combos: [choice],
      amend: { order_id: ORDER, expected_revision: 1, carried: [] },
    };
    expect(OrderPreviewBodySchema.safeParse(body).success).toBe(true);
  });
});

describe('the combo choice when an order is amended', () => {
  const amend = (change: Record<string, unknown>) => ({
    order_id: ORDER,
    role: 'annahme',
    actor: STAFF,
    idempotency_key: 'combo-amend-schema-1',
    expected_revision: 1,
    items: [{ from_position_no: 1, quantity: 1 }, position, position, position],
    ...change,
  });

  it('takes an offer and positions next to the positions', () => {
    const input = amend({ combos: [{ offer_id: OFFER, item_indexes: [1, 2, 3] }] });
    expect(AmendOrderInputSchema.safeParse(input).success).toBe(true);
  });

  it('rejects an amount in the choice', () => {
    const input = amend({ combos: [{ offer_id: OFFER, item_indexes: [1, 2], price_cents: 1 }] });
    expect(AmendOrderInputSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a choice without positions to choose from', () => {
    const { items: _omitted, ...withoutItems } = amend({
      combos: [{ offer_id: OFFER, item_indexes: [0] }],
    });
    expect(AmendOrderInputSchema.safeParse(withoutItems).success).toBe(false);
  });

  it('names a group carried only in part by the position', () => {
    const result = { ok: false, error: 'combo_partially_carried', item_index: 2 };
    expect(AmendOrderResultSchema.parse(result)).toEqual(result);
    expect(
      AmendOrderResultSchema.safeParse({ ok: false, error: 'combo_partially_carried' }).success,
    ).toBe(false);
  });

  it('names a rejected choice like createOrder does', () => {
    const result = {
      ok: false,
      error: 'combo_position_carried',
      combo_index: 0,
      item_index: 0,
    };
    expect(AmendOrderResultSchema.parse(result)).toEqual(result);
  });
});

describe('a rejected combo choice', () => {
  it('names the code, the choice and the position', () => {
    const result = {
      ok: false,
      error: 'combo_position_conflict',
      combo_index: 1,
      item_index: 2,
    };
    expect(CreateOrderResultSchema.parse(result)).toEqual(result);
  });

  it('may name no position', () => {
    const result = { ok: false, error: 'combo_not_found', combo_index: 0, item_index: null };
    expect(CreateOrderResultSchema.safeParse(result).success).toBe(true);
  });

  it('always names the choice for a combo code, and never for another code', () => {
    expect(CreateOrderResultSchema.safeParse({ ok: false, error: 'combo_mismatch' }).success).toBe(
      false,
    );
    expect(
      CreateOrderResultSchema.safeParse({
        ok: false,
        error: 'not_found',
        combo_index: 0,
        item_index: null,
      }).success,
    ).toBe(false);
  });

  it('carries nothing else, such as a name', () => {
    const result = {
      ok: false,
      error: 'combo_not_found',
      combo_index: 0,
      item_index: null,
      name: 'Abend-Kombi (erfunden)',
    };
    expect(CreateOrderResultSchema.safeParse(result).success).toBe(false);
  });
});

describe('a menu price of 0 on a frozen line', () => {
  const line = {
    id: '11111111-1111-4111-8111-111111111111',
    order_id: ORDER,
    revision: 1,
    position_no: 1,
    item_name_snapshot: 'Dip (erfunden)',
    variant_name_snapshot: null,
    quantity: 1,
    unit_price_cents: 0,
    tax_rate: 'reduced',
    tax_cents: 0,
    choices_snapshot: [],
    options_snapshot: [],
    removals_snapshot: [],
    credit_cents: 0,
    line_total_cents: 0,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: 0,
    combo_group_no: 1,
  };

  it('is a combo line with a share of 0', () => {
    expect(OrderItemSchema.safeParse(line).success).toBe(true);
  });

  it('is never a line with a daily price', () => {
    const daily = {
      ...line,
      combo_group_no: null,
      offer_id: OFFER,
      offer_name_snapshot: 'Tagespreis (erfunden)',
    };
    expect(OrderItemSchema.safeParse(daily).success).toBe(false);
  });
});

describe('an included topping in the frozen extras', () => {
  it('stands at 0 € with its mark', () => {
    const topping = { name: 'Pilze', surcharge_cents: 0, included: true };
    expect(OptionSnapshotSchema.parse(topping)).toEqual(topping);
  });

  it('reads an older extra without the mark as not included', () => {
    const extra = { name: 'Pilze', surcharge_cents: 100 };
    expect(OptionSnapshotSchema.parse(extra)).toEqual(extra);
  });

  it('never costs anything', () => {
    const topping = { name: 'Pilze', surcharge_cents: 100, included: true };
    expect(OptionSnapshotSchema.safeParse(topping).success).toBe(false);
    expect(
      OptionSnapshotSchema.safeParse({ name: 'Pilze', surcharge_cents: 0, included: false })
        .success,
    ).toBe(false);
  });
});

describe('the chosen combos in the preview answer', () => {
  function line(unit: number, quantity = 1) {
    return {
      item_name: 'Pizza Testfall (erfunden)',
      item_number: null,
      variant_name: '28 cm',
      quantity,
      unit_price_cents: unit,
      tax_rate: 'reduced',
      piece_total_cents: unit,
      line_total_cents: unit * quantity,
      tax_cents: 0,
      choices_snapshot: [],
      options_snapshot: [],
      removals_snapshot: [],
      credit_cents: 0,
      offer: null,
    };
  }

  function quoteOf(lines: readonly ReturnType<typeof line>[]) {
    const subtotal = lines.reduce((sum, l) => sum + l.line_total_cents, 0);
    return {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines,
        item_totals: [{ item_id: ITEM, total_cents: subtotal }],
        subtotal_cents: subtotal,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
    };
  }

  // Zwei Pizzen zu 1000 und 800 als Kombi fuer 1500: Anteile 834 und 666.
  const group = {
    group_no: 1,
    offer_id: OFFER,
    name: 'Pizza-Duo (erfunden)',
    combo_price_cents: 1500,
    list_price_sum_cents: 1800,
    pieces: [
      { item_index: 0, list_price_cents: 1000, share_cents: 834, on_top_cents: 0 },
      { item_index: 1, list_price_cents: 800, share_cents: 666, on_top_cents: 0 },
    ],
  };
  const BOUND = [line(834), line(666), line(300)];

  function response(
    chosen: unknown,
    quote: unknown = quoteOf(BOUND),
    verdict: unknown = { ok: true },
  ) {
    return {
      quote,
      verdict,
      contact_name_expected: false,
      manual_total: null,
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      combo_suggestions: [],
      chosen_combos: chosen,
    };
  }

  const accepts = (chosen: unknown, quote?: unknown, verdict?: unknown) =>
    OrderPreviewResponseSchema.safeParse(response(chosen, quote, verdict)).success;

  it('is required and empty without a choice', () => {
    expect(accepts({ ok: true, groups: [] }, quoteOf([line(1000)]))).toBe(true);
    const { chosen_combos: _omitted, ...without } = response({ ok: true, groups: [] });
    expect(OrderPreviewResponseSchema.safeParse(without).success).toBe(false);
  });

  it('names each group with the shares on its positions', () => {
    expect(accepts({ ok: true, groups: [group] })).toBe(true);
  });

  // Der Name ist eine eingefrorene Kopie: Er folgt der Regel der gespeicherten Gruppe, nicht der heutigen Pflege.
  it('keeps a frozen name as stored, with spaces around and any length', () => {
    const name = `  ${'Sehr lange Kombi (erfunden) '.repeat(20)}`;
    expect(accepts({ ok: true, groups: [{ ...group, name }] })).toBe(true);
    expect(accepts({ ok: true, groups: [{ ...group, name: '   ' }] })).toBe(false);
  });

  // Was die Zeile ueber den Anteil hinaus kostet (Wahl, bezahlte Belaege und Extras, minus Ausgleich), nennt der Server,
  // damit der Zettel nichts rechnet.
  it('names what each line carries on top of its share', () => {
    const withExtra = { ...line(834), piece_total_cents: 1004, line_total_cents: 1004 };
    const pieces = [
      { item_index: 0, list_price_cents: 1000, share_cents: 834, on_top_cents: 170 },
      { item_index: 1, list_price_cents: 800, share_cents: 666, on_top_cents: 0 },
    ];
    const quote = quoteOf([withExtra, line(666), line(300)]);
    expect(accepts({ ok: true, groups: [{ ...group, pieces }] }, quote)).toBe(true);
  });

  it('rejects a piece without what it carries on top, or with another amount than its line', () => {
    const withExtra = { ...line(834), piece_total_cents: 1004, line_total_cents: 1004 };
    const quote = quoteOf([withExtra, line(666), line(300)]);
    const without = group.pieces.map(({ on_top_cents: _omitted, ...rest }) => rest);
    expect(accepts({ ok: true, groups: [{ ...group, pieces: without }] })).toBe(false);
    expect(accepts({ ok: true, groups: [group] }, quote)).toBe(false);
    const negative = group.pieces.map((piece) => ({ ...piece, on_top_cents: -1 }));
    expect(accepts({ ok: true, groups: [{ ...group, pieces: negative }] })).toBe(false);
  });

  it('rejects shares that do not add up to the combo price', () => {
    const pieces = [
      { item_index: 0, list_price_cents: 1000, share_cents: 835, on_top_cents: 0 },
      { item_index: 1, list_price_cents: 800, share_cents: 666, on_top_cents: 0 },
    ];
    expect(
      accepts({ ok: true, groups: [{ ...group, pieces }] }, quoteOf([line(835), line(666)])),
    ).toBe(false);
  });

  it('rejects menu prices that do not add up to the stored sum', () => {
    expect(accepts({ ok: true, groups: [{ ...group, list_price_sum_cents: 1900 }] })).toBe(false);
  });

  it('rejects a share above its menu price', () => {
    const pieces = [
      { item_index: 0, list_price_cents: 700, share_cents: 834, on_top_cents: 0 },
      { item_index: 1, list_price_cents: 1100, share_cents: 666, on_top_cents: 0 },
    ];
    expect(accepts({ ok: true, groups: [{ ...group, pieces }] })).toBe(false);
  });

  it('rejects a share that is not the price of its line', () => {
    expect(
      accepts({ ok: true, groups: [group] }, quoteOf([line(1000), line(800), line(300)])),
    ).toBe(false);
  });

  it('rejects a bound line with more than one piece', () => {
    expect(accepts({ ok: true, groups: [group] }, quoteOf([line(834, 2), line(666)]))).toBe(false);
  });

  it('rejects a position bound to two groups', () => {
    const second = { ...group, group_no: 2 };
    expect(accepts({ ok: true, groups: [group, second] })).toBe(false);
  });

  it('rejects a group for a position the quote does not have', () => {
    expect(accepts({ ok: true, groups: [group] }, quoteOf([line(834)]))).toBe(false);
  });

  it('carries a rejected choice next to the same verdict, and never next to an accepted one', () => {
    const rejection = { ok: false, error: 'combo_mismatch', combo_index: 0, item_index: null };
    const plain = quoteOf([line(1000), line(800), line(300)]);
    expect(accepts(rejection, plain, { ok: false, error: 'combo_mismatch' })).toBe(true);
    expect(accepts(rejection, plain, { ok: true })).toBe(false);
    expect(accepts({ ok: true, groups: [] }, plain, { ok: false, error: 'combo_mismatch' })).toBe(
      false,
    );
  });
});
