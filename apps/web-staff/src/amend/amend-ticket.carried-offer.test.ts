import { describe, expect, it } from 'vitest';
import type { OrderDetail, OrderDetailPosition, OrderingMenu } from '@fluvo/schemas';
import { changeQuantity, type OrderDraft } from '../new-order/order-draft';
import { amendBodyOf, createAmendTicket, withDraft, type AmendTicket } from './amend-ticket';

// Eine Position mit eingefrorenem Tagespreis beim Ändern (ADR 0065 Punkt 4, ADR 0022): Unberührt geht sie als Verweis
// hinaus, auch mit geänderter Menge, damit der Server Angebot und Preis aus der Position übernimmt, selbst wenn das
// Angebot inzwischen aus ist. Inhaltlich geändert geht sie als neue Zeile hinaus und wird neu gerechnet. Der Einzelpreis
// der Position (Angebotspreis) liegt bewusst unter dem Preis der Karte. Erfundene Testdaten.

function uuid(n: number): string {
  return `0b1b0b1b-0b1b-4b1b-8b1b-${String(n).padStart(12, '0')}`;
}

const TONNO = uuid(1);
const SMALL = uuid(11);
const LARGE = uuid(12);
const CHEESE = uuid(21);

const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: uuid(100),
      name: 'Pizza',
      items: [
        {
          id: TONNO,
          name: 'Pizza Tonno (erfunden)',
          item_number: '24',
          available: true,
          variants: [
            { id: SMALL, name: 'klein', price_cents: 950 },
            { id: LARGE, name: 'groß', price_cents: 1250 },
          ],
          options: [
            {
              id: CHEESE,
              name: 'Extra Käse (erfunden)',
              surcharges: [
                { variant_id: SMALL, surcharge_cents: 100 },
                { variant_id: LARGE, surcharge_cents: 150 },
              ],
            },
          ],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

const OFFERED: OrderDetailPosition = {
  position_no: 1,
  quantity: 2,
  item_number: '24',
  item_name: 'Pizza Tonno (erfunden)',
  variant_name: 'klein',
  unit_price_cents: 700,
  line_total_cents: 1400,
  choices: [],
  options: [],
  removals: [],
  credit_cents: 0,
  note: null,
  offer: {
    offer_id: uuid(200),
    name: 'Pizzatag (erfunden)',
    list_price_cents: 950,
  },
};

const ORDER: OrderDetail = {
  id: uuid(300),
  order_number: '0180',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  current_revision: 1,
  business_date: '2026-11-16',
  received_at: '2026-11-16T11:05:00.000Z',
  due_at: null,
  subtotal_cents: 1400,
  total_cents: 1400,
  manual_total: null,
  combo_groups: [],
  positions: [OFFERED],
  customer: null,
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
};

function opened(): AmendTicket {
  return createAmendTicket(ORDER, MENU, null);
}

function edited(change: (draft: OrderDraft) => OrderDraft): AmendTicket {
  const ticket = opened();
  return withDraft(ticket, change(ticket.draft));
}

function quantityBy(delta: 1 | -1) {
  return (draft: OrderDraft): OrderDraft => {
    const result = changeQuantity(draft, 'p1', delta);
    if (!result.ok) throw new Error('test setup: Menge abgelehnt');
    return result.draft;
  };
}

function itemsOf(ticket: AmendTicket) {
  return amendBodyOf(ticket, 'key').items;
}

describe('amendBodyOf: a position with a daily price', () => {
  it('opened from the detail and untouched, it goes out as a reference', () => {
    expect(itemsOf(opened())).toEqual([{ from_position_no: 1, quantity: 2 }]);
  });

  it('with a changed quantity it stays a reference: the server keeps offer and piece price', () => {
    expect(itemsOf(edited(quantityBy(1)))).toEqual([{ from_position_no: 1, quantity: 3 }]);
    expect(itemsOf(edited(quantityBy(-1)))).toEqual([{ from_position_no: 1, quantity: 1 }]);
  });

  it('with an added extra it goes out as a new line and is priced again', () => {
    const ticket = edited((draft) => ({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, optionIds: [CHEESE] })),
    }));

    expect(itemsOf(ticket)).toEqual([
      { item_id: TONNO, variant_id: SMALL, quantity: 2, option_ids: [CHEESE] },
    ]);
  });

  it('with another size it goes out as a new line', () => {
    const ticket = edited((draft) => ({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, variantId: LARGE })),
    }));

    expect(itemsOf(ticket)).toEqual([{ item_id: TONNO, variant_id: LARGE, quantity: 2 }]);
  });
});
