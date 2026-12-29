import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STAFF_ACCESS_MARK_COOKIE_NAME,
  STAFF_ACCESS_NAME_HEADER,
  STAFF_ACCESS_REFUSED_STATUS,
  staffAccessNameOf,
  type SessionInfo,
} from '@fluvo/schemas';
import { findRow, OPERATOR, renderApp, settle } from './App.operator-access.test-support';
import type { AppProps } from './App';
import { createAuthApi } from './api/auth';
import { createNewOrderApi } from './api/new-order';
import { createOrdersApi } from './api/orders';
import { createStaffAccessApi } from './api/staff-access';
import { newOrderApi } from './area/area.test-support';
import { isNewOrderSheetEntry } from './new-order/use-sheet-history';
import { historySettled } from '../test/history-settle';

// Ein Fenster der Restaurant-App, dessen Zugriff nicht mehr der des Browsers ist (ADR 0075, Nachtrag 2026-12-25): Der
// Betreiber ging in einem zweiten Fenster in ein anderes Restaurant, oder es meldete sich eine Person an. Der Server
// lehnt ab, bevor etwas geschieht, und dieses Fenster sagt es, statt still das andere Restaurant zu zeigen. Die
// API-Bausteine sind echt, nur `fetch` ist ersetzt. Erfundene Testdaten.

const TITLE = 'Dieses Fenster gilt nicht mehr';
const { otherAccess, notNamed } = STAFF_ACCESS_REFUSED_STATUS;

interface Request {
  readonly path: string;
  readonly named: string | null;
}

// Antwortet je Pfad mit einem festen Status, sobald `ready` erfüllt ist; was hinausging, steht samt genanntem Zugriff in
// `requests`.
function server(
  status: Readonly<Record<string, number>>,
  ready: Promise<void> = Promise.resolve(),
) {
  const requests: Request[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const path = String(input);
    requests.push({ path, named: new Headers(init?.headers).get(STAFF_ACCESS_NAME_HEADER) });
    await ready;
    return new Response('{}', { status: status[path] ?? 500 });
  });
  return { requests, fetchImpl };
}

function returnToTab(): void {
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
}

const heading = () => screen.findByRole('heading', { level: 1, name: TITLE });
const endButton = () => screen.getByRole('button', { name: 'Zugriff beenden' });

