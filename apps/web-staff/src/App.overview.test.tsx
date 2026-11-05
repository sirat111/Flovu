import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OrderListView, SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrdersApi,
  OrderCommandResult,
} from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Die App reicht nach der Anmeldung die Lese-API an die Übersicht weiter. Antwortet die Liste mit
// 401 (Sitzung abgelaufen), führt die App wie beim erneuten Sitzungs-Check zurück zur Anmeldeseite
// mit Hinweis. Beide APIs werden hereingereicht (kein Netz). Erfundene Testdaten.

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

function ordersApi(answer: ListOrdersResult): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
} {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      views.push(view);
      return answer;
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

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
});

describe('App mit Übersicht', () => {
  it('zeigt nach gültiger Sitzung die Übersicht mit den offenen Bestellungen', async () => {
    const { api, views } = ordersApi({
      status: 'ok',
      view: 'open',
      list: {
        orders: [],
        incomplete: [],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: false,
      },
    });
    render(<App api={signedInApi} ordersApi={api} />);

    expect(await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ })).toBeDefined();
    // Die erledigte Liste läuft daneben nur für die Zahl im Fuß.
    expect(views.filter((view) => view === 'open')).toEqual(['open']);
  });

  it('führt bei 401 der Liste zur Anmeldeseite mit Hinweis „Bitte neu anmelden"', async () => {
    const { api } = ordersApi({ status: 'session_expired' });
    render(<App api={signedInApi} ordersApi={api} />);

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Abmelden/i })).toBeNull();
  });
});

// Beim Sitzungsende verlässt die geöffnete Bestellung die Adresse: die nächste Person soll nach dem
// Anmelden nicht das Blatt der vorigen sehen.
describe('App: Bestell-ID in der Adresse beim Sitzungsende', () => {
  const OPEN_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a42';
  const EMPTY_OPEN: ListOrdersResult = {
    status: 'ok',
    view: 'open',
    list: {
      orders: [],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('nimmt ?order= beim Abmelden aus der Adresse', async () => {
    window.history.replaceState(null, '', `/?order=${OPEN_ID}`);
    const { api } = ordersApi(EMPTY_OPEN);
    render(<App api={signedInApi} ordersApi={api} />);
    expect(await screen.findByRole('dialog')).toBeDefined();

    // Das Blatt ist offen, die Leiste deshalb inert: erst schließen, dann über die Person abmelden.
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    window.history.replaceState(null, '', `/?order=${OPEN_ID}`);
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );

    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());
    expect(screen.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    // Die Adresse setzt ein Effekt nach dem Zeichnen zurück; unter Last steht die Anmeldeseite schon da.
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('behält ?order= beim Personenwechsel und beim Zurück zur Übersicht (die Sitzung lebt weiter)', async () => {
    const { api } = ordersApi(EMPTY_OPEN);
    render(<App api={signedInApi} ordersApi={api} />);
    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    window.history.replaceState(null, '', `/?order=${OPEN_ID}`);

    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(window.location.search).toBe(`?order=${OPEN_ID}`);

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
        name: 'Bestellungen',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.search).toBe(`?order=${OPEN_ID}`);
    // Die Übersicht öffnet das Blatt der Adresse wieder.
    expect(await screen.findByRole('dialog')).toBeDefined();
  });

  it('nimmt ?order= aus der Adresse, wenn beim Personenwechsel jemand das Tablet übernimmt', async () => {
    const { api } = ordersApi(EMPTY_OPEN);
    render(<App api={signedInApi} ordersApi={api} />);
    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    window.history.replaceState(null, '', `/?order=${OPEN_ID}`);

    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.click(
      await within(await screen.findByRole('main')).findByRole('button', { name: /Aushilfe Alex/ }),
    );
    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('nimmt ?order= bei abgelaufener Sitzung aus der Adresse und öffnet nach erneutem Anmelden kein altes Blatt', async () => {
    window.history.replaceState(null, '', `/?order=${OPEN_ID}`);
    let calls = 0;
    const api: OrdersApi = {
      async listOrders(view: OrderListView): Promise<ListOrdersResult> {
        if (view === 'done') return { status: 'session_expired' };
        calls += 1;
        return calls === 1 ? { status: 'session_expired' } : EMPTY_OPEN;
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
    render(<App api={signedInApi} ordersApi={api} />);

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(window.location.search).toBe('');

    fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    expect(await screen.findByRole('navigation', { name: 'Ansichten' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });
});
