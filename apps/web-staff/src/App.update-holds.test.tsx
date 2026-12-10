import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DayOrdersResponseSchema,
  OrderingMenuSchema,
  type DayOrderListItem,
  type OpenOrderListItem,
  type OrderDetail,
  type PersonForDevice,
  type SessionInfo,
} from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import type { HealthCheckResult } from './api/health';
import type { NewOrderApi } from './api/new-order';
import type { DayOrdersApi, OrderCommandResult, OrdersApi, OrderHistoryApi } from './api/orders';
import { App } from './App';
import { historySettled } from '../test/history-settle';
import { createTransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { createWorkHolds, type WorkHolds } from './pwa/work-holds';
import { chooseAnnahme } from './area/area.test-support';

// Was „etwas offen“ heißt, an der echten App: Solange etwas gehalten wird, lädt keine neue Fassung neu
// (Q63, ADR 0042: Eingaben liegen nur im Arbeitsspeicher). Ein bloßes Lese-Blatt, das über `?order=` aus der
// Adresse wiederkommt, hält nichts — sonst käme eine Fassung auf ein stehen gelassenes Blatt nie an.
// APIs hereingereicht, kein Netz. Erfundene Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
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

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0d1d0d1d-0d1d-4d1d-8d1d-000000002302', name: 'groß', price_cents: 1150 },
          ],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000412';
const NUMBER = '0412';

const ORDER: OpenOrderListItem = {
  id: ORDER_ID,
  order_number: NUMBER,
  order_type: 'delivery',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T16:05:00.000Z',
  due_at: null,
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
};

