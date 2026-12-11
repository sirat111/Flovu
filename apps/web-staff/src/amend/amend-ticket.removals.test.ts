import { describe, expect, it } from 'vitest';
import {
  OrderingMenuSchema,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
} from '@fluvo/schemas';
import {
  addPieceRemoval,
  openPieces,
  removePieceRemoval,
  type OrderDraft,
} from '../new-order/order-draft';
import {
  amendBodyOf,
  createAmendTicket,
  hasUnsavedChange,
  removeGoneLine,
  saveBlockOf,
  withDraft,
  type AmendTicket,
} from './amend-ticket';

// Ändern einer angelegten Bestellung mit Weggelassenem (ADR 0049 Punkt 7): Die Bestellung kennt nur eingefrorene
// Texte, bestellt wird über IDs der aktuellen Karte. Über den Namen aufgelöst wie bei den Extras; was nicht mehr
// eindeutig auf der Karte steht, wird nie geraten, sondern markiert und sperrt das Speichern. Erfundene Testdaten.

const uuid = (n: number) => `0a1a0a1a-0a1a-4a1a-8a1a-${String(n).padStart(12, '0')}`;
const ITEM = uuid(1);
const SMALL = uuid(11);
const ONION = uuid(21);
const SAUCE = uuid(31);
const MUSHROOMS = uuid(32);
const ORDER_ID = uuid(900);

const MUSHROOMS_NAME = 'Champignons (erfunden)';
const SAUCE_NAME = 'Tomatensoße (erfunden)';
const NO_REASONS = { connectionReason: null, previewReason: null, choiceReason: null } as const;

function menuWith(ingredients: readonly unknown[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: uuid(100),
        name: 'Pizza',
        items: [
          {
            id: ITEM,
            name: 'Pizza Funghi',
            item_number: '23',
            available: true,
            variants: [{ id: SMALL, name: 'klein', price_cents: 850 }],
            options: [
              {
                id: ONION,
                name: 'Zwiebeln',
                surcharges: [{ variant_id: SMALL, surcharge_cents: 50 }],
              },
            ],
            ingredients,
          },
        ],
      },
    ],
    incomplete: [],
  });
}

const MENU = menuWith([
  { id: SAUCE, name: SAUCE_NAME, credit_cents: 0 },
  { id: MUSHROOMS, name: MUSHROOMS_NAME, credit_cents: 50 },
]);

function position(overrides: Partial<OrderDetailPosition> = {}): OrderDetailPosition {
  return {
    position_no: 1,
    quantity: 1,
    item_number: '23',
    item_name: 'Pizza Funghi',
    variant_name: 'klein',
    unit_price_cents: 850,
    line_total_cents: 850,
    choices: [],
    options: [{ name: 'Zwiebeln', surcharge_cents: 50 }],
    removals: [{ name: MUSHROOMS_NAME, credit_cents: 50 }],
    credit_cents: 50,
    note: null,
    offer: null,
    ...overrides,
  };
}

function order(positions: readonly OrderDetailPosition[]): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: '0042',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 3,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 850,
    total_cents: 850,
    manual_total: null,
    combo_groups: [],
    positions: [...positions],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
  };
}

function ticketOf(detail: OrderDetail, menu: OrderingMenu = MENU): AmendTicket {
  return createAmendTicket(detail, menu, null);
}

function pieceEdit(
  ticket: AmendTicket,
  change: (
    draft: OrderDraft,
    group: Extract<ReturnType<typeof openPieces>, { ok: true }>['group'],
  ) => ReturnType<typeof addPieceRemoval>,
): AmendTicket {
  const opening = openPieces(ticket.draft, 'p1');
  if (!opening.ok) throw new Error(opening.reason);
  const edit = change(ticket.draft, opening.group);
  if (!edit.ok) throw new Error(edit.reason);
  return withDraft(ticket, edit.draft);
}

describe('createAmendTicket with removals', () => {
  it('resolves a removal by the name of the ingredient on the current menu', () => {
    const ticket = ticketOf(order([position()]));
    expect(ticket.gone).toEqual([]);
    expect(ticket.draft.lines[0]).toMatchObject({
      optionIds: [ONION],
      removedIngredientIds: [MUSHROOMS],
    });
  });

  it('starts with an empty list when nothing was removed', () => {
    const ticket = ticketOf(order([position({ removals: [], credit_cents: 0 })]));
    expect(ticket.draft.lines[0]?.removedIngredientIds).toEqual([]);
  });

  it('marks a position whose ingredient is gone and names what was frozen', () => {
    const ticket = ticketOf(order([position()]), menuWith([]));
    expect(ticket.draft.lines).toEqual([]);
    expect(ticket.gone).toHaveLength(1);
    expect(ticket.gone[0]).toMatchObject({
      reason: 'ingredient',
      extras: [`− ${MUSHROOMS_NAME}`, '+ Zwiebeln'],
    });
  });

  it('does not guess when a name stands twice on the menu', () => {
    const twice = menuWith([
      { id: SAUCE, name: MUSHROOMS_NAME, credit_cents: 0 },
      { id: MUSHROOMS, name: MUSHROOMS_NAME, credit_cents: 50 },
    ]);
    expect(ticketOf(order([position()]), twice).gone[0]?.reason).toBe('ingredient');
  });

  it('blocks saving until a marked position is removed', () => {
    const ticket = ticketOf(
      order([position(), position({ position_no: 2, removals: [], credit_cents: 0 })]),
      menuWith([]),
    );
    expect(saveBlockOf(ticket, NO_REASONS)).toMatch(/Entfernen oder ersetzen\.$/);
    const first = ticket.gone[0];
    if (first === undefined) throw new Error('test setup');
    const removed = removeGoneLine(ticket, first.id);
    expect(saveBlockOf(removed, NO_REASONS)).toBeNull();
  });
});

describe('changes to the removals of a placed order', () => {
  it('counts a further removal as a change and sends all ids', () => {
    const ticket = ticketOf(order([position()]));
    expect(hasUnsavedChange(ticket)).toBe(false);
    expect(saveBlockOf(ticket, NO_REASONS)).not.toBeNull();

    const next = pieceEdit(ticket, (draft, group) =>
      addPieceRemoval(draft, group, SAUCE, [SAUCE, MUSHROOMS]),
    );

    expect(hasUnsavedChange(next)).toBe(true);
    expect(saveBlockOf(next, NO_REASONS)).toBeNull();
    expect(amendBodyOf(next, 'key-1').items?.[0]).toEqual({
      item_id: ITEM,
      variant_id: SMALL,
      quantity: 1,
      option_ids: [ONION],
      removed_ingredient_ids: [SAUCE, MUSHROOMS],
    });
  });

  it('counts taking a removal back as a change and leaves the field out', () => {
    const ticket = ticketOf(order([position()]));
    const next = pieceEdit(ticket, (draft, group) => removePieceRemoval(draft, group, MUSHROOMS));
    expect(hasUnsavedChange(next)).toBe(true);
    expect(amendBodyOf(next, 'key-2').items?.[0]).not.toHaveProperty('removed_ingredient_ids');
  });

  it('an untouched position with removals goes out as a reference to its frozen line', () => {
    const ticket = ticketOf(order([position()]));
    const body = amendBodyOf(ticket, 'key-3');
    expect(body.items?.[0]).toMatchObject({ from_position_no: 1 });
  });
});