// Bis zum Absenden einer Bestellung zum Mitnehmen.
async function placeOrder(): Promise<void> {
  const group = screen.getByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(within(group).getByRole('button', { name: /Mitnehmen/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
  fireEvent.click(await screen.findByRole('tab', { name: /Kunde/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Trotzdem anlegen' }));
}

function orderPort(fetchImpl: typeof fetch): Pick<AppProps, 'newOrderApi'> {
  return {
    newOrderApi: { ...newOrderApi, createOrder: createNewOrderApi(fetchImpl).createOrder },
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('Betreiber-Zugriff: ein Fenster mit einem anderen Zugriff', () => {
  it('nennt beim Anlegen einer Bestellung den angezeigten Zugriff', async () => {
    const { requests, fetchImpl } = server({ '/api/orders': otherAccess });
    renderApp({ extra: orderPort(fetchImpl) });
    await findRow();
    await placeOrder();
    await heading();

    expect(requests).toEqual([{ path: '/api/orders', named: staffAccessNameOf(OPERATOR) }]);
    await historySettled();
  });

  it('sagt nach einer abgelehnten Bestellung, dass es nicht mehr gilt, und verwirft die Eingabe', async () => {
    let answer = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { fetchImpl } = server({ '/api/orders': otherAccess }, ready);
    renderApp({ extra: orderPort(fetchImpl) });
    await findRow();
    await placeOrder();
    // Wie im Betrieb: Die Rückfrage ist zu und aus dem Verlauf, bevor der Server antwortet. Der Schritt zurück kommt
    // erst mit einem späteren Ereignis an; so lange steht der Eintrag der Rückfrage oben.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Trotzdem anlegen' })).toBeNull();
      expect(isNewOrderSheetEntry(window.history.state)).toBe(false);
    });
    answer();

    await heading();
    expect(window.location.pathname).toBe('/zugriff/anderes-fenster');
    expect(document.title).toBe(`${TITLE} · flovu`);
    screen.getByText(/läuft inzwischen ein anderer Zugriff oder eine andere Anmeldung/);
    // Der Server hat sie sicher nicht angelegt: Kein „nachsehen, ob sie angelegt ist“.
    expect(screen.queryByText(/ohne Bestätigung/)).toBeNull();
    // Nichts vom vorigen Betrieb bleibt stehen, und ohne offene Eingabe fragt der Browser beim Weitergehen nicht nach.
    expect(document.body.textContent).not.toContain(OPERATOR.restaurant.name);
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('führt mit einem Link zu dem, was im Browser läuft', async () => {
    const { fetchImpl } = server({ '/api/orders': otherAccess });
    renderApp({ extra: orderPort(fetchImpl) });
    await findRow();
    await placeOrder();
    await heading();

    expect(screen.getByRole('link', { name: 'Neu laden und weiter' }).getAttribute('href')).toBe(
      '/',
    );
    await historySettled();
  });

  it('sagt es schon bei der Rückkehr in den Tab, statt still das andere Restaurant zu zeigen', async () => {
    const { requests, fetchImpl } = server({ '/api/session': otherAccess });
    const auth = createAuthApi(fetchImpl);
    let first = true;
    renderApp({
      extra: {
        api: {
          ...auth,
          getSession: async () => {
            if (!first) return auth.getSession();
            first = false;
            return { status: 'ok', session: OPERATOR };
          },
        },
      },
    });
    await findRow();
    returnToTab();

    await heading();
    expect(requests).toEqual([{ path: '/api/session', named: staffAccessNameOf(OPERATOR) }]);
  });

  it('beendet den Zugriff des anderen Fensters nicht und räumt dessen Merker nicht weg', async () => {
    const written: string[] = [];
    const { requests, fetchImpl } = server({ '/api/staff-access/end': otherAccess });
    renderApp({
      extra: {
        staffAccessApi: createStaffAccessApi(fetchImpl),
        writeCookie: (cookie) => written.push(cookie),
      },
    });
    await findRow();
    fireEvent.click(endButton());

    await heading();
    await settle();
    expect(requests.map((r) => r.path)).toEqual(['/api/staff-access/end']);
    expect(written.filter((c) => c.startsWith(STAFF_ACCESS_MARK_COOKIE_NAME))).toEqual([]);
  });

  // Der eigene Zugriff ist abgelaufen, im Browser läuft schon ein neuerer: Das Aufräumen nach der 401 gilt nur dem eigenen.
  it('lässt beim Aufräumen nach dem Ablauf den Merker eines anderen Zugriffs stehen', async () => {
    const written: string[] = [];
    const { requests, fetchImpl } = server({ '/api/staff-access/end': otherAccess });
    const h = renderApp({
      extra: {
        staffAccessApi: createStaffAccessApi(fetchImpl),
        writeCookie: (cookie) => written.push(cookie),
      },
    });
    await findRow();
    h.session = { status: 'unauthenticated' };
    returnToTab();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(requests).toHaveLength(1));
    await settle();
    expect(requests[0]?.named).toBe(staffAccessNameOf(OPERATOR));
    expect(written.filter((c) => c.startsWith(STAFF_ACCESS_MARK_COOKIE_NAME))).toEqual([]);
    screen.getByRole('heading', { level: 1, name: 'Zugriff beendet' });
  });

  // Etwa der nächste Schritt eines Speicherns in mehreren Anfragen: Ohne Angabe gölte er dem, was jetzt läuft.
  it('nennt auch danach noch den eigenen Zugriff, und nach dem Schließen keinen mehr', async () => {
    const { requests, fetchImpl } = server({ '/api/orders': otherAccess });
    renderApp({ extra: orderPort(fetchImpl) });
    await findRow();
    await placeOrder();
    await heading();

    await createAuthApi(fetchImpl).getSession();
    expect(requests.at(-1)).toEqual({ path: '/api/session', named: staffAccessNameOf(OPERATOR) });
    cleanup();
    await createAuthApi(fetchImpl).getSession();
    expect(requests.at(-1)).toEqual({ path: '/api/session', named: null });
    await historySettled();
  });

  it('zeigt die Seite nach dem Neuladen wieder, ohne eine Sitzung abzufragen', async () => {
    let asked = 0;
    const h = renderApp({
      path: '/zugriff/anderes-fenster',
      extra: {
        api: {
          getSession: async () => {
            asked += 1;
            return h.session;
          },
          listPeople: async () => ({ status: 'ok', people: [] }),
          login: async () => ({ status: 'invalid' }),
          logout: async () => ({ status: 'ok' }),
        },
      },
    });
    await heading();
    screen.getByRole('link', { name: 'Neu laden und weiter' });
    expect(asked).toBe(0);
  });
});

// Umgekehrt: Das Fenster einer Person, in deren Browser der Betreiber inzwischen in einen Betrieb gegangen ist. Es nennt
// keinen Zugriff, deshalb nimmt der Server nichts an und gibt nichts heraus.
describe('Fenster einer Person nach dem Beginn eines Betreiber-Zugriffs', () => {
  const PERSON: SessionInfo = {
    tenant_id: OPERATOR.tenant_id,
    user: {
      user_id: '0d0d0d0d-0000-4000-8000-00000000c001',
      display_name: 'Jana (erfunden)',
      role: 'annahme',
    },
    restaurant: OPERATOR.restaurant,
    timezone: OPERATOR.timezone,
    business_day: OPERATOR.business_day,
    server_time: OPERATOR.server_time,
    signed_in_at: '2026-10-06T08:00:00.000Z',
  };

  function renderPersonWindow(fetchImpl: typeof fetch): void {
    renderApp({
      extra: {
        ...orderPort(fetchImpl),
        staffAccessMark: false,
        api: {
          getSession: async () => ({ status: 'ok', session: PERSON }),
          listPeople: async () => ({ status: 'ok', people: [] }),
          login: async () => ({ status: 'invalid' }),
          logout: async () => ({ status: 'ok' }),
        },
      },
    });
  }

  // Erst bleibt offen, ob die Bestellung ankam, dann geht der Betreiber hinein, und eine Abfrage im Hintergrund bekommt
  // die Ablehnung.
  it('nennt eine Bestellung, deren Ausgang noch offen war', async () => {
    const list = '/api/orders?view=open';
    const { fetchImpl } = server({ '/api/orders': 500, [list]: notNamed });
    renderPersonWindow(fetchImpl);
    await findRow();
    await placeOrder();
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    await settle();
    await act(async () => {
      await createOrdersApi(fetchImpl).listOrders('open');
    });

    await heading();
    screen.getByText(/Eine frühere Bestellung aus diesem Fenster blieb ohne Bestätigung/);
    await historySettled();
  });

  it('sagt nach einer abgelehnten Bestellung, dass es nicht mehr gilt, und fragt vor dem Weitergehen nach', async () => {
    const { requests, fetchImpl } = server({ '/api/orders': notNamed });
    renderPersonWindow(fetchImpl);
    await findRow();
    await placeOrder();

    await heading();
    expect(requests).toEqual([{ path: '/api/orders', named: null }]);
    expect(screen.queryByText(/ohne Bestätigung/)).toBeNull();
    // Die Eingabe der Person ist noch da: Der Browser fragt, bevor sie verloren geht.
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    await historySettled();
  });
});
