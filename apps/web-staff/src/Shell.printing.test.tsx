import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  OpenOrderListItem,
  OrderListView,
  PrintingStatusResponse,
  SessionInfo,
} from '@fluvo/schemas';
import type { DayOrdersApi, OrderHistoryApi, OrdersApi } from './api/orders';
import type { NewOrderApi } from './api/new-order';
import type { GetPrintingStatusResult, PrintingApi } from './api/printing';
import type { ConnectionStatus } from './connectivity/connectivity';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { historySettled } from '../test/history-settle';
import { audibleAlerts, recordLiveEntries } from '../test/live-regions';

// Druckzustand in der Hülle: eine Abfrage für Übersicht und „Heute“ zusammen, damit ein Seitenwechsel weder neu fragt
// noch denselben Hinweis noch einmal ansagt. Ohne Verbindung wird nicht gefragt, bei ihrer Rückkehr sofort. Die
// Ansage steht außerhalb des Inhalts, der bei offenem Blatt inert ist. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const ORDER_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000884';

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: BUSINESS_DAY,
  server_time: '2026-10-06T10:05:00.000Z',
};

const OPEN: OpenOrderListItem = {
  id: ORDER_ID,
  order_number: '0884',
  order_type: 'pickup',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: BUSINESS_DAY,
  received_at: '2026-10-06T09:30:00.000Z',
  due_at: null,
  contact_name: 'Max Muster (erfunden)',
  total_cents: 1250,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: null,
};

const ordersApi: OrdersApi = {
  async listOrders(view: OrderListView) {
    if (view === 'open') {
      return {
        status: 'ok',
        view,
        list: {
          orders: [OPEN],
          incomplete: [],
          server_time: '2026-10-06T10:05:00.000Z',
          preorder_highlight_minutes: 30,
          truncated: false,
        },
      };
    }
    return { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
  },
  advanceOrder: () => Promise.resolve({ status: 'error' }),
  cancelOrder: () => Promise.resolve({ status: 'error' }),
  acknowledgeOrder: () => Promise.resolve({ status: 'error' }),
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
};

const dayOrdersApi: DayOrdersApi = {
  async listDayOrders() {
    return {
      status: 'ok',
      list: { orders: [], incomplete: [], truncated: false, business_date: BUSINESS_DAY },
    };
  },
};

// Diese Datei öffnet die Seite „Neue Bestellung“ nicht.
const newOrderApi: NewOrderApi = {
  getMenu: async () => ({ status: 'network' }),
  getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: async () => ({ status: 'ok', suggestions: [] }),
  searchStreets: async () => ({ status: 'ok', suggestions: [] }),
  previewOrder: async () => ({ status: 'network' }),
  createOrder: async () => ({ status: 'unclear' }),
  getOrderDetail: async () => ({ status: 'not_found' }),
};

const PAPER_OUT_WAITING: PrintingStatusResponse = {
  printer: { state: 'fault', cause: 'paper_out', since: '2026-10-06T10:00:00.000Z' },
  waiting: [
    {
      order_id: ORDER_ID,
      order_number: '0884',
      copy_label: 'single',
      cause: 'paper_out',
      waiting_since: '2026-10-06T10:01:00.000Z',
    },
  ],
  waiting_more: 0,
  checked_at: '2026-10-06T10:05:00.000Z',
};

function printing(value: PrintingStatusResponse) {
  let calls = 0;
  const api: PrintingApi = {
    getPrintingStatus(): Promise<GetPrintingStatusResult> {
      calls += 1;
      return Promise.resolve({ status: 'ok', printing: value });
    },
    getOrderPrintCopies: () => Promise.resolve({ status: 'ok', copies: [] }),
  };
  return { api, calls: () => calls };
}

// Erst der Stand, danach bleibt jede Abfrage ohne Antwort.
function printingThenSilence(value: PrintingStatusResponse) {
  let calls = 0;
  const api: PrintingApi = {
    getPrintingStatus(): Promise<GetPrintingStatusResult> {
      calls += 1;
      return calls === 1
        ? Promise.resolve({ status: 'ok', printing: value })
        : new Promise<GetPrintingStatusResult>(() => undefined);
    },
    getOrderPrintCopies: () => Promise.resolve({ status: 'ok', copies: [] }),
  };
  return { api, calls: () => calls };
}

const SECOND_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000885';
const SECOND_TITLE = 'Bestellung 0885: Bon nicht gedruckt';
const TWO_WAITING: PrintingStatusResponse = {
  ...PAPER_OUT_WAITING,
  waiting: [
    ...PAPER_OUT_WAITING.waiting,
    {
      order_id: SECOND_ID,
      order_number: '0885',
      copy_label: 'single',
      cause: 'paper_out',
      waiting_since: '2026-10-06T10:04:00.000Z',
    },
  ],
  checked_at: '2026-10-06T10:05:30.000Z',
};

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abfragen.
function printingSequence(...values: PrintingStatusResponse[]) {
  let calls = 0;
  const api: PrintingApi = {
    getPrintingStatus(): Promise<GetPrintingStatusResult> {
      const value = values[Math.min(calls, values.length - 1)];
      calls += 1;
      return Promise.resolve(
        value === undefined ? { status: 'error' } : { status: 'ok', printing: value },
      );
    },
    getOrderPrintCopies: () => Promise.resolve({ status: 'ok', copies: [] }),
  };
  return { api, calls: () => calls };
}

const orderHistoryApi: OrderHistoryApi = {
  getOrderHistory: () => Promise.resolve({ status: 'not_found' }),
};

// Rückkehr in den Tab: die Hülle fragt sofort neu.
function returnToTab(): void {
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

function renderShell(api: PrintingApi, connection: ConnectionStatus = 'online') {
  const props = {
    session: SESSION,
    ordersApi,
    dayOrdersApi,
    newOrderApi,
    printingApi: api,
    orderHistoryApi,
    onSwitchPerson: () => undefined,
    onSessionExpired: () => undefined,
  };
  const view = render(<ShellWithDrafts {...props} connection={connection} />);
  return {
    setConnection: (next: ConnectionStatus) =>
      view.rerender(<ShellWithDrafts {...props} connection={next} />),
  };
}

function navLink(name: 'Bestellungen' | 'Heute'): HTMLElement {
  return within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', { name });
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Abholung/ });
}

