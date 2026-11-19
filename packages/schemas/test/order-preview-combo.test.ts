import { describe, expect, it } from 'vitest';
// Kombi-Vorschlaege in der Vorschau (ADR 0065 Punkt 6): Die Antwort traegt immer `combo_suggestions`, eine Liste, leer
// ohne Vorschlag. Ein Vorschlag nennt Angebot, Name, die Positionen je Stueck (aufsteigend), ob eine Position erst
// aufgeteilt werden muss, und drei Betraege in Cent. Er ist nur ein Hinweis: Die Rechnung daneben bleibt die ohne
// Kombi. Eine Antwort, deren Vorschlag nicht zu ihren Positionen passt, widerspricht sich und wird abgelehnt.
import {
  MAX_COMBO_PIECES,
  MAX_COMBO_SUGGESTIONS,
  OrderPreviewResponseSchema,
  type ComboSuggestion,
} from '@fluvo/schemas';

const OFFER = '55555555-5555-4555-8555-555555555555';
const ITEM = '44444444-4444-4444-8444-444444444444';

function line(quantity: number, unit = 1000) {
  return {
    item_name: 'Pizza Testfall (erfunden)',
    item_number: null,
    variant_name: '32 cm',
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

// Vier Positionen: zwei Pizzen, ein Salat, eine Cola; die vierte mit Menge 2.
const LINES = [line(1), line(1), line(1, 600), line(2, 300)];
const SUBTOTAL = 1000 + 1000 + 600 + 600;
const QUOTE = {
  open: true,
  order_type: 'pickup',
  goods: {
    ok: true,
    lines: LINES,
    item_totals: [{ item_id: ITEM, total_cents: SUBTOTAL }],
    subtotal_cents: SUBTOTAL,
    tax_cents: 0,
  },
  charge: { kind: 'collect', computed_total_cents: SUBTOTAL, exceeds_limits: false },
};
const TIME = {
  now: { open: true },
  raster_minutes: [],
  preselected_minutes: null,
  requested: null,
};

const SUGGESTION: ComboSuggestion = {
  offer_id: OFFER,
  name: 'Pizza-Abend (erfunden)',
  item_indexes: [0, 1, 2, 3],
  needs_split: true,
  combo_total_cents: 2400,
  regular_total_cents: 2900,
  saving_cents: 500,
};

function response(suggestions: unknown, quote: unknown = QUOTE) {
  return {
    quote,
    verdict: { ok: true },
    contact_name_expected: false,
    time: TIME,
    manual_total: null,
    combo_suggestions: suggestions,
    chosen_combos: { ok: true, groups: [] },
  };
}

const accepts = (suggestions: unknown, quote?: unknown) =>
  OrderPreviewResponseSchema.safeParse(response(suggestions, quote)).success;

describe('OrderPreviewResponseSchema — combo suggestions', () => {
  // Jede Ablehnung unten weicht vom angenommenen Vorschlag in genau einem Punkt ab.
  const rejectsOnly = (changed: unknown, quote?: unknown) => {
    expect(accepts([SUGGESTION], quote)).toBe(true);
    expect(accepts([changed], quote)).toBe(false);
  };

  it('accepts an empty list and a list of suggestions', () => {
    expect(accepts([])).toBe(true);
    expect(accepts([SUGGESTION])).toBe(true);
  });

  it('requires the list, also when there is no suggestion', () => {
    const { combo_suggestions: _left, ...without } = response([]);
    expect(OrderPreviewResponseSchema.safeParse(without).success).toBe(false);
    expect(accepts(null)).toBe(false);
  });

  it('keeps the suggestions of the answer when parsed', () => {
    const parsed = OrderPreviewResponseSchema.parse(response([SUGGESTION]));
    expect(parsed.combo_suggestions).toEqual([SUGGESTION]);
  });

  it('allows at most the largest number of suggestions', () => {
    // Eine Position mit genug Stuecken fuer jeden Vorschlag.
    const plenty = {
      ...QUOTE,
      goods: { ...QUOTE.goods, lines: [line(MAX_COMBO_SUGGESTIONS + 1), ...LINES.slice(1)] },
    };
    const one = { ...SUGGESTION, item_indexes: [0], needs_split: true };
    const many = (count: number) => Array.from({ length: count }, () => one);
    expect(accepts(many(MAX_COMBO_SUGGESTIONS), plenty)).toBe(true);
    expect(accepts(many(MAX_COMBO_SUGGESTIONS + 1), plenty)).toBe(false);
  });

  it('rejects a saving that is not the difference of the two totals', () => {
    rejectsOnly({ ...SUGGESTION, saving_cents: 400 });
    rejectsOnly({
      ...SUGGESTION,
      combo_total_cents: 2900,
      regular_total_cents: 2900,
      saving_cents: 0,
    });
  });

  it('rejects amounts that are not whole cents', () => {
    rejectsOnly({
      ...SUGGESTION,
      combo_total_cents: 2400.5,
      regular_total_cents: 2900.5,
      saving_cents: 500,
    });
  });

  it('rejects an offer id that is no uuid and a blank name', () => {
    rejectsOnly({ ...SUGGESTION, offer_id: 'offer-1' });
    rejectsOnly({ ...SUGGESTION, name: '   ' });
  });

  it('rejects positions out of order, empty or more pieces than a combo can have', () => {
    rejectsOnly({ ...SUGGESTION, item_indexes: [1, 0, 2, 3] });
    rejectsOnly({ ...SUGGESTION, item_indexes: [] });
    const tooMany = Array.from({ length: MAX_COMBO_PIECES + 1 }, () => 0);
    rejectsOnly({ ...SUGGESTION, item_indexes: tooMany, needs_split: true });
  });

  it('rejects a position the quote does not have', () => {
    rejectsOnly({ ...SUGGESTION, item_indexes: [0, 1, 2, 4] });
  });

  it('rejects more pieces of a position than it has', () => {
    rejectsOnly({ ...SUGGESTION, item_indexes: [0, 0, 2, 3] });
    expect(accepts([{ ...SUGGESTION, item_indexes: [0, 1, 3, 3] }])).toBe(true);
  });

  it('rejects a split flag that does not match the positions it uses', () => {
    rejectsOnly({ ...SUGGESTION, needs_split: false });
    rejectsOnly({ ...SUGGESTION, item_indexes: [0, 1, 2], needs_split: true });
    expect(accepts([{ ...SUGGESTION, item_indexes: [0, 1, 2], needs_split: false }])).toBe(true);
  });

  it('rejects suggestions next to a rejected position', () => {
    const rejected = {
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'item_unavailable', item_index: 0 },
      charge: null,
    };
    const answer = (suggestions: unknown) =>
      OrderPreviewResponseSchema.safeParse({
        ...response(suggestions, rejected),
        verdict: { ok: false, error: 'item_unavailable' },
      }).success;
    expect(answer([])).toBe(true);
    expect(answer([SUGGESTION])).toBe(false);
  });
});
