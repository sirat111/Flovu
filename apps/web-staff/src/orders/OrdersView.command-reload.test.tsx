import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OpenOrderListItem, OrderDetail, OrderListView } from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { recordLiveTexts } from '../../test/live-regions';
import { OrdersView } from './OrdersView';

// Nach einem Befehl (Quittieren, Beenden, Stornieren) lädt die Übersicht neu. Scheitert dieses Neuladen,
// bleibt die zuletzt geladene Liste stehen wie beim Neuladen per Knopf — mit dem Hinweis „Liste nicht
// aktuell.“ statt der Fehlerfläche. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const STALE_TITLE = 'Liste nicht aktuell.';

const PICKUP_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000613';
const TAKEAWAY_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000614';
const VOICE_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000615';

function item(overrides: Partial<OpenOrderListItem> & { readonly id: string }): OpenOrderListItem {
  return {
    order_number: '0613',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:10:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

const PICKUP = item({ id: PICKUP_ID, order_number: '0613' });
const TAKEAWAY = item({ id: TAKEAWAY_ID, order_number: '0614', order_type: 'takeaway' });
const VOICE = item({ id: VOICE_ID, order_number: '0615', channel: 'voice', acknowledged: false });

function detailOf(order: OpenOrderListItem): OrderDetail {
  return {
    id: order.id,
    order_number: order.order_number,
    order_type: order.order_type,
    status: 'received',
    channel: order.channel,
    acknowledged: order.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: order.business_date,
    received_at: order.received_at,
    due_at: null,
    subtotal_cents: order.total_cents,
    total_cents: order.total_cents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: order.total_cents,
        line_total_cents: order.total_cents,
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
    ended_at: null,
    reason_code: null,
  };
}

function openList(orders: readonly OpenOrderListItem[]): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [...orders],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };
}

const ORDERS = [PICKUP, TAKEAWAY, VOICE];
const OK: OrderCommandResult = { status: 'ok', changed: true };

// Erstes Laden gelingt, jedes weitere scheitert ohne Netz; alle Befehle gelingen.
function makeApi(): { readonly api: OrdersApi; readonly views: OrderListView[] } {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      views.push(view);
      return views.length === 1 ? openList(ORDERS) : { status: 'network' };
    },
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      const order = ORDERS.find((candidate) => candidate.id === id);
      return order === undefined
        ? { status: 'not_found' }
        : { status: 'ok', order: detailOf(order) };
    },
    async advanceOrder() {
      return OK;
    },
    async cancelOrder() {
      return OK;
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder() {
      return OK;
    },
  };
  return { api, views };
}

function renderView(api: OrdersApi) {
  return render(
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={() => undefined}
    />,
  );
}

const COUNTER = /^Abholung und Mitnehmen/;

function counterText(): string {
  return screen.queryByRole('region', { name: COUNTER })?.textContent ?? '';
}

async function ready(): Promise<void> {
  await waitFor(() => expect(counterText()).toContain('0614'));
}

// Nach dem Befehl: das zweite Laden ist gescheitert, die Liste steht noch, der Hinweis ist da.
async function expectListKept(views: OrderListView[]): Promise<void> {
  await waitFor(() => expect(views).toHaveLength(2));
  await waitFor(() =>
    expect(
      screen.queryByRole('region', { name: COUNTER }) === null ||
        screen.queryByRole('button', { name: 'Neu laden' }) !== null,
    ).toBe(true),
  );
  expect(counterText()).toContain('0614');
  expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  expect(screen.queryByRole('group', { name: STALE_TITLE })).not.toBeNull();
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('OrdersView: Neuladen nach einem Befehl scheitert', () => {
  it('lässt nach dem Quittieren die Liste stehen', async () => {
    const { api, views } = makeApi();
    renderView(api);
    await ready();
    const ackLane = screen.getByRole('region', { name: /^Quittieren/ });
    const row = within(ackLane)
      .getAllByRole('listitem')
      .find((li) => (li.textContent ?? '').includes('0615'));
    if (row === undefined) throw new Error('keine Zeile 0615');

    fireEvent.click(within(row).getByRole('button', { name: /^Quittieren/ }));

    await expectListKept(views);
  });

  it('lässt nach dem Beenden („Abgeholt“) die Liste stehen', async () => {
    const { api, views } = makeApi();
    renderView(api);
    await ready();
    const row = within(screen.getByRole('region', { name: COUNTER }))
      .getAllByRole('listitem')
      .find((li) => (li.textContent ?? '').includes('0613'));
    if (row === undefined) throw new Error('keine Zeile 0613');
    fireEvent.click(within(row).getByRole('button', { name: /^Abgeholt\b.*0613/ }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Bestellung 0613 als abgeholt beenden?',
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, abgeholt' }));

    await expectListKept(views);
  });

  it('lässt nach dem Stornieren die Liste stehen', async () => {
    const { api, views } = makeApi();
    renderView(api);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung 0613 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0613' });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    const reason = await screen.findByRole('dialog', { name: 'Bestellung 0613 stornieren' });
    fireEvent.click(
      within(within(reason).getByRole('group', { name: 'Grund' })).getByRole('button', {
        name: 'Kunde hat abgesagt',
      }),
    );

    fireEvent.click(within(reason).getByRole('button', { name: 'Stornieren' }));

    await expectListKept(views);
  });
});

describe('OrdersView: veraltete Liste nach einem Befehl ansagen', () => {
  function toastText(): string {
    return document.querySelector('.toast-region')?.textContent ?? '';
  }

  it('sagt nach dem Quittieren einmal „Liste nicht aktuell.“ an, neben der Bestätigung', async () => {
    const { api, views } = makeApi();
    renderView(api);
    await ready();
    const record = recordLiveTexts();
    const ackLane = screen.getByRole('region', { name: /^Quittieren/ });
    const row = within(ackLane)
      .getAllByRole('listitem')
      .find((li) => (li.textContent ?? '').includes('0615'));
    if (row === undefined) throw new Error('keine Zeile 0615');

    fireEvent.click(within(row).getByRole('button', { name: /^Quittieren/ }));

    await expectListKept(views);
    await waitFor(() =>
      expect(record().filter((text) => text.trim() === 'Liste nicht aktuell.')).toHaveLength(1),
    );
    expect(toastText()).toContain('Bestellung 0615 quittiert.');
    // In der Region der Übersicht, nicht im Toast.
    expect(toastText()).not.toContain('nicht aktuell');
    expect(record().filter((text) => /nicht geklappt/.test(text))).toEqual([]);
  });

  it('sagt nach dem Beenden einmal „Liste nicht aktuell.“ an', async () => {
    const { api, views } = makeApi();
    renderView(api);
    await ready();
    const record = recordLiveTexts();
    const row = within(screen.getByRole('region', { name: COUNTER }))
      .getAllByRole('listitem')
      .find((li) => (li.textContent ?? '').includes('0613'));
    if (row === undefined) throw new Error('keine Zeile 0613');
    fireEvent.click(within(row).getByRole('button', { name: /^Abgeholt\b.*0613/ }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Bestellung 0613 als abgeholt beenden?',
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, abgeholt' }));

    await expectListKept(views);
    await waitFor(() =>
      expect(record().filter((text) => text.trim() === 'Liste nicht aktuell.')).toHaveLength(1),
    );
  });
});