const DETAIL: OrderDetail = {
  id: ORDER_ID,
  order_number: NUMBER,
  order_type: 'delivery',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T16:05:00.000Z',
  due_at: null,
  subtotal_cents: 1990,
  total_cents: 2340,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '17',
      item_name: 'Pizza Beispiel',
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
    contact_phone: '+49 30 23125 001',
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

const DAY_ROW: DayOrderListItem = {
  ...ORDER,
  status: 'received',
  ended_at: null,
  reason_code: null,
};

function ordersApi(
  overrides: Partial<OrdersApi> = {},
  orders: readonly OpenOrderListItem[] = [ORDER],
  detail: OrderDetail = DETAIL,
): OrdersApi {
  return {
    async listOrders(view) {
      return view === 'open'
        ? {
            status: 'ok',
            view,
            list: {
              orders: [...orders],
              incomplete: [],
              server_time: '2026-10-06T10:05:00.000Z',
              preorder_highlight_minutes: 30,
              truncated: false,
            },
          }
        : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
    },
    advanceOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
    cancelOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: async (): Promise<OrderCommandResult> => ({ status: 'error' }),
    getOrderDetail: async () => ({ status: 'ok', order: detail }),
    ...overrides,
  };
}

const DAY_LIST = DayOrdersResponseSchema.parse({
  orders: [DAY_ROW],
  incomplete: [],
  truncated: false,
  business_date: '2026-10-06',
});

const dayApi: DayOrdersApi = {
  listDayOrders: async () => ({ status: 'ok', list: DAY_LIST }),
};

const historyApi: OrderHistoryApi = {
  getOrderHistory: async () => ({ status: 'not_found' }),
};

const newOrderApi: NewOrderApi = {
  getMenu: async () => ({ status: 'ok', menu: MENU }),
  getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: async () => ({ status: 'ok', suggestions: [] }),
  searchStreets: async () => ({ status: 'ok', suggestions: [] }),
  // Die Vorschau antwortet nie: diese Tests prüfen, was gehalten wird, nicht die Summe.
  previewOrder: () => new Promise(() => undefined),
  createOrder: async () => ({ status: 'unclear' }),
  getOrderDetail: async () => ({ status: 'not_found' }),
};

function authApi(overrides: Partial<AuthApi> = {}): AuthApi {
  return {
    getSession: async () => ({ status: 'ok', session: SESSION }),
    listPeople: async () => ({ status: 'ok', people: [ALEX] }),
    login: async () => ({ status: 'ok' }),
    logout: async () => ({ status: 'ok' }),
    ...overrides,
  };
}

const signedOut = (): Partial<AuthApi> => ({
  getSession: async () => ({ status: 'unauthenticated' }),
});

function renderApp(
  opts: {
    readonly api?: AuthApi;
    readonly orders?: OrdersApi;
    readonly health?: () => Promise<HealthCheckResult>;
    readonly transport?: ReturnType<typeof createTransportSignal>;
  } = {},
): WorkHolds {
  const holds = createWorkHolds();
  render(
    <App
      api={opts.api ?? authApi()}
      ordersApi={opts.orders ?? ordersApi()}
      dayOrdersApi={dayApi}
      orderHistoryApi={historyApi}
      newOrderApi={newOrderApi}
      sessionTicker={() => () => undefined}
      connectivityTicker={() => () => undefined}
      outageSayDelayMs={0}
      healthApi={{ check: opts.health ?? (async () => ({ status: 'unreachable' })) }}
      transport={opts.transport ?? createTransportSignal()}
      workHolds={holds}
    />,
  );
  return holds;
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` });
}

async function openDetailSheet(): Promise<HTMLElement> {
  await overviewReady();
  fireEvent.click(screen.getByRole('button', { name: `Bestellung ${NUMBER} öffnen` }));
  const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
  await within(sheet).findByRole('list', { name: 'Positionen' });
  return sheet;
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function fireWindow(type: 'offline' | 'online' | 'focus'): void {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Etwas offen: Übersicht', () => {
  it('hält nichts in der ruhigen Übersicht', async () => {
    const holds = renderApp();
    await overviewReady();
    expect(holds.isHeld()).toBe(false);
  });

  it('hält nichts bei einem bloßen Lese-Blatt, das aus der Adresse wiederkommt', async () => {
    const holds = renderApp();
    await openDetailSheet();
    expect(window.location.search).toBe(`?order=${ORDER_ID}`);
    expect(holds.isHeld()).toBe(false);
  });

  it('hält beim Stornieren mit Freitext, bis das Blatt zu ist', async () => {
    const holds = renderApp();
    const sheet = await openDetailSheet();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    const cancel = await screen.findByRole('dialog', { name: /stornieren/i });
    expect(holds.isHeld()).toBe(true);

    fireEvent.click(within(cancel).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /stornieren/i })).toBeNull());
    expect(holds.isHeld()).toBe(false);
    await historySettled();
  });

  it('hält beim Nachtragen der Adresse', async () => {
    const pending: OrderDetail = { ...DETAIL, delivery_address_pending: true };
    const holds = renderApp({
      orders: ordersApi({}, [{ ...ORDER, delivery_address_pending: true }], pending),
    });
    const sheet = await openDetailSheet();
    expect(holds.isHeld()).toBe(false);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Adresse nachtragen' }));
    await screen.findByRole('dialog', { name: 'Adresse nachtragen' });

    expect(holds.isHeld()).toBe(true);
  });

  it('hält bei einer Rückfrage vor dem Beenden', async () => {
    const holds = renderApp();
    await overviewReady();

    const row = screen.getAllByRole('button', { name: /^Geliefert/ })[0];
    if (row === undefined) throw new Error('kein Knopf „Geliefert“');
    fireEvent.click(row);
    const confirm = await screen.findByRole('alertdialog');
    expect(holds.isHeld()).toBe(true);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(holds.isHeld()).toBe(false);
  });

  it('hält einen laufenden Befehl schon im selben Tipp, bis die Antwort da ist', async () => {
    let answer: (result: OrderCommandResult) => void = () => undefined;
    const holds = renderApp({
      orders: ordersApi(
        {
          acknowledgeOrder: () =>
            new Promise<OrderCommandResult>((resolve) => {
              answer = resolve;
            }),
        },
        [{ ...ORDER, acknowledged: false }],
      ),
    });
    const buttons = await screen.findAllByRole('button', { name: /^Quittieren/ });
    const button = buttons[0];
    if (button === undefined) throw new Error('kein Knopf „Quittieren“');

    fireEvent.click(button);
    expect(holds.isHeld()).toBe(true);

    await act(async () => {
      answer({ status: 'ok', changed: true });
      await Promise.resolve();
    });
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });

  it('hält einen laufenden Befehl auch dann, wenn die Ansicht währenddessen wechselt', async () => {
    let answer: (result: OrderCommandResult) => void = () => undefined;
    const holds = renderApp({
      orders: ordersApi(
        {
          acknowledgeOrder: () =>
            new Promise<OrderCommandResult>((resolve) => {
              answer = resolve;
            }),
        },
        [{ ...ORDER, acknowledged: false }],
      ),
    });
    const buttons = await screen.findAllByRole('button', { name: /^Quittieren/ });
    const button = buttons[0];
    if (button === undefined) throw new Error('kein Knopf „Quittieren“');
    fireEvent.click(button);

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }));
    await screen.findByRole('searchbox', { name: /Suchen/ });
    expect(holds.isHeld()).toBe(true);

    await act(async () => {
      answer({ status: 'ok', changed: true });
      await Promise.resolve();
    });
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });
});

describe('Etwas offen: Neue Bestellung', () => {
  it('hält schon auf der leeren Seite: die gewählte Bestellart stünde nach dem Neuladen falsch da', async () => {
    const holds = renderApp();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('group', { name: 'Offene Eingaben' });
    expect(holds.isHeld()).toBe(true);

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
        name: 'Bestellungen',
      }),
    );
    await overviewReady();
    expect(holds.isHeld()).toBe(false);
  });

  it('hält eine Eingabe mit Inhalt auch aus der Übersicht heraus', async () => {
    const holds = renderApp();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    fireEvent.change(await screen.findByRole('textbox', { name: /^Rufnummer/ }), {
      target: { value: '+49 30 23125 601' },
    });

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
        name: 'Bestellungen',
      }),
    );
    await overviewReady();

    expect(holds.isHeld()).toBe(true);
  });
});

describe('Etwas offen: Heute', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/heute');
  });

  async function dayReady(): Promise<void> {
    await screen.findByRole('button', { name: new RegExp(`Bestellung ${NUMBER}`) });
  }

  it('hält nichts beim Lesen, auch nicht im Blatt aus der Adresse', async () => {
    const holds = renderApp();
    await dayReady();
    expect(holds.isHeld()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Bestellung ${NUMBER}`) }));
    await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    expect(window.location.search).toBe(`?order=${ORDER_ID}`);
    expect(holds.isHeld()).toBe(false);
  });

  it('hält, solange ein Suchbegriff im Feld steht', async () => {
    const holds = renderApp();
    await dayReady();
    const search = screen.getByRole('searchbox', { name: /Suchen/ });

    fireEvent.change(search, { target: { value: '0412' } });
    expect(holds.isHeld()).toBe(true);

    fireEvent.change(search, { target: { value: '' } });
    expect(holds.isHeld()).toBe(false);
  });
});

