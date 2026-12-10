import { describe, expect, it } from 'vitest';
import {
  OrderingMenuSchema,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
} from '@fluvo/schemas';
import { choiceBlockText } from '../new-order/line-choices';
import { addItem, changeQuantity } from '../new-order/order-draft';
import {
  amendBodyOf,
  createAmendTicket,
  linesToCheckOf,
  saveBlockOf,
  withDraft,
  type AmendTicket,
} from './amend-ticket';

// Eine unberührte Position, deren eingefrorene Wahl es auf der Karte nicht mehr gibt, geht als Verweis hinaus und
// behält ihre Wahl (ADR 0022). Sie braucht keine neue Wahl und sperrt das Speichern nicht; erst wer sie inhaltlich
// ändert oder dasselbe Gericht neu aufnimmt, muss wählen (ADR 0055). Erfundene Testdaten.

const uuid = (n: number) => `0d1d0d1d-0d1d-4d1d-8d1d-${String(n).padStart(12, '0')}`;
const PASTA = uuid(1);
const ONLY = uuid(11);
const SPAGHETTI = uuid(31);
const ORDER_ID = uuid(900);

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: uuid(100),
      name: 'Pasta',
      items: [
        {
          id: PASTA,
          name: 'Pasta della Casa',
          item_number: '9',
          available: true,
          variants: [{ id: ONLY, name: 'Standard', price_cents: 990 }],
          options: [],
          ingredients: [],
          choice_groups: [
            {
              id: uuid(21),
              name: 'Nudelsorte',
              choices: [{ id: SPAGHETTI, name: 'Spaghetti', surcharge_cents: 0 }],
            },
          ],
        },
      ],
    },
  ],
  incomplete: [],
});
const PASTA_ITEM = MENU.categories[0]?.items[0];

// Bestellt mit „Penne“; die Sorte steht nicht mehr auf der Karte.
const POSITION: OrderDetailPosition = {
  position_no: 1,
  quantity: 2,
  item_number: '9',
  item_name: 'Pasta della Casa',
  variant_name: 'Standard',
  unit_price_cents: 990,
  line_total_cents: 1980,
  choices: [{ group: 'Nudelsorte', name: 'Penne', surcharge_cents: 0 }],
  options: [],
  removals: [],
  credit_cents: 0,
  note: null,
  offer: null,
};

const ORDER: OrderDetail = {
  id: ORDER_ID,
  order_number: '0043',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T15:40:00.000Z',
  due_at: null,
  subtotal_cents: 1980,
  total_cents: 1980,
  manual_total: null,
  combo_groups: [],
  positions: [POSITION],
  customer: null,
  delivery: null,
  ended_at: null,
  reason_code: null,
};

function blockOf(ticket: AmendTicket): string | null {
  const choiceReason = choiceBlockText(linesToCheckOf(ticket), () => PASTA_ITEM);
  return saveBlockOf(ticket, { connectionReason: null, previewReason: null, choiceReason });
}

function opened(): AmendTicket {
  return createAmendTicket(ORDER, MENU, null);
}

describe('a carried position with a choice that left the menu', () => {
  it('does not ask for a new choice: fewer of it can be saved', () => {
    const ticket = opened();
    const fewer = changeQuantity(ticket.draft, 'p1', -1);
    if (!fewer.ok) throw new Error('test setup');
    const changed = withDraft(ticket, fewer.draft);

    expect(linesToCheckOf(changed)).toEqual([]);
    expect(blockOf(changed)).toBeNull();
    expect(amendBodyOf(changed, 'key').items).toEqual([{ from_position_no: 1, quantity: 1 }]);
  });

  it('asks for the choice once the position is changed', () => {
    const ticket = opened();
    const changed = withDraft(ticket, {
      ...ticket.draft,
      lines: ticket.draft.lines.map((line) => ({ ...line, variantId: uuid(12) })),
    });

    expect(blockOf(changed)).toBe('Erst wählen: Nudelsorte bei Pasta della Casa.');
  });

  it('asks for the choice of a new position of the same dish', () => {
    const ticket = opened();
    const added = addItem(ticket.draft, PASTA, ONLY, true);
    if (!added.ok) throw new Error('test setup');
    const changed = withDraft(ticket, added.draft);

    expect(linesToCheckOf(changed).map((line) => line.lineId)).toEqual(['p2']);
    expect(blockOf(changed)).toBe('Erst wählen: Nudelsorte bei Pasta della Casa.');
  });
});
