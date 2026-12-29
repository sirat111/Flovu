import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, PersonForDevice, SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { HealthCheckResult } from './api/health';
import type { NewOrderApi } from './api/new-order';
import type { OrdersApi } from './api/orders';
import { fakeHealth } from '../test/health-doubles';
import { App } from './App';
import { createTransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { fakeLiveApi, fakeStreams, fakeTone, liveState } from './live/live.test-support';
import { LIVE_UNKNOWN_AFTER_MS } from './live/use-shell-live';

// Ein ruhendes Tablet merkt den Ausfall selbst (ADR 0013, ADR 0045, ADR 0076): Scheitert die Abfrage des Stands etwa
// 20 Sekunden lang, stößt sie die Prüfung der Verbindung an. Erst die entscheidet, ob auf Papier gearbeitet wird. Niemand
// tippt in diesen Tests. Die Uhr ist gefälscht, Server, Prüfung und Leitung sind Ersatz. Erfundene Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-1111111111e1',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};

const SESSION: SessionInfo = {
  user: ALEX,
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const OFFLINE_TITLE = 'Keine Verbindung.';
const DEGRADED_TITLE = 'Server gestört.';
const PAPER_STEP = 'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.';
const LIVE_STALE = 'Neue Bestellungen erscheinen gerade nicht von selbst.';
const MAY_MISS_ORDER = 'Liste nicht aktuell. Hier kann eine neue Bestellung fehlen.';

function pickup(orderNumber: string): OpenOrderListItem {
  return {
    id: `0e0e0e0e-0e0e-4e0e-8e0e-00000000${orderNumber}`,
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T09:50:00.000Z',
    due_at: null,
    contact_name: 'Abholung Probe (erfunden)',
    total_cents: 1150,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
  };
}

const authApi: AuthApi = {
  getSession: async () => ({ status: 'ok', session: SESSION }),
  listPeople: async () => ({ status: 'ok', people: [ALEX] }),
  login: async () => ({ status: 'ok' }),
  logout: async () => ({ status: 'ok' }),
};

const newOrderApi: NewOrderApi = {
  getMenu: async () => ({ status: 'ok', menu: { categories: [], incomplete: [] } }),
  getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: async () => ({ status: 'ok', suggestions: [] }),
  searchStreets: async () => ({ status: 'ok', suggestions: [] }),
  previewOrder: async () => ({ status: 'network' }),
  createOrder: async () => ({ status: 'unclear' }),
  getOrderDetail: async () => ({ status: 'not_found' }),
};

function fakeOrders() {
  let open = ['4101'];
  let loads = 0;
  const api: OrdersApi = {
    async listOrders(view) {
      if (view === 'done') {
        return { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
      }
      loads += 1;
      return {
        status: 'ok',
        view,
        list: {
          orders: open.map(pickup),
          incomplete: [],
          server_time: '2026-10-06T10:05:00.000Z',
          preorder_highlight_minutes: 30,
          truncated: false,
        },
      };
    },
    advanceOrder: async () => ({ status: 'error' }),
    cancelOrder: async () => ({ status: 'error' }),
    acknowledgeOrder: async () => ({ status: 'error' }),
    completeDeliveryAddress: async () => ({ status: 'error' }),
    getOrderDetail: async () => ({ status: 'not_found' }),
  };
  return {
    api,
    loads: () => loads,
    setOpen(numbers: readonly string[]) {
      open = [...numbers];
    },
  };
}

async function pass(ms = 20): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderApp(healthStatus: HealthCheckResult['status']) {
  const live = fakeLiveApi();
  const orders = fakeOrders();
  const health = fakeHealth(healthStatus);
  const check = vi.spyOn(health.api, 'check');
  let onTick: () => void = () => undefined;
  render(
    <App
      api={authApi}
      ordersApi={orders.api}
      newOrderApi={newOrderApi}
      sessionTicker={() => () => undefined}
      transport={createTransportSignal()}
      healthApi={health.api}
      connectivityTicker={(handler) => {
        onTick = handler;
        return () => undefined;
      }}
      outageSayDelayMs={0}
      live={{
        api: live.api,
        openStream: fakeStreams().open,
        tone: fakeTone().player,
        wakeLock: null,
        random: () => 0,
      }}
    />,
  );
  await pass();
  await pass();
  expect(screen.getByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
  return {
    live,
    orders,
    health,
    checks: () => check.mock.calls.length,
    async tick() {
      act(() => onTick());
      await pass();
    },
  };
}

const text = () => document.body.textContent ?? '';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('App: ruhendes Tablet bei Ausfall', () => {
  it('zeigt den Papier-Hinweis von selbst, wenn die Abfrage etwa 20 Sekunden lang scheitert', async () => {
    const app = await renderApp('unreachable');
    app.live.set({ status: 'network' });
    await pass(LIVE_UNKNOWN_AFTER_MS - 5_000);
    expect(app.checks()).toBe(0);
    expect(text()).not.toContain(OFFLINE_TITLE);
    await pass(15_000);
    expect(app.checks()).toBe(1);
    expect(text()).toContain(OFFLINE_TITLE);
    expect(text()).toContain(PAPER_STEP);
    // Unter dem Papier-Hinweis steht nichts, was dem Ausfall widerspricht.
    expect(text()).toContain(MAY_MISS_ORDER);
    expect(text()).not.toContain('Alles im Fluss.');
    expect(text()).not.toContain('Alles quittiert.');
  });

  it('zeigt „Server gestört“, wenn der Server antwortet, aber gestört ist', async () => {
    const app = await renderApp('server_error');
    app.live.set({ status: 'error' });
    await pass(LIVE_UNKNOWN_AFTER_MS + 10_000);
    expect(text()).toContain(DEGRADED_TITLE);
    expect(text()).toContain(PAPER_STEP);
  });

  it('löst bei einem kurzen Aussetzer keine Prüfung und keinen Papier-Hinweis aus', async () => {
    const app = await renderApp('unreachable');
    app.live.set({ status: 'network' });
    await pass(10_000);
    app.live.set(liveState());
    await pass(60_000);
    expect(app.checks()).toBe(0);
    expect(text()).not.toContain(OFFLINE_TITLE);
    expect(text()).not.toContain(LIVE_STALE);
  });

  it('bleibt ohne Papier-Hinweis, wenn nur die Abfrage scheitert und die Prüfung gelingt', async () => {
    const app = await renderApp('reachable');
    app.live.set({ status: 'error' });
    await pass(120_000);
    // Eine Prüfung je Störung, nicht eine je Takt.
    expect(app.checks()).toBe(1);
    expect(text()).not.toContain(OFFLINE_TITLE);
    expect(text()).not.toContain(DEGRADED_TITLE);
    expect(text()).toContain(LIVE_STALE);
    // „Erscheinen nicht von selbst“ und „erscheinen hier“ stünden sonst zugleich da.
    expect(text()).toContain(MAY_MISS_ORDER);
    expect(text()).not.toContain('Alles im Fluss.');
    expect(text()).not.toContain('Alles quittiert.');

    app.live.set(liveState());
    await pass(60_000);
    expect(text()).not.toContain(LIVE_STALE);
    expect(text()).not.toContain(MAY_MISS_ORDER);
    expect(text()).toContain('Alles im Fluss.');
  });

  it('nimmt den Papier-Hinweis zurück und zeigt die neue Bestellung, sobald der Server wieder da ist', async () => {
    const app = await renderApp('unreachable');
    app.live.set({ status: 'network' });
    await pass(LIVE_UNKNOWN_AFTER_MS + 10_000);
    expect(text()).toContain(OFFLINE_TITLE);

    app.health.set('reachable');
    app.orders.setOpen(['4101', '4102']);
    app.live.set(liveState({ orders_revision: 'orders-2' }));
    await app.tick();
    await pass(1_000);
    expect(text()).not.toContain(OFFLINE_TITLE);
    expect(text()).not.toContain(PAPER_STEP);
    expect(text()).toContain('4102');
  });
});
