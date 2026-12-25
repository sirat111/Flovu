import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import type {
  OpenOrderListItem,
  OpenOrdersResponse,
  OrderingMenu,
  SessionInfo,
} from '@fluvo/schemas';
import type { ListOrdersResult, OrderCommandResult, OrdersApi } from '../api/orders';
import type { NewOrderApi } from '../api/new-order';
import type { fakeCallbacksApi } from '../callbacks/callback.test-support';
import type { ConnectionStatus } from '../connectivity/connectivity';
import type { LateModule } from '../late/late-module';
import { OrderPagesContext, orderPages, type OrderPages } from '../late/use-order-pages';
import { newDraftId } from '../new-order/order-draft';
import { useDraftsStore } from '../new-order/use-drafts-store';
import { WriteLockProvider } from '../operator/write-lock';
import { WorkHoldsProvider, createWorkHolds } from '../pwa/work-holds';
import { Shell, type ShellProps } from '../Shell';
import { fakeLiveApi, fakeStreams, fakeTone, fakeWakeLock } from './live.test-support';

// Die Hülle der Annahme mit Live-Meldung: Server, Leitung, Ton und Bildschirmsperre sind Ersatz, die Uhr ist gefälscht
// (Sache des Tests). Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const SERVER_TIME = '2026-10-06T17:42:00.000Z'; // 19:42 Europe/Berlin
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
  server_time: SERVER_TIME,
};

export function waitingOrder(number = '0884'): OpenOrderListItem {
  return {
    id: ORDER_ID.slice(0, -4) + number,
    order_number: number,
    order_type: 'pickup',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T17:40:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
  };
}

const openList = (orders: readonly OpenOrderListItem[], truncated: boolean): ListOrdersResult => {
  const list: OpenOrdersResponse = {
    orders: [...orders],
    incomplete: [],
    server_time: SERVER_TIME,
    preorder_highlight_minutes: 30,
    truncated,
  };
  return { status: 'ok', view: 'open', list };
};

// Die offene Liste, wie der Test sie zuletzt gesetzt hat; `hold` lässt die folgenden Abrufe offen, `failNext` lässt die
// nächsten Abrufe der Reihe nach so scheitern.
// `truncated`: Der Server kürzt; das sagt ein Neuladen von Hand an.
export function fakeOrders(first: readonly OpenOrderListItem[] = [], truncated = false) {
  let orders = first;
  let loads = 0;
  let held: ((result: ListOrdersResult) => void)[] | null = null;
  const failing: ListOrdersResult[] = [];
  const acknowledge = vi.fn<() => Promise<OrderCommandResult>>(() =>
    Promise.resolve({ status: 'ok', changed: true }),
  );
  const api: OrdersApi = {
    listOrders(view) {
      if (view === 'done') {
        return Promise.resolve({
          status: 'ok',
          view,
          list: { orders: [], incomplete: [], truncated: false },
        });
      }
      loads += 1;
      const failure = failing.shift();
      if (failure !== undefined) return Promise.resolve(failure);
      const waiting = held;
      return waiting === null
        ? Promise.resolve(openList(orders, truncated))
        : new Promise((resolve) => waiting.push(resolve));
    },
    advanceOrder: () => Promise.resolve({ status: 'error' }),
    cancelOrder: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: acknowledge,
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
  };
  return {
    api,
    acknowledge,
    loads: () => loads,
    set(next: readonly OpenOrderListItem[]) {
      orders = next;
    },
    hold() {
      held = [];
    },
    failNext(...results: ListOrdersResult[]) {
      failing.push(...results);
    },
    // Beantwortet die offenen Abrufe der Reihe nach, jeden mit seiner Liste.
    release(...lists: (readonly OpenOrderListItem[])[]) {
      const waiting = held ?? [];
      held = null;
      waiting.forEach((resolve, i) => resolve(openList(lists[i] ?? orders, truncated)));
    },
  };
}

const MENU: OrderingMenu = { incomplete: [], categories: [] };

const newOrderApi: NewOrderApi = {
  getMenu: () => Promise.resolve({ status: 'ok', menu: MENU }),
  getDeliveryPlaces: () => Promise.resolve({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  searchStreets: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  previewOrder: () => Promise.resolve({ status: 'network' }),
  createOrder: () => Promise.resolve({ status: 'unclear' }),
  getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
};

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

export async function settle(ms = 20): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export interface LiveShellOptions {
  readonly path?: '/' | '/neu' | '/heute';
  readonly live?: ReturnType<typeof fakeLiveApi>;
  readonly orders?: ReturnType<typeof fakeOrders>;
  readonly tone?: ReturnType<typeof fakeTone>;
  readonly wakeLock?: ReturnType<typeof fakeWakeLock>;
  readonly callbacks?: ReturnType<typeof fakeCallbacksApi>;
  readonly connection?: ConnectionStatus;
  readonly strict?: boolean;
  // Im Betreiber-Zugriff (ADR 0075): alles ändernde gesperrt.
  readonly locked?: boolean;
  // Die nachgeladenen Seiten; ohne Angabe die echten, vor den Tests geladen.
  readonly orderPages?: LateModule<OrderPages>;
}

export async function renderLiveShell(options: LiveShellOptions = {}) {
  const {
    path = '/',
    live = fakeLiveApi(),
    orders = fakeOrders(),
    tone = fakeTone(),
    wakeLock = fakeWakeLock(),
  } = options;
  window.history.replaceState(null, '', path);
  const streams = fakeStreams();
  const holds = createWorkHolds();
  const onSessionExpired = vi.fn<() => void>();
  const props: Omit<ShellProps, 'drafts' | 'connection'> = {
    session: SESSION,
    ordersApi: orders.api,
    dayOrdersApi: {
      listDayOrders: () =>
        Promise.resolve({
          status: 'ok',
          list: { orders: [], incomplete: [], truncated: false, business_date: BUSINESS_DAY },
        }),
    },
    newOrderApi,
    callbackTicketsApi: options.callbacks?.api,
    live: {
      api: live.api,
      openStream: streams.open,
      tone: tone.player,
      wakeLock: wakeLock.device,
      random: () => 0,
    },
    onSwitchPerson: () => undefined,
    onSessionExpired,
  };
  const tree = (connection: ConnectionStatus) => {
    const shell = (
      <WorkHoldsProvider value={holds}>
        <WriteLockProvider locked={options.locked === true}>
          <OrderPagesContext value={options.orderPages ?? orderPages}>
            <ShellWithDrafts {...props} connection={connection} />
          </OrderPagesContext>
        </WriteLockProvider>
      </WorkHoldsProvider>
    );
    return options.strict === true ? <StrictMode>{shell}</StrictMode> : shell;
  };
  const view = render(tree(options.connection ?? 'online'));
  await settle();
  return {
    live,
    orders,
    tone,
    wakeLock,
    streams,
    holds,
    onSessionExpired,
    unmount: view.unmount,
    async setConnection(connection: ConnectionStatus) {
      view.rerender(tree(connection));
      await settle();
    },
  };
}

export const notes = () => screen.getByRole('region', { name: 'Hinweise zur Annahme' });

export const nav = () => screen.getByRole('navigation', { name: 'Ansichten' });

export async function goTo(view: 'Bestellungen' | 'Heute'): Promise<void> {
  fireEvent.click(within(nav()).getByRole('link', { name: new RegExp(`^${view}`) }));
  await settle();
}
