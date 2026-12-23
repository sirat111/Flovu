import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OperatorSessionInfo, SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { OrdersApi } from './api/orders';
import type { PrintingApi } from './api/printing';
import { App } from './App';
import { newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf } from './callbacks/callback.test-support';
import { fakeLiveApi, fakeStreams, fakeTone, liveState } from './live/live.test-support';
import type { SnapshotStorage } from './outage/snapshot-store';
import { fakeHealth } from '../test/health-doubles';

// Die App mit Live-Meldung (ADR 0076) im Betreiber-Zugriff (ADR 0075): Auch wenn sie die Live-Meldung bekommt, öffnet
// sie keine Leitung, fragt den Stand nicht ab und klingelt nicht. Als Restaurant meldet sie wie bisher. Erfundene
// Testdaten, APIs hereingereicht.

const TENANT = '0d0d0d0d-0000-4000-8000-00000000a092';

const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: TENANT,
  role: 'owner',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
  // Auch wer Bestellungen bearbeiten darf, bekommt keine Live-Meldung.
  permissions: ['orders', 'receipt'],
};

const PERSON: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T09:00:00.000Z',
  tenant_id: TENANT,
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const VOICE_ORDER: OpenOrderListItem = {
  id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000512',
  order_number: '0512',
  order_type: 'pickup',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T09:55:00.000Z',
  due_at: null,
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: null,
};

const ordersApi: OrdersApi = {
  async listOrders(view) {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [VOICE_ORDER],
            incomplete: [],
            truncated: false,
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
          },
        }
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
  },
  advanceOrder: async () => ({ status: 'error' }),
  cancelOrder: async () => ({ status: 'error' }),
  acknowledgeOrder: async () => ({ status: 'error' }),
  completeDeliveryAddress: async () => ({ status: 'error' }),
  getOrderDetail: async () => ({ status: 'not_found' }),
};

const printingApi: PrintingApi = {
  getPrintingStatus: () => Promise.resolve({ status: 'timeout' }),
  getOrderPrintCopies: () => Promise.resolve({ status: 'ok', copies: [] }),
};

const storage: SnapshotStorage = {
  read: async () => undefined,
  write: async () => undefined,
  remove: async () => undefined,
};

function renderApp(session: OperatorSessionInfo | SessionInfo) {
  const live = fakeLiveApi(liveState({ ringing_count: 1 }));
  const streams = fakeStreams();
  const tone = fakeTone();
  const api: AuthApi = {
    getSession: async () => ({ status: 'ok', session }),
    listPeople: async () => ({ status: 'ok', people: [] }),
    login: async () => ({ status: 'invalid' }),
    logout: async () => ({ status: 'ok' }),
  };
  render(
    <App
      api={api}
      ordersApi={ordersApi}
      dayOrdersApi={{
        listDayOrders: async () => ({
          status: 'ok',
          list: { orders: [], incomplete: [], truncated: false, business_date: '2026-10-06' },
        }),
      }}
      newOrderApi={newOrderApi}
      printingApi={printingApi}
      callbackTicketsApi={fakeCallbacksApi([listOf([])]).api}
      staffAccessApi={{ endAccess: async () => ({ status: 'ended' }) }}
      snapshotStorage={storage}
      snapshotBinding={async () => 'b'.repeat(64)}
      staffAccessMark={session === OPERATOR}
      healthApi={fakeHealth('reachable').api}
      live={{
        api: live.api,
        openStream: streams.open,
        tone: tone.player,
        wakeLock: null,
        random: () => 0,
      }}
    />,
  );
  return { live, streams, tone };
}

async function findOverview(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: 'Offene Bestellungen' });
}

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('App: Live-Meldung im Betreiber-Zugriff', () => {
  it('öffnet keine Leitung, fragt den Stand nicht ab und klingelt nicht, auch nicht in 20 Minuten', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { live, streams, tone } = renderApp(OPERATOR);
    await findOverview();

    expect(streams.opened).toHaveLength(0);
    expect(live.calls()).toBe(0);
    expect(tone.rings()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(20 * 60_000);
      await Promise.resolve();
    });

    expect(streams.opened).toHaveLength(0);
    expect(live.calls()).toBe(0);
    expect(tone.rings()).toBe(0);
  });

  it('meldet als Restaurant wie bisher', async () => {
    const { live, streams } = renderApp(PERSON);
    await findOverview();

    expect(streams.live()).toHaveLength(1);
    expect(live.calls()).toBeGreaterThan(0);
  });
});
