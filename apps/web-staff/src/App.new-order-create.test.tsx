import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type PersonForDevice,
  type SessionInfo,
} from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { CreateOrderOutcome, NewOrderApi } from './api/new-order';
import type { GetOrderDetailResult, OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { formatBusinessDay } from './orders/format';
import { chooseAnnahme } from './area/area.test-support';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Ein gesperrter Entwurf übersteht eine abgelaufene Sitzung: Ist der Ausgang des Anlegens unklar und
// trifft „Erneut versuchen“ auf eine abgelaufene Sitzung (401), steht nach der neuen Anmeldung derselbe
// gesperrte Entwurf mit „Erneut versuchen“ da; der nächste Versuch schickt genau denselben Body mit
// demselben Schlüssel. Weder Entwurf noch Kundenangaben landen im Browser-Speicher. Erfundene Testdaten.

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

const ORDER_ID = '0d1d0d1d-0d1d-4d1d-8d1d-0000000000aa';
const NAME = 'Testkundin Sitzung (erfunden)';
const PHONE = '+49 30 23125 401';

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

const PREVIEW = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: {
      ok: true,
      lines: [
        {
          item_name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          variant_name: 'groß',
          quantity: 1,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 1150,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        },
      ],
      item_totals: [{ item_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000023', total_cents: 1150 }],
      subtotal_cents: 1150,
      tax_cents: 0,
    },
    charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

const DETAIL = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '0099',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T10:05:00.000Z',
  due_at: null,
  subtotal_cents: 1150,
  total_cents: 1150,
  manual_total: null,
  combo_groups: [],
  positions: [],
  customer: null,
  delivery: null,
  ended_at: null,
  reason_code: null,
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

function newOrderApi(
  create: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>,
  createCalls: CreateOrderBody[],
): NewOrderApi {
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
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder(body) {
      createCalls.push(body);
      return create(createCalls.length);
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'ok', order: DETAIL };
    },
  };
}

function authApi(): AuthApi {
  return {
    async getSession() {
      return { status: 'ok', session: SESSION };
    },
    async listPeople() {
      return { status: 'ok', people: [ALEX] };
    },
    async login() {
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

async function signInAsAlex(): Promise<void> {
  fireEvent.click(
    await within(screen.getByRole('main')).findByRole('button', { name: /Aushilfe Alex/ }),
  );
  for (const digit of ['1', '2', '3', '4']) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  await screen.findByRole('group', { name: 'Neue Bestellung' });
}

function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  throw new Error('kein Eingabefeld');
}

function isReadOnly(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.readOnly;
  throw new Error('kein Eingabefeld');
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

// Name gibt es erst im Schritt „Kunde“: dorthin, falls „Weiter: Kunde“ da ist.
function nameBox(): HTMLElement {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null && next !== null) {
    fireEvent.click(next);
  }
  return screen.getByRole('textbox', { name: /^Name/ });
}

async function findNameBox(): Promise<HTMLElement> {
  await waitFor(() =>
    expect(
      screen.queryByRole('textbox', { name: /^Name/ }) ??
        screen.queryByRole('button', { name: /^Weiter: Kunde$/ }),
    ).not.toBeNull(),
  );
  return nameBox();
}

describe('App: gesperrter Entwurf über eine abgelaufene Sitzung', () => {
  it('steht nach 401 beim Wiederholen und neuer Anmeldung gesperrt da; „Erneut versuchen“ schickt denselben Body', async () => {
    const createCalls: CreateOrderBody[] = [];
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(
          (call) =>
            call === 1
              ? { status: 'unclear' }
              : call === 2
                ? { status: 'session_expired' }
                : { status: 'created', orderId: ORDER_ID, orderNumber: '0099' },
          createCalls,
        )}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    fireEvent.click(
      await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
    );
    fireEvent.change(nameBox(), { target: { value: NAME } });
    fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
      target: { value: PHONE },
    });
    await waitFor(() =>
      expect(
        screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '',
      ).toMatch(/\d+,\d{2}\s*€/),
    );

    // Erster Versuch: Ausgang unklar.
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));

    // Zweiter Versuch trifft auf die abgelaufene Sitzung.
    expect(await screen.findByText(/Bitte neu anmelden/i, {}, { timeout: 3_000 })).toBeDefined();
    await signInAsAlex();

    // Ohne Tipp auf einen Kopfknopf: die Hülle zeigt die offene Anlage sofort an.
    const notes = screen.getByRole('region', { name: 'Hinweise zur Annahme' });
    const open = within(notes).getByRole('button', { name: /1 Bestellung ungeklärt — öffnen/ });

    fireEvent.click(open);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(isReadOnly(nameBox())).toBe(true);
    expect(valueOf(nameBox())).toBe(NAME);
    expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(PHONE);

    fireEvent.click(retry);
    await screen.findByRole('heading', { name: 'Bestellung 0099 angelegt' });

    expect(createCalls).toHaveLength(3);
    expect(createCalls[1]).toStrictEqual(createCalls[0]);
    expect(createCalls[2]).toStrictEqual(createCalls[0]);
  });

  it('legt Entwurf und Kundenangaben in keinen dauerhaften Speicher des Browsers', async () => {
    const createCalls: CreateOrderBody[] = [];
    render(
      <App
        api={authApi()}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), createCalls)}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    fireEvent.click(
      await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
    );
    fireEvent.change(nameBox(), { target: { value: NAME } });
    fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
      target: { value: PHONE },
    });
    await waitFor(() =>
      expect(
        screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '',
      ).toMatch(/\d+,\d{2}\s*€/),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    expect(Object.keys(localStorage)).toEqual([DEVICE_TOKEN_STORAGE_KEY]);
    expect(sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('23125');
    expect(window.location.href).not.toContain('erfunden');
  });
});

