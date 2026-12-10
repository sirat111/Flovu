import { describe, expect, it } from 'vitest';
import {
  AmendOrderBodySchema,
  OrderDetailSchema,
  OrderPreviewResponseSchema,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
} from '@fluvo/schemas';
import {
  addItem,
  addPiece,
  chooseComboSuggestion,
  openPieces,
  quoteDraftOf,
  quoteKeyOf,
  setOrderType,
  setPieceNote,
  type DraftEdit,
  type OrderDraft,
  type PieceGroup,
} from '../new-order/order-draft';
import { comboGroupsOf } from '../new-order/ticket-combos';
import {
  amendBodyOf,
  amendPreviewContextOf,
  createAmendTicket,
  releaseAmendCombo,
  saveBlockOf,
  settleCarriedCombos,
  withDraft,
  type AmendTicket,
} from './amend-ticket';

// Eine gespeicherte Kombi beim Ändern (ADR 0065, Nachtrag 2026-11-19): Die Gruppe geht nur als Ganzes mit, also jede
// ihrer Positionen per Verweis mit Menge 1. Ist eine Position berührt, geht keine mehr per Verweis; die Gruppe löst
// sich auf, und alle ihre Positionen rechnen frisch. Eine neue Wahl nimmt nur neue Positionen. Erfundene Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000184';

function uuid(n: number): string {
  return `0b1b0b1b-0b1b-4b1b-8b1b-${String(n).padStart(12, '0')}`;
}

const SALAMI = uuid(1);
const COLA = uuid(2);
const MARGHERITA = uuid(3);
const SALAMI_L = uuid(11);
const COLA_ONLY = uuid(12);
const MARGHERITA_L = uuid(13);
const CHAMPIGNONS = uuid(21);
const DUO = uuid(31);
const DUO_NAME = 'Duo (erfunden)';

