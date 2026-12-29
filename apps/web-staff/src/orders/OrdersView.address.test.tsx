import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type CancelOrderBody,
  type ReprintDecisionBody,
  CompleteDeliveryAddressBodySchema,
  type CompleteDeliveryAddressBody,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
} from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { commandBlockedReason } from '../connectivity/outage-notice';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import type {
  CompleteDeliveryAddressOutcome,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderAmendApi,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { historySettled } from '../../test/history-settle';
import { isNewOrderSheetEntry, whenSettled } from '../new-order/use-sheet-history';
import { isEndLayerEntry, urlWithOrderAt } from './order-url';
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
const SERVER_STREET = 'Serverweg (erfunden)';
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
    quoted_minutes: null,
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
  // Wie oft die offene Liste gelesen wurde.
  const listCalls = { count: 0 };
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
      listCalls.count += 1;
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
  return { api, sent, detailCalls, listCalls };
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

// Wie `openDetail`, aber der Pflicht-Hinweis darf das Blatt dabei schon verdecken.
async function openDetailAllowingNotice(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` }));
  return screen.findByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true });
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

// Was der Dialog als Beschreibung vorliest: die Texte hinter `aria-describedby`.
function describedText(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function announced(): string {
  return [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
    .map((region) => region.textContent ?? '')
    .join(' ');
}

function announcedOutside(dialog: HTMLElement): string {
  return [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
    .filter((region) => !dialog.contains(region))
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

// Pflicht-Hinweis (ADR 0022 Punkt 9 und Nachtrag): Ob er offen ist, sagt der Server im Detail der Bestellung. Nach
// dem Nachtrag lädt das Detailblatt neu und zeigt ihn; ebenso bei jedem späteren Öffnen, bis die Wahl protokolliert
// ist (Neuladen, abgelaufene Sitzung, Zurück). Er sperrt den Nachtrag nicht, lässt sich aber nicht wegklicken. Die
// Adresse im Dialog kommt aus dem Detail des Servers; keine Ansage nennt sie. Ist die Wahl sicher nicht protokolliert,
// bleibt die Aufforderung sichtbar stehen.
describe('reprint notice of a printed delivery in the detail sheet', () => {
  const NOTICE = {
    reason: 'address',
    copies: 'driver_only',
    from_total_cents: 2340,
    to_total_cents: 2340,
    notice_seq: 5,
  } as const;

  function withNotice(order: OrderDetail): OrderDetail {
    return { ...order, reprint_notice: NOTICE };
  }

  function renderWithDecisions(
    api: OrdersApi,
    decision: OrderChangedBonApi,
    connection: ConnectionStatus = 'online',
  ) {
    const unused = () => Promise.resolve({ status: 'error' as const });
    const orders: OrderAmendApi = {
      amendOrder: async () => ({ status: 'unclear' }),
      changeOrderNote: unused,
      getOrderTime: unused,
      rescheduleOrder: unused,
    };
    const ordering: NewOrderApi = {
      getMenu: unused,
      getDeliveryPlaces: unused,
      previewOrder: unused,
      searchMenu: unused,
      searchStreets: unused,
      createOrder: async () => ({ status: 'unclear' }),
      getOrderDetail: () => api.getOrderDetail(ID),
    };
    const view = (status: ConnectionStatus) => (
      <OrdersView
        api={api}
        timezone="Europe/Berlin"
        businessDay="2026-10-06"
        onSessionExpired={() => undefined}
        connection={status}
        amend={{ orders, ordering, changedBon: decision }}
      />
    );
    const rendered = render(view(connection));
    return {
      ...rendered,
      reconnect: (status: ConnectionStatus) => rendered.rerender(view(status)),
    };
  }

  function decisions(outcome: ReprintDecisionOutcome = { status: 'recorded' }) {
    const recordReprintDecision = vi.fn(
      async (_id: string, _body: ReprintDecisionBody): Promise<ReprintDecisionOutcome> => outcome,
    );
    const api: OrderChangedBonApi = {
      requestChangedBon: async () => ({ status: 'requested' }),
      recordReprintDecision,
    };
    return { api, recordReprintDecision };
  }

  it('after the completion the reloaded detail shows the notice; the choice carries no reason', async () => {
    const { api } = makeApi({
      details: [detail(), withNotice(detail({ street: STREET, house_number: HOUSE }))],
      answers: [{ status: 'ok', changed: true, reprintNotice: NOTICE }],
    });
    const decision = decisions();
    renderWithDecisions(api, decision.api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    expect(notice.textContent).toContain(`neu ${STREET} ${HOUSE}, ${DISTRICT}`);
    expect(notice.textContent).toContain(
      `Der Bon für Bestellung ${NUMBER} ist schon gedruckt, auf dem Bon steht noch die alte Adresse. Fahrer-Bon neu drucken?`,
    );
    // Der Fokus steht auf der Frage, nicht auf „Drucken“: Ein versehentliches Enter druckt nicht.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(
        `Der Bon für Bestellung ${NUMBER} ist schon gedruckt, auf dem Bon steht noch die alte Adresse. Fahrer-Bon neu drucken?`,
      ),
    );
    fireEvent.keyDown(notice, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBe(notice);

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(decision.recordReprintDecision).toHaveBeenCalledTimes(1);
    const body = decision.recordReprintDecision.mock.calls[0]?.[1];
    expect(body?.decision).toBe('driver_informed');
    expect(body).not.toHaveProperty('reason');
    await waitFor(() => expect(announced()).toContain('Fahrer anders informiert, protokolliert.'));
    expect(announced()).not.toContain(STREET);
    await historySettled();
  });

  it('nobody acknowledged yet: the completion is said, the sheet asks to acknowledge first, no notice opens', async () => {
    const waiting = (order: OrderDetail): OrderDetail => ({ ...order, acknowledged: false });
    const { api } = makeApi({
      details: [
        waiting(detail()),
        waiting(withNotice(detail({ street: STREET, house_number: HOUSE }))),
      ],
      answers: [{ status: 'ok', changed: true, reprintNotice: NOTICE }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    expect(
      await screen.findByText(/Erst in der Übersicht quittieren/, { selector: '.warn-note' }),
    ).toBeDefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(announced()).toContain(`Adresse von Bestellung ${NUMBER} nachgetragen.`);
  });

  it('the completion that opens the notice: „nachgetragen“ is said in the notice, once, not lost under it', async () => {
    const { api } = makeApi({
      details: [detail(), withNotice(detail({ street: STREET, house_number: HOUSE }))],
      answers: [{ status: 'ok', changed: true, reprintNotice: NOTICE }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    const done = `Adresse von Bestellung ${NUMBER} nachgetragen.`;
    await waitFor(() => expect(within(notice).getByRole('status').textContent).toContain(done));
    expect(announcedOutside(notice)).not.toContain(done);
  });

  it('opening the detail of an order with an open notice shows it again, with the address from the server', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions().api);

    await openDetail();

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    expect(notice.textContent).toContain(`neu ${STREET} ${HOUSE}, ${DISTRICT}`);
    expect(announced()).not.toContain(STREET);
  });

  it('a choice that is surely not recorded leaves a request that stays in the sheet', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { api } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
      });
      renderWithDecisions(api, decisions({ status: 'not_found' }).api);
      await openDetail();
      const notice = await screen.findByRole('alertdialog');

      fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
      fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      const sheet = screen.getByRole('dialog', { name: `Bestellung ${NUMBER}` });
      expect(sheet.textContent).toContain(
        'Die Wahl konnte nicht protokolliert werden. Den Fahrer bitte selbst informieren.',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('the completion opens the notice from its own answer, also when reloading the detail fails; without an address', async () => {
    const { api } = makeApi({
      details: [detail(), { status: 'network' }],
      answers: [{ status: 'ok', changed: true, reprintNotice: NOTICE }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    // Nur was der Server hält, nie die eigene Eingabe: Ohne neu gelesenes Detail steht keine Adresse da.
    expect(notice.textContent).not.toContain(STREET);
  });

  it('the address in the notice after the completion is the one the server stores', async () => {
    const { api } = makeApi({
      details: [detail(), withNotice(detail({ street: SERVER_STREET, house_number: HOUSE }))],
      answers: [{ status: 'ok', changed: true, reprintNotice: NOTICE }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });
    await waitFor(() => expect(notice.textContent).toContain(`neu ${SERVER_STREET} ${HOUSE}`));
    expect(notice.textContent).not.toContain(STREET);
    expect(describedText(notice)).toContain(SERVER_STREET);
    expect(document.activeElement?.textContent).toContain('Fahrer-Bon neu drucken?');
  });

  it('a notice that changed meanwhile: the detail is read again and its address shown', async () => {
    const changed = {
      ...NOTICE,
      reason: 'amount_and_address',
      copies: 'both',
      to_total_cents: 2990,
      notice_seq: 9,
    } as const;
    const { api, detailCalls } = makeApi({
      details: [
        withNotice(detail({ street: STREET, house_number: HOUSE })),
        { ...detail({ street: SERVER_STREET, house_number: HOUSE }), reprint_notice: changed },
      ],
    });
    renderWithDecisions(api, decisions({ status: 'notice_changed', notice: changed }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(detailCalls.count).toBeGreaterThan(1));
    await waitFor(() => expect(notice.textContent).toContain(`neu ${SERVER_STREET} ${HOUSE}`));
    expect(within(notice).getByRole('heading').textContent).toBe('Betrag und Adresse geändert');
    expect(announced()).toContain('Betrag und Adresse geändert');
    // Die Adresse sagt nur der Dialog selbst an, keine Region außerhalb (Toast, Seite); der Fokus bleibt, wo er war.
    await waitFor(() =>
      expect(within(notice).getByRole('status').textContent).toContain(SERVER_STREET),
    );
    expect(announcedOutside(notice)).not.toContain(SERVER_STREET);
    expect(document.activeElement?.textContent).toContain('Fahrer-Bon neu drucken?');
  });

  it('the detail read again carries no notice any more: the notice closes as settled elsewhere', async () => {
    const changed = { ...NOTICE, notice_seq: 9 } as const;
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE })), detail()],
    });
    renderWithDecisions(api, decisions({ status: 'notice_changed', notice: changed }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(announced()).toContain('Für diese Bestellung ist schon entschieden.'),
    );
    expect(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBeTruthy();
    await historySettled();
  });

  it('the detail read again shows the order cancelled elsewhere: the notice closes saying „Bestellung ist storniert.“', async () => {
    const changed = { ...NOTICE, notice_seq: 9 } as const;
    const { api } = makeApi({
      details: [
        withNotice(detail({ street: STREET, house_number: HOUSE })),
        {
          ...detail({ street: STREET, house_number: HOUSE }),
          status: 'cancelled',
          ended_at: '2026-10-06T16:30:00.000Z',
          reason_code: 'kunde_abgesagt',
        },
      ],
    });
    renderWithDecisions(api, decisions({ status: 'notice_changed', notice: changed }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(announced()).toContain('Bestellung ist storniert.'));
    expect(announced()).not.toContain('schon entschieden');
    await historySettled();
  });

  it('the order is gone on the re-read: the notice closes and says „Bestellung nicht mehr gefunden.“, not „schon entschieden“', async () => {
    const changed = { ...NOTICE, notice_seq: 9 } as const;
    const { api } = makeApi({
      details: [
        withNotice(detail({ street: STREET, house_number: HOUSE })),
        { status: 'not_found' },
      ],
    });
    renderWithDecisions(api, decisions({ status: 'notice_changed', notice: changed }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(announced()).toContain('Bestellung nicht mehr gefunden.'));
    expect(announced()).not.toContain('schon entschieden');
    await historySettled();
  });

  describe('„Bestellung stornieren“ from the notice', () => {
    async function cancelFromNotice(
      answer: Awaited<ReturnType<OrdersApi['cancelOrder']>>,
      reRead: OrderDetail | GetOrderDetailResult | 'held' = detail(),
    ) {
      const { api, detailCalls } = makeApi({
        details: [
          withNotice(detail({ street: STREET, house_number: HOUSE })),
          reRead === 'held' ? detail() : reRead,
        ],
      });
      const cancelOrder = vi.fn(async (_id: string, _body: CancelOrderBody) => answer);
      // `held`: Jedes Neulesen nach dem ersten wartet, bis der Test es freigibt.
      const held: ((result: GetOrderDetailResult) => void)[] = [];
      const getOrderDetail: OrdersApi['getOrderDetail'] = (id) => {
        if (reRead !== 'held' || detailCalls.count === 0) return api.getOrderDetail(id);
        detailCalls.count += 1;
        return new Promise((resolve) => held.push(resolve));
      };
      const withCancel: OrdersApi = { ...api, cancelOrder, getOrderDetail };
      renderWithDecisions(withCancel, decisions().api);
      await openDetailAllowingNotice();
      const notice = await screen.findByRole('alertdialog');
      fireEvent.click(within(notice).getByRole('button', { name: 'Bestellung stornieren' }));
      const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` });
      await historySettled();
      const release = (result: GetOrderDetailResult) => held.splice(0).forEach((r) => r(result));
      return { cancelOrder, sheet, detailCalls, release };
    }

    async function sendUnclearCancel(
      sheet: HTMLElement,
      cancelOrder: { mock: { calls: unknown[] } },
    ) {
      fireEvent.click(
        within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
      );
      fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
      await waitFor(() => expect(cancelOrder.mock.calls).toHaveLength(1));
    }

    it('runs the existing cancel with reason and key; the notice is gone and the outcome said once', async () => {
      const { cancelOrder, sheet } = await cancelFromNotice({
        status: 'ok',
        changed: true,
        printOutcome: 'withdrawn',
      });
      const said = `Bestellung ${NUMBER} storniert. Der Bon wird nicht gedruckt.`;

      fireEvent.click(
        within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
      );
      const send = within(sheet).getByRole('button', { name: 'Stornieren' });
      fireEvent.click(send);
      fireEvent.click(send);

      await waitFor(() => expect(cancelOrder).toHaveBeenCalledTimes(1));
      expect(cancelOrder.mock.calls[0]?.[1]).toMatchObject({
        idempotency_key: expect.any(String),
      });
      await waitFor(() => expect(announced()).toContain(said));
      expect(announced().split(said)).toHaveLength(2);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await historySettled();
    });

    // Der Storno kann angekommen sein: Das Detail liest neu, damit „Zurück“ keinen veralteten Hinweis zurückbringt.
    it('no answer for sure: the cancel sheet stays with its way back; the detail is read again, no stale notice after it', async () => {
      const { cancelOrder, sheet, detailCalls } = await cancelFromNotice({ status: 'network' });
      const readsBefore = detailCalls.count;

      fireEvent.click(
        within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
      );
      fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

      await waitFor(() => expect(cancelOrder).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(detailCalls.count).toBeGreaterThan(readsBefore));
      expect(sheet.isConnected).toBe(true);
      expect(within(sheet).getByRole('button', { name: 'Zurück' })).toBeTruthy();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
      await historySettled();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('no answer for sure and „Zurück“ before the detail is read again: no notice from the old read', async () => {
      const { cancelOrder, sheet, detailCalls, release } = await cancelFromNotice(
        { status: 'network' },
        'held',
      );
      const readsBefore = detailCalls.count;

      await sendUnclearCancel(sheet, cancelOrder);
      await waitFor(() => expect(detailCalls.count).toBeGreaterThan(readsBefore));
      fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
      await historySettled();

      expect(screen.queryByRole('alertdialog')).toBeNull();
      await act(async () => {
        release({ status: 'ok', order: detail() });
        await Promise.resolve();
      });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('no answer for sure and reading the detail again fails: „Zurück“ brings no stale notice', async () => {
      const { cancelOrder, sheet, detailCalls } = await cancelFromNotice(
        { status: 'network' },
        { status: 'network' },
      );
      const readsBefore = detailCalls.count;

      await sendUnclearCancel(sheet, cancelOrder);
      await waitFor(() => expect(detailCalls.count).toBeGreaterThan(readsBefore));
      fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
      await historySettled();

      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('offline: the choice says why it cannot cancel, in the notice; after reconnecting it opens the cancel sheet', async () => {
      const { api } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
      });
      const { reconnect } = renderWithDecisions(api, decisions().api);
      await openDetailAllowingNotice();
      await screen.findByRole('alertdialog');
      reconnect('offline');
      const notice = screen.getByRole('alertdialog');
      const cancel = within(notice).getByRole('button', { name: 'Bestellung stornieren' });
      const reason = commandBlockedReason('offline') ?? '';

      expect(cancel.getAttribute('aria-disabled')).toBe('true');
      const why = document.getElementById(cancel.getAttribute('aria-describedby') ?? '');
      expect(why?.textContent).toBe(reason);
      fireEvent.click(cancel);

      await waitFor(() => expect(within(notice).getByRole('status').textContent).toContain(reason));
      expect(screen.queryByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` })).toBeNull();

      reconnect('online');
      fireEvent.click(within(notice).getByRole('button', { name: 'Bestellung stornieren' }));
      expect(
        await screen.findByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` }),
      ).toBeTruthy();
      await historySettled();
    });

    it('history: the cancel sheet takes the place of the notice entry; after the choice one back closes the detail', async () => {
      const { api } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE })), detail()],
      });
      renderWithDecisions(api, decisions().api);
      await openDetailAllowingNotice();
      const notice = await screen.findByRole('alertdialog');
      await historySettled();
      const withNoticeEntries = window.history.length;

      fireEvent.click(within(notice).getByRole('button', { name: 'Bestellung stornieren' }));
      const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` });
      await historySettled();
      // Kein verwaister Eintrag des Hinweises unter dem Grund-Blatt.
      expect(window.history.length).toBe(withNoticeEntries);

      fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
      const again = await screen.findByRole('alertdialog');
      await historySettled();
      fireEvent.click(within(again).getByRole('button', { name: 'Fahrer anders informiert' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      await historySettled();

      await act(async () => {
        window.history.back();
        await historySettled();
      });

      expect(screen.queryByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBeNull();
    });

    // Storno aus dem Hinweis, alles im selben Zug: Der Rücksprung des Hinweises ist noch unterwegs, als die Antwort kommt.
    // `from`: Das Detail öffnete eine Zeile (eigener Eintrag) oder die Adresse (Eintrag ohne Zustand, wie aus „Heute“).
    async function cancelWhileStepBack(from: 'row' | 'address') {
      const { api } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE })), detail()],
      });
      const cancelOrder = vi.fn(
        async (_id: string, _body: CancelOrderBody): Promise<OrderCommandResult> => ({
          status: 'ok',
          changed: true,
          printOutcome: 'withdrawn',
        }),
      );
      // Ein Eintrag ohne Bestellung unter der Seite: Ein Zurück landet auf ihm, nicht auf Resten anderer Tests.
      window.history.pushState({ below: 1 }, '', '/');
      if (from === 'row') window.history.pushState({ page: 1 }, '', '/');
      else window.history.pushState(null, '', urlWithOrderAt('/', ID));
      renderWithDecisions({ ...api, cancelOrder }, decisions().api);
      if (from === 'row') await openDetailAllowingNotice();
      const notice = await screen.findByRole('alertdialog');
      await historySettled();

      fireEvent.click(within(notice).getByRole('button', { name: 'Bestellung stornieren' }));
      const sheet = screen.getByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` });
      fireEvent.click(
        within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
      );
      fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(cancelOrder).toHaveBeenCalledTimes(1);
    }

    const detailSheet = () =>
      screen.queryByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true });

    async function backOpensNothing(): Promise<void> {
      await act(async () => {
        window.history.back();
        await historySettled();
      });
      expect(detailSheet()).toBeNull();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    }

    it('the cancel answer comes while the step back of the notice is still under way: the detail closes for good', async () => {
      await cancelWhileStepBack('row');
      await historySettled();

      expect(detailSheet()).toBeNull();
      expect(window.location.search).not.toContain('order=');
      expect(window.history.state).toEqual({ page: 1 });
      await backOpensNothing();
    });

    it('opened from the address (as from „Heute“): the cancel answer during the step back closes the detail for good', async () => {
      await cancelWhileStepBack('address');
      await historySettled();

      expect(detailSheet()).toBeNull();
      expect(window.location.search).not.toContain('order=');
      await backOpensNothing();
    });

    // Jemand ersetzt den Ausgangseintrag, während das Schließen wartet: Der Rücksprung kommt ohne Marke an. Das
    // Schließen bleibt nicht ewig hängen, und die Zurück-Taste folgt danach wieder der Adresse.
    it('the entry of the step back is replaced while the close waits: Back still follows the address', async () => {
      await cancelWhileStepBack('row');
      act(() => {
        window.history.replaceState({ replaced: 1 }, '');
        whenSettled(() => undefined);
      });
      await historySettled();

      const consistent = () =>
        expect(detailSheet() !== null).toBe(window.location.search.includes('order='));
      consistent();
      await act(async () => {
        window.history.back();
        await historySettled();
      });
      consistent();
      await act(async () => {
        window.history.forward();
        await historySettled();
      });
      consistent();
    });

    it('opening an order while the closing step still waits: its detail stays, one Back closes it, nothing old comes back', async () => {
      await cancelWhileStepBack('row');
      // Das Schließen wartet noch: Das Blatt ist zu, sein Eintrag steht aber noch im Verlauf.
      expect(detailSheet()).toBeNull();
      expect(window.location.search).toContain('order=');
      fireEvent.click(screen.getByRole('button', { name: `Bestellung ${NUMBER} öffnen` }));
      await historySettled();

      expect(detailSheet()).not.toBeNull();
      expect(window.location.search).toContain('order=');
      await act(async () => {
        window.history.back();
        await historySettled();
      });
      expect(detailSheet()).toBeNull();
      expect(window.history.state).toEqual({ page: 1 });
      await backOpensNothing();
    });

    it('the view goes away while the entry of the cancel sheet still waits for the step back: no entry comes after it', async () => {
      const { api } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
      });
      const { unmount } = renderWithDecisions(api, decisions().api);
      await openDetailAllowingNotice();
      const notice = await screen.findByRole('alertdialog');
      await historySettled();

      fireEvent.click(within(notice).getByRole('button', { name: 'Bestellung stornieren' }));
      unmount();
      await historySettled();

      expect(isEndLayerEntry(window.history.state)).toBe(false);
    });

    it('back from the cancel sheet: the notice is there again, nothing was sent', async () => {
      const { cancelOrder, sheet } = await cancelFromNotice({
        status: 'ok',
        changed: true,
        printOutcome: 'withdrawn',
      });

      fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

      expect(await screen.findByRole('alertdialog', { name: 'Adresse geändert' })).toBeTruthy();
      expect(cancelOrder).not.toHaveBeenCalled();
      await historySettled();
    });

    // Der Hinweis kommt für diese Bestellung wieder: Der Fokus springt nicht erst auf „Schließen“ darunter.
    it('back from the cancel sheet: the focus goes straight to the question of the notice', async () => {
      const { sheet } = await cancelFromNotice({
        status: 'ok',
        changed: true,
        printOutcome: 'withdrawn',
      });
      const focused: HTMLElement[] = [];
      const record = (event: FocusEvent) => {
        if (event.target instanceof HTMLElement) focused.push(event.target);
      };
      document.addEventListener('focusin', record);
      try {
        fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
        const notice = await screen.findByRole('alertdialog');
        const asked = within(notice).getByText(/Fahrer-Bon (neu )?drucken\?/);
        await waitFor(() => expect(document.activeElement).toBe(asked));
        await historySettled();
      } finally {
        document.removeEventListener('focusin', record);
      }

      expect(focused.map((node) => node.textContent?.trim())).not.toContain('Schließen');
    });
  });

  it('no answer for sure: the way out closes the notice, the request stays and the notice comes back', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions({ status: 'unclear', cause: 'connection' }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    expect(
      await within(notice).findByText(/Keine Verbindung, Fahrer bitte selbst informieren/),
    ).toBeTruthy();

    fireEvent.click(within(notice).getByRole('button', { name: 'Weiter' }));

    const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    // Unklar ist nicht „sicher nicht protokolliert“. Die Aufforderung steht still im Blatt: Der Dialog hat sie gesagt.
    const request = within(sheet).getByText(
      'Nicht sicher, ob die Wahl angekommen ist. Fahrer bitte selbst informieren.',
    );
    expect(request.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
    expect(sheet.textContent).not.toContain('konnte nicht protokolliert werden');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDetailAllowingNotice();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
  });

  it.each([
    ['recorded', { status: 'recorded' }, false],
    ['settled elsewhere', { status: 'refused', error: 'nothing_to_decide' }, true],
  ] as const)(
    '%s: the list is read again quietly, so its mark goes',
    async (_name, outcome, onward) => {
      const { api, listCalls } = makeApi({
        details: [withNotice(detail({ street: STREET, house_number: HOUSE })), detail()],
      });
      renderWithDecisions(api, decisions(outcome).api);
      await openDetail();
      const notice = await screen.findByRole('alertdialog');
      const before = listCalls.count;

      fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
      if (onward) fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

      await waitFor(() => expect(listCalls.count).toBeGreaterThan(before));
      await historySettled();
    },
  );

  it('after „Weiter“ the outcome is not announced a second time', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions({ status: 'not_found' }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    const live = [...document.querySelectorAll('[role="status"], [role="alert"]')].filter(
      (region) => !region.closest('[role="dialog"]'),
    );
    expect(live.map((region) => region.textContent ?? '').join(' ')).not.toContain(
      'Die Wahl konnte nicht protokolliert werden.',
    );
    await historySettled();
  });

  it('a notice the detail reports while another layer is open is offered once that layer closes', async () => {
    const { api, detailCalls } = makeApi({
      details: [detail(), withNotice(detail({ street: STREET, house_number: HOUSE }))],
      answers: [{ status: 'network' }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);
    // Der Ausgang ist unklar: Das Detail darunter lädt neu und meldet den Hinweis, das Blatt bleibt offen.
    await waitFor(() => expect(detailCalls.count).toBe(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    expect(await screen.findByRole('alertdialog', { name: 'Adresse geändert' })).toBeTruthy();
    await historySettled();
  });

  it('when the way to record the choice goes away, the notice layer closes instead of leaving the page out of reach', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    const view = renderWithDecisions(api, decisions().api);
    await openDetail();
    await screen.findByRole('alertdialog');
    const unused = () => Promise.resolve({ status: 'error' as const });

    view.rerender(
      <OrdersView
        api={api}
        timezone="Europe/Berlin"
        businessDay="2026-10-06"
        onSessionExpired={() => undefined}
        amend={{
          orders: {
            amendOrder: async () => ({ status: 'unclear' }),
            changeOrderNote: unused,
            getOrderTime: unused,
            rescheduleOrder: unused,
          },
          ordering: {
            getMenu: unused,
            getDeliveryPlaces: unused,
            previewOrder: unused,
            searchMenu: unused,
            searchStreets: unused,
            createOrder: async () => ({ status: 'unclear' }),
            getOrderDetail: () => api.getOrderDetail(ID),
          },
        }}
      />,
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const sheet = screen.getByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true });
    expect(sheet.closest('[inert]')).toBeNull();
    expect(sheet.textContent).toContain('Den Fahrer bitte selbst informieren.');
    // Mit dem Hinweis geht auch sein Eintrag im Verlauf.
    await historySettled();
    expect(isNewOrderSheetEntry(window.history.state)).toBe(false);
  });

  it('settled elsewhere: after „Weiter“ the overview shows no second message with the same words', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions({ status: 'refused', error: 'nothing_to_decide' }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.querySelector('.toast')?.textContent ?? '').not.toContain(
      'Für diese Bestellung ist schon entschieden.',
    );
    await historySettled();
  });

  it('reloaded while the notice stood: after the choice and closing the detail, Back does not open it again', async () => {
    // Vor dem Neuladen: das Blatt der Bestellung und darüber der Eintrag des Pflicht-Hinweises.
    window.history.replaceState(null, '', '/');
    window.history.pushState({ order: ID }, '', `/?order=${ID}`);
    window.history.pushState({ fluvoSheet: 'before-reload' }, '');
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE })), detail()],
    });
    renderWithDecisions(api, decisions().api);
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await historySettled();
    const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });

    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await historySettled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.queryByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true })).toBeNull();
  });

  it('the back gesture closes neither the notice nor the detail under it', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions().api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    expect(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true })).toBeTruthy();
  });

  it('two quick back gestures close neither the notice nor the detail under it', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions().api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    await historySettled();

    await act(async () => {
      window.history.back();
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    expect(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}`, hidden: true })).toBeTruthy();
  });

  // Wie Escape gehört die Zurück-Geste dann der Anmeldung: Der Hinweis hält sie nicht fest.
  it('after the session expired on a choice the notice no longer holds the back gesture', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions({ status: 'session_expired' }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    await historySettled();
    expect(isNewOrderSheetEntry(window.history.state)).toBe(true);

    fireEvent.click(within(notice).getByRole('button', { name: 'Drucken' }));
    await waitFor(() => expect(isNewOrderSheetEntry(window.history.state)).toBe(false));
    await historySettled();

    await act(async () => {
      window.history.back();
      await historySettled();
    });
    expect(isNewOrderSheetEntry(window.history.state)).toBe(false);
    expect(within(notice).getByRole('status').textContent).not.toContain('Erst');
  });

  it('the back gesture says in the notice what is needed: a choice', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions().api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');

    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    await waitFor(() =>
      expect(within(notice).getByRole('status').textContent).toContain(
        // Die Übersicht bietet auch „Bestellung stornieren“; die Aufforderung nennt, was dasteht.
        'Erst wählen: Drucken, Fahrer anders informiert oder Bestellung stornieren.',
      ),
    );
  });

  it('after a choice not recorded, closing and opening the detail again asks again', async () => {
    const { api } = makeApi({
      details: [withNotice(detail({ street: STREET, house_number: HOUSE }))],
    });
    renderWithDecisions(api, decisions({ status: 'not_found' }).api);
    await openDetail();
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));
    const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const again = await openDetailAllowingNotice();

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(again.textContent).not.toContain('Die Wahl konnte nicht protokolliert werden.');
  });

  it('without a notice the completion ends as before', async () => {
    const { api } = makeApi({
      details: [detail(), detail({ street: STREET, house_number: HOUSE })],
      answers: [{ status: 'ok', changed: true }],
    });
    renderWithDecisions(api, decisions().api);
    const sheet = await openAddressSheet();
    await fillAndSave(sheet);

    await waitFor(() =>
      expect(announced()).toContain(`Adresse von Bestellung ${NUMBER} nachgetragen.`),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