// --- Kundenangaben auf dem Tablet: Personenwechsel, Neu-Einrichten, Geschäftstag -----------------------

const OWNER: PersonForDevice = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Inhaber Test (erfunden)',
  role: 'owner',
};

// Sitzung mit einstellbarem Geschäftstag; die Personenliste kennt Alex und den Inhaber.
function switchableAuthApi(): {
  readonly api: AuthApi;
  setBusinessDay(day: string): void;
  sessionCalls(): number;
} {
  let businessDay = SESSION.business_day;
  let user: PersonForDevice = ALEX;
  let calls = 0;
  return {
    sessionCalls: () => calls,
    setBusinessDay(day) {
      businessDay = day;
    },
    api: {
      async getSession() {
        calls += 1;
        return { status: 'ok', session: { ...SESSION, user, business_day: businessDay } };
      },
      async listPeople() {
        return { status: 'ok', people: [ALEX, OWNER] };
      },
      async login(_code, userId) {
        user = userId === OWNER.user_id ? OWNER : ALEX;
        return { status: 'ok' };
      },
      async logout() {
        return { status: 'ok' };
      },
    },
  };
}

async function pickupWithCustomer(): Promise<void> {
  await screen.findByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(headButton('Abholung'));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  fireEvent.change(nameBox(), { target: { value: NAME } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
    target: { value: PHONE },
  });
}

async function signIn(person: RegExp, pin: readonly string[]): Promise<void> {
  fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: person }));
  for (const digit of pin) fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  await screen.findByRole('group', { name: 'Neue Bestellung' });
}

describe('App: Kundenangaben über Personenwechsel und Neu-Einrichten', () => {
  it('behält Name und Rufnummer, wenn eine andere Person das Tablet übernimmt', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await signIn(/Inhaber Test/, ['2', '4', '6', '8']);
    fireEvent.click(resumeButton());

    expect(valueOf(await findNameBox())).toBe(NAME);
    expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(PHONE);
  });

  it('verwirft Name und Rufnummer, wenn das Tablet neu eingerichtet werden muss', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();

    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'geraet-erfunden-neu' },
    });
    fireEvent.click(screen.getByRole('button', { name: /einrichten/i }));
    await chooseAnnahme();
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
    await signIn(/Aushilfe Alex/, ['1', '2', '3', '4']);
    fireEvent.click(headButton('Abholung'));

    expect(valueOf(await findNameBox())).toBe('');
    expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe('');
  });
});

