import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type PersonForDevice, type SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { NewOrderApi } from './api/new-order';
import type { OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { chooseAnnahme } from './area/area.test-support';

// Mehrere offene Eingaben gehören dem Tablet, nicht der Sitzung: Nach „Person wechseln“ stehen alle
// offenen Eingaben mit Zettel und Kundenangaben wieder im Kopf von „Neue Bestellung“; muss das Tablet
// neu eingerichtet werden, sind alle verworfen. Der Absturz-Bildschirm warnt, sobald irgendeine Eingabe
// offen ist — auch wenn sie gerade nicht angezeigt war. Nur im Arbeitsspeicher. Erfundene Testdaten.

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

const PHONE_A = '+49 30 23125 601';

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

// Die Vorschau antwortet nie: diese Tests prüfen die Eingaben, nicht die Summe.
const newOrderApi: NewOrderApi = {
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
    return new Promise(() => undefined);
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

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

function draftsGroup(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('group', { name: 'Offene Eingaben' });
}

function draftLabels(): string[] {
  return within(draftsGroup())
    .getAllByRole('button')
    .map((button) => (button.textContent ?? '').trim());
}

function newDraftButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Neue Bestellung' });
}

function positionTexts(): string[] {
  const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });
  const list = within(ticket).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  throw new Error('kein Eingabefeld');
}

async function addFunghi(): Promise<void> {
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
}

// Zwei offene Eingaben: A Abholung mit Artikel 23 und Rufnummer, B Lieferung mit Artikel 23 (aktiv).
async function twoOpenDrafts(): Promise<void> {
  await screen.findByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(headButton('Abholung'));
  await addFunghi();
  fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
    target: { value: PHONE_A },
  });
  fireEvent.click(newDraftButton());
  await waitFor(() => expect(draftLabels()).toHaveLength(2));
  await addFunghi();
  await waitFor(() =>
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …601', 'Lieferung · 1 Artikel']),
  );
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

describe('App: mehrere offene Eingaben über den Wechsel der Person', () => {
  it('behält beide Eingaben mit Zettel und Rufnummer, wenn eine andere Person übernimmt', async () => {
    render(<App api={authApi()} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await twoOpenDrafts();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await signInAs(/Inhaber Test/, ['2', '4', '6', '8']);
    // „2 offene Eingaben“ im Kopf der Übersicht führt zurück, ohne eine weitere zu öffnen.
    fireEvent.click(
      within(screen.getByRole('banner')).getByRole('button', { name: '2 offene Eingaben' }),
    );
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …601', 'Lieferung · 1 Artikel']);
    fireEvent.click(within(draftsGroup()).getByRole('button', { name: /^Abholung/ }));
    await waitFor(() =>
      expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(PHONE_A),
    );
    expect(positionTexts()).toHaveLength(1);
  });

  it('legt keine der Eingaben in einen dauerhaften Speicher des Browsers', async () => {
    render(<App api={authApi()} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await twoOpenDrafts();

    expect(Object.keys(localStorage)).toEqual([DEVICE_TOKEN_STORAGE_KEY]);
    expect(sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('23125');
  });
});

describe('App: Neu-Einrichten mit mehreren offenen Eingaben', () => {
  it('verwirft alle Eingaben; danach steht genau eine leere bereit', async () => {
    render(<App api={authApi()} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await twoOpenDrafts();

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
    fireEvent.click(headButton('Lieferung'));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    expect(draftLabels()).toEqual(['Lieferung · leer']);
    expect(positionTexts()).toEqual([]);
  });
});

describe('App: Absturz mit einer nicht angezeigten Eingabe', () => {
  it('warnt auf dem Absturz-Bildschirm, wenn nur eine andere als die angezeigte Eingabe Inhalt hat', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<App api={authApi()} ordersApi={emptyOrdersApi} newOrderApi={newOrderApi} />);
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    await addFunghi();
    fireEvent.click(newDraftButton());
    await waitFor(() =>
      expect(draftLabels()).toEqual(['Abholung · 1 Artikel', 'Lieferung · leer']),
    );

    fireEvent(window, new Event('unhandledrejection'));

    expect(await screen.findByText(/Eine Eingabe war offen/)).toBeDefined();
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    // Zurück zur Annahme: beide Eingaben sind noch da.
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zur Annahme' }));
    await waitFor(() =>
      expect(draftLabels()).toEqual(['Abholung · 1 Artikel', 'Lieferung · leer']),
    );
    errors.mockRestore();
  });
});