describe('Etwas offen: Anmelden und Einrichten', () => {
  async function peopleReady(): Promise<void> {
    await screen.findByRole('button', { name: /Aushilfe Alex/ });
  }

  it('hält nichts auf der Personenliste', async () => {
    const holds = renderApp({ api: authApi(signedOut()) });
    await chooseAnnahme();
    await peopleReady();
    expect(holds.isHeld()).toBe(false);
  });

  it('hält ab der Wahl der Person, mit und ohne Ziffern, bis sie zurückgenommen ist', async () => {
    const holds = renderApp({ api: authApi(signedOut()) });
    await chooseAnnahme();
    await peopleReady();

    fireEvent.click(screen.getByRole('button', { name: /Aushilfe Alex/ }));
    await screen.findByRole('heading', { name: /PIN für/ });
    expect(holds.isHeld()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(holds.isHeld()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Andere Person' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: /PIN für/ })).toBeNull());
    expect(holds.isHeld()).toBe(false);
  });

  it('hält, während die Anmeldung läuft und die Sitzung nachlädt', async () => {
    let finishSession: (result: GetSessionResult) => void = () => undefined;
    let sessionCalls = 0;
    const holds = renderApp({
      api: authApi({
        getSession: () => {
          sessionCalls += 1;
          if (sessionCalls === 1) return Promise.resolve({ status: 'unauthenticated' });
          return new Promise<GetSessionResult>((resolve) => {
            finishSession = resolve;
          });
        },
      }),
    });
    await chooseAnnahme();
    await peopleReady();
    fireEvent.click(screen.getByRole('button', { name: /Aushilfe Alex/ }));
    for (const digit of ['1', '2', '3', '4']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    await screen.findByText('Anmeldung läuft…');
    expect(holds.isHeld()).toBe(true);

    await act(async () => {
      finishSession({ status: 'ok', session: SESSION });
      await Promise.resolve();
    });
    await overviewReady();
    expect(holds.isHeld()).toBe(false);
  });

  it('hält einen eingetippten Geräte-Code, nicht das leere Feld', async () => {
    localStorage.clear();
    const holds = renderApp({ api: authApi(signedOut()) });
    const field = await screen.findByRole('textbox', { name: 'Geräte-Code' });
    expect(holds.isHeld()).toBe(false);

    fireEvent.change(field, { target: { value: 'geraet-eingetippt' } });
    expect(holds.isHeld()).toBe(true);

    fireEvent.change(field, { target: { value: '' } });
    expect(holds.isHeld()).toBe(false);
  });

  it('hält die Rückfrage zu einem neuen Geräte-Code: er steht nur noch im Arbeitsspeicher', async () => {
    window.history.replaceState(null, '', '/#token=geraet-anderer-code');
    const holds = renderApp({ api: authApi(signedOut()) });
    await screen.findByRole('heading', { name: /Neuen Geräte-Code übernehmen/ });
    expect(holds.isHeld()).toBe(true);
  });
});

describe('Etwas offen: Verbindung', () => {
  it('hält offline: ein Neuladen ersetzte die stehende Liste durch eine Fehlerseite', async () => {
    const holds = renderApp();
    await overviewReady();
    expect(holds.isHeld()).toBe(false);

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      fireWindow('offline');
      await screen.findByText('Offline');
      expect(holds.isHeld()).toBe(true);
    } finally {
      Reflect.deleteProperty(navigator, 'onLine');
    }
  });

  it('hält bei gestörtem Server und bis die Prüfung die Rückkehr bestätigt hat', async () => {
    let answer: HealthCheckResult = { status: 'server_error' };
    const transport = createTransportSignal();
    const holds = renderApp({ transport, health: async () => answer });
    await overviewReady();

    act(() => transport.report('server_error'));
    await screen.findByText('Störung');
    expect(holds.isHeld()).toBe(true);

    answer = { status: 'reachable' };
    fireWindow('focus');
    await screen.findByRole('button', { name: 'Übergaben nachgetragen' });
    expect(holds.isHeld()).toBe(true);
  });

  it('hält nach der Rückkehr, bis „Übergaben nachgetragen“ getippt ist: die Erinnerung läge sonst im Nichts', async () => {
    let answer: HealthCheckResult = { status: 'server_error' };
    const transport = createTransportSignal();
    const holds = renderApp({ transport, health: async () => answer });
    await overviewReady();
    act(() => transport.report('server_error'));
    await screen.findByText('Störung');
    answer = { status: 'reachable' };
    fireWindow('focus');

    fireEvent.click(await screen.findByRole('button', { name: 'Übergaben nachgetragen' }));

    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });
});