describe('App: Wechsel des Geschäftstags', () => {
  it('verwirft eine änderbare Eingabe mit Kundenangaben, sobald der Server einen neuen Geschäftstag meldet', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();

    auth.setBusinessDay('2026-10-07');
    fireEvent(window, new Event('focus'));

    // Verworfen: die frische Eingabe ist leer (Rufnummer im Zettel leer, keine Position).
    await waitFor(() =>
      expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(''),
    );
    expect(
      within(screen.getByRole('complementary', { name: 'Bestellzettel' })).queryByRole('list', {
        name: 'Positionen',
      }),
    ).toBeNull();
    expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe('');
    const region = screen.getByRole('region', { name: 'Hinweise zur Annahme' });
    expect(within(region).getByRole('status').textContent ?? '').toContain(
      'Eingabe vom Vortag verworfen.',
    );
  });

  it('lässt eine gesperrte Eingabe über den Tageswechsel stehen', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();
    await waitFor(() =>
      expect(
        screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '',
      ).toMatch(/\d+,\d{2}\s*€/),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    auth.setBusinessDay('2026-10-07');
    fireEvent(window, new Event('focus'));
    // Die neue Sitzung ist angekommen, wenn der Hinweis den Vortag nennt (auf /neu zeigt der Kopf die
    // offenen Eingaben, nicht den Geschäftstag).
    // Vom Vortag: nur „Übersicht öffnen“ und „Eingabe verwerfen“, kein „Erneut versuchen“. Die Seite
    // zeigt die Eingabe selbst; der Knopf der Hülle entfällt auf /neu.
    const alert = within(screen.getByRole('complementary', { name: 'Bestellzettel' })).getByRole(
      'alert',
    );
    await waitFor(() =>
      expect(alert.textContent ?? '').toContain(`vom ${formatBusinessDay('2026-10-06')}`),
    );
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Übersicht öffnen' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Eingabe verwerfen' })).toBeDefined();
    expect(valueOf(nameBox())).toBe(NAME);
  });

  it('verwirft nichts, solange der Geschäftstag gleich bleibt', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();
    const before = auth.sessionCalls();

    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(auth.sessionCalls()).toBe(before + 1));

    expect(valueOf(nameBox())).toBe(NAME);
  });
});

// --- Absturz und Neu-Einrichten mit offener Anlage -----------------------------------------------------

async function lockedPickup(): Promise<void> {
  await pickupWithCustomer();
  await waitFor(() =>
    expect(screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '').toMatch(
      /\d+,\d{2}\s*€/,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
}

describe('App: Absturz einer Ansicht', () => {
  it('behält Entwürfe und Neulade-Warnung und nennt die offene Anlage', async () => {
    const auth = switchableAuthApi();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const createCalls: CreateOrderBody[] = [];
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), createCalls)}
      />,
    );
    await lockedPickup();
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    fireEvent(window, new Event('unhandledrejection'));

    expect(
      await screen.findByText(
        'Eine Bestellung war gerade unterwegs. Erst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.',
      ),
    ).toBeDefined();
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    // Zurück zur Annahme: der gesperrte Entwurf ist wieder da, derselbe Body geht hinaus.
    // Die Ansichten hängen neu ein, wieder auf /neu: die gesperrte Eingabe steht direkt da.
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zur Annahme' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(createCalls).toHaveLength(2));
    expect(createCalls[1]).toStrictEqual(createCalls[0]);
    errors.mockRestore();
  });

  it('nennt nach einem Absturz eine offene, nicht gesendete Eingabe und führt zu ihr zurück', async () => {
    const auth = switchableAuthApi();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await pickupWithCustomer();

    fireEvent(window, new Event('unhandledrejection'));

    expect(await screen.findByText(/Eine Eingabe war offen/)).toBeDefined();
    // Die Ansichten hängen neu ein, wieder auf /neu mit der offenen Eingabe.
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zur Annahme' }));
    await screen.findByRole('group', { name: 'Offene Eingaben' });
    expect(valueOf(await findNameBox())).toBe(NAME);
    errors.mockRestore();
  });
});