async function todayReady(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const TITLE = 'Bestellung 0884: Bon nicht gedruckt';

afterEach(async () => {
  vi.useRealTimers();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Shell: Druckzustand für die ganze Hülle', () => {
  it('fragt einmal und sagt denselben Hinweis beim Wechsel zwischen Übersicht und „Heute“ nicht noch einmal an', async () => {
    const said = recordLiveEntries();
    const { api, calls } = printing(PAPER_OUT_WAITING);
    renderShell(api);
    await overviewReady();
    await screen.findByText(TITLE, { selector: 'b' });

    fireEvent.click(navLink('Heute'));
    await todayReady();
    expect(await screen.findByText(TITLE, { selector: 'b' })).toBeDefined();
    fireEvent.click(navLink('Bestellungen'));
    await overviewReady();
    await screen.findByText(TITLE, { selector: 'b' });
    await settle();

    expect(calls()).toBe(1);
    const alerts = said().filter((entry) => entry.alert && entry.text.includes(TITLE));
    expect(alerts).toHaveLength(1);
  });

  it('fragt ohne Verbindung nicht und sofort, sobald sie zurück ist', async () => {
    const { api, calls } = printing(PAPER_OUT_WAITING);
    const { setConnection } = renderShell(api, 'offline');
    // Die Hülle hat beim Einhängen entschieden, ob sie fragt; die geladene Liste zeigt, dass sie steht.
    await overviewReady();
    expect(calls()).toBe(0);

    setConnection('online');

    await waitFor(() => expect(calls()).toBe(1));
  });

  it('sagt eine neue Störung hörbar an, während ein Blatt den Inhalt inert macht', async () => {
    const { api, calls } = printingSequence(PAPER_OUT_WAITING, TWO_WAITING);
    renderShell(api);
    await overviewReady();
    fireEvent.click(await screen.findByRole('button', { name: /^Ansehen: Bestellung 0884/ }));
    await screen.findByRole('dialog');

    returnToTab();
    await waitFor(() => expect(calls()).toBe(2));

    const audible = () =>
      audibleAlerts()
        .map((region) => region.textContent ?? '')
        .join(' ');
    await waitFor(() => expect(audible()).toContain(SECOND_TITLE));
    expect(audible()).not.toContain(TITLE);
  });

  it('meldet nach 90 Sekunden auf „Neue Bestellung“ zurück in der Übersicht keinen unbekannten Stand', async () => {
    // Nur Takt und Uhr der Abfrage sind gefälscht; das Warten der Testhelfer läuft echt.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-10-06T10:05:00.000Z'));
    const said = recordLiveEntries();
    const { api, calls } = printingThenSilence(PAPER_OUT_WAITING);
    renderShell(api);
    await overviewReady();
    await screen.findByText(TITLE, { selector: 'b' });

    const newOrder = screen.getByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(within(newOrder).getAllByRole('button')[0] as HTMLElement);
    await screen.findByRole('navigation', { name: 'Ansichten' });
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    fireEvent.click(navLink('Bestellungen'));
    await overviewReady();
    await waitFor(() => expect(calls()).toBe(2));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(screen.queryByText(/Druckzustand unbekannt/)).toBeNull();
    expect(screen.getByText(TITLE, { selector: 'b' })).toBeDefined();
    expect(said().some((entry) => entry.alert && entry.text.includes('unbekannt'))).toBe(false);
  });

  it.each([
    ['Übersicht', 'Bestellungen'],
    ['„Heute“', 'Heute'],
  ] as const)(
    'sagt eine neue Störung bei offenem Blatt der Seite %s im Blatt an und nicht doppelt',
    async (_page, link) => {
      const { api, calls } = printingSequence(PAPER_OUT_WAITING, TWO_WAITING);
      renderShell(api);
      await overviewReady();
      if (link === 'Heute') {
        fireEvent.click(navLink('Heute'));
        await todayReady();
      }
      fireEvent.click(await screen.findByRole('button', { name: /^Ansehen: Bestellung 0884/ }));
      const dialog = await screen.findByRole('dialog');

      returnToTab();
      await waitFor(() => expect(calls()).toBe(2));

      await waitFor(() =>
        expect(within(dialog).getByRole('alert').textContent ?? '').toContain(SECOND_TITLE),
      );
      const outside = screen
        .getAllByRole('alert', { hidden: true })
        .filter((region) => !dialog.contains(region));
      expect(outside.some((region) => (region.textContent ?? '').includes(SECOND_TITLE))).toBe(
        false,
      );
    },
  );
});
