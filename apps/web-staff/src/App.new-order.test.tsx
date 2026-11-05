import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrderingMenuSchema, type PersonForDevice, type SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { NewOrderApi, PreviewOrderResult } from './api/new-order';
import type { OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { chooseAnnahme } from './area/area.test-support';

// Offene Eingaben bleiben auf dem Tablet, auch über „Person wechseln“ und über eine abgelaufene Sitzung
// hinweg: nach der neuen Anmeldung (auch durch eine andere Person) stehen die Positionen unverändert da.
// Sie leben nur im Arbeitsspeicher der App — nichts davon in localStorage oder sessionStorage.
// Erfundene Testdaten, keine PIN in der Adresse.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};
const OWNER: PersonForDevice = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Inhaber Test (erfunden)',
  role: 'owner',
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
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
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
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

function newOrderApi(preview: () => PreviewOrderResult | Promise<PreviewOrderResult>): NewOrderApi {
  return {
    async getMenu() {
      return { status: 'ok', menu: MENU };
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
      return preview();
    },
    // Diese Tests legen nichts an.
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
}

// Angemeldet bis zur ersten Anmeldung im Test; danach gilt die Sitzung der zuletzt angemeldeten Person.
function authApi(): AuthApi {
  let session: SessionInfo = SESSION;
  return {
    async getSession() {
      return { status: 'ok', session };
    },
    async listPeople() {
      return { status: 'ok', people: [ALEX, OWNER] };
    },
    async login(_code, userId) {
      session = userId === OWNER.user_id ? { ...SESSION, user: OWNER } : SESSION;
      return { status: 'ok' };
    },
    async logout() {
      return { status: 'ok' };
    },
  };
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

// „Offene Eingabe“ im Kopf der Übersicht führt zur offenen Eingabe zurück; ein Kopfknopf öffnete eine neue.
function resumeButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Offene Eingabe' });
}

function positionTexts(): string[] {
  const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });
  const list = within(ticket).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

async function openPickupWithFunghi(): Promise<void> {
  fireEvent.click(headButton('Abholung'));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  expect(positionTexts()).toHaveLength(1);
}

async function signInAs(person: RegExp, pin: readonly string[]): Promise<void> {
  fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: person }));
  for (const digit of pin) fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  await screen.findByRole('group', { name: 'Neue Bestellung' });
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

describe('App: offene Eingabe über den Wechsel der Person', () => {
  it('behält die Positionen, wenn eine andere Person das Tablet übernimmt', async () => {
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => new Promise(() => undefined))}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await openPickupWithFunghi();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await signInAs(/Inhaber Test/, ['2', '4', '6', '8']);

    fireEvent.click(resumeButton());
    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toMatch(/23 Pizza Funghi \(erfunden\), groß/);
  });

  it('behält die Positionen, wenn die Sitzung abläuft und neu angemeldet wird', async () => {
    let expired = false;
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => {
          // Die erste Vorschau trifft auf die abgelaufene Sitzung.
          if (expired) return new Promise<PreviewOrderResult>(() => undefined);
          expired = true;
          return { status: 'session_expired' };
        })}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await openPickupWithFunghi();

    expect(await screen.findByText(/Bitte neu anmelden/i, {}, { timeout: 3_000 })).toBeDefined();
    await signInAs(/Aushilfe Alex/, ['1', '2', '3', '4']);

    fireEvent.click(resumeButton());
    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toMatch(/23 Pizza Funghi \(erfunden\), groß/);
  });

  it('legt die Eingabe in keinen dauerhaften Speicher des Browsers', async () => {
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => new Promise(() => undefined))}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await openPickupWithFunghi();

    await waitFor(() => expect(positionTexts()).toHaveLength(1));
    expect(Object.keys(localStorage)).toEqual([DEVICE_TOKEN_STORAGE_KEY]);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('App: Gerät neu eingerichtet', () => {
  it('verwirft offene Eingaben, wenn das Tablet neu eingerichtet werden muss', async () => {
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => new Promise(() => undefined))}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await openPickupWithFunghi();

    // Der Geräte-Code ist weg (etwa vom Inhaber zurückgesetzt): der Personenwechsel führt ins Einrichten.
    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'geraet-erfunden-neu' },
    });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));
    await chooseAnnahme();
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await signInAs(/Aushilfe Alex/, ['1', '2', '3', '4']);

    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(positionTexts()).toEqual([]);
  });
});