describe('App: Neu-Einrichten mit offener Anlage', () => {
  it('rät auf dem Einrichten-Bildschirm, zuerst in der Übersicht zu prüfen, wenn beim Leeren eine Anlage lief', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => new Promise<CreateOrderOutcome>(() => undefined), [])}
      />,
    );
    await lockedPickup();
    await screen.findByText(/Wird angelegt/);

    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Tablet einrichten/i });

    const main = screen.getByRole('main');
    expect(main.textContent ?? '').toMatch(/zuerst in der Übersicht prüfen/);
    expect(main.textContent ?? '').not.toContain(NAME);
    expect(main.textContent ?? '').not.toContain('23125');
  });

  it('zeigt diesen Hinweis nicht, wenn nichts unterwegs war', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Tablet einrichten/i });

    expect(screen.getByRole('main').textContent ?? '').not.toMatch(/in der Übersicht prüfen/);
  });
});

describe('App: Geschäftstag ohne Fokuswechsel', () => {
  it('holt die Sitzung im Takt und verwirft beim Tageswechsel eine änderbare Eingabe, auch ohne Fokus', async () => {
    const auth = switchableAuthApi();
    let tick: () => void = () => undefined;
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
        sessionTicker={(onTick) => {
          tick = onTick;
          return () => undefined;
        }}
      />,
    );
    await pickupWithCustomer();

    auth.setBusinessDay('2026-10-07');
    tick();

    // Verworfen: die frische Eingabe ist leer (Rufnummer im Zettel leer, keine Position).
    await waitFor(() =>
      expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(''),
    );
    expect(
      within(screen.getByRole('complementary', { name: 'Bestellzettel' })).queryByRole('list', {
        name: 'Positionen',
      }),
    ).toBeNull();
  });

  it('holt die Sitzung, wenn das Tablet wieder sichtbar wird', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
        sessionTicker={() => () => undefined}
      />,
    );
    await pickupWithCustomer();
    const before = auth.sessionCalls();

    auth.setBusinessDay('2026-10-07');
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(auth.sessionCalls()).toBe(before + 1));
    // Verworfen: die frische Eingabe ist leer (Rufnummer im Zettel leer, keine Position).
    await waitFor(() =>
      expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(''),
    );
    expect(
      within(screen.getByRole('complementary', { name: 'Bestellzettel' })).queryByRole('list', {
        name: 'Positionen',
      }),
    ).toBeNull();
  });

  it('beendet den Takt, wenn die Hülle aushängt', async () => {
    const auth = switchableAuthApi();
    let stopped = 0;
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
        sessionTicker={() => () => {
          stopped += 1;
        }}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });

    expect(stopped).toBeGreaterThan(0);
  });
});

describe('App: Hinweis auf „Gerät nicht eingerichtet“', () => {
  it('passt zum Bildschirm, steht in einer Live-Region und nennt keine Anmeldung', async () => {
    const auth = switchableAuthApi();
    let unknownDevice = false;
    const api: AuthApi = {
      ...auth.api,
      async listPeople(code) {
        return unknownDevice ? { status: 'device_unknown' } : auth.api.listPeople(code);
      },
    };
    render(
      <App
        api={api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => new Promise<CreateOrderOutcome>(() => undefined), [])}
      />,
    );
    await lockedPickup();
    await screen.findByText(/Wird angelegt/);

    unknownDevice = true;
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /nicht als Annahme-Gerät eingerichtet/ });

    const live = within(screen.getByRole('main')).getByRole('status');
    expect(live.textContent ?? '').toMatch(/zuerst in der Übersicht prüfen/);
    expect(live.textContent ?? '').not.toMatch(/Nach dem Anmelden/);
  });

  it('hat die Live-Region auf dem Einrichten-Bildschirm auch ohne Hinweis', async () => {
    const auth = switchableAuthApi();
    render(
      <App
        api={auth.api}
        ordersApi={emptyOrdersApi}
        newOrderApi={newOrderApi(() => ({ status: 'unclear' }), [])}
      />,
    );
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    await screen.findByRole('heading', { name: /Tablet einrichten/i });

    expect(within(screen.getByRole('main')).getAllByRole('status').length).toBeGreaterThan(0);
  });
});
