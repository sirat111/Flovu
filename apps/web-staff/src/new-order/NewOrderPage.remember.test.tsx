import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  phoneKeyOf,
  RememberedCustomerSchema,
  type CreateOrderBody,
  type OrderingMenu,
  type OrderQuoteDraft,
  type RememberedCustomer,
} from '@fluvo/schemas';
import type {
  NewOrderApi,
  PreviewOrderResult,
  SearchRememberedCustomerResult,
} from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage } from './NewOrderPage';
import { addItem, createDraft, setStep, type DraftEdit, type OrderDraft } from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Seite „Neue Bestellung“: „Adresse merken?“ und der gemerkte Kunde unter der Rufnummer (ADR 0066, FA-05 T1–T3,
// Prototyp annahme-bestellung `s-merken`, `t-phone-sug`). Die Frage steht nur bei einer Lieferung, und nur wenn eine
// Straße eingetragen ist; „Ja, merken“ und „Nein“ gehen als `remember_customer` mit. Bleibt sie offen, nennt der
// erste Tipp auf „Bestellung anlegen“ sie im Blatt, „Trotzdem anlegen“ legt mit `not_asked` an. Ist die Rufnummer
// lang genug, fragt die Seite nach einer Tipp-Pause einmal je Nummer `POST /api/customers/search` — nur online.
// Ein Treffer steht als Vorschlag unter der Rufnummer (Liste, mit Tipp und Tastatur wählbar); ihn zu übernehmen
// füllt Name und Adresse, wählt die Zone und setzt „merken“ auf Ja. Nichts davon landet in Adresse, Verlauf oder
// Browser-Speicher. Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const PREVIEW_DELAY_MS = 400;
const CUSTOMER_DELAY_MS = 500;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000301';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000342';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const FUNGHI = 'Pizza Funghi (erfunden)';

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: FUNGHI,
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const ALTDORF_ID = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    { zone_id: ALTDORF_ID, name: 'Altdorf (erfunden)', postal_code: '99911' },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
      name: 'Teststadt-Mitte (erfunden)',
      postal_code: '99910',
    },
  ],
  incomplete: [],
}).places;

const PHONE = '+49 30 23125 503';
// Dieselbe Nummer in anderer Schreibweise: gleicher Suchschlüssel.
const PHONE_OTHER_SPELLING = '030 23125-503';
const NAME = 'Testkundin Gemerkt (erfunden)';
const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';
const FLOOR = '2. OG (erfunden)';

const REMEMBERED: RememberedCustomer = RememberedCustomerSchema.parse({
  id: '0c5c0c5c-0c5c-4c5c-8c5c-000000000003',
  name: NAME,
  phone_display: PHONE,
  street: STREET,
  house_number: HOUSE,
  postal_code: '99911',
  city_district: 'Altdorf (erfunden)',
  floor: FLOOR,
});

const SECTION_TEXT =
  'Den Kunden fragen. Nur bei Ja werden Rufnummer, Name und Adresse beim Restaurant gespeichert, vorerst 24 Monate.';
const KNOWN_SECTION_TEXT =
  'Bekannter Kunde, schon gemerkt: Ja aktualisiert den Eintrag, Nein lässt ihn unverändert.';
const NOT_ASKED_TEXT = 'Nicht gefragt: wird nicht gemerkt.';
// Nach der Übernahme einzeilig: Name und Adresse stehen sichtbar in den Feldern.
const TAKEN_OVER_HINT = 'Gemerkter Kunde übernommen.';
const INCOMPLETE_HINT = 'Ist die Rufnummer vollständig, erscheint ein gemerkter Kunde.';

function quoteLines(draft: OrderQuoteDraft) {
  return draft.items.map((item) => ({
    item_name: FUNGHI,
    item_number: '23',
    variant_name: 'groß',
    quantity: item.quantity,
    unit_price_cents: 1150,
    tax_rate: 'reduced',
    piece_total_cents: 1150,
    line_total_cents: 1150,
    tax_cents: 0,
    options_snapshot: [],
    ...LINE_WITHOUT_REMOVALS,
  }));
}

