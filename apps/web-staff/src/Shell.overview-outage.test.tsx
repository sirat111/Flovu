import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  type DayOrderListItem,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
  type SessionInfo,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  GetOrderHistoryResult,
  ListOrdersResult,
  OrderCommandResult,
  OrderHistoryApi,
  OrdersApi,
} from './api/orders';
import type { NewOrderApi } from './api/new-order';
import type { ConnectionStatus } from './connectivity/connectivity';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { POSITION_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Gesperrte Befehle in der Hülle (ADR 0013, ADR 0045): den Grund für Zeilen und Jetzt-Leiste trägt die
// eine Papier-Meldung über der Liste, nicht jede Zeile für sich. Die Knöpfe hängen per `aria-describedby`
// am Anfang ihres Schritts, der in der Meldung sichtbar steht. „Heute“ zeigt nur und löst keinen Befehl aus; sein
// Knopf „In der Übersicht bearbeiten“ wechselt die Ansicht, dort gilt die Sperre. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const ACK_ID = '0f1f0f1f-0f1f-4f1f-8f1f-000000000021';
const PICKUP_ID = '0f1f0f1f-0f1f-4f1f-8f1f-000000000022';

const STEP =
  'Statuswechsel gehen gerade nicht: auf Papier festhalten und nach der Rückkehr hier nachtragen.';
// Was der Vorleser je Knopf hört; der volle Satz bleibt in der Meldung.
const STEP_SHORT = 'Statuswechsel gehen gerade nicht';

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

function openItem(id: string, orderNumber: string, acknowledged: boolean): OpenOrderListItem {
  return {
    id,
    order_number: orderNumber,
    order_type: 'pickup',
    channel: acknowledged ? 'manual' : 'voice',
    acknowledged,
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
}

const OPEN = [openItem(ACK_ID, '7201', false), openItem(PICKUP_ID, '7202', true)];

function detailOf(item: OpenOrderListItem): OrderDetail {
  return OrderDetailSchema.parse({
    id: item.id,
    order_number: item.order_number,
    order_type: item.order_type,
    status: 'received',
    channel: item.channel,
    acknowledged: item.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: BUSINESS_DAY,
    received_at: item.received_at,
    due_at: null,
    subtotal_cents: item.total_cents,
    total_cents: item.total_cents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: item.total_cents,
        line_total_cents: item.total_cents,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
  });
}

function dayRow(item: OpenOrderListItem): DayOrderListItem {
  return { ...item, status: 'received', ended_at: null, reason_code: null };
}

interface Apis {
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  readonly orderHistoryApi: OrderHistoryApi;
  commands(): number;
}

function makeApis(): Apis {
  let commands = 0;
  const command = async (): Promise<OrderCommandResult> => {
    commands += 1;
    return { status: 'ok', changed: true };
  };
  const ordersApi: OrdersApi = {
    async listOrders(view: OrderListView): Promise<ListOrdersResult> {
      if (view === 'open') {
        return {
          status: 'ok',
          view,
          list: {
            orders: OPEN,
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        };
      }
      return { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
    },
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      const item = OPEN.find((o) => o.id === id);
      return item === undefined ? { status: 'not_found' } : { status: 'ok', order: detailOf(item) };
    },
    advanceOrder: command,
    cancelOrder: command,
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: command,
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      return {
        status: 'ok',
        list: {
          orders: OPEN.map(dayRow),
          incomplete: [],
          truncated: false,
          business_date: BUSINESS_DAY,
        },
      };
    },
  };
  const orderHistoryApi: OrderHistoryApi = {
    async getOrderHistory(): Promise<GetOrderHistoryResult> {
      return { status: 'ok', history: { entries: [], omitted: 0 } };
    },
  };
  return { ordersApi, dayOrdersApi, orderHistoryApi, commands: () => commands };
}

const idleNewOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'network' };
  },
  async getDeliveryPlaces() {
    return { status: 'ok', places: [], incompleteCount: 0 };
  },
  async searchMenu() {
    return { status: 'ok', suggestions: [] };
  },
  async searchStreets() {
    return { status: 'ok', suggestions: [] };
  },
  async previewOrder() {
    return { status: 'network' };
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

function renderShell(connection: ConnectionStatus): Apis {
  const apis = makeApis();
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      orderHistoryApi={apis.orderHistoryApi}
      newOrderApi={idleNewOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
      connection={connection}
    />,
  );
  return apis;
}

function overview(): HTMLElement {
  const main = document.querySelector('main.overview');
  if (!(main instanceof HTMLElement)) throw new Error('Übersicht nicht zu sehen');
  return main;
}

async function loadedOverview(): Promise<void> {
  await within(overview()).findByRole('region', { name: 'Jetzt' });
}

function describedBy(button: HTMLElement): HTMLElement | null {
  const id = button.getAttribute('aria-describedby');
  return id === null ? null : document.getElementById(id);
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe.each([
  ['offline', 'Keine Verbindung.'],
  ['degraded', 'Server gestört.'],
] as const)('Hülle bei Ausfall (%s)', (connection, title) => {
  it('hängt die Knöpfe der Liste an den Schritt in der einen Papier-Meldung', async () => {
    renderShell(connection);
    await loadedOverview();

    const note = within(overview()).getByRole('group', { name: title });
    const buttons = [
      within(within(overview()).getByRole('region', { name: 'Jetzt' })).getByRole('button', {
        name: /^Quittieren/,
      }),
      within(within(overview()).getByRole('region', { name: 'Quittieren' })).getByRole('button', {
        name: /^Quittieren/,
      }),
      within(within(overview()).getByRole('region', { name: 'Abholung und Mitnehmen' })).getByRole(
        'button',
        { name: /^Abgeholt/ },
      ),
    ];
    for (const button of buttons) {
      const target = describedBy(button);
      expect(target?.textContent).toBe(STEP_SHORT);
      expect(target?.closest('li')?.textContent).toBe(STEP);
      // Der Grund steht sichtbar in der Meldung, nicht verborgen und nicht je Zeile.
      expect(note.contains(target)).toBe(true);
      expect(target?.closest('.visually-hidden')).toBeNull();
    }
    expect(overview().querySelectorAll('.lanes .blocked')).toHaveLength(0);
    expect(
      within(overview())
        .getAllByRole('listitem')
        .filter((item) => item.textContent === STEP),
    ).toHaveLength(1);
  });

  it('„Heute“ bleibt erreichbar; das Blatt führt in die Übersicht, ohne einen Befehl auszulösen', async () => {
    const apis = renderShell(connection);
    await loadedOverview();

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
        name: 'Heute',
      }),
    );
    const table = await screen.findByRole('table');
    fireEvent.click(await within(table).findByRole('button', { name: 'Bestellung 7202 öffnen' }));
    const todaySheet = await screen.findByRole('dialog', { name: 'Bestellung 7202' });
    const edit = await within(todaySheet).findByRole('button', {
      name: 'In der Übersicht bearbeiten',
    });
    expect(edit.getAttribute('aria-disabled')).not.toBe('true');

    fireEvent.click(edit);

    await waitFor(() => expect(document.querySelector('main.overview')).not.toBeNull());
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 7202' });
    const main = await within(sheet).findByRole('button', { name: 'Abgeholt' });
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(apis.commands()).toBe(0);
  });
});

describe('Hülle mit Verbindung', () => {
  it('zeigt keinen Schritt zu gesperrten Knöpfen', async () => {
    renderShell('online');
    await loadedOverview();

    expect(overview().textContent).not.toContain(STEP_SHORT);
    const button = within(within(overview()).getByRole('region', { name: 'Jetzt' })).getByRole(
      'button',
      { name: /^Quittieren/ },
    );
    expect(button.hasAttribute('aria-describedby')).toBe(false);
  });
});
