import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListDayOrdersResult,
  OrdersApi,
  OrderCommandResult,
} from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Die Seite „Heute" in der App: wer `/heute` öffnet (auch nach Neuladen), landet nach der Sitzung dort,
// mit dem Fokus auf ihrer Hauptüberschrift. Personenwechsel und Abmelden gehen von `/heute` aus wie von
// `/`: der Personenwechsel lässt die Sitzung leben und führt über die Leiste zurück in eine der beiden
// Ansichten; ein Sitzungsende (Abmelden, abgelaufen) führt zur Anmeldung, und die nächste Person
// beginnt in der Übersicht. Beide APIs werden hereingereicht (kein Netz). Erfundene Testdaten.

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

const emptyOrdersApi: OrdersApi = {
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
    return { status: 'not_found' };
  },
};

const EMPTY_DAY: ListDayOrdersResult = {
  status: 'ok',
  list: { orders: [], incomplete: [], truncated: false, business_date: '2026-10-06' },
};

function dayApi(...answers: ListDayOrdersResult[]): DayOrdersApi {
  return {
    async listDayOrders() {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return answer ?? EMPTY_DAY;
    },
  };
}

function renderApp(day: DayOrdersApi = dayApi(EMPTY_DAY)) {
  render(<App api={signedInApi} ordersApi={emptyOrdersApi} dayOrdersApi={day} />);
}

const TODAY_HEADING = { level: 1, name: 'Bestellungen heute' } as const;

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Ansichten' });
}

async function signInAgain(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /Aushilfe Alex/i }));
  for (const digit of ['1', '3', '5', '7']) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('App: Start auf /heute', () => {
  it('zeigt nach gültiger Sitzung die Seite „Heute" und setzt den Fokus auf ihre Überschrift', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp();

    const heading = await screen.findByRole('heading', TODAY_HEADING);
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(within(nav()).getByRole('link', { name: 'Heute' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('führt bei 401 der Tagesliste zur Anmeldeseite mit Hinweis „Bitte neu anmelden"', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp(dayApi({ status: 'session_expired' }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
  });
});

describe('App: Personenwechsel von /heute aus', () => {
  it('führt über „Bestellungen" ohne Abmelden in die Übersicht unter /', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp();
    await screen.findByRole('heading', TODAY_HEADING);

    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    fireEvent.click(within(nav()).getByRole('link', { name: 'Bestellungen' }));

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
  });

  it('führt über „Heute" ohne Abmelden und ohne Neuladen zurück zur Seite „Heute"', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp();
    await screen.findByRole('heading', TODAY_HEADING);

    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    const notPrevented = fireEvent.click(within(nav()).getByRole('link', { name: 'Heute' }));

    expect(notPrevented).toBe(false);
    expect(await screen.findByRole('heading', TODAY_HEADING)).toBeDefined();
    expect(window.location.pathname).toBe('/heute');
  });

  it('führt von der Übersicht über den Personenwechsel nach „Heute"', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'Offene Bestellungen' });

    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    fireEvent.click(within(nav()).getByRole('link', { name: 'Heute' }));

    expect(await screen.findByRole('heading', TODAY_HEADING)).toBeDefined();
    expect(window.location.pathname).toBe('/heute');
  });
});

describe('App: Sitzungsende auf /heute', () => {
  it('meldet über den Personenwechsel ab und beginnt nach neuer Anmeldung in der Übersicht unter /', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp();
    await screen.findByRole('heading', TODAY_HEADING);

    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());
    expect(screen.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();

    await signInAgain();

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
  });

  it('beginnt nach abgelaufener Sitzung und neuer Anmeldung in der Übersicht unter /', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp(dayApi({ status: 'session_expired' }, EMPTY_DAY));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });

    await signInAgain();

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
  });

  it('beginnt in der Übersicht, auch wenn die Zurück-Taste auf der Anmeldeseite /heute zurückholt', async () => {
    window.history.replaceState(null, '', '/heute');
    renderApp();
    await screen.findByRole('heading', TODAY_HEADING);
    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());
    expect(window.location.pathname).toBe('/');

    // Was der Browser bei „Zurück" tut: die Adresse ist wieder /heute, die App bleibt auf der Anmeldung.
    window.history.replaceState(null, '', '/heute');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await signInAgain();

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
  });

  it('beginnt in der Übersicht ohne Blatt, wenn die Zurück-Taste ein Blatt in die Adresse holt', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'Offene Bestellungen' });
    fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Aushilfe Alex (erfunden) abmelden' }),
    );
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Ansichten' })).toBeNull());

    window.history.replaceState(null, '', '/?order=0f3f0f3f-0f3f-4f3f-8f3f-000000000001');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await signInAgain();

    expect(await screen.findByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(window.location.search).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