function accepted(draft: OrderQuoteDraft): PreviewOrderResult {
  const goods = {
    ok: true,
    lines: quoteLines(draft),
    item_totals: itemTotalsFor(draft.items, () => 1150),
    subtotal_cents: 1150,
    tax_cents: 0,
  };
  const time = { now: { open: true }, requested: null };
  const preview =
    draft.order_type === 'delivery'
      ? OrderPreviewResponseSchema.parse({
          quote: {
            open: true,
            order_type: 'delivery',
            delivery: {
              ok: true,
              terms: {
                zone_id: ALTDORF_ID,
                zone_name: 'Zone Altdorf (erfunden)',
                delivery_fee_cents: 200,
                min_order_cents: 1000,
                delivery_time_minutes: 40,
              },
            },
            goods,
            charge: {
              kind: 'delivery',
              computed_total_cents: 1350,
              exceeds_limits: false,
              minimum_order_shortfall_cents: 0,
            },
          },
          verdict: { ok: true },
          contact_name_expected: true,
          time: { ...time, raster_minutes: [20, 40], preselected_minutes: 40 },
          manual_total: null,
        })
      : OrderPreviewResponseSchema.parse({
          quote: {
            open: true,
            order_type: draft.order_type,
            goods,
            charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
          },
          verdict: { ok: true },
          contact_name_expected: true,
          time: { ...time, raster_minutes: [], preselected_minutes: null },
          manual_total: null,
        });
  return { status: 'ok', preview };
}

// --- API-Double ----------------------------------------------------------------------------------

interface FakeApi {
  readonly api: NewOrderApi;
  readonly searchCalls: string[];
  readonly searchSignals: (AbortSignal | undefined)[];
  readonly createCalls: CreateOrderBody[];
}

// Der Server findet nur den genauen Treffer auf die ganze Nummer (gleicher Schlüssel).
function exactMatch(phone: string): SearchRememberedCustomerResult {
  return {
    status: 'ok',
    customer: phoneKeyOf(phone) === phoneKeyOf(PHONE) ? REMEMBERED : null,
  };
}

// Antwortet erst, wenn die Anfrage abgebrochen wird — dann mit `aborted`, wie die API.
function untilAborted(signal: AbortSignal | undefined): Promise<SearchRememberedCustomerResult> {
  return new Promise((resolve) => {
    signal?.addEventListener('abort', () => resolve({ status: 'aborted' }));
  });
}

