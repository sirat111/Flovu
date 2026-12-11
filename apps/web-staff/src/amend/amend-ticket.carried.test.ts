import { describe, expect, it } from 'vitest';
import {
  AmendOrderBodySchema,
  OrderPreviewBodySchema,
  OrderPreviewResponseSchema,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
} from '@fluvo/schemas';
import {
  addItem,
  changeQuantity,
  quoteDraftOf,
  removeLine,
  type OrderDraft,
} from '../new-order/order-draft';
import {
  amendBodyOf,
  amendPreviewContextOf,
  createAmendTicket,
  previewBlockText,
  saveBlockOf,
  withDraft,
  type AmendTicket,
} from './amend-ticket';

// Unberührte Positionen gehen beim Ändern als Verweis auf ihre eingefrorene Zeile hinaus (ADR 0022): Der Server
// übernimmt sie mit ihrem Preis, auch wenn das Gericht inzwischen aus ist. Nur neue und inhaltlich geänderte
// Positionen gehen voll hinaus und werden gegen die aktuelle Karte geprüft. Erfundene Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000136';

function uuid(n: number): string {
  return `0b0b0b0b-0b0b-4b0b-8b0b-${String(n).padStart(12, '0')}`;
}

const FUNGHI = uuid(1);
const TIRAMISU = uuid(2);
const SMALL = uuid(11);
const LARGE = uuid(12);
const CHEESE = uuid(21);
const SOLO = uuid(31);
// Die Pizza ist inzwischen aus; das Dessert ist zu haben.
const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: uuid(100),
      name: 'Pizza',
      items: [
        {
          id: FUNGHI,
          name: 'Pizza Funghi',
          item_number: '23',
          available: false,
          variants: [
            { id: SMALL, name: 'klein', price_cents: 800 },
            { id: LARGE, name: 'groß', price_cents: 1100 },
          ],
          options: [
            {
              id: CHEESE,
              name: 'Extra Käse',
              surcharges: [
                { variant_id: SMALL, surcharge_cents: 100 },
                { variant_id: LARGE, surcharge_cents: 150 },
              ],
            },
          ],
          choice_groups: [],
          ingredients: [],
        },
        {
          id: TIRAMISU,
          name: 'Tiramisu',
          item_number: null,
          available: true,
          variants: [{ id: SOLO, name: 'Standard', price_cents: 500 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

function position(overrides: Partial<OrderDetailPosition> = {}): OrderDetailPosition {
  return {
    position_no: 1,
    quantity: 2,
    item_number: '23',
    item_name: 'Pizza Funghi',
    variant_name: 'groß',
    unit_price_cents: 1000,
    line_total_cents: 2000,
    choices: [],
    options: [],
    removals: [],
    credit_cents: 0,
    note: null,
    offer: null,
    ...overrides,
  };
}

function order(positions: readonly OrderDetailPosition[] = [position()]): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: '0136',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    current_revision: 3,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    subtotal_cents: 2000,
    total_cents: 2000,
    manual_total: null,
    combo_groups: [],
    positions: [...positions],
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
  };
}

function ticketOf(positions?: readonly OrderDetailPosition[]): AmendTicket {
  return createAmendTicket(order(positions), MENU, null);
}

function edit(
  ticket: AmendTicket,
  change: (draft: OrderDraft) => { ok: boolean; draft?: OrderDraft } | OrderDraft,
): AmendTicket {
  const result = change(ticket.draft);
  if ('ok' in result) {
    if (!result.ok || result.draft === undefined) throw new Error('Änderung abgelehnt');
    return withDraft(ticket, result.draft);
  }
  return withDraft(ticket, result);
}

function itemsOf(ticket: AmendTicket) {
  return amendBodyOf(ticket, 'key').items;
}

const NO_REASONS = { connectionReason: null, previewReason: null, choiceReason: null } as const;

describe('amendBodyOf: untouched positions go out as references', () => {
  it('an untouched position next to a new one: reference first, the new one in full', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO));

    expect(itemsOf(ticket)).toEqual([
      { from_position_no: 1, quantity: 2 },
      { item_id: TIRAMISU, variant_id: SOLO, quantity: 1 },
    ]);
  });

  it('the reference carries the note as it stands on the ticket', () => {
    const ticket = edit(ticketOf([position({ note: 'gut durch' })]), (draft) =>
      addItem(draft, TIRAMISU, SOLO),
    );

    expect(itemsOf(ticket)?.[0]).toEqual({ from_position_no: 1, quantity: 2, note: 'gut durch' });
  });

  it('a changed quantity stays a reference: the server keeps the frozen piece price', () => {
    const fewer = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', -1));
    const more = edit(ticketOf(), (draft) => changeQuantity(draft, 'p1', 1));

    expect(itemsOf(fewer)).toEqual([{ from_position_no: 1, quantity: 1 }]);
    expect(itemsOf(more)).toEqual([{ from_position_no: 1, quantity: 3 }]);
  });

  it('a position with changed content goes out in full', () => {
    const ticket = edit(ticketOf(), (draft) => ({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, variantId: SMALL })),
    }));

    expect(itemsOf(ticket)).toEqual([{ item_id: FUNGHI, variant_id: SMALL, quantity: 2 }]);
  });

  it('an added extra makes the position a full one', () => {
    const ticket = edit(ticketOf(), (draft) => ({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, optionIds: [CHEESE] })),
    }));

    expect(itemsOf(ticket)).toEqual([
      { item_id: FUNGHI, variant_id: LARGE, quantity: 2, option_ids: [CHEESE] },
    ]);
  });

  it('one piece of a position changed: the untouched rest stays a reference', () => {
    // Zwei Stück, eines bekommt Käse: Das Blatt schreibt zwei Zeilen zurück, die unberührte mit neuer Kennung.
    const ticket = edit(ticketOf(), (draft) => {
      const [line] = draft.lines;
      if (line === undefined) throw new Error('keine Zeile');
      return {
        ...draft,
        lines: [
          { ...line, quantity: 1, optionIds: [CHEESE] },
          { ...line, lineId: 'p2', quantity: 1 },
        ],
        nextLineNo: 3,
      };
    });

    expect(itemsOf(ticket)).toEqual([
      { item_id: FUNGHI, variant_id: LARGE, quantity: 1, option_ids: [CHEESE] },
      { from_position_no: 1, quantity: 1 },
    ]);
  });

  it('no position is referenced twice: a second line with the same content goes out in full', () => {
    const ticket = edit(ticketOf(), (draft) => {
      const [line] = draft.lines;
      if (line === undefined) throw new Error('keine Zeile');
      return {
        ...draft,
        lines: [line, { ...line, lineId: 'p2', quantity: 1, note: 'ohne Rand' }],
        nextLineNo: 3,
      };
    });

    expect(itemsOf(ticket)).toEqual([
      { from_position_no: 1, quantity: 2 },
      { item_id: FUNGHI, variant_id: LARGE, quantity: 1, note: 'ohne Rand' },
    ]);
  });

  it('each line refers to its own position when two positions look alike', () => {
    const ticket = edit(
      ticketOf([
        position({ position_no: 1, quantity: 1, note: 'für Anna' }),
        position({ position_no: 2, quantity: 1, note: 'für Ben' }),
      ]),
      (draft) => removeLine(draft, 'p1'),
    );

    expect(itemsOf(ticket)).toEqual([{ from_position_no: 2, quantity: 1, note: 'für Ben' }]);
  });

  it('the body with references passes the route schema', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO));

    expect(AmendOrderBodySchema.safeParse(amendBodyOf(ticket, 'key')).success).toBe(true);
    expect(amendBodyOf(ticket, 'key')).toMatchObject({ expected_revision: 3 });
  });
});

