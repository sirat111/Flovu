import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect } from 'vitest';
import type {
  CallbackTicketView,
  OpenOrderListItem,
  OperatorPermission,
  OperatorSessionInfo,
  OrderDetail,
} from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import type { DayOrdersApi, OrderAmendApi, OrdersApi } from './api/orders';
import type { PrintingApi } from './api/printing';
import { App, type AppProps } from './App';
import { newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf, ticket } from './callbacks/callback.test-support';
import type { HealthApi } from './api/health';

const REACHABLE: HealthApi = { check: async () => ({ status: 'reachable' }) };

// Die App im Betreiber-Zugriff (ADR 0075) mit einer offenen Bestellung und einem Rückruf-Zettel: Server im Speicher,
// der festhält, was hinausging und was gelesen wurde. Erfundene Testdaten.

export const REASON = 'Im Betreiber-Zugriff gesperrt.';
export const STEP_1: readonly OperatorPermission[] = ['orders', 'receipt'];
export const ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000712';
export const NUMBER = '0712';
const DAY = '2026-10-06';

export const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a094',
  role: 'owner',
  restaurant: { name: 'Pizzeria Handeln (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: DAY,
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
  permissions: [...STEP_1],
};

export const ORDER: OpenOrderListItem = {
  id: ID,
  order_number: NUMBER,
  order_type: 'delivery',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: DAY,
  received_at: '2026-10-06T09:55:00.000Z',
  due_at: '2026-10-06T10:30:00.000Z',
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
};

export const DETAIL: OrderDetail = {
  id: ID,
  order_number: NUMBER,
  order_type: 'delivery',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: 30,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: DAY,
  received_at: ORDER.received_at,
  due_at: ORDER.due_at,
  subtotal_cents: 1990,
  total_cents: 2340,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '17',
      item_name: 'Pizza Beispiel (erfunden)',
      variant_name: null,
      unit_price_cents: 1990,
      line_total_cents: 1990,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
    },
  ],
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 012',
    note: null,
    address: {
      street: 'Musterweg',
      house_number: '12',
      postal_code: '99901',
      city_district: null,
      floor: null,
    },
  },
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  ended_at: null,
  reason_code: null,
};

export const UNACKNOWLEDGED = { channel: 'voice', acknowledged: false } as const;

export type Answer = 'ok' | 'forbidden' | 'session_expired';

export interface Harness {
  // Was an den Server ging, in der Reihenfolge.
  readonly sent: string[];
  readonly reads: { open: number; day: number; printing: number };
  readonly callbacks: ReturnType<typeof fakeCallbacksApi>;
  session: GetSessionResult;
}

