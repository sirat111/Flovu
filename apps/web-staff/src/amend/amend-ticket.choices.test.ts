import { describe, expect, it } from 'vitest';
import {
  OrderingMenuSchema,
  type OrderDetail,
  type OrderDetailPosition,
  type OrderingMenu,
} from '@fluvo/schemas';
import { choiceBlockText } from '../new-order/line-choices';
import { amendBodyOf, createAmendTicket, saveBlockOf } from './amend-ticket';

// Bestellung ändern mit Pflicht-Auswahl (ADR 0055): Die eingefrorene Wahl wird über Gruppen- und Optionsnamen an
// der heutigen Karte aufgelöst. Fehlt sie dort, bleibt die Position mit offener Wahl stehen, statt verworfen zu
// werden; Speichern geht erst mit Wahl. Erfundene Testdaten.

const uuid = (n: number) => `0a1a0a1a-0a1a-4a1a-8a1a-${String(n).padStart(12, '0')}`;
const PASTA = uuid(1);
const ONLY = uuid(11);
const NOODLE = uuid(21);
const SPAGHETTI = uuid(31);
const RIGATONI = uuid(32);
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
              id: NOODLE,
              name: 'Nudelsorte',
              choices: [
                { id: SPAGHETTI, name: 'Spaghetti', surcharge_cents: 0 },
                { id: RIGATONI, name: 'Rigatoni', surcharge_cents: 0 },
              ],
            },
          ],
        },
      ],
    },
  ],
  incomplete: [],
});

function position(choice: string): OrderDetailPosition {
  return {
    position_no: 1,
    quantity: 2,
    item_number: '9',
    item_name: 'Pasta della Casa',
    variant_name: 'Standard',
    unit_price_cents: 990,
    line_total_cents: 1980,
    choices: [{ group: 'Nudelsorte', name: choice, surcharge_cents: 0 }],
    options: [],
    removals: [],
    credit_cents: 0,
    note: null,
    offer: null,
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
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 1980,
    total_cents: 1980,
    manual_total: null,
    combo_groups: [],
    positions: [...positions],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
  };
}

describe('amend ticket: mandatory choice', () => {
  it('finds the frozen choice on the menu by group and name; untouched it goes out as a reference', () => {
    const ticket = createAmendTicket(order([position('Rigatoni')]), MENU, null);
    expect(ticket.draft.lines.map((l) => l.choiceIds)).toEqual([[RIGATONI]]);
    expect(amendBodyOf(ticket, 'amend-key-1').items).toEqual([
      { from_position_no: 1, quantity: 2 },
    ]);
  });

  it('keeps the gone choice with the position it came from, each its own', () => {
    const second = { ...position('Fusilli'), position_no: 2 };
    const ticket = createAmendTicket(order([position('Penne'), second]), MENU, null);
    expect(ticket.draft.lines.map((l) => l.formerChoiceNames)).toEqual([
      { Nudelsorte: 'Penne' },
      { Nudelsorte: 'Fusilli' },
    ]);
  });

  it('names a dish that is gone without the single price „Standard“', () => {
    const gone = { ...position('Penne'), item_name: 'Lasagne', item_number: '12' };
    const ticket = createAmendTicket(order([gone]), MENU, null);
    expect(ticket.gone.map((g) => g.label)).toEqual(['12 Lasagne']);
  });

  it('choiceBlockText blocks a position that is not carried and whose choice is gone', () => {
    const ticket = createAmendTicket(order([position('Penne')]), MENU, null);
    expect(ticket.gone).toEqual([]);
    expect(ticket.draft.lines.map((l) => [l.itemId, l.choiceIds])).toEqual([[PASTA, []]]);
    const choiceReason = choiceBlockText(ticket.draft.lines, () => MENU.categories[0]?.items[0]);
    expect(choiceReason).toBe('Erst wählen: Nudelsorte bei Pasta della Casa.');
    expect(saveBlockOf(ticket, { connectionReason: null, previewReason: null, choiceReason })).toBe(
      choiceReason,
    );
  });
});
