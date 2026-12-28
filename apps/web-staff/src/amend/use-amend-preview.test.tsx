import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderPreviewResponseSchema,
  type OrderDetail,
  type OrderingMenu,
  type OrderPreviewBody,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { addItem } from '../new-order/order-draft';
import {
  applyAmendOutcome,
  beginAmendSend,
  createAmendTicket,
  withDraft,
  type AmendTicket,
} from './amend-ticket';
import { useAmendPreview } from './use-amend-preview';

// Die Vorschau beim Ändern sagt dem Server, welche Positionen unberührt sind (ADR 0022): Er rechnet sie aus der
// eingefrorenen Zeile und prüft sie nicht gegen die Karte. Die Uhr ist gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000137';
const PIZZA = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const PIZZA_SIZE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000011';
const DESSERT = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const DESSERT_SIZE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000021';

const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000100',
      name: 'Karte',
      items: [
        {
          id: PIZZA,
          name: 'Pizza Funghi',
          item_number: '23',
          available: false,
          variants: [{ id: PIZZA_SIZE, name: 'groß', price_cents: 1100 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
        {
          id: DESSERT,
          name: 'Tiramisu',
          item_number: null,
          available: true,
          variants: [{ id: DESSERT_SIZE, name: 'Standard', price_cents: 500 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

const ORDER: OrderDetail = {
  id: ORDER_ID,
  order_number: '0137',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  confirmed_minutes: null,
  quoted_minutes: null,
  current_revision: 2,
  business_date: '2026-10-06',
  received_at: '2026-10-06T16:05:00.000Z',
  due_at: null,
  subtotal_cents: 1000,
  total_cents: 1000,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '23',
      item_name: 'Pizza Funghi',
      variant_name: 'groß',
      unit_price_cents: 1000,
      line_total_cents: 1000,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
    },
  ],
  customer: null,
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
};

function accepted(): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 1500, tax_cents: 0 },
      charge: { kind: 'collect', computed_total_cents: 1500, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: false,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function apiRecording(calls: OrderPreviewBody[]): NewOrderApi {
  return {
    getMenu: async () => ({ status: 'error' }),
    getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
    searchMenu: async () => ({ status: 'ok', suggestions: [] }),
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    previewOrder: async (body) => {
      calls.push(body);
      return accepted();
    },
    createOrder: async () => ({ status: 'unclear' }),
    getOrderDetail: async () => ({ status: 'not_found' }),
  };
}

function withDessert(ticket: AmendTicket): AmendTicket {
  const added = addItem(ticket.draft, DESSERT, DESSERT_SIZE);
  if (!added.ok) throw new Error('test setup');
  return withDraft(ticket, added.draft);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useAmendPreview', () => {
  it('asks with the amend context: the untouched position is carried, the new one is not', async () => {
    const calls: OrderPreviewBody[] = [];
    const ticket = withDessert(createAmendTicket(ORDER, MENU, null));

    const { result } = renderHook(() =>
      useAmendPreview(apiRecording(calls), ticket, () => undefined, DELAY_MS, false),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });

    expect(calls).toEqual([
      {
        order_type: 'pickup',
        items: [
          { item_id: PIZZA, variant_id: PIZZA_SIZE, quantity: 1 },
          { item_id: DESSERT, variant_id: DESSERT_SIZE, quantity: 1 },
        ],
        amend: {
          order_id: ORDER_ID,
          expected_revision: 2,
          carried: [{ item_index: 0, from_position_no: 1 }],
        },
      },
    ]);
    expect(result.current.state.kind).toBe('ready');
  });

  it('asks without the context when no position is carried', async () => {
    const calls: OrderPreviewBody[] = [];
    const opened = createAmendTicket(ORDER, MENU, null);
    // Die Pizza ist weg, nur das neue Dessert steht auf dem Zettel.
    const replaced = withDessert(withDraft(opened, { ...opened.draft, lines: [] }));

    renderHook(() =>
      useAmendPreview(apiRecording(calls), replaced, () => undefined, DELAY_MS, false),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });

    expect(calls).toEqual([
      {
        order_type: 'pickup',
        items: [{ item_id: DESSERT, variant_id: DESSERT_SIZE, quantity: 1 }],
      },
    ]);
  });

  it('offline nothing goes out', async () => {
    const calls: OrderPreviewBody[] = [];
    const ticket = withDessert(createAmendTicket(ORDER, MENU, null));

    const { result } = renderHook(() =>
      useAmendPreview(apiRecording(calls), ticket, () => undefined, DELAY_MS, true),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });

    expect(calls).toEqual([]);
    expect(result.current.state.kind).toBe('offline');
  });

  // Der Server hat die Änderung womöglich schon: Zur alten Fassung lehnt er jede Rechnung ab. Der Zettel hieße dann
  // „Etwas ist schiefgelaufen“, und der Hinweis schöbe „Erneut versuchen“ unter dem Finger weg.
  describe('on a locked ticket', () => {
    function sendingOf(ticket: AmendTicket): AmendTicket {
      const begun = beginAmendSend(ticket, 'test-key');
      if (begun === null) throw new Error('test setup');
      return begun.ticket;
    }

    function lockedOf(ticket: AmendTicket): AmendTicket {
      const begun = beginAmendSend(ticket, 'test-key');
      if (begun === null) throw new Error('test setup');
      return applyAmendOutcome(begun.ticket, begun.body, { status: 'unclear' });
    }

    interface Shown {
      readonly current: AmendTicket;
      readonly offline?: boolean;
    }

    function renderTicket(api: NewOrderApi, ticket: AmendTicket) {
      const initialProps: Shown = { current: ticket };
      return renderHook(
        ({ current, offline = false }: Shown) =>
          useAmendPreview(api, current, () => undefined, DELAY_MS, offline),
        { initialProps },
      );
    }

    async function pass(ms: number): Promise<void> {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    }

    it.each([
      ['while saving', sendingOf],
      ['after an unclear outcome', lockedOf],
    ])('%s a sum still waiting to be asked is not asked any more', async (_name, lock) => {
      const calls: OrderPreviewBody[] = [];
      const ticket = withDessert(createAmendTicket(ORDER, MENU, null));
      const { result, rerender } = renderTicket(apiRecording(calls), ticket);
      await pass(DELAY_MS - 1);

      rerender({ current: lock(ticket) });
      await pass(10 * DELAY_MS);

      expect(calls).toEqual([]);
      expect(result.current.state.kind).toBe('held');
    });

    it('a refusal of a sum asked before saving is not shown', async () => {
      let answer: (result: PreviewOrderResult) => void = () => undefined;
      const api: NewOrderApi = {
        ...apiRecording([]),
        previewOrder: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      };
      const ticket = withDessert(createAmendTicket(ORDER, MENU, null));
      const { result, rerender } = renderTicket(api, ticket);
      await pass(DELAY_MS);

      rerender({ current: lockedOf(ticket) });
      await act(async () => answer({ status: 'error' }));

      expect(result.current.state.kind).toBe('held');
    });

    it('a sum the server already named stays', async () => {
      const calls: OrderPreviewBody[] = [];
      const ticket = withDessert(createAmendTicket(ORDER, MENU, null));
      const { result, rerender } = renderTicket(apiRecording(calls), ticket);
      await pass(DELAY_MS);

      rerender({ current: lockedOf(ticket) });
      await pass(10 * DELAY_MS);

      expect(calls).toHaveLength(1);
      expect(result.current.state.kind).toBe('ready');
    });

    // Der übliche Weg zu einer verlorenen Antwort: Die Verbindung reißt beim Speichern ab und kommt zurück.
    it('back online after an outage nothing is asked', async () => {
      const calls: OrderPreviewBody[] = [];
      const ticket = withDessert(createAmendTicket(ORDER, MENU, null));
      const { result, rerender } = renderTicket(apiRecording(calls), ticket);
      await pass(DELAY_MS);
      const locked = lockedOf(ticket);

      rerender({ current: locked, offline: true });
      expect(result.current.state.kind).toBe('offline');
      rerender({ current: locked, offline: false });
      await pass(10 * DELAY_MS);

      expect(calls).toHaveLength(1);
      expect(result.current.state.kind).toBe('held');
    });

    it('once the ticket is open again the sum is asked, exactly once', async () => {
      const calls: OrderPreviewBody[] = [];
      const ticket = withDessert(createAmendTicket(ORDER, MENU, null));
      const { result, rerender } = renderTicket(apiRecording(calls), ticket);
      rerender({ current: sendingOf(ticket) });
      await pass(10 * DELAY_MS);

      rerender({ current: ticket });
      expect(result.current.state.kind).toBe('pending');
      await pass(10 * DELAY_MS);

      expect(calls).toHaveLength(1);
      expect(result.current.state.kind).toBe('ready');
    });
  });
});