describe('amendPreviewContextOf: the preview learns which positions are carried', () => {
  it('names the order, its revision and the carried positions by their place on the ticket', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO));

    expect(amendPreviewContextOf(ticket)).toEqual({
      order_id: ORDER_ID,
      expected_revision: 3,
      carried: [{ item_index: 0, from_position_no: 1 }],
    });
  });

  it('the new position is not among the carried ones: the server checks it against the menu', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, FUNGHI, SMALL));

    expect(amendPreviewContextOf(ticket)?.carried).toEqual([
      { item_index: 0, from_position_no: 1 },
    ]);
  });

  it('is absent when nothing is carried', () => {
    const ticket = edit(ticketOf(), (draft) => ({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, variantId: SMALL })),
    }));

    expect(amendPreviewContextOf(ticket)).toBeNull();
  });

  it('together with the quote draft it passes the preview schema', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO));
    const body = { ...quoteDraftOf(ticket.draft), amend: amendPreviewContextOf(ticket) };

    expect(OrderPreviewBodySchema.safeParse(body).success).toBe(true);
  });

  it('preview and save agree on which positions are carried', () => {
    const ticket = edit(
      edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO)),
      (draft) => changeQuantity(draft, 'p1', -1),
    );

    const carriedInBody = (itemsOf(ticket) ?? []).flatMap((item, index) =>
      'from_position_no' in item
        ? [{ item_index: index, from_position_no: item.from_position_no }]
        : [],
    );

    expect(amendPreviewContextOf(ticket)?.carried).toEqual(carriedInBody);
  });
});

describe('the sold-out block', () => {
  function rejected(index: number) {
    return OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: { ok: false, error: 'item_unavailable', item_index: index },
        charge: null,
      },
      verdict: { ok: false, error: 'item_unavailable' },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
  }

  function accepted() {
    return OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 2500, tax_cents: 0 },
        charge: { kind: 'collect', computed_total_cents: 2500, exceeds_limits: false },
      },
      verdict: { ok: true },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
  }

  const nameOf = (index: number) => (index === 0 ? 'Pizza Funghi' : 'Tiramisu');

  it('does not hit a carried position whose dish is sold out: saving goes through', () => {
    // Die Pizza der Bestellung ist auf der Karte aus; sie geht als Verweis hinaus, der Server prüft sie nicht.
    const ticket = edit(ticketOf(), (draft) => addItem(draft, TIRAMISU, SOLO));

    expect(amendPreviewContextOf(ticket)?.carried).toContainEqual({
      item_index: 0,
      from_position_no: 1,
    });
    expect(
      saveBlockOf(ticket, { ...NO_REASONS, previewReason: previewBlockText(accepted(), nameOf) }),
    ).toBeNull();
  });

  it('still hits a new position of the sold-out dish', () => {
    const ticket = edit(ticketOf(), (draft) => addItem(draft, FUNGHI, SMALL));

    expect(itemsOf(ticket)?.[1]).toEqual({ item_id: FUNGHI, variant_id: SMALL, quantity: 1 });
    expect(
      saveBlockOf(ticket, {
        ...NO_REASONS,
        previewReason: previewBlockText(rejected(1), () => 'Pizza Funghi'),
      }),
    ).toBe('Pizza Funghi ist inzwischen aus. Entfernen oder ersetzen.');
  });
});
