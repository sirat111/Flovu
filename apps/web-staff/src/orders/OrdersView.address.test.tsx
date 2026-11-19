import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CompleteDeliveryAddressBodySchema,
  type CompleteDeliveryAddressBody,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
} from '@fluvo/schemas';
import type {
  CompleteDeliveryAddressOutcome,
  GetOrderDetailResult,
  ListOrdersResult,
  OrdersApi,
} from '../api/orders';
import { OrdersView } from './OrdersView';

// Adresse nachtragen im Detailblatt der Übersicht (ADR 0022, Nachtrag 2026-11-04; Prototyp
// annahme-uebersicht, `addressSheet`): Straße und Hausnummer zusammen, das Stockwerk freiwillig. PLZ und
// Ort stehen nur zum Lesen da. Ein Konflikt schließt das Blatt nicht: Es zeigt die geltende Adresse neben
// der eigenen Eingabe. Keine Adresse in einer Ansage, im Toast, in der Adresszeile oder im Verlauf.
// Erfundene, erkennbar unechte Testdaten.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000428';
const NUMBER = '0428';
const NAME = 'Erika Beispiel (erfunden)';
const DISTRICT = 'Altdorf (erfunden)';
const STREET = 'Nachtragsgasse (erfunden)';
const HOUSE = '77Q';
const FLOOR = 'Drittes OG (erfunden)';
const OTHER_STREET = 'Zweitgeraet-Weg (erfunden)';
const OTHER_HOUSE = '88Q';
const FINAL_TEXT = 'Später lässt sich die Adresse über „Ändern“ im Detailblatt korrigieren.';
const INVISIBLE_TEXT =
  'So nicht möglich, vermutlich ein unsichtbares Zeichen. Feld leeren und neu tippen.';

function listItem(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: ID,
    order_number: NUMBER,
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: NAME,
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: true,
    delivery_address: { street: null, house_number: null, city_district: DISTRICT },
    ...overrides,
  };
}

interface AddressParts {
  readonly street: string | null;
  readonly house_number: string | null;
  readonly floor?: string | null;
}

function detail(parts: AddressParts = { street: null, house_number: null }): OrderDetail {
  const pending = parts.street === null || parts.house_number === null;
  return {
    id: ID,
    order_number: NUMBER,
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    delivery_address_pending: pending,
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
      contact_name: NAME,
      contact_phone: null,
      note: null,
      address: {
        street: parts.street,
        house_number: parts.house_number,
        postal_code: '99911',
        city_district: DISTRICT,
        floor: parts.floor ?? null,
      },
    },
    delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
    ended_at: null,
    reason_code: null,
  };
}

function openList(item: OpenOrderListItem): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [item],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };
}

interface Options {
  readonly details?: readonly (OrderDetail | GetOrderDetailResult)[];
  readonly answers?: readonly CompleteDeliveryAddressOutcome[];
}

function makeApi({ details = [detail()], answers = [{ status: 'ok', changed: true }] }: Options) {
  const sent: CompleteDeliveryAddressBody[] = [];
  // Wie oft das Detail abgerufen wurde, auch nach dem Speichern.
  const detailCalls = { count: 0 };
  const detailQueue = [...details];
  const answerQueue = [...answers];
  const unused = () => Promise.resolve({ status: 'error' as const });
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      return openList(listItem());
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      detailCalls.count += 1;
      const next = detailQueue.length > 1 ? detailQueue.shift() : detailQueue[0];
      if (next === undefined) return { status: 'not_found' };
      return 'order_number' in next ? { status: 'ok', order: next } : next;
    },
    advanceOrder: unused,
    cancelOrder: unused,
    acknowledgeOrder: unused,
    async completeDeliveryAddress(_id, body) {
      sent.push(body);
      const answer = answerQueue.length > 1 ? answerQueue.shift() : answerQueue[0];
      return answer ?? { status: 'error' };
    },
  };
  return { api, sent, detailCalls };
}

function renderView(api: OrdersApi, connection: 'online' | 'offline' = 'online') {
  return render(
    <OrdersView
      api={api}
      timezone="Europe/Berlin"
      businessDay="2026-10-06"
      onSessionExpired={() => undefined}
      connection={connection}
    />,
  );
}