function fakeApi(
  search: (
    phone: string,
    call: number,
    signal: AbortSignal | undefined,
  ) => SearchRememberedCustomerResult | Promise<SearchRememberedCustomerResult> = exactMatch,
): FakeApi {
  const searchCalls: string[] = [];
  const searchSignals: (AbortSignal | undefined)[] = [];
  const createCalls: CreateOrderBody[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: PLACES, incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(draft) {
      return accepted(draft);
    },
    async createOrder(body) {
      createCalls.push(body);
      return { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
    async searchRememberedCustomer(phone, signal) {
      searchCalls.push(phone);
      searchSignals.push(signal);
      return search(phone, searchCalls.length, signal);
    },
  };
  return { api, searchCalls, searchSignals, createCalls };
}

// --- Seite mit gehaltenem Entwurf ----------------------------------------------------------------

function DraftHolder({
  api,
  initialDraft,
  connection,
  onSessionExpired,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection: ConnectionStatus;
  readonly onSessionExpired: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  useEffect(() => {
    heldDraft = draft;
  }, [draft]);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      connection={connection}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        commit(next);
        return true;
      }}
      onDraftUpdate={(id, update) => {
        const current = draftRef.current;
        if (current.id !== id) return;
        const next = update(current);
        if (next !== current) commit(next);
      }}
      onBeginSend={(id, expected, sending) => {
        if (draftRef.current.id !== id || draftRef.current !== expected) return false;
        commit(sending);
        return true;
      }}
      previewDelayMs={PREVIEW_DELAY_MS}
      customerSearchDelayMs={CUSTOMER_DELAY_MS}
      onSessionExpired={onSessionExpired}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

let heldDraft: OrderDraft | null = null;

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Bestellart mit einer Position, im Schritt „Kunde“.
function draftOf(orderType: OrderDraft['orderType']): OrderDraft {
  return setStep(
    ok(addItem(createDraft(DRAFT_ID, orderType), FUNGHI_ID, FUNGHI_LARGE)),
    'customer',
  );
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderPage(
  fake: FakeApi,
  opts: {
    readonly orderType?: OrderDraft['orderType'];
    readonly connection?: ConnectionStatus;
    readonly onSessionExpired?: () => void;
  } = {},
): Promise<void> {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={draftOf(opts.orderType ?? 'delivery')}
      connection={opts.connection ?? 'online'}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
  await advance(PREVIEW_DELAY_MS);
}

function typeInto(el: HTMLElement, value: string): void {
  fireEvent.change(el, { target: { value } });
}

function phoneInput(): HTMLInputElement {
  const field = screen.getByLabelText(/^Rufnummer/);
  if (!(field instanceof HTMLInputElement)) throw new Error('Rufnummer ist kein Eingabefeld');
  return field;
}

function nameField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: /^Name/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('Name ist kein Eingabefeld');
  return field;
}

function streetField(): HTMLInputElement {
  const field = screen.getByLabelText(/^Straße/);
  if (!(field instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
  return field;
}

function houseField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: /^Hausnummer/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('Hausnummer ist kein Eingabefeld');
  return field;
}

function floorField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: /^Stockwerk/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('Stockwerk ist kein Eingabefeld');
  return field;
}

function zoneField(): HTMLSelectElement {
  const field = screen.getByRole('combobox', { name: 'Zone' });
  if (!(field instanceof HTMLSelectElement)) throw new Error('Zone ist keine Auswahl');
  return field;
}

function chooseZone(name: string): void {
  const option = Array.from(zoneField().options).find((o) => o.textContent?.startsWith(name));
  if (option === undefined) throw new Error(`Zone „${name}“ nicht angeboten`);
  fireEvent.change(zoneField(), { target: { value: option.value } });
}

function chosenZone(): string {
  return zoneField().selectedOptions[0]?.textContent ?? '';
}

function rememberGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Adresse merken?' });
}

function rememberButton(label: 'Ja, merken' | 'Nein'): HTMLElement {
  return within(rememberGroup()).getByRole('button', { name: label });
}

function createButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function suggestionList(): HTMLElement | null {
  return screen.queryByRole('listbox', { name: 'Gemerkter Kunde' });
}

function statusTexts(): string {
  return screen
    .getAllByRole('status')
    .map((region) => region.textContent ?? '')
    .join(' ');
}

// Lieferung mit Zone, Straße und Hausnummer; danach wartet die Vorschau ihre Tipp-Pause ab.
async function fillDelivery(): Promise<void> {
  chooseZone('Altdorf (erfunden)');
  typeInto(streetField(), STREET);
  typeInto(houseField(), HOUSE);
  typeInto(nameField(), NAME);
  await advance(PREVIEW_DELAY_MS);
}

async function create(): Promise<void> {
  fireEvent.click(createButton());
  await advance();
}

async function typePhone(value: string): Promise<void> {
  typeInto(phoneInput(), value);
  await advance(CUSTOMER_DELAY_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
  localStorage.clear();
  sessionStorage.clear();
  heldDraft = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('„Adresse merken?“ bei einer Lieferung', () => {
  it('steht erst da, wenn eine Straße eingetragen ist, mit Hinweis und den Knöpfen „Ja, merken“ und „Nein“', async () => {
    await renderPage(fakeApi());

    expect(screen.queryByRole('group', { name: 'Adresse merken?' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Adresse merken?' })).toBeNull();

    typeInto(streetField(), STREET);
    await advance();

    expect(screen.getByRole('heading', { level: 2, name: 'Adresse merken?' })).toBeDefined();
    expect(rememberButton('Ja, merken').getAttribute('aria-pressed')).toBe('false');
    expect(rememberButton('Nein').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('tabpanel').textContent).toContain(SECTION_TEXT);

    typeInto(streetField(), '');
    await advance();
    expect(screen.queryByRole('group', { name: 'Adresse merken?' })).toBeNull();
  });

  it('steht bei Abholung und Mitnehmen nicht da, und der Body trägt keine Antwort', async () => {
    const fake = fakeApi();
    await renderPage(fake, { orderType: 'pickup' });
    expect(screen.queryByRole('group', { name: 'Adresse merken?' })).toBeNull();
    expect(screen.queryByText(/Adresse merken/)).toBeNull();

    typeInto(nameField(), NAME);
    typeInto(phoneInput(), '23125 504');
    await advance(PREVIEW_DELAY_MS);
    await create();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('remember_customer');
  });

  it('„Ja, merken“ schickt yes, ohne Rückfrage', async () => {
    const fake = fakeApi(() => ({ status: 'ok', customer: null }));
    await renderPage(fake);
    await typePhone(PHONE);
    await fillDelivery();

    fireEvent.click(rememberButton('Ja, merken'));
    await advance();
    expect(rememberButton('Ja, merken').getAttribute('aria-pressed')).toBe('true');
    expect(rememberButton('Nein').getAttribute('aria-pressed')).toBe('false');
    await create();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    const body = fake.createCalls[0];
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toHaveProperty('remember_customer', 'yes');
  });

  it('„Nein“ schickt no, ohne Rückfrage', async () => {
    const fake = fakeApi(() => ({ status: 'ok', customer: null }));
    await renderPage(fake);
    await typePhone(PHONE);
    await fillDelivery();

    fireEvent.click(rememberButton('Nein'));
    await advance();
    await create();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls[0]).toHaveProperty('remember_customer', 'no');
  });

  it('ohne Antwort nennt der erste Tipp auf „Bestellung anlegen“ die offene Frage; „Trotzdem anlegen“ schickt not_asked', async () => {
    const fake = fakeApi(() => ({ status: 'ok', customer: null }));
    await renderPage(fake);
    await typePhone(PHONE);
    await fillDelivery();

    await create();

    const sheet = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    expect(within(sheet).getByRole('list').textContent).toBe(NOT_ASKED_TEXT);
    expect(fake.createCalls).toHaveLength(0);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toHaveProperty('remember_customer', 'not_asked');
  });

  it('„Zurück zum Ausfüllen“ führt auf „Ja, merken“ und nennt die offene Frage an der Gruppe, bis sie beantwortet ist', async () => {
    const fake = fakeApi(() => ({ status: 'ok', customer: null }));
    await renderPage(fake);
    await typePhone(PHONE);
    await fillDelivery();
    await create();

    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(rememberButton('Ja, merken'));
    expect(descriptionOf(rememberGroup())).toContain(NOT_ASKED_TEXT);
    expect(fake.createCalls).toHaveLength(0);

    fireEvent.click(rememberButton('Nein'));
    await advance();

    expect(descriptionOf(rememberGroup())).not.toContain(NOT_ASKED_TEXT);
  });

  it('ohne Straße fehlt die Frage auch im Blatt, und der Body trägt not_asked', async () => {
    const fake = fakeApi(() => ({ status: 'ok', customer: null }));
    await renderPage(fake);
    await typePhone(PHONE);
    chooseZone('Altdorf (erfunden)');
    typeInto(nameField(), NAME);
    await advance(PREVIEW_DELAY_MS);

    await create();
    const sheet = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    expect(sheet.textContent).not.toContain(NOT_ASKED_TEXT);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls[0]).toHaveProperty('remember_customer', 'not_asked');
  });
});

describe('Gemerkter Kunde unter der Rufnummer', () => {
  it('fragt nach der Tipp-Pause einmal mit der ganzen Nummer und zeigt den Treffer als Vorschlag', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    typeInto(phoneInput(), PHONE);
    await advance(CUSTOMER_DELAY_MS - 1);
    expect(fake.searchCalls).toHaveLength(0);
    await advance(1);

    expect(fake.searchCalls).toEqual([PHONE]);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    const option = within(list).getByRole('option');
    expect(option.textContent).toContain(NAME);
    expect(option.textContent).toContain(`${STREET} ${HOUSE}`);
    expect(option.textContent).toContain('Altdorf (erfunden)');
    expect(phoneInput().getAttribute('role')).toBe('combobox');
    expect(phoneInput().getAttribute('aria-expanded')).toBe('true');
    expect(phoneInput().getAttribute('aria-controls')).toBe(list.id);
    expect(descriptionOf(phoneInput())).toContain(
      'Gemerkten Kunden antippen, um Name und Adresse zu übernehmen.',
    );
  });

  it('sagt den Vorschlag an, ohne Nummer, Name oder Adresse', async () => {
    await renderPage(fakeApi());
    await typePhone(PHONE);

    expect(statusTexts()).toContain('Gemerkter Kunde gefunden.');
    expect(statusTexts()).not.toContain('23125');
    expect(statusTexts()).not.toContain(NAME);
    expect(statusTexts()).not.toContain(STREET);
  });

  it('fragt bei wenigen Ziffern nicht und zeigt zu einer Teilnummer keinen Vorschlag', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typePhone('2312');
    expect(fake.searchCalls).toHaveLength(0);

    await typePhone('23125');
    expect(fake.searchCalls).toEqual(['23125']);
    expect(suggestionList()).toBeNull();
    expect(phoneInput().getAttribute('role')).toBeNull();
    expect(phoneInput().getAttribute('aria-expanded')).toBeNull();
    expect(descriptionOf(phoneInput())).toContain(INCOMPLETE_HINT);
  });

  it('nimmt den Satz zur vollständigen Nummer weg, sobald die Rufnummer verlassen ist, und zeigt ihn beim nächsten Tippen wieder', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typePhone('+49 30 23125 504');
    expect(fake.searchCalls).toEqual(['+49 30 23125 504']);
    expect(screen.queryByText(INCOMPLETE_HINT)).not.toBeNull();

    fireEvent.focusOut(phoneInput(), { relatedTarget: null });
    await advance();

    expect(screen.queryByText(INCOMPLETE_HINT)).toBeNull();
    expect(descriptionOf(phoneInput())).not.toContain(INCOMPLETE_HINT);

    await typePhone('+49 30 23125 505');
    expect(screen.queryByText(INCOMPLETE_HINT)).not.toBeNull();
  });

  it('fragt beim Tippen nicht je Taste, sondern erst nach der Pause', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    for (const value of ['+49 30 231', '+49 30 2312', '+49 30 23125', '+49 30 23125 5', PHONE]) {
      typeInto(phoneInput(), value);
      await advance(100);
    }
    await advance(CUSTOMER_DELAY_MS);

    expect(fake.searchCalls).toEqual([PHONE]);
  });

  it('fragt dieselbe Nummer in anderer Schreibweise nicht noch einmal und zeigt den Treffer wieder', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typePhone(PHONE);
    await typePhone('23125');
    expect(suggestionList()).toBeNull();

    await typePhone(PHONE_OTHER_SPELLING);

    expect(fake.searchCalls).toEqual([PHONE, '23125']);
    expect(suggestionList()).not.toBeNull();
  });

  it('fragt offline nicht und zeigt keinen Vorschlag', async () => {
    const fake = fakeApi();
    await renderPage(fake, { connection: 'offline' });

    await typePhone(PHONE);

    expect(fake.searchCalls).toHaveLength(0);
    expect(suggestionList()).toBeNull();
    expect(descriptionOf(phoneInput())).not.toContain(INCOMPLETE_HINT);
  });

  it('zeigt bei einem Fehler still keinen Vorschlag und nennt die Nummer nirgends', async () => {
    const fake = fakeApi(() => ({ status: 'error' }));
    await renderPage(fake);

    await typePhone(PHONE);

    expect(fake.searchCalls).toHaveLength(1);
    expect(suggestionList()).toBeNull();
    expect(screen.queryByRole('alert')?.textContent ?? '').not.toContain('23125');
    expect(statusTexts()).not.toContain('23125');
  });

  it('wartet nach 429 die genannte Frist ab und fragt dann genau einmal neu', async () => {
    const fake = fakeApi((phone, call) =>
      call === 1 ? { status: 'rate_limited', retryAfterSeconds: 5 } : exactMatch(phone),
    );
    await renderPage(fake);

    await typePhone(PHONE);
    expect(fake.searchCalls).toHaveLength(1);
    expect(suggestionList()).toBeNull();

    await advance(4_999);
    expect(fake.searchCalls).toHaveLength(1);
    await advance(1);
    await advance(CUSTOMER_DELAY_MS);
    await advance(CUSTOMER_DELAY_MS);

    expect(fake.searchCalls).toHaveLength(2);
    expect(suggestionList()).not.toBeNull();
  });

  it('bricht eine laufende Suche ab, wenn sich die Nummer ändert, und fragt die neue Nummer', async () => {
    const fake = fakeApi((phone, call, signal) =>
      call === 1 ? untilAborted(signal) : exactMatch(phone),
    );
    await renderPage(fake);
    await typePhone('+49 30 23125 504');
    expect(fake.searchSignals[0]?.aborted).toBe(false);

    await typePhone(PHONE);

    expect(fake.searchCalls).toEqual(['+49 30 23125 504', PHONE]);
    expect(fake.searchSignals[0]?.aborted).toBe(true);
    expect(fake.searchSignals[1]?.aborted).toBe(false);
    expect(suggestionList()).not.toBeNull();
  });

  it('bricht eine laufende Suche ab, wenn die Seite verlassen wird', async () => {
    const fake = fakeApi((_phone, _call, signal) => untilAborted(signal));
    await renderPage(fake);
    await typePhone(PHONE);
    expect(fake.searchSignals[0]?.aborted).toBe(false);

    cleanup();

    expect(fake.searchSignals[0]?.aborted).toBe(true);
  });

  it('meldet eine abgelaufene Sitzung', async () => {
    const expired = vi.fn();
    await renderPage(
      fakeApi(() => ({ status: 'session_expired' })),
      { onSessionExpired: expired },
    );

    await typePhone(PHONE);

    expect(expired).toHaveBeenCalledTimes(1);
    expect(suggestionList()).toBeNull();
  });

  it('übernimmt per Tipp Name und Adresse, wählt die Zone und setzt „merken“ auf Ja', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typePhone(PHONE);

    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    fireEvent.click(within(list).getByRole('option'));
    await advance();

    // Die Ansage kommt mit dem Tipp; danach sagt die Prüfung des Liefergebiets ihren Stand an.
    expect(statusTexts()).toContain(
      'Gemerkter Kunde übernommen. Zone gesetzt: Altdorf (erfunden).',
    );
    expect(statusTexts()).not.toContain(NAME);
    expect(statusTexts()).not.toContain(STREET);
    await advance(PREVIEW_DELAY_MS);

    expect(suggestionList()).toBeNull();
    expect(nameField().value).toBe(NAME);
    expect(streetField().value).toBe(STREET);
    expect(houseField().value).toBe(HOUSE);
    expect(floorField().value).toBe(FLOOR);
    expect(chosenZone()).toContain('Altdorf (erfunden)');
    expect(rememberButton('Ja, merken').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toContain(KNOWN_SECTION_TEXT);
    expect(descriptionOf(phoneInput())).toContain(TAKEN_OVER_HINT);

    await create();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toMatchObject({
      contact_phone: PHONE,
      contact_name: NAME,
      remember_customer: 'yes',
      delivery_address: {
        street: STREET,
        house_number: HOUSE,
        postal_code: '99911',
        city_district: 'Altdorf (erfunden)',
        floor: FLOOR,
      },
    });
  });

  it('übernimmt mit der Tastatur: Pfeil nach unten markiert, Enter übernimmt; Escape schließt nur', async () => {
    await renderPage(fakeApi());
    phoneInput().focus();
    await typePhone(PHONE);

    fireEvent.keyDown(phoneInput(), { key: 'Escape' });
    await advance();
    expect(suggestionList()).toBeNull();
    expect(phoneInput().value).toBe(PHONE);

    typeInto(phoneInput(), `${PHONE} `);
    await advance(CUSTOMER_DELAY_MS);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    const option = within(list).getByRole('option');

    fireEvent.keyDown(phoneInput(), { key: 'ArrowDown' });
    await advance();
    expect(phoneInput().getAttribute('aria-activedescendant')).toBe(option.id);
    expect(option.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(phoneInput(), { key: 'Enter' });
    await advance();

    expect(suggestionList()).toBeNull();
    expect(nameField().value).toBe(NAME);
    expect(document.activeElement).toBe(phoneInput());
  });

  it('zeigt den Satz unter der Rufnummer an der Stelle des Formathinweises, der weiter vorgelesen wird', async () => {
    await renderPage(fakeApi());
    const format = screen.getByText('ohne Vorwahl, z. B. 23125 017');
    expect(format.hidden).toBe(false);

    await typePhone('+49 30 23125 504');
    expect(screen.getByText(INCOMPLETE_HINT).hidden).toBe(false);
    expect(format.hidden).toBe(true);

    await typePhone(PHONE);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    fireEvent.click(within(list).getByRole('option'));
    await advance(PREVIEW_DELAY_MS);
    fireEvent.focusOut(phoneInput(), { relatedTarget: null });
    await advance();

    expect(screen.getByText(TAKEN_OVER_HINT).hidden).toBe(false);
    expect(format.hidden).toBe(true);
    expect(descriptionOf(phoneInput())).toContain('ohne Vorwahl, z. B. 23125 017');
    expect(descriptionOf(phoneInput())).toContain(TAKEN_OVER_HINT);

    typeInto(phoneInput(), '');
    await advance();
    expect(format.hidden).toBe(false);
  });

  it('lässt nach der Übernahme „Nein“ zu', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typePhone(PHONE);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    fireEvent.click(within(list).getByRole('option'));
    await advance(PREVIEW_DELAY_MS);

    fireEvent.click(rememberButton('Nein'));
    await advance();
    await create();

    expect(fake.createCalls[0]).toHaveProperty('remember_customer', 'no');
  });

  it('gilt nach einer anderen Rufnummer nicht mehr als bekannter Kunde', async () => {
    await renderPage(fakeApi());
    await typePhone(PHONE);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    fireEvent.click(within(list).getByRole('option'));
    await advance(PREVIEW_DELAY_MS);

    await typePhone('23125 509');

    expect(descriptionOf(phoneInput())).not.toContain('Bekannter Kunde');
    expect(screen.getByRole('tabpanel').textContent).toContain(SECTION_TEXT);
  });

  it('übernimmt bei Abholung nur den Namen', async () => {
    const fake = fakeApi();
    await renderPage(fake, { orderType: 'pickup' });
    await typePhone(PHONE);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    expect(descriptionOf(phoneInput())).toContain(
      'Gemerkten Kunden antippen, um den Namen zu übernehmen.',
    );

    fireEvent.click(within(list).getByRole('option'));
    await advance(PREVIEW_DELAY_MS);

    expect(nameField().value).toBe(NAME);
    expect(descriptionOf(phoneInput())).toContain(TAKEN_OVER_HINT);
    await create();
    expect(fake.createCalls[0]).not.toHaveProperty('remember_customer');
    expect(fake.createCalls[0]).not.toHaveProperty('delivery_address');
  });

  it('legt Nummer, Name und Adresse nirgends dauerhaft ab: weder Adresse noch Verlauf noch Browser-Speicher', async () => {
    const open = vi.fn();
    vi.stubGlobal('indexedDB', { open, deleteDatabase: vi.fn() });
    const fake = fakeApi();
    await renderPage(fake);
    await typePhone(PHONE);
    const list = suggestionList();
    if (list === null) throw new Error('kein Vorschlag');
    fireEvent.click(within(list).getByRole('option'));
    await advance(PREVIEW_DELAY_MS);
    fireEvent.click(rememberButton('Ja, merken'));
    await create();

    expect(fake.createCalls).toHaveLength(1);
    expect(open).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain('23125');
    expect(window.location.href).not.toContain('erfunden');
    expect(JSON.stringify(window.history.state ?? null)).not.toContain('23125');
    expect(JSON.stringify(window.history.state ?? null)).not.toContain('erfunden');
    // Nach dem Anlegen hält der Entwurf keine Kundenangaben mehr.
    expect(JSON.stringify(heldDraft)).not.toContain(NAME);
  });

  it('zeigt bei Mitnehmen keine Rufnummer und fragt nichts', async () => {
    const fake = fakeApi();
    await renderPage(fake, { orderType: 'takeaway' });

    expect(screen.queryByLabelText(/^Rufnummer/)).toBeNull();
    expect(fake.searchCalls).toHaveLength(0);
  });
});
