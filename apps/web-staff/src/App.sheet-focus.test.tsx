import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrderDetailSchema, type OrderDetail, type SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  OrderCommandResult,
  OrderHistoryApi,
  OrdersApi,
} from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { POSITION_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Start der App mit offenem Blatt (Neuladen auf `/?order=<uuid>` oder `/heute?order=<uuid>`): der Fokus
// steht auf der Überschrift des Blatts, nicht auf der Hauptüberschrift der Ansicht dahinter.
// Erfundene Testdaten.

const ORDER_ID = '0c3c0c3c-0c3c-4c3c-8c3c-00000000000a';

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
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const ORDER: OrderDetail = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '8105',
  order_type: 'pickup',
  status: 'handed_over',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T09:40:00.000Z',
  due_at: null,
  subtotal_cents: 1250,
  total_cents: 1250,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '17',
      item_name: 'Pizza Beispiel',
      variant_name: null,
      unit_price_cents: 1250,
      line_total_cents: 1250,
      options: [],
      ...POSITION_WITHOUT_REMOVALS,
      note: null,
    },
  ],
  customer: null,
  delivery: null,
  ended_at: '2026-10-06T09:55:00.000Z',
  reason_code: null,
});

const signedInApi: AuthApi = {
  async getSession() {
    return { status: 'ok', session: SESSION };
  },
  async listPeople() {
    return { status: 'ok', people: [SESSION.user] };
  },
  async login() {
    return { status: 'ok' };
  },
  async logout() {
    return { status: 'ok' };
  },
};

const ordersApi: OrdersApi = {
  async listOrders(view) {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        }
      : { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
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
    return { status: 'ok', order: ORDER };
  },
};

const dayOrdersApi: DayOrdersApi = {
  async listDayOrders() {
    return {
      status: 'ok',
      list: { orders: [], incomplete: [], truncated: false, business_date: '2026-10-06' },
    };
  },
};

const orderHistoryApi: OrderHistoryApi = {
  async getOrderHistory() {
    return { status: 'ok', history: { entries: [], omitted: 0 } };
  },
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('App: Start mit offenem Blatt', () => {
  for (const path of [`/?order=${ORDER_ID}`, `/heute?order=${ORDER_ID}`]) {
    it(`setzt den Fokus auf die Überschrift des Blatts (${path.split('?')[0]})`, async () => {
      window.history.replaceState(null, '', path);
      render(
        <App
          api={signedInApi}
          ordersApi={ordersApi}
          dayOrdersApi={dayOrdersApi}
          orderHistoryApi={orderHistoryApi}
        />,
      );

      const dialog = await screen.findByRole('dialog', { name: 'Bestellung 8105' });
      const heading = within(dialog).getByRole('heading', { name: 'Bestellung 8105' });
      await waitFor(() => expect(document.activeElement).toBe(heading));
    });
  }
});