export function renderApp(
  options: {
    readonly permissions?: readonly OperatorPermission[] | undefined;
    readonly path?: string;
    readonly order?: Partial<OpenOrderListItem>;
    readonly detail?: Partial<OrderDetail>;
    readonly answer?: Answer;
    readonly callback?: Partial<CallbackTicketView>;
    readonly extra?: Partial<AppProps>;
  } = {},
): Harness {
  window.history.replaceState(null, '', options.path ?? '/');
  const { permissions: _all, ...bare } = OPERATOR;
  const permissions = 'permissions' in options ? options.permissions : STEP_1;
  const session: OperatorSessionInfo =
    permissions === undefined ? bare : { ...bare, permissions: [...permissions] };
  const callbacks = fakeCallbacksApi([listOf([ticket(7, options.callback)])]);
  const h: Harness = {
    sent: [],
    reads: { open: 0, day: 0, printing: 0 },
    callbacks,
    session: { status: 'ok', session },
  };
  const answer = options.answer ?? 'ok';
  const reply = <T,>(name: string, ok: T) => {
    h.sent.push(name);
    if (answer === 'session_expired') h.session = { status: 'unauthenticated' };
    return Promise.resolve(answer === 'ok' ? ok : { status: answer });
  };
  const done = { status: 'ok', changed: true } as const;
  const order = { ...ORDER, ...options.order };
  const detail = { ...DETAIL, ...options.detail };
  const api: AuthApi = {
    getSession: async () => h.session,
    listPeople: async () => ({ status: 'ok', people: [] }),
    login: async () => ({ status: 'invalid' }),
    logout: async () => ({ status: 'ok' }),
  };
  const ordersApi: OrdersApi = {
    async listOrders(view) {
      if (view !== 'open') {
        return { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
      }
      h.reads.open += 1;
      return {
        status: 'ok',
        view,
        list: {
          orders: [order],
          incomplete: [],
          truncated: false,
          server_time: OPERATOR.server_time,
          preorder_highlight_minutes: 30,
        },
      };
    },
    getOrderDetail: async () => ({ status: 'ok', order: detail }),
    advanceOrder: (_id, body) => reply(`advance:${body.to}`, done),
    cancelOrder: (_id, body) => reply(`cancel:${body.reason}`, done),
    acknowledgeOrder: () => reply('acknowledge', done),
    completeDeliveryAddress: () => reply('address', done),
  };
  const orderAmendApi: OrderAmendApi = {
    amendOrder: async () => {
      h.sent.push('amend');
      return { status: 'unclear' };
    },
    changeOrderNote: () => reply('note', done),
    rescheduleOrder: () => reply('time', done),
    getOrderTime: async () => ({
      status: 'ok',
      options: {
        kind: 'minutes',
        confirmed_minutes: 30,
        due_at: '2026-10-06T10:30:00.000Z',
        options: [{ minutes: 45, due_at: '2026-10-06T10:45:00.000Z' }],
      },
    }),
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      h.reads.day += 1;
      return {
        status: 'ok',
        list: {
          orders: [
            {
              ...order,
              status: 'received',
              ended_at: null,
              reason_code: null,
              total_cents: order.total_cents,
            },
          ],
          incomplete: [],
          truncated: false,
          business_date: DAY,
        },
      };
    },
  };
  const printingApi: PrintingApi = {
    getPrintingStatus: async () => {
      h.reads.printing += 1;
      return { status: 'timeout' };
    },
    getOrderPrintCopies: async () => ({ status: 'ok', copies: [] }),
  };
  render(
    <App
      api={api}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      daySearchApi={{
        searchOrdersByPhoneSuffix: async (suffix) => {
          h.sent.push(`search:${suffix.length}`);
          return { status: 'ok', result: { order_ids: [], truncated: false } };
        },
      }}
      orderHistoryApi={{
        getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
      }}
      orderAmendApi={orderAmendApi}
      orderReprintApi={{
        requestReprint: async (_id, body) => {
          h.sent.push(`reprint:${body.copy_label}`);
          if (answer === 'session_expired') {
            h.session = { status: 'unauthenticated' };
            return { status: 'session_expired' };
          }
          return { status: answer === 'forbidden' ? 'rejected' : 'requested' };
        },
      }}
      orderChangedBonApi={{
        requestChangedBon: async () => {
          h.sent.push('changed-bon');
          return { status: 'requested' };
        },
        recordReprintDecision: async (_id, body) => {
          h.sent.push(`decision:${body.decision}`);
          return { status: 'recorded' };
        },
      }}
      printingApi={printingApi}
      newOrderApi={newOrderApi}
      callbackTicketsApi={callbacks.api}
      staffAccessApi={{ endAccess: async () => ({ status: 'ended' }) }}
      snapshotStorage={{
        read: async () => undefined,
        write: async () => undefined,
        remove: async () => undefined,
      }}
      snapshotBinding={async () => 'b'.repeat(64)}
      staffAccessMark
      healthApi={REACHABLE}
      {...options.extra}
    />,
  );
  return h;
}

export const findRow = () => screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` });

export async function openDetail(): Promise<HTMLElement> {
  fireEvent.click(await findRow());
  const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
  await within(sheet).findByRole('list', { name: 'Positionen' });
  return sheet;
}

export const press = (scope: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Der Text, auf den ein Element verweist; ein Verweis ins Leere fällt auf.
export function describedText(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => {
      const found = document.querySelectorAll(`[id="${id}"]`);
      expect(found).toHaveLength(1);
      return found[0]?.textContent ?? '';
    })
    .join(' ');
}