async function openDetail(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

async function openAddressSheet(): Promise<HTMLElement> {
  const dialog = await openDetail();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Adresse nachtragen' }));
  return screen.findByRole('dialog', { name: 'Adresse nachtragen' });
}

function field(sheet: HTMLElement, name: RegExp): HTMLInputElement {
  const found = within(sheet).getByRole('textbox', { name });
  if (!(found instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return found;
}

const streetOf = (sheet: HTMLElement) => field(sheet, /^Straße/);
const houseOf = (sheet: HTMLElement) => field(sheet, /^Hausnummer/);
const floorOf = (sheet: HTMLElement) => field(sheet, /^Stockwerk/);

function type(input: HTMLInputElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

async function save(sheet: HTMLElement): Promise<void> {
  fireEvent.click(within(sheet).getByRole('button', { name: 'Adresse speichern' }));
  await act(async () => {
    await Promise.resolve();
  });
}

async function fillAndSave(sheet: HTMLElement): Promise<void> {
  type(streetOf(sheet), STREET);
  type(houseOf(sheet), HOUSE);
  await save(sheet);
}

function descriptionOf(el: HTMLElement): string {
  return (el.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

// Das Detailblatt ist unter dem Nachtrag-Blatt verborgen, seine Knöpfe sind für Rollen nicht erreichbar.
function triggerStillThere(): boolean {
  return [...document.querySelectorAll('button')].some(
    (button) => button.textContent === 'Adresse nachtragen',
  );
}

function announced(): string {
  return [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
    .map((region) => region.textContent ?? '')
    .join(' ');
}

afterEach(() => {
  vi.restoreAllMocks();
  // Ein Blatt, das ein Test offen ließ, stünde sonst im Verlauf, und ein späteres Zurück öffnete es wieder.
  window.history.replaceState(null, '', '/');
});

describe('the conflict names the way to correct it', () => {
  it('a known conflict points to „Ändern“, no longer to cancelling and creating anew', async () => {
    const { api } = makeApi({
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
      answers: [{ status: 'conflict', error: 'not_pending' }],
    });
    renderView(api);
    const sheet = await openAddressSheet();
    fireEvent.change(streetOf(sheet), { target: { value: STREET } });
    fireEvent.change(houseOf(sheet), { target: { value: HOUSE } });

    fireEvent.click(within(sheet).getByRole('button', { name: 'Adresse speichern' }));

    await within(sheet).findByText(/Gilt jetzt/);
    expect(sheet.textContent).toContain(
      'Stimmt die geltende Adresse nicht, dem Fahrer Bescheid sagen oder im Detailblatt über „Ändern“ korrigieren.',
    );
    expect(sheet.textContent).not.toContain('neu anlegen');
  });
});

describe('Knopf „Adresse nachtragen“ im Detailblatt', () => {
  it('steht bei einer Lücke vor den anderen Nebenaktionen', async () => {
    renderView(makeApi({}).api);

    const dialog = await openDetail();

    const buttons = [...dialog.querySelectorAll('.secondary button')].map((b) => b.textContent);
    expect(buttons[0]).toBe('Adresse nachtragen');
  });

  it('fehlt bei vollständiger Adresse', async () => {
    renderView(makeApi({ details: [detail({ street: STREET, house_number: HOUSE })] }).api);

    const dialog = await openDetail();

    expect(within(dialog).queryByRole('button', { name: 'Adresse nachtragen' })).toBeNull();
  });

  it('offline öffnet er nichts und nennt den Grund', async () => {
    const { api, sent } = makeApi({});
    renderView(api, 'offline');

    const dialog = await openDetail();
    const button = within(dialog).getByRole('button', { name: 'Adresse nachtragen' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);

    expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe('Das Blatt', () => {
  it('nennt Bestellung, Zone und dass nichts sich am Betrag ändert; der Fokus steht in der leeren Straße', async () => {
    renderView(makeApi({}).api);

    const sheet = await openAddressSheet();

    expect(sheet.textContent).toContain(`Bestellung ${NUMBER} · Lieferung`);
    expect(sheet.textContent).toContain(
      `Zone: ${DISTRICT}. Die Zone bleibt, die Summe ändert sich nicht.`,
    );
    expect(sheet.textContent).toContain(FINAL_TEXT);
    expect(document.activeElement).toBe(streetOf(sheet));
  });

  it('belegt eine vorhandene Straße vor; der Fokus steht in der leeren Hausnummer', async () => {
    renderView(makeApi({ details: [detail({ street: OTHER_STREET, house_number: null })] }).api);

    const sheet = await openAddressSheet();

    expect(streetOf(sheet).value).toBe(OTHER_STREET);
    expect(houseOf(sheet).value).toBe('');
    expect(document.activeElement).toBe(houseOf(sheet));
  });

  it('nennt ein vorhandenes Stockwerk als Hinweis und lässt das Feld leer', async () => {
    renderView(
      makeApi({ details: [detail({ street: null, house_number: null, floor: FLOOR })] }).api,
    );

    const sheet = await openAddressSheet();

    expect(floorOf(sheet).value).toBe('');
    expect(descriptionOf(floorOf(sheet))).toContain(`Bisher ${FLOOR}. Leer lassen behält es.`);
  });

  it('„Zurück“ führt zum Knopf im Detailblatt und schickt nichts', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Adresse nachtragen' }),
      ),
    );
    expect(sent).toHaveLength(0);
  });

  it('Escape wirkt wie „Zurück“', async () => {
    renderView(makeApi({}).api);

    await openAddressSheet();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull();
  });

  it('Enter in einem Feld speichert', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    type(streetOf(sheet), STREET);
    type(houseOf(sheet), HOUSE);
    fireEvent.keyDown(houseOf(sheet), { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });

    expect(sent).toHaveLength(1);
  });
});

describe('Während des Speicherns', () => {
  function pendingApi() {
    let finish: (value: CompleteDeliveryAddressOutcome) => void = () => undefined;
    const { api } = makeApi({});
    const slow: OrdersApi = {
      ...api,
      completeDeliveryAddress: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    };
    return { api: slow, finish: (value: CompleteDeliveryAddressOutcome) => finish(value) };
  }

  it('sind die Felder nur lesbar und der Knopf sagt, was läuft: Eine Korrektur ginge sonst still verloren', async () => {
    const { api, finish } = pendingApi();
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    expect(streetOf(sheet).readOnly).toBe(true);
    expect(houseOf(sheet).readOnly).toBe(true);
    expect(floorOf(sheet).readOnly).toBe(true);
    expect(within(sheet).getByRole('button', { name: 'Wird gespeichert …' })).toBeDefined();

    await act(async () => {
      finish({ status: 'network' });
      await Promise.resolve();
    });

    expect(streetOf(sheet).readOnly).toBe(false);
    expect(within(sheet).getByRole('button', { name: 'Adresse speichern' })).toBeDefined();
  });
});

describe('Dialog', () => {
  it('sagt das Speichern an, ohne die Adresse zu nennen', async () => {
    let finish: (value: CompleteDeliveryAddressOutcome) => void = () => undefined;
    const { api } = makeApi({});
    renderView({
      ...api,
      completeDeliveryAddress: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    expect(announced()).toContain('Adresse wird gespeichert');
    expect(announced()).not.toContain(STREET);

    await act(async () => {
      finish({ status: 'network' });
      await Promise.resolve();
    });
  });

  it('ein alter Verbindungsfehler kommt nach einem Tippfehler nicht als neuer Alarm zurück', async () => {
    const { api } = makeApi({ answers: [{ status: 'network' }] });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await within(sheet).findByRole('alert');

    type(streetOf(sheet), '');
    await save(sheet);
    type(streetOf(sheet), 'Q');

    expect(within(sheet).queryByRole('alert')).toBeNull();
  });

  it('nennt den späteren Korrekturweg beim Öffnen, aber nicht Name oder Zone; Straße und Hausnummer heißen Pflicht', async () => {
    renderView(makeApi({}).api);

    const sheet = await openAddressSheet();

    const description = descriptionOf(sheet);
    expect(description).toBe(FINAL_TEXT);
    expect(streetOf(sheet).getAttribute('aria-required')).toBe('true');
    expect(houseOf(sheet).getAttribute('aria-required')).toBe('true');
    expect(floorOf(sheet).getAttribute('aria-required')).not.toBe('true');
  });

  it('Tab bleibt im Blatt', async () => {
    renderView(makeApi({}).api);

    const sheet = await openAddressSheet();
    const last = within(sheet).getByRole('button', { name: 'Adresse speichern' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });

    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });

  it('die Zurück-Taste schließt mit dem Detailblatt auch das Nachtrag-Blatt, die Eingabe ist weg', async () => {
    renderView(makeApi({}).api);

    const sheet = await openAddressSheet();
    type(streetOf(sheet), STREET);
    window.history.replaceState(null, '', '/');
    fireEvent.popState(window);

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull(),
    );
    expect(document.body.textContent).not.toContain(STREET);
  });

  it('nach der Zurück-Taste bleibt der Fokus auf einem Element der Seite', async () => {
    renderView(makeApi({}).api);

    await openAddressSheet();
    window.history.replaceState(null, '', '/');
    fireEvent.popState(window);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });

  it('die Zurück-Taste während des Speicherns: Nach der Antwort bleibt das Blatt nicht allein stehen', async () => {
    let finish: (value: CompleteDeliveryAddressOutcome) => void = () => undefined;
    const { api } = makeApi({});
    renderView({
      ...api,
      completeDeliveryAddress: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    window.history.replaceState(null, '', '/');
    fireEvent.popState(window);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      finish({ status: 'network' });
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull(),
    );
    expect(document.body.textContent).not.toContain(STREET);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });

  it('ein zweites Enter ohne Änderung sagt die Meldung noch einmal an', async () => {
    renderView(makeApi({}).api);

    const sheet = await openAddressSheet();
    fireEvent.keyDown(streetOf(sheet), { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    const region = within(sheet).getByText('Straße fehlt. Hausnummer fehlt.', { selector: 'span' });
    fireEvent.keyDown(streetOf(sheet), { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      within(sheet).getByText('Straße fehlt. Hausnummer fehlt.', { selector: 'span' }),
    ).not.toBe(region);
  });
});

describe('Pflichtfelder', () => {
  it('ohne Straße und Hausnummer: beide Meldungen, Fokus in die Straße, nichts geht hinaus', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    await save(sheet);

    expect(sent).toHaveLength(0);
    expect(streetOf(sheet).getAttribute('aria-invalid')).toBe('true');
    expect(descriptionOf(streetOf(sheet))).toContain('Straße fehlt.');
    expect(descriptionOf(houseOf(sheet))).toContain('Hausnummer fehlt.');
    expect(document.activeElement).toBe(streetOf(sheet));
    expect(announced()).toContain('Straße fehlt. Hausnummer fehlt.');
  });

  it('nur Leerraum zählt als leer', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    type(streetOf(sheet), '   ');
    type(houseOf(sheet), HOUSE);
    await save(sheet);

    expect(sent).toHaveLength(0);
    expect(descriptionOf(streetOf(sheet))).toContain('Straße fehlt.');
  });
});

describe('Speichern', () => {
  it('schickt Straße, Hausnummer und Schlüssel, getrimmt, nach dem Schema der Route; ohne Stockwerk kein Feld', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    type(streetOf(sheet), `  ${STREET} `);
    type(houseOf(sheet), ` ${HOUSE}`);
    type(floorOf(sheet), '   ');
    await save(sheet);

    const body = sent[0];
    expect(CompleteDeliveryAddressBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ street: STREET, house_number: HOUSE });
    expect(body).not.toHaveProperty('floor');
  });

  it('schickt ein Stockwerk mit', async () => {
    const { api, sent } = makeApi({});
    renderView(api);

    const sheet = await openAddressSheet();
    type(floorOf(sheet), FLOOR);
    await fillAndSave(sheet);

    expect(sent[0]).toHaveProperty('floor', FLOOR);
  });

  it('danach: Blatt zu, Toast ohne Adresse, Detail neu geladen, Fokus auf „Schließen“', async () => {
    const { api } = makeApi({
      details: [detail(), detail({ street: STREET, house_number: HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await waitFor(() =>
      expect(within(dialog).queryByRole('button', { name: 'Adresse nachtragen' })).toBeNull(),
    );
    expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Schließen' }));
    const said = announced();
    expect(said).toContain(`Adresse von Bestellung ${NUMBER} nachgetragen.`);
    expect(said).not.toContain(STREET);
    expect(said).not.toContain(HOUSE);
  });

  it('`changed:false`: gilt als gespeichert und lädt das Detail neu', async () => {
    const getDetail = vi.fn();
    const { api } = makeApi({
      details: [detail(), detail({ street: STREET, house_number: HOUSE })],
      answers: [{ status: 'ok', changed: false }],
    });
    const original = api.getOrderDetail.bind(api);
    renderView({
      ...api,
      getOrderDetail: (id) => {
        getDetail();
        return original(id);
      },
    });

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await waitFor(() => expect(getDetail).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull();
  });

  it('die Adresse steht weder in Adresszeile, Verlauf noch Browser-Speicher', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'not_pending' }],
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
    });
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level),
    );
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await screen.findByText(STREET, { exact: false });

    const seen = [
      window.location.href,
      JSON.stringify(window.history.state),
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
    ].join(' ');
    for (const value of [STREET, HOUSE, OTHER_STREET, OTHER_HOUSE]) {
      expect(seen).not.toContain(value);
      for (const spy of consoles) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(value);
      }
    }
  });
});

describe('Der Schlüssel', () => {
  it('nach unklarem Ausgang, der doch ankam: Die Wiederholung schließt und der Fokus steht auf „Schließen“', async () => {
    const { api } = makeApi({
      answers: [{ status: 'timeout' }, { status: 'ok', changed: false }],
      details: [detail(), detail({ street: STREET, house_number: HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await within(sheet).findByRole('alert');
    await waitFor(() => expect(triggerStillThere()).toBe(false));
    await save(sheet);

    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Schließen' }),
      ),
    );
  });

  it('bleibt bei einer Wiederholung nach unklarem Ausgang derselbe', async () => {
    const { api, sent } = makeApi({
      answers: [{ status: 'network' }, { status: 'ok', changed: true }],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await save(sheet);

    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotency_key).toBe(sent[0]?.idempotency_key);
  });

  it('ist bei geänderter Eingabe ein neuer', async () => {
    const { api, sent } = makeApi({
      answers: [{ status: 'timeout' }, { status: 'ok', changed: true }],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    type(houseOf(sheet), OTHER_HOUSE);
    await save(sheet);

    expect(sent[1]?.idempotency_key).not.toBe(sent[0]?.idempotency_key);
  });

  it('ist nach idempotency_key_reused ein neuer: Der alte gehört einer anderen Aktion', async () => {
    const { api, sent } = makeApi({
      answers: [
        { status: 'conflict', error: 'idempotency_key_reused' },
        { status: 'ok', changed: true },
      ],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await save(sheet);

    expect(sent[1]?.idempotency_key).not.toBe(sent[0]?.idempotency_key);
  });

  it('ist nach einem Serverfehler ein neuer: Ein schon vergebener Schlüssel scheiterte sonst immer wieder', async () => {
    const { api, sent } = makeApi({
      answers: [{ status: 'error' }, { status: 'ok', changed: true }],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await save(sheet);

    expect(sent[1]?.idempotency_key).not.toBe(sent[0]?.idempotency_key);
  });
});

describe('Konflikt', () => {
  it.each(['not_pending', 'replay_mismatch'] as const)(
    '%s: Das Blatt bleibt offen und zeigt geltende Adresse und eigene Eingabe nebeneinander',
    async (error) => {
      const { api } = makeApi({
        answers: [{ status: 'conflict', error }],
        details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
      });
      renderView(api);

      const sheet = await openAddressSheet();
      await fillAndSave(sheet);

      await within(sheet).findByText('Nicht gespeichert: Die Adresse steht schon da.');
      expect(sheet.textContent).toContain(`${OTHER_STREET} ${OTHER_HOUSE}`);
      expect(sheet.textContent).toContain(`${STREET} ${HOUSE}`);
      expect(within(sheet).queryByRole('button', { name: 'Adresse speichern' })).toBeNull();
      expect(document.activeElement?.textContent).toContain('Nicht gespeichert');
    },
  );

  it('idempotency_key_reused: kein Abruf des Stands, er sagt über den Schlüssel nichts', async () => {
    const { api, detailCalls } = makeApi({
      answers: [{ status: 'conflict', error: 'idempotency_key_reused' }],
      details: [detail()],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    const before = detailCalls.count;
    await fillAndSave(sheet);
    await within(sheet).findAllByText(/Seite neu laden/);

    expect(detailCalls.count).toBe(before);
  });

  it('idempotency_key_reused: Das Blatt bleibt offen und bittet, neu zu laden', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'idempotency_key_reused' }],
      details: [detail()],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    expect(
      (
        await within(sheet).findAllByText(
          'Diese Änderung passt nicht zur Bestellung. Seite neu laden und erneut versuchen.',
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(within(sheet).queryByText('Nicht gespeichert: Die Adresse steht schon da.')).toBeNull();
  });

  it('die Ansage nennt keine Adresse', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'not_pending' }],
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await within(sheet).findByText('Nicht gespeichert: Die Adresse steht schon da.');

    const said = announced();
    expect(said).toContain('Nicht gespeichert');
    for (const value of [STREET, HOUSE, OTHER_STREET, OTHER_HOUSE]) {
      expect(said).not.toContain(value);
    }
  });

  it('steht dieselbe Adresse schon da, gilt es als gespeichert', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'not_pending' }],
      details: [detail(), detail({ street: STREET, house_number: HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull(),
    );
    expect(announced()).toContain(`Adresse von Bestellung ${NUMBER} nachgetragen.`);
  });

  it('scheitert das Laden: Der Stand heißt unklar, nicht „nicht gespeichert“', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'replay_mismatch' }],
      details: [detail(), { status: 'network' }],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await within(sheet).findByText(
      'Stand unklar: Ob diese Eingabe gespeichert ist, lässt sich gerade nicht sagen.',
    );
    expect(sheet.textContent).toContain(`${STREET} ${HOUSE}`);
  });

  it('eine unlesbare 409 behauptet nicht, die Adresse stehe schon da', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: null }],
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await within(sheet).findByText(
      'Stand unklar: Ob diese Eingabe gespeichert ist, lässt sich gerade nicht sagen.',
    );
  });

  it('ist die Lücke laut neuem Stand noch da, heißt es nicht „steht schon da“', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'replay_mismatch' }],
      details: [detail()],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await within(sheet).findByText(
      'Stand unklar: Ob diese Eingabe gespeichert ist, lässt sich gerade nicht sagen.',
    );
  });

  it('verschwindet der Knopf mit dem neuen Stand, geht der Fokus nach „Zurück“ auf „Schließen“', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'not_pending' }],
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await within(sheet).findByText('Nicht gespeichert: Die Adresse steht schon da.');
    await waitFor(() => expect(triggerStillThere()).toBe(false));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}` })).getByRole('button', {
          name: 'Schließen',
        }),
      ),
    );
  });

  it('„Zurück“ führt aus dem Konflikt ins Detailblatt', async () => {
    const { api } = makeApi({
      answers: [{ status: 'conflict', error: 'not_pending' }],
      details: [detail(), detail({ street: OTHER_STREET, house_number: OTHER_HOUSE })],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await within(sheet).findByText('Nicht gespeichert: Die Adresse steht schon da.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    expect(await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull();
  });

  it.each([
    ['not_open', { status: 'conflict', error: 'not_open' }],
    ['not_found', { status: 'not_found' }],
  ] as const)('%s: Blätter zu, Hinweis über der Liste', async (_label, answer) => {
    const { api } = makeApi({ answers: [answer] });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Adresse nachtragen' })).toBeNull(),
    );
    expect(screen.queryByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(
      `Bestellung ${NUMBER} ließ sich nicht mehr ergänzen.`,
    );
  });
});

describe('Ablehnung und Fehler', () => {
  it('400 auf ein Feld: der Satz mit dem Ausweg, Fokus dorthin, das Blatt bleibt', async () => {
    const { api } = makeApi({ answers: [{ status: 'rejected', paths: ['house_number'] }] });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await waitFor(() => expect(descriptionOf(houseOf(sheet))).toContain(INVISIBLE_TEXT));
    expect(houseOf(sheet).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(houseOf(sheet));
  });

  it('ein neuer Versuch nach der Ablehnung schickt einen neuen Schlüssel, auch ohne Änderung', async () => {
    const { api, sent } = makeApi({
      answers: [
        { status: 'rejected', paths: ['street'] },
        { status: 'ok', changed: true },
      ],
    });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await save(sheet);

    expect(sent[1]?.idempotency_key).not.toBe(sent[0]?.idempotency_key);
  });

  it('Ändern des Feldes nimmt die Meldung weg', async () => {
    const { api } = makeApi({ answers: [{ status: 'rejected', paths: ['street'] }] });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    await waitFor(() => expect(descriptionOf(streetOf(sheet))).toContain(INVISIBLE_TEXT));

    type(streetOf(sheet), OTHER_STREET);

    expect(descriptionOf(streetOf(sheet))).not.toContain(INVISIBLE_TEXT);
  });

  it('Verbindung weg: Das Blatt bleibt samt Eingabe und nennt den Grund', async () => {
    const { api } = makeApi({ answers: [{ status: 'network' }] });
    renderView(api);

    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await within(sheet).findByRole('alert');
    expect(within(sheet).getByRole('alert').textContent).toContain('Keine Verbindung');
    expect(streetOf(sheet).value).toBe(STREET);
  });
});
