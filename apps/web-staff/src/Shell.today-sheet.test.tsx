import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  type DayOrderListItem,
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
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { POSITION_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Testhilfe: die Hülle mit eigenem Entwurfsspeicher, wie ihn in der App die App hält.
function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

// Detailblatt der Seite „Heute“ in der Hülle: solange es offen ist, sind Kopf und Leiste inert (wie beim
// Blatt der Übersicht). „In der Übersicht bearbeiten“ wechselt per `pushState` nach `/?order=<uuid>`;
// die Übersicht öffnet dort das Blatt derselben Bestellung (aus der Adresse) und der Fokus steht auf
// dessen Überschrift. Ein Neuladen auf `/heute?order=<uuid>` zeigt „Heute“ mit offenem Blatt. Die
// Adresse trägt nur die Bestell-ID (Regel 8). Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const OPEN_ID = '0f1f0f1f-0f1f-4f1f-8f1f-00000000000a';
const DONE_ID = '0f1f0f1f-0f1f-4f1f-8f1f-00000000000b';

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

function dayRow(id: string, orderNumber: string, done: boolean): DayOrderListItem {
  return {
    id,
    order_number: orderNumber,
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
    status: done ? 'handed_over' : 'received',
    ended_at: done ? '2026-10-06T09:50:00.000Z' : null,
    reason_code: null,
  };
}

const ROWS = [dayRow(OPEN_ID, '7106', false), dayRow(DONE_ID, '7105', true)];

function detailOf(item: DayOrderListItem): OrderDetail {
  return OrderDetailSchema.parse({
    id: item.id,
    order_number: item.order_number,
    order_type: item.order_type,
    status: item.status,
    channel: item.channel,
    acknowledged: item.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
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
    customer: {
      contact_name: item.contact_name,
      contact_phone: '+49 30 23125 107',
      note: null,
      address: null,
    },
    delivery: null,
    ended_at: item.ended_at,
    reason_code: null,
  });
}

function makeApis() {
  const detailIds: string[] = [];
  const getOrderDetail = async (id: string): Promise<GetOrderDetailResult> => {
    detailIds.push(id);
    const item = ROWS.find((r) => r.id === id);
    return item === undefined ? { status: 'not_found' } : { status: 'ok', order: detailOf(item) };
  };
  const ordersApi: OrdersApi = {
    async listOrders(view: OrderListView): Promise<ListOrdersResult> {
      if (view === 'open') {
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
          : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
      }
      return { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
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
    getOrderDetail,
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      return {
        status: 'ok',
        list: { orders: [...ROWS], incomplete: [], truncated: false, business_date: BUSINESS_DAY },
      };
    },
  };
  const orderHistoryApi: OrderHistoryApi = {
    async getOrderHistory(): Promise<GetOrderHistoryResult> {
      return {
        status: 'ok',
        history: {
          entries: [
            {
              type: 'order.created',
              occurred_at: '2026-10-06T09:30:00.000Z',
              actor_kind: 'staff',
              reason_code: null,
              channel: 'manual',
              manual_total: false,
            },
          ],
          omitted: 0,
        },
      };
    },
  };
  return { ordersApi, dayOrdersApi, orderHistoryApi, detailIds };
}

// Diese Datei öffnet die Seite „Neue Bestellung“ nicht; ihre Lesewege bleiben ohne Netz.
const offlineNewOrderApi: NewOrderApi = {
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
  // Diese Tests legen nichts an.
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

function renderShell() {
  const apis = makeApis();
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      orderHistoryApi={apis.orderHistoryApi}
      newOrderApi={offlineNewOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  return apis;
}

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Ansichten', hidden: true });
}

function banner(): HTMLElement {
  return screen.getByRole('banner', { hidden: true });
}

async function openTodaySheet(orderNumber: string): Promise<HTMLElement> {
  const tbl = await screen.findByRole('table');
  fireEvent.click(
    await within(tbl).findByRole('button', { name: `Bestellung ${orderNumber} öffnen` }),
  );
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${orderNumber}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Shell: Blatt auf „Heute“', () => {
  it('macht Kopf und Leiste inert, solange das Blatt offen ist, und gibt sie danach frei', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();

    const dialog = await openTodaySheet('7105');

    expect(banner().hasAttribute('inert')).toBe(true);
    expect(nav().closest('[inert]')).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(banner().hasAttribute('inert')).toBe(false);
    expect(nav().closest('[inert]')).toBeNull();
    // Schließen geht im Verlauf zurück (asynchron); erst danach darf der nächste Test die Adresse setzen.
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('zeigt nach einem Neuladen auf /heute?order=<uuid> „Heute“ mit offenem Blatt', async () => {
    window.history.replaceState(null, '', `/heute?order=${DONE_ID}`);
    renderShell();

    expect(await screen.findByRole('dialog', { name: 'Bestellung 7105' })).toBeDefined();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Bestellungen heute', hidden: true }),
    ).toBeDefined();
    expect(
      within(nav()).getByRole('link', { name: 'Heute', hidden: true }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('bleibt nach der Zurück-Taste aus dem Blatt auf „Heute“', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();

    await openTodaySheet('7105');
    window.history.replaceState(null, '', '/heute');
    fireEvent(window, new PopStateEvent('popstate', { state: null }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeDefined();
    expect(banner().hasAttribute('inert')).toBe(false);
  });
});

describe('Shell: „In der Übersicht bearbeiten“', () => {
  it('wechselt nach /?order=<uuid>, und die Übersicht zeigt das Blatt derselben Bestellung', async () => {
    window.history.replaceState(null, '', '/heute');
    const apis = renderShell();

    const dialog = await openTodaySheet('7106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(window.location.search).toBe(`?order=${OPEN_ID}`);
    const overviewSheet = await screen.findByRole('dialog', { name: 'Bestellung 7106' });
    await within(overviewSheet).findByRole('list', { name: 'Positionen' });
    // Das Blatt der Übersicht ist eines mit Befehlen, nicht das Lese-Blatt von „Heute“.
    expect(within(overviewSheet).queryByRole('region', { name: 'Verlauf' })).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(apis.detailIds[apis.detailIds.length - 1]).toBe(OPEN_ID);
    expect(
      within(nav())
        .getByRole('link', { name: 'Bestellungen', hidden: true })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.queryByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeNull();
  });

  it('setzt den Fokus nach dem Wechsel auf die Überschrift des Blatts der Übersicht', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();

    const dialog = await openTodaySheet('7106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));

    const overviewSheet = await screen.findByRole('dialog', { name: 'Bestellung 7106' });
    const heading = within(overviewSheet).getByRole('heading', { name: 'Bestellung 7106' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('hält Kopf und Leiste inert, solange das Blatt der Übersicht offen ist', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();

    const dialog = await openTodaySheet('7106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));
    await screen.findByRole('dialog', { name: 'Bestellung 7106' });

    expect(banner().hasAttribute('inert')).toBe(true);
    expect(nav().closest('[inert]')).not.toBeNull();
  });

  it('schreibt beim Wechsel nur die Bestell-ID in die Adresse', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();

    const dialog = await openTodaySheet('7106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));

    const url = decodeURIComponent(window.location.href);
    expect(url).not.toContain('7106');
    expect(url).not.toContain('Max');
    expect(url).not.toContain('23125');
  });
});

describe('Shell: Verlauf nach Bearbeiten und Zurück', () => {
  it('schließt das wieder geöffnete Blatt mit „Zurück“ statt einen zweiten Eintrag /heute anzulegen', async () => {
    window.history.replaceState(null, '', '/heute');
    renderShell();
    const dialog = await openTodaySheet('7106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));
    await screen.findByRole('dialog', { name: 'Bestellung 7106' });
    await waitFor(() => expect(window.location.pathname).toBe('/'));

    // Was der Browser bei „Zurück“ tut: der vorige Eintrag (Blatt auf „Heute“) mit seinem Zustand.
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/heute'));
    const again = await screen.findByRole('dialog', { name: 'Bestellung 7106' });
    await within(again).findByRole('region', { name: 'Verlauf' });
    const back = vi.spyOn(window.history, 'back');
    const replace = vi.spyOn(window.history, 'replaceState');

    fireEvent.click(within(again).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.search).toBe(''));
    back.mockRestore();
    replace.mockRestore();
  });
});
