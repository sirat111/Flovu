import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DoneOrderListItem, OpenOrderListItem, OrderListView } from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrdersApi,
  OrderCommandResult,
} from '../api/orders';
import { OrdersView } from './OrdersView';

// Fuß der Übersicht: „Erledigt heute: N · alle von heute ansehen" ist ein echter Verweis auf `/heute`
// (ohne „Bald"). Eine Gesamtzahl „alle X" steht nicht da: die Übersicht kennt nur offene und heute
// erledigte, „Heute" zählt anders (heute angelegt oder heute beendet) — eine zweite, abweichende Zahl
// stünde sonst neben der der Seite. Mit Rückruf wechselt der Verweis die
// Ansicht ohne Neuladen. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0d1d0d1d-0d1d-4d1d-8d1d-${String(idCounter).padStart(12, '0')}`;
}

function openOrder(orderNumber: string): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T15:30:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
  };
}

function doneOrder(orderNumber: string): DoneOrderListItem {
  return {
    ...openOrder(orderNumber),
    delivery_address_pending: false,
    status: 'handed_over',
    ended_at: '2026-10-06T15:50:00.000Z',
    reason_code: null,
  };
}

function makeApi(open: readonly OpenOrderListItem[], done: readonly DoneOrderListItem[]) {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView): Promise<ListOrdersResult> {
      views.push(view);
      return view === 'open'
        ? {
            status: 'ok',
            view,
            list: {
              orders: [...open],
              incomplete: [],
              server_time: '2026-10-06T10:05:00.000Z',
              preorder_highlight_minutes: 30,
              truncated: false,
            },
          }
        : {
            status: 'ok',
            view: 'done',
            list: { orders: [...done], incomplete: [], truncated: false },
          };
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  return { api, views };
}

async function renderOverview(
  open: readonly OpenOrderListItem[],
  done: readonly DoneOrderListItem[],
  onShowToday?: () => void,
) {
  const { api, views } = makeApi(open, done);
  render(
    <OrdersView
      api={api}
      timezone="Europe/Berlin"
      businessDay={BUSINESS_DAY}
      onSessionExpired={() => undefined}
      {...(onShowToday !== undefined ? { onShowToday } : {})}
    />,
  );
  await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });
  await waitFor(() => expect(views).toContain('done'));
  await act(async () => {
    await Promise.resolve();
  });
  return { views };
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('OrdersView: Fuß verweist auf „Heute"', () => {
  it('ist ein Verweis auf /heute „Erledigt heute: N · alle von heute ansehen", ohne „Bald" und ohne Gesamtzahl', async () => {
    await renderOverview(
      [openOrder('2001'), openOrder('2002')],
      [doneOrder('1901'), doneOrder('1902'), doneOrder('1903')],
    );

    const foot = screen.getByRole('link', { name: /Erledigt heute/ });
    expect(foot.getAttribute('href')).toBe('/heute');
    expect((foot.textContent ?? '').replace(/\s+/g, ' ').trim()).toMatch(
      /^Erledigt heute: 3 · alle von heute ansehen$/,
    );
    expect(foot.textContent ?? '').not.toContain('Bald');
    expect(foot.textContent ?? '').not.toMatch(/alle 5/);
    expect(screen.queryByRole('button', { name: /Erledigt heute/ })).toBeNull();
  });

  it('löst beim Tipp auf den Fuß keine Ansage aus', async () => {
    await renderOverview([openOrder('2001')], [doneOrder('1901')], () => undefined);

    fireEvent.click(screen.getByRole('link', { name: /Erledigt heute/ }));

    const statuses = screen.queryAllByRole('status').map((el) => el.textContent ?? '');
    expect(statuses.some((text) => text.includes('kommt bald'))).toBe(false);
  });

  it('wechselt mit Rückruf genau einmal zur Seite „Heute", ohne die Seite neu zu laden', async () => {
    const onShowToday = vi.fn();
    const { views } = await renderOverview([openOrder('2001')], [doneOrder('1901')], onShowToday);
    const before = views.length;

    // fireEvent.click liefert false, wenn die Standardhandlung (Navigation) verhindert wurde.
    const notPrevented = fireEvent.click(screen.getByRole('link', { name: /Erledigt heute/ }));

    expect(onShowToday).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
    // Die Übersicht selbst ruft dafür nichts ab.
    expect(views).toHaveLength(before);
  });

  it('lässt einen Klick mit Strg als gewöhnlichen Link stehen (neuer Tab)', async () => {
    const onShowToday = vi.fn();
    await renderOverview([openOrder('2001')], [doneOrder('1901')], onShowToday);

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: /Erledigt heute/ }), {
      ctrlKey: true,
    });

    expect(notPrevented).toBe(true);
    expect(onShowToday).not.toHaveBeenCalled();
  });
});