const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: uuid(100),
      name: 'Pizza',
      items: [
        {
          id: SALAMI,
          name: 'Salami (erfunden)',
          item_number: '22',
          available: true,
          variants: [{ id: SALAMI_L, name: 'groß', price_cents: 1100 }],
          options: [
            {
              id: CHAMPIGNONS,
              name: 'Champignons (erfunden)',
              surcharges: [{ variant_id: SALAMI_L, surcharge_cents: 150 }],
            },
          ],
          choice_groups: [],
          ingredients: [],
        },
        {
          id: MARGHERITA,
          name: 'Margherita (erfunden)',
          item_number: '21',
          available: true,
          variants: [{ id: MARGHERITA_L, name: 'groß', price_cents: 1000 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
        {
          id: COLA,
          name: 'Cola (erfunden)',
          item_number: '90',
          available: true,
          variants: [{ id: COLA_ONLY, name: 'Standard', price_cents: 300 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

function position(overrides: Partial<OrderDetailPosition>): OrderDetailPosition {
  return {
    position_no: 1,
    quantity: 1,
    item_number: '22',
    item_name: 'Salami (erfunden)',
    variant_name: 'groß',
    unit_price_cents: 1100,
    line_total_cents: 1100,
    choices: [],
    options: [],
    removals: [],
    credit_cents: 0,
    note: null,
    offer: null,
    ...overrides,
  };
}

// Salami und Cola als Duo (Gruppe 1), dazu eine freie Margherita.
const POSITIONS: readonly OrderDetailPosition[] = [
  position({ position_no: 1, unit_price_cents: 904, line_total_cents: 904 }),
  position({
    position_no: 2,
    item_number: '90',
    item_name: 'Cola (erfunden)',
    variant_name: 'Standard',
    unit_price_cents: 246,
    line_total_cents: 246,
  }),
  position({
    position_no: 3,
    item_number: '21',
    item_name: 'Margherita (erfunden)',
    unit_price_cents: 1000,
    line_total_cents: 1000,
  }),
];

function order(positions: readonly OrderDetailPosition[] = POSITIONS): OrderDetail {
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: '0184',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    current_revision: 2,
    business_date: '2026-10-22',
    received_at: '2026-10-22T10:00:00.000Z',
    due_at: null,
    subtotal_cents: positions.reduce((sum, line) => sum + line.line_total_cents, 0),
    total_cents: positions.reduce((sum, line) => sum + line.line_total_cents, 0),
    manual_total: null,
    combo_groups: [
      {
        group_no: 1,
        offer_id: DUO,
        name: DUO_NAME,
        combo_price_cents: 1150,
        list_price_sum_cents: 1400,
        positions: [
          { position_no: 1, share_cents: 904, list_price_cents: 1100, on_top_cents: 0 },
          { position_no: 2, share_cents: 246, list_price_cents: 300, on_top_cents: 0 },
        ],
      },
    ],
    positions,
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
  });
}

function ticketOf(
  menu: OrderingMenu = MENU,
  positions: readonly OrderDetailPosition[] = POSITIONS,
): AmendTicket {
  return createAmendTicket(order(positions), menu, null);
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function groupOf(draft: OrderDraft, lineId: string): PieceGroup {
  const opening = openPieces(draft, lineId);
  if (!opening.ok) throw new Error(`test setup: ${opening.reason}`);
  return opening.group;
}

// Notiz an der Salami der Kombi, wie im Positionsblatt.
function touched(ticket: AmendTicket): AmendTicket {
  const edit = setPieceNote(ticket.draft, groupOf(ticket.draft, 'p1'), 'gut durch');
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return withDraft(ticket, edit.draft);
}

function bodyOf(ticket: AmendTicket) {
  return AmendOrderBodySchema.parse(amendBodyOf(ticket, 'key'));
}

function carriedFrom(ticket: AmendTicket): readonly (number | null)[] {
  return (bodyOf(ticket).items ?? []).map((item) =>
    'from_position_no' in item ? item.from_position_no : null,
  );
}

const NO_REASONS = { connectionReason: null, previewReason: null, choiceReason: null } as const;

describe('createAmendTicket: a stored combo group', () => {
  it('binds the positions of the group as one carried combo with its frozen name', () => {
    const { draft } = ticketOf();

    expect(draft.combos).toEqual([
      { comboId: 'k1', offerId: DUO, name: DUO_NAME, carriedGroupNo: 1, lineIds: ['p1', 'p2'] },
    ]);
    expect(draft.nextComboNo).toBe(2);
  });

  it('sends every position of the untouched group as a reference with quantity 1, no new choice', () => {
    const body = bodyOf(ticketOf());

    expect(body.items).toEqual([
      { from_position_no: 1, quantity: 1 },
      { from_position_no: 2, quantity: 1 },
      { from_position_no: 3, quantity: 1 },
    ]);
    expect('combos' in body).toBe(false);
  });

  it('carries the whole group in the preview and never names it as a new choice', () => {
    const ticket = ticketOf();

    expect(amendPreviewContextOf(ticket)?.carried).toEqual([
      { item_index: 0, from_position_no: 1 },
      { item_index: 1, from_position_no: 2 },
      { item_index: 2, from_position_no: 3 },
    ]);
    expect(quoteDraftOf(ticket.draft)?.combos).toBeUndefined();
  });

  it('does not carry a group whose position is no longer on the menu: its other positions go in full', () => {
    const withoutCola: OrderingMenu = {
      ...MENU,
      categories: MENU.categories.map((category) => ({
        ...category,
        items: category.items.filter((item) => item.id !== COLA),
      })),
    };
    const ticket = ticketOf(withoutCola);

    expect(ticket.draft.combos).toEqual([]);
    expect(ticket.draft.droppedCombo).toEqual({ offerId: DUO, name: DUO_NAME, reason: 'gone' });
    expect(ticket.gone).toHaveLength(1);
    expect(carriedFrom(ticket)).toEqual([null, 3]);
  });
});

describe('amendBodyOf: never a partial carry of a combo group', () => {
  it('a touched position takes the whole group out of the references, even before it is dissolved', () => {
    const ticket = touched(ticketOf());

    expect(carriedFrom(ticket)).toEqual([null, null, 3]);
    expect(bodyOf(ticket).items?.[1]).toEqual({
      item_id: COLA,
      variant_id: COLA_ONLY,
      quantity: 1,
    });
    expect(amendPreviewContextOf(ticket)?.carried).toEqual([
      { item_index: 2, from_position_no: 3 },
    ]);
    expect(quoteDraftOf(ticket.draft)?.combos).toBeUndefined();
  });

  it('an extra piece in the group drops it: no position of the group goes as a reference', () => {
    const start = ticketOf();
    const edit = addPiece(start.draft, groupOf(start.draft, 'p1'));
    if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
    const ticket = withDraft(start, edit.draft);

    expect(ticket.draft.combos).toEqual([]);
    expect(carriedFrom(ticket)).toEqual([null, null, 3]);
  });

  it('an extra piece in the group never joins an equal free position that is carried: it keeps its frozen price alone', () => {
    const twin = position({ position_no: 4, unit_price_cents: 1100, line_total_cents: 1100 });
    const start = ticketOf(MENU, [...POSITIONS, twin]);
    const edit = addPiece(start.draft, groupOf(start.draft, 'p1'));
    if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
    const ticket = withDraft(start, edit.draft);
    const items = bodyOf(ticket).items ?? [];

    expect(items).toContainEqual({ from_position_no: 4, quantity: 1 });
    expect(
      carriedFrom(ticket)
        .filter((no) => no !== null)
        .sort(),
    ).toEqual([3, 4]);
    const freshSalami = items.flatMap((item) =>
      'item_id' in item && item.item_id === SALAMI ? [item.quantity] : [],
    );
    expect(freshSalami.reduce((sum, quantity) => sum + quantity, 0)).toBe(2);
  });

  it('a changed order type alone keeps the group as references', () => {
    const start = ticketOf();
    const ticket = withDraft(start, setOrderType(start.draft, 'takeaway'));
    const body = bodyOf(ticket);

    expect(body).toMatchObject({ order_type: 'takeaway' });
    expect(carriedFrom(ticket)).toEqual([1, 2, 3]);
    expect('combos' in body).toBe(false);
  });
});

describe('settleCarriedCombos', () => {
  it('dissolves a touched group: free positions in place, a notice, its name to announce', () => {
    const before = touched(ticketOf());
    const { ticket, dissolved } = settleCarriedCombos(before);

    expect(dissolved).toEqual([{ comboId: 'k1', name: DUO_NAME, lineId: 'p1' }]);
    expect(ticket.draft.combos).toEqual([]);
    expect(ticket.draft.lines.map((line) => line.lineId)).toEqual(['p1', 'p2', 'p3']);
    expect(ticket.draft.droppedCombo).toEqual({ offerId: DUO, name: DUO_NAME, reason: 'changed' });
    expect(carriedFrom(ticket)).toEqual([null, null, 3]);
  });

  it('leaves an untouched group as it is', () => {
    const before = ticketOf();

    expect(settleCarriedCombos(before)).toEqual({ ticket: before, dissolved: [] });
  });
});

describe('releaseAmendCombo', () => {
  it('frees the group with a notice; all its positions go in full and the release counts as a change', () => {
    const start = ticketOf();
    const release = releaseAmendCombo(start.draft, 'k1');
    if (!release.ok) throw new Error(`test setup: ${release.reason}`);
    const ticket = withDraft(start, release.draft);

    expect(ticket.draft.combos).toEqual([]);
    expect(ticket.draft.droppedCombo).toEqual({ offerId: DUO, name: DUO_NAME, reason: 'released' });
    expect(carriedFrom(ticket)).toEqual([null, null, 3]);
    expect(saveBlockOf(ticket, NO_REASONS)).toBeNull();
  });

  it('answers an unknown combo without a change', () => {
    expect(releaseAmendCombo(ticketOf().draft, 'k9')).toEqual({
      ok: false,
      reason: 'unknown_combo',
    });
  });
});

describe('a new combo choice while amending', () => {
  // Neue Cola und neue Salami hinter den übernommenen Positionen.
  function withNewLines(): AmendTicket {
    const start = ticketOf();
    const draft = ok(addItem(ok(addItem(start.draft, COLA, COLA_ONLY)), SALAMI, SALAMI_L));
    return withDraft(start, draft);
  }

  it('names only the new positions in `combos`; the carried group stays references', () => {
    const start = withNewLines();
    const pick = chooseComboSuggestion(
      start.draft,
      { offer_id: DUO, item_indexes: [3, 4], name: DUO_NAME },
      quoteKeyOf(start.draft),
    );
    if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
    const ticket = withDraft(start, pick.draft);
    const body = bodyOf(ticket);

    expect(carriedFrom(ticket)).toEqual([1, 2, 3, null, null]);
    expect(body.combos).toEqual([{ offer_id: DUO, item_indexes: [3, 4] }]);
    expect(quoteDraftOf(ticket.draft)?.combos).toEqual([{ offer_id: DUO, item_indexes: [3, 4] }]);
  });

  // Die übernommene Gruppe rechnet weiter mit ihren eingefrorenen Anteilen, auch wenn der Server die neue Wahl ablehnt;
  // sie steht darum als „übernommen“ da, nicht als „gilt nicht“.
  it('a rejected new choice blames the new group; the carried one in front of it stays carried', () => {
    const start = withNewLines();
    const pick = chooseComboSuggestion(
      start.draft,
      { offer_id: DUO, item_indexes: [3, 4], name: DUO_NAME },
      quoteKeyOf(start.draft),
    );
    if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
    const rejected = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines: pick.draft.lines.map(() => ({
            item_name: 'Cola (erfunden)',
            item_number: '90',
            variant_name: 'Standard',
            quantity: 1,
            unit_price_cents: 300,
            tax_rate: 'standard',
            piece_total_cents: 300,
            line_total_cents: 300,
            tax_cents: 0,
            choices_snapshot: [],
            options_snapshot: [],
            removals_snapshot: [],
            credit_cents: 0,
            offer: null,
          })),
          item_totals: [],
          subtotal_cents: 1500,
          tax_cents: 0,
        },
        charge: { kind: 'collect', computed_total_cents: 1500, exceeds_limits: false },
      },
      verdict: { ok: false, error: 'combo_mismatch' },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: false, error: 'combo_mismatch', combo_index: 0, item_index: null },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    const views = comboGroupsOf(pick.draft, { kind: 'ready', preview: rejected }, null);

    expect(views.map((view) => view.state.kind)).toEqual(['carried', 'rejected']);
  });
});
