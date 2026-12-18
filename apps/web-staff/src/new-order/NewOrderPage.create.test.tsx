import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreateOrderBodySchema,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_POSITION_QUANTITY,
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type OrderDetail,
  type OrderingMenu,
  type OrderQuoteDraft,
  type OrderType,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { GetOrderDetailResult } from '../api/orders';
import { formatBusinessDay, formatCents } from '../orders/format';
import { historySettled } from '../../test/history-settle';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  submitDraft,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { LINE_WITHOUT_REMOVALS, POSITION_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Seite „Neue Bestellung“: Abholung und Mitnehmen anlegen. Zum Entwurf gehören Name, Rufnummer
// (freiwillig) und Notiz, begrenzt wie im Schema. „Bestellung anlegen“ schickt den Entwurf an
// `POST /api/orders`; fehlt ein Name, den der Server laut Vorschau erwartet (`contact_name_expected`),
// öffnet sich zuerst das Blatt mit den fehlenden Angaben, „Trotzdem anlegen“ und „Zurück zum Ausfüllen“
// (Hinweis, keine Sperre). Ist der Ausgang unklar (Netz, Zeitlimit, 5xx), ist der Entwurf gesperrt und
// „Erneut versuchen“ schickt genau denselben Body mit demselben Schlüssel — der Server prüft beim
// Replay den Body nicht. Nach einer sicheren Ablehnung ist der Entwurf wieder änderbar; die Ablehnung
// steht sichtbar da und führt zum Feld oder zur Position. Nach dem Anlegen zeigt die Bestätigung
// Bestellnummer und Summe aus `GET /api/orders/:id` (nicht aus der Vorschau) und eine Abweichung zur
// letzten Vorschau. Lieferung mit Ort und Adresse prüft NewOrderPage.delivery.test.tsx. Keine
// Personendaten in Adresse, Konsole oder Browser-Speicher. Die Uhr ist gefälscht (Fake-Timer).
// Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';

const FUNGHI = 'Pizza Funghi (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';

const NAME = 'Testkundin Abholung (erfunden)';
const PHONE = '+49 30 23125 301';
const NOTE = 'Kommt mit dem Rad (erfunden)';
const INVISIBLE_CHAR_TEXT =
  'So nicht möglich, vermutlich ein unsichtbares Zeichen. Feld leeren und neu tippen.';

const NAME_MAX = MAX_CONTACT_NAME_LENGTH;
const PHONE_MAX = MAX_CONTACT_PHONE_LENGTH;
const NOTE_MAX = MAX_NOTE_LENGTH;

const PREVIEW_TOTAL = 1400;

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
    {
      id: DRINKS_ID,
      name: 'Getränke',
      items: [
        {
          id: COLA_ID,
          name: COLA,
          item_number: null,
          available: true,
          variants: [{ id: COLA_ONLY, name: '0,33 l', price_cents: 250 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

// --- Antworten des Servers -------------------------------------------------------------------------

// Angenommene Rechnung zum gefragten Zettel. Die Zahlen sind frei gewählt: die Oberfläche zeigt genau
// sie, nie eigene.
function acceptedPreview(
  draft: OrderQuoteDraft,
  opts: { readonly totalCents?: number; readonly nameExpected?: boolean } = {},
): PreviewOrderResult {
  const orderType = draft.order_type === 'takeaway' ? 'takeaway' : 'pickup';
  const total = opts.totalCents ?? PREVIEW_TOTAL;
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: orderType,
      goods: {
        ok: true,
        lines: draft.items.map((item, index) => ({
          item_name: `Position ${index + 1} (erfunden)`,
          item_number: null,
          variant_name: null,
          quantity: item.quantity,
          unit_price_cents: 100,
          tax_rate: 'reduced',
          piece_total_cents: 100,
          line_total_cents: 100 * item.quantity,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
        subtotal_cents: total,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: total, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: opts.nameExpected ?? orderType === 'pickup',
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// Der Server lehnt die Position an `itemIndex` ab (inzwischen „aus“).
function rejectedPosition(itemIndex: number): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'item_unavailable', item_index: itemIndex },
      charge: null,
    },
    verdict: { ok: false, error: 'item_unavailable' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function detail(totalCents: number, orderNumber = '0042'): OrderDetail {
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: orderNumber,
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
    subtotal_cents: totalCents,
    total_cents: totalCents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23',
        item_name: FUNGHI,
        variant_name: 'groß',
        unit_price_cents: totalCents,
        line_total_cents: totalCents,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
  });
}

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };

// --- API-Double ------------------------------------------------------------------------------------

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
  readonly detailCalls: string[];
}

function fakeApi(
  opts: {
    readonly preview?: (
      draft: OrderQuoteDraft,
      call: number,
    ) => PreviewOrderResult | Promise<PreviewOrderResult>;
    readonly create?: (
      body: CreateOrderBody,
      call: number,
    ) => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    readonly detail?: (id: string) => GetOrderDetailResult | Promise<GetOrderDetailResult>;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
  const createCalls: CreateOrderBody[] = [];
  const detailCalls: string[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    // Diese Tests wählen keinen Ort; Lieferung anlegen steht in NewOrderPage.delivery.test.tsx.
    async getDeliveryPlaces() {
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(draft) {
      previewCalls.push(draft);
      return opts.preview === undefined
        ? acceptedPreview(draft)
        : opts.preview(draft, previewCalls.length);
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined ? CREATED : opts.create(body, createCalls.length);
    },
    async getOrderDetail(id) {
      detailCalls.push(id);
      return opts.detail === undefined
        ? { status: 'ok', order: detail(PREVIEW_TOTAL) }
        : opts.detail(id);
    },
  };
  return { api, previewCalls, createCalls, detailCalls };
}

interface Callbacks {
  readonly onSessionExpired: () => void;
  readonly onNewOrder: () => void;
  readonly onShowOverview: () => void;
  readonly onDiscard: () => void;
}

function callbacks(): Callbacks {
  return {
    onSessionExpired: vi.fn(),
    onNewOrder: vi.fn(),
    onShowOverview: vi.fn(),
    onDiscard: vi.fn(),
  };
}

// Der zuletzt gehaltene Entwurf, für Prüfungen am Speicher (z. B. keine Personendaten nach dem Anlegen).
let heldDraft: OrderDraft | null = null;

const TOGGLE_PAGE = 'Testhilfe: Seite aus- oder einhängen';

// Testhilfe: hält den Entwurf wie die Hülle (`draft`/`onDraftChange`/`onDraftUpdate`) und kann die
// Seite aus- und wieder einhängen, ohne den Entwurf zu verlieren (Wechsel der Ansicht, neue Anmeldung).
function DraftHolder({
  api,
  initialDraft,
  handlers,
  refuseBeginSend,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly handlers: Callbacks;
  readonly refuseBeginSend: boolean;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  const [shown, setShown] = useState(true);
  useEffect(() => {
    heldDraft = draft;
  }, [draft]);
  return (
    <>
      <button type="button" onClick={() => setShown((value) => !value)}>
        {TOGGLE_PAGE}
      </button>
      {shown ? (
        <NewOrderPage
          timezone="Europe/Berlin"
          api={api}
          draft={draft}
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
            if (refuseBeginSend) return false;
            if (draftRef.current.id !== id || draftRef.current !== expected) return false;
            commit(sending);
            return true;
          }}
          previewDelayMs={DELAY_MS}
          onSessionExpired={handlers.onSessionExpired}
          onNewOrder={handlers.onNewOrder}
          onShowOverview={handlers.onShowOverview}
          onDiscard={handlers.onDiscard}
        />
      ) : null}
    </>
  );
}

async function togglePage(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: TOGGLE_PAGE }));
  await advance();
}

function renderView(
  fake: FakeApi,
  opts: {
    readonly orderType?: OrderType;
    readonly handlers?: Callbacks;
    readonly initialDraft?: OrderDraft;
    // Der Speicher lehnt das Senden ab (der Entwurf hat sich inzwischen geändert).
    readonly refuseBeginSend?: boolean;
  } = {},
): Callbacks {
  const handlers = opts.handlers ?? callbacks();
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={opts.initialDraft ?? createDraft(DRAFT_ID, opts.orderType ?? 'pickup')}
      refuseBeginSend={opts.refuseBeginSend ?? false}
      handlers={handlers}
    />,
  );
  return handlers;
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// --- Zugriff über Rollen ---------------------------------------------------------------------------

const EURO_AMOUNT = /\d+,\d{2}\s*€/;

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

// In den Schritt „Kunde“, falls „Weiter: Kunde“ da ist (sonst steht er schon offen oder ist gesperrt).
function toCustomerStep(): void {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (next !== null) fireEvent.click(next);
}

function nameField(): HTMLElement {
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null) toCustomerStep();
  return screen.getByRole('textbox', { name: /^Name/ });
}

function phoneField(): HTMLElement {
  return screen.getByRole('textbox', { name: /^Rufnummer/ });
}

function noteField(): HTMLElement {
  if (screen.queryByRole('textbox', { name: /^Notiz/ }) === null) toCustomerStep();
  return screen.getByRole('textbox', { name: /^Notiz/ });
}

function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  throw new Error('kein Eingabefeld');
}

function isReadOnly(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.readOnly;
  throw new Error('kein Eingabefeld');
}

function maxLengthOf(el: HTMLElement): number {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.maxLength;
  throw new Error('kein Eingabefeld');
}

// Beschreibung über aria-describedby (ohne jest-dom).
function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function typeInto(el: HTMLElement, value: string): void {
  fireEvent.change(el, { target: { value } });
}

function createButton(): HTMLElement {
  if (screen.queryByRole('button', { name: 'Bestellung anlegen' }) === null) toCustomerStep();
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function retryButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Erneut versuchen' });
}

function funghiButton(): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^23 ${escape(FUNGHI)}, groß `) });
}

function pressedType(): string | undefined {
  return within(screen.getByRole('group', { name: 'Bestellart' }))
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

// Die Menge einer Zeile: die Zahl zwischen „Eins weniger“ und „Eins mehr“.
function quantityOf(lineLabel: RegExp): string {
  const group = within(ticket()).getByRole('group', { name: lineLabel });
  return within(group).getByText(/^\d+$/).textContent ?? '';
}

// Sichere Ablehnung im Zettel: eine höfliche Status-Region (beim Korrigieren nicht erneut dringend).
function rejectionNotice(): HTMLElement {
  return within(ticket()).getByRole('status');
}

function positionCount(): number {
  const list = within(ticket()).queryByRole('list', { name: 'Positionen' });
  return list === null ? 0 : within(list).getAllByRole('listitem').length;
}

const FUNGHI_LINE = /^Menge 23 Pizza Funghi \(erfunden\), groß$/;
const COLA_LINE = /^Menge Cola 0,33 l \(erfunden\), 0,33 l$/;

// Abholung (oder Mitnehmen) mit Funghi groß; die Vorschau steht.
async function readyWithFunghi(
  fake: FakeApi,
  opts: { readonly orderType?: OrderType; readonly handlers?: Callbacks } = {},
): Promise<Callbacks> {
  const handlers = renderView(fake, opts);
  await advance();
  fireEvent.click(funghiButton());
  await advance(DELAY_MS);
  return handlers;
}

async function addCola(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Getränke' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${escape(COLA)}, 0,33 l `) }));
  await advance(DELAY_MS);
}

async function fillCustomer(name = NAME, phone = PHONE, note = NOTE): Promise<void> {
  typeInto(phoneField(), phone);
  typeInto(nameField(), name);
  typeInto(noteField(), note);
  await advance();
}

async function clickCreate(): Promise<void> {
  fireEvent.click(createButton());
  await advance();
}

function confirmation(): HTMLElement {
  return screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// --- Kundenangaben ---------------------------------------------------------------------------------

describe('NewOrderPage anlegen: Kundenangaben', () => {
  it('bietet Name, Rufnummer und Notiz als beschriftete Felder mit den Grenzen des Schemas an', async () => {
    renderView(fakeApi());
    await advance();

    expect(maxLengthOf(nameField())).toBe(NAME_MAX);
    expect(maxLengthOf(phoneField())).toBe(PHONE_MAX);
    expect(maxLengthOf(noteField())).toBe(NOTE_MAX);
    expect(phoneField().getAttribute('type')).toBe('tel');
  });

  it('kennzeichnet die Rufnummer als freiwillig', async () => {
    renderView(fakeApi());
    await advance();

    expect(phoneField().getAttribute('aria-required')).not.toBe('true');
    expect(phoneField().hasAttribute('required')).toBe(false);
    expect(screen.getByRole('textbox', { name: /^Rufnummer.*freiwillig/ })).toBe(phoneField());
  });

  it('übernimmt die Eingaben in den Entwurf', async () => {
    renderView(fakeApi());
    await advance();
    await fillCustomer();

    expect(valueOf(nameField())).toBe(NAME);
    expect(valueOf(phoneField())).toBe(PHONE);
    expect(valueOf(noteField())).toBe(NOTE);
  });

  it('fragt beim Tippen von Kundenangaben keine neue Vorschau (sie ändern keinen Betrag)', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    expect(fake.previewCalls).toHaveLength(1);

    await fillCustomer();
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(1);
    expect(ticket().textContent ?? '').toMatch(EURO_AMOUNT);
  });
});

// --- Anlegen ---------------------------------------------------------------------------------------

describe('NewOrderPage anlegen: „Bestellung anlegen“', () => {
  it('legt eine Abholung mit Name an: genau eine Anfrage, Body nach dem Schema der Route', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    await fillCustomer();

    await clickCreate();

    expect(fake.createCalls).toHaveLength(1);
    const body = fake.createCalls[0];
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      order_type: 'pickup',
      items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
      note: NOTE,
    });
    expect(body).not.toHaveProperty('channel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('legt Mitnehmen ohne Name ohne Rückfrage an, wenn der Server keinen Namen erwartet', async () => {
    const fake = fakeApi({ preview: (draft) => acceptedPreview(draft, { nameExpected: false }) });
    await readyWithFunghi(fake, { orderType: 'takeaway' });

    await clickCreate();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]?.order_type).toBe('takeaway');
    expect(fake.createCalls[0]).not.toHaveProperty('contact_name');
  });

  it('legt ohne Position nichts an', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    fireEvent.click(createButton());
    await advance();

    expect(fake.createCalls).toHaveLength(0);
  });

  it('führt bei Lieferung mit „Weiter: Kunde und Adresse“ zum Anlegen; ohne Ort legt sie nicht an', async () => {
    const fake = fakeApi();
    renderView(fake, { orderType: 'delivery' });
    await advance();
    fireEvent.click(funghiButton());
    await advance(DELAY_MS);

    const next = screen.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
    expect(next.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(next);
    await advance();

    // Nie stumm deaktiviert: erreichbar, aber als nicht verfügbar markiert und mit sichtbarem
    // Grund.
    const create = screen.getByRole('button', { name: 'Bestellung anlegen' });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(create.hasAttribute('disabled')).toBe(false);
    expect(descriptionOf(create)).toMatch(/Zone/);
    fireEvent.click(create);
    await advance();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('schickt während einer laufenden Anfrage keine zweite, auch bei erneutem Tipp', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi({ create: () => pending.promise });
    await readyWithFunghi(fake);
    await fillCustomer();

    await clickCreate();
    const again = screen.queryByRole('button', { name: 'Bestellung anlegen' });
    if (again !== null) fireEvent.click(again);
    await advance();

    expect(fake.createCalls).toHaveLength(1);
  });

  it('sperrt die Kundenangaben, solange die Anfrage läuft', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi({ create: () => pending.promise });
    await readyWithFunghi(fake);
    await fillCustomer();

    await clickCreate();

    expect(isReadOnly(nameField())).toBe(true);
    expect(isReadOnly(phoneField())).toBe(true);
    expect(isReadOnly(noteField())).toBe(true);
  });

  it('fragt beim Anlegen keine neue Vorschau', async () => {
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    await readyWithFunghi(fake);
    await fillCustomer();

    await clickCreate();
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(1);
  });
});

// --- Blatt „Trotzdem anlegen“ ----------------------------------------------------------------------

describe('NewOrderPage anlegen: Blatt bei fehlendem Namen', () => {
  it('öffnet bei fehlendem, erwartetem Namen zuerst ein Blatt mit den fehlenden Angaben und legt noch nichts an', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);

    await clickCreate();

    const sheet = screen.getByRole('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    const missing = within(sheet).getByRole('list');
    expect(missing.textContent ?? '').toMatch(/Name/);
    expect(within(sheet).getByRole('button', { name: /Trotzdem anlegen/ })).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Zurück zum Ausfüllen' })).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('setzt den Fokus im Blatt auf dessen Überschrift, damit ein wiederholtes Enter nicht anlegt', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);

    await clickCreate();

    const sheet = screen.getByRole('dialog');
    expect(document.activeElement).toBe(within(sheet).getByRole('heading'));
    fireEvent.keyDown(document.activeElement ?? sheet, { key: 'Enter' });
    await advance();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('legt über „Trotzdem anlegen“ genau einmal an, ohne Namen im Body, und schließt das Blatt', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    await clickCreate();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Trotzdem anlegen/ }),
    );
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('contact_name');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('führt über „Zurück zum Ausfüllen“ ins Namensfeld und legt nichts an', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(nameField());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('schließt das Blatt mit Escape wie „Zurück zum Ausfüllen“', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(nameField());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('nennt vor „Zurück zum Ausfüllen“ am Feld nichts: weder vor dem Blatt noch hinter ihm', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);

    expect(descriptionOf(nameField())).not.toContain('Name leer.');
    await clickCreate();

    expect(document.body.textContent?.match(/Name leer\./g)).toHaveLength(1);
    expect(within(screen.getByRole('dialog')).getByText('Name leer.')).toBeDefined();
  });

  it('nennt nach „Zurück zum Ausfüllen“ am ersten leeren Feld „Name leer.“, verknüpft; der Fokus steht dort', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();

    expect(document.activeElement).toBe(nameField());
    expect(descriptionOf(nameField())).toContain('Name leer.');
    expect(screen.getByText('Name leer.')).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('nennt den Hinweis an jedem leeren Feld; der Fokus steht in der Rufnummer, dem ersten', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    await clickCreate();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();

    expect(document.activeElement).toBe(phoneField());
    expect(descriptionOf(phoneField())).toContain('Rufnummer leer.');
    expect(descriptionOf(nameField())).toContain('Name leer.');
  });

  it('nennt den Hinweis auch nach Escape, das hier wie „Zurück zum Ausfüllen“ wirkt', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await advance();

    expect(descriptionOf(nameField())).toContain('Name leer.');
  });

  it('nimmt den Hinweis weg, sobald der Name ausgefüllt ist, und lässt keinen Verweis ins Leere', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();
    expect(screen.getByText('Name leer.')).toBeDefined();

    typeInto(nameField(), NAME);
    await advance();

    expect(screen.queryByText('Name leer.')).toBeNull();
    expect(descriptionOf(nameField())).not.toContain('Name leer.');
    const described = (nameField().getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean);
    for (const id of described) expect(document.getElementById(id)).not.toBeNull();
  });

  it('lässt den Hinweis stehen, solange der Name nur aus Leerzeichen besteht', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    await clickCreate();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();

    typeInto(nameField(), '   ');
    await advance();

    expect(descriptionOf(nameField())).toContain('Name leer.');
  });

  it('nennt „Rufnummer leer.“ an der Rufnummer, wenn sie das erste leere Feld ist; der Formathinweis bleibt', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(nameField(), NAME);
    await clickCreate();

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück zum Ausfüllen' }),
    );
    await advance();

    expect(document.activeElement).toBe(phoneField());
    expect(descriptionOf(phoneField())).toContain('Rufnummer leer.');
    expect(descriptionOf(phoneField())).toContain('ohne Vorwahl');

    typeInto(phoneField(), PHONE);
    await advance();

    expect(screen.queryByText('Rufnummer leer.')).toBeNull();
    expect(descriptionOf(phoneField())).toContain('ohne Vorwahl');
    expect(descriptionOf(phoneField())).not.toContain('Rufnummer leer.');
  });

  it('zählt einen Namen aus Leerzeichen als fehlend', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(nameField(), '   ');

    await clickCreate();

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('öffnet das Blatt auch bei Mitnehmen, wenn der Server dort einen Namen erwartet', async () => {
    const fake = fakeApi({ preview: (draft) => acceptedPreview(draft, { nameExpected: true }) });
    await readyWithFunghi(fake, { orderType: 'takeaway' });

    await clickCreate();

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  // Bei Abholung nennt das Blatt auch eine leere Rufnummer (Prototyp); sie bleibt freiwillig — siehe
  // „Blatt bei Abholung auch wegen der Rufnummer“.
  it('öffnet kein Blatt, wenn Name und Rufnummer da sind', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(phoneField(), PHONE);
    typeInto(nameField(), NAME);

    await clickCreate();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toHaveProperty('contact_phone', PHONE);
  });
});

// --- Unklarer Ausgang ------------------------------------------------------------------------------

describe('NewOrderPage anlegen: unklarer Ausgang', () => {
  async function unclearAfterFirstSend(
    create: (
      body: CreateOrderBody,
      call: number,
    ) => CreateOrderOutcome | Promise<CreateOrderOutcome> = (_body, call) =>
      call === 1 ? { status: 'unclear' } : CREATED,
    handlers?: Callbacks,
  ): Promise<FakeApi> {
    const fake = fakeApi({ create });
    await readyWithFunghi(fake, handlers === undefined ? {} : { handlers });
    await fillCustomer();
    await clickCreate();
    return fake;
  }

  it('zeigt einen Hinweis und „Erneut versuchen“', async () => {
    await unclearAfterFirstSend();

    expect(screen.getByRole('alert')).toBeDefined();
    expect(retryButton()).toBeDefined();
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
  });

  it('sperrt Kundenangaben: Felder nur lesbar, eine Eingabe ändert nichts', async () => {
    await unclearAfterFirstSend();

    expect(isReadOnly(nameField())).toBe(true);
    expect(isReadOnly(phoneField())).toBe(true);
    expect(isReadOnly(noteField())).toBe(true);
    typeInto(nameField(), 'Anderer Name (erfunden)');
    typeInto(phoneField(), '+49 30 23125 999');
    await advance();
    expect(valueOf(nameField())).toBe(NAME);
    expect(valueOf(phoneField())).toBe(PHONE);
  });

  it('sperrt den Zettel: keine neue Position, keine andere Menge, keine andere Bestellart', async () => {
    await unclearAfterFirstSend();

    // Gesperrt steht die Eingabe im Schritt „Kunde“; der Reiter „Artikel“ (die Karte) ist gesperrt.
    const [itemsTab] = stepTabs();
    expect(itemsTab?.getAttribute('aria-disabled')).toBe('true');
    if (itemsTab !== undefined) fireEvent.click(itemsTab);
    expect(
      screen.queryByRole('button', { name: new RegExp(`^23 ${escape(FUNGHI)}, groß `) }),
    ).toBeNull();
    // Jeder Knopf der Mengenwahl („Eins mehr“, „Entfernen“) bleibt ohne Wirkung.
    const quantity = within(ticket()).getByRole('group', { name: FUNGHI_LINE });
    for (const button of within(quantity).getAllByRole('button')) fireEvent.click(button);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Mitnehmen',
      }),
    );
    await advance(DELAY_MS);

    expect(positionCount()).toBe(1);
    expect(quantityOf(FUNGHI_LINE)).toBe('1');
    expect(pressedType()).toBe('Abholung');
  });

  it('schickt bei „Erneut versuchen“ genau denselben Body mit demselben Schlüssel', async () => {
    const fake = await unclearAfterFirstSend();

    fireEvent.click(retryButton());
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toStrictEqual(fake.createCalls[0]);
    expect(fake.createCalls[1]?.idempotency_key).toBe(fake.createCalls[0]?.idempotency_key);
  });

  it('bleibt bei wiederholt unklarem Ausgang gesperrt und schickt jedes Mal denselben Body', async () => {
    const fake = await unclearAfterFirstSend((_body, call) =>
      call < 3 ? { status: 'unclear' } : CREATED,
    );

    fireEvent.click(retryButton());
    await advance();
    expect(isReadOnly(nameField())).toBe(true);
    fireEvent.click(retryButton());
    await advance();

    expect(fake.createCalls).toHaveLength(3);
    expect(fake.createCalls[1]).toStrictEqual(fake.createCalls[0]);
    expect(fake.createCalls[2]).toStrictEqual(fake.createCalls[0]);
    expect(confirmation()).toBeDefined();
  });

  it('zeigt nach gelungenem Wiederholen die Bestätigung', async () => {
    await unclearAfterFirstSend();

    fireEvent.click(retryButton());
    await advance();

    expect(screen.getByRole('heading', { name: 'Bestellung 0042 angelegt' })).toBeDefined();
  });

  it('meldet 401 nach oben und lässt den Entwurf gesperrt; danach derselbe Body', async () => {
    const handlers = callbacks();
    const fake = await unclearAfterFirstSend(
      (_body, call) => (call === 1 ? { status: 'session_expired' } : CREATED),
      handlers,
    );

    expect(handlers.onSessionExpired).toHaveBeenCalledTimes(1);
    expect(isReadOnly(nameField())).toBe(true);
    fireEvent.click(retryButton());
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toStrictEqual(fake.createCalls[0]);
  });
});

// --- Sichere Ablehnung -----------------------------------------------------------------------------

describe('NewOrderPage anlegen: sichere Ablehnung', () => {
  async function rejectedOnce(
    rejection: CreateOrderOutcome,
    opts: {
      readonly withCola?: boolean;
      readonly preview?: (draft: OrderQuoteDraft, call: number) => PreviewOrderResult;
    } = {},
  ): Promise<FakeApi> {
    const create = (_body: CreateOrderBody, call: number): CreateOrderOutcome =>
      call === 1 ? rejection : CREATED;
    const fake = fakeApi(
      opts.preview === undefined ? { create } : { create, preview: opts.preview },
    );
    await readyWithFunghi(fake);
    if (opts.withCola === true) await addCola();
    await fillCustomer();
    await clickCreate();
    return fake;
  }

  it('zeigt die Ablehnung sichtbar als „Nicht angelegt“', async () => {
    await rejectedOnce({ status: 'rejected', error: 'closed', paths: [] });

    expect(rejectionNotice().textContent ?? '').toMatch(/Nicht angelegt/);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('gibt den Entwurf wieder frei: Felder und Zettel sind änderbar', async () => {
    await rejectedOnce({ status: 'rejected', error: 'closed', paths: [] });

    expect(isReadOnly(nameField())).toBe(false);
    typeInto(nameField(), 'Korrigiert (erfunden)');
    // Die Karte steht im Schritt „Artikel“.
    const [itemsTab] = stepTabs();
    if (itemsTab !== undefined) fireEvent.click(itemsTab);
    fireEvent.click(funghiButton());
    await advance();

    expect(valueOf(nameField())).toBe('Korrigiert (erfunden)');
    expect(quantityOf(FUNGHI_LINE)).toBe('2');
  });

  it('schickt beim nächsten Anlegen einen neuen Schlüssel', async () => {
    const fake = await rejectedOnce({ status: 'rejected', error: 'closed', paths: [] });

    await clickCreate();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]?.idempotency_key).not.toBe(fake.createCalls[0]?.idempotency_key);
    expect(CreateOrderBodySchema.safeParse(fake.createCalls[1]).success).toBe(true);
  });

  it('führt bei 400 zum Namen, wenn der Server den Namen beanstandet', async () => {
    await rejectedOnce({ status: 'rejected', error: 'invalid_input', paths: ['contact_name'] });

    expect(document.activeElement).toBe(nameField());
  });

  it('führt bei 400 zur Rufnummer bzw. zur Notiz, wenn der Server sie beanstandet', async () => {
    await rejectedOnce({ status: 'rejected', error: 'invalid_input', paths: ['contact_phone'] });
    expect(document.activeElement).toBe(phoneField());
  });

  it('führt bei 400 zur Notiz, wenn der Server sie beanstandet', async () => {
    await rejectedOnce({ status: 'rejected', error: 'invalid_input', paths: ['note'] });
    expect(document.activeElement).toBe(noteField());
  });

  it('führt bei 400 zu der Position, die der Server beanstandet', async () => {
    await rejectedOnce(
      { status: 'rejected', error: 'invalid_input', paths: ['items.1.quantity'] },
      { withCola: true },
    );

    expect(document.activeElement).toBe(within(ticket()).getByRole('group', { name: COLA_LINE }));
  });

  it('fragt nach „Artikel aus“ die Vorschau neu und führt zu der Position, die sie nennt', async () => {
    const fake = await rejectedOnce(
      { status: 'rejected', error: 'item_unavailable', paths: [] },
      {
        withCola: true,
        // Bis zum Anlegen ist alles verfügbar; danach meldet der Server die zweite Position als „aus“.
        preview: (draft, call) => (call <= 2 ? acceptedPreview(draft) : rejectedPosition(1)),
      },
    );

    await advance(DELAY_MS);

    // Zwei Vorschauen vor dem Anlegen (Funghi, Cola), genau eine nach der Ablehnung.
    expect(fake.previewCalls).toHaveLength(3);
    expect(rejectionNotice().textContent ?? '').toMatch(/Nicht angelegt/);
    expect(document.activeElement).toBe(within(ticket()).getByRole('group', { name: COLA_LINE }));
  });

  it('nennt bei einem zu hohen Gesamtpreis den Grund und was zu tun ist', async () => {
    await rejectedOnce({ status: 'rejected', error: 'manual_total_exceeds_limit', paths: [] });

    expect(rejectionNotice().textContent ?? '').toContain(
      'Nicht angelegt: der Gesamtpreis ist zu hoch. Betrag prüfen, dann erneut anlegen.',
    );
  });

  it('nennt in der Ablehnung weder Name noch Rufnummer', async () => {
    await rejectedOnce({ status: 'rejected', error: 'invalid_input', paths: ['contact_name'] });

    const text = rejectionNotice().textContent ?? '';
    expect(text).not.toContain(NAME);
    expect(text).not.toContain('23125');
  });
});

// --- Bestätigung -----------------------------------------------------------------------------------

describe('NewOrderPage anlegen: Bestätigung', () => {
  async function created(fake: FakeApi): Promise<Callbacks> {
    const handlers = await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();
    return handlers;
  }

  it('liest die angelegte Bestellung beim Server und nennt ihre Nummer; der Fokus steht auf der Überschrift', async () => {
    const fake = fakeApi();
    await created(fake);

    expect(fake.detailCalls).toEqual([ORDER_ID]);
    const heading = screen.getByRole('heading', { name: 'Bestellung 0042 angelegt' });
    expect(document.activeElement).toBe(heading);
  });

  it('zeigt die Summe aus der gelesenen Bestellung, nicht aus der Vorschau', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(2450) }) });
    await created(fake);

    expect(confirmation().textContent ?? '').toContain(formatCents(2450));
  });

  it('nennt den Namen aus der gelesenen Bestellung, nicht aus dem Entwurf', async () => {
    const order = OrderDetailSchema.parse({
      ...detail(PREVIEW_TOTAL),
      customer: {
        contact_name: 'Name vom Server (erfunden)',
        contact_phone: null,
        note: null,
        address: null,
      },
    });
    await created(fakeApi({ detail: () => ({ status: 'ok', order }) }));

    const text = confirmation().textContent ?? '';
    expect(text).toContain('Name vom Server (erfunden)');
    expect(text).not.toContain(NAME);
  });

  it('sagt „ohne Name“, wenn die gelesene Bestellung keinen führt, auch wenn der Entwurf einen hatte', async () => {
    await created(fakeApi());

    const text = confirmation().textContent ?? '';
    expect(text).toContain('ohne Name');
    expect(text).not.toContain(NAME);
  });

  it('macht eine Abweichung der Summe zur letzten Vorschau sichtbar', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(2450) }) });
    await created(fake);

    const text = confirmation().textContent ?? '';
    expect(text).toMatch(/Vorschau/);
    expect(text).toContain(formatCents(PREVIEW_TOTAL));
  });

  it('zeigt keinen Abweichungs-Hinweis, wenn die Summe der Vorschau entspricht', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(PREVIEW_TOTAL) }) });
    await created(fake);

    const text = confirmation().textContent ?? '';
    expect(text).toContain(formatCents(PREVIEW_TOTAL));
    expect(text).not.toMatch(/Vorschau/);
  });

  // Anforderung geändert: Text richtet sich nach dem Druckerzustand. Ohne Druckzustand behauptet die Bestätigung
  // nichts zum Druck.
  it('sagt ohne Druckzustand nur, dass die Bestellung in der Übersicht steht', async () => {
    await created(fakeApi());

    const text = confirmation().textContent ?? '';
    expect(text).toContain('Bestellung steht in der Übersicht.');
    expect(text).not.toMatch(/Bon-Druck|Drucker/);
  });

  it('zeigt keinen Euro-Betrag, solange die Bestellung noch gelesen wird', async () => {
    const pending = deferred<GetOrderDetailResult>();
    await created(fakeApi({ detail: () => pending.promise }));

    expect(confirmation().textContent ?? '').not.toMatch(EURO_AMOUNT);
  });

  it('nennt die Nummer auch, wenn das Lesen scheitert, aber keinen Betrag', async () => {
    await created(fakeApi({ detail: () => ({ status: 'network' }) }));

    const text = confirmation().textContent ?? '';
    expect(text).not.toMatch(EURO_AMOUNT);
    expect(text).toMatch(/Summe/);
  });

  it('meldet eine abgelaufene Sitzung beim Lesen nach oben', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'session_expired' }) });
    const handlers = await created(fake);

    expect(handlers.onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('bietet „Nächste Bestellung“ und „Zur Übersicht“ an und gibt den Wunsch nach oben', async () => {
    const handlers = await created(fakeApi());

    fireEvent.click(within(confirmation()).getByRole('button', { name: /Nächste Bestellung/ }));
    expect(handlers.onNewOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirmation()).getByRole('button', { name: 'Zur Übersicht' }));
    expect(handlers.onShowOverview).toHaveBeenCalledTimes(1);
  });

  it('bietet nach dem Anlegen kein weiteres Anlegen und keine Änderung des Zettels an', async () => {
    const fake = fakeApi();
    await created(fake);

    expect(screen.queryByRole('button', { name: 'Bestellung anlegen' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Bestellart' })).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
  });
});

// --- Personendaten ---------------------------------------------------------------------------------

describe('NewOrderPage anlegen: keine Personendaten außerhalb des Bildschirms', () => {
  it('schreibt Name, Rufnummer und Notiz weder in Adresse noch Konsole noch Browser-Speicher', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    // Alle Ausgänge: sichere Ablehnung beim ersten Senden, dann unklar, dann angelegt beim Wiederholen.
    const fake = fakeApi({
      create: (_body, call) =>
        call === 1
          ? { status: 'rejected', error: 'invalid_input', paths: ['contact_name'] }
          : call === 2
            ? { status: 'unclear' }
            : CREATED,
    });
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();
    await clickCreate();
    fireEvent.click(retryButton());
    await advance();
    expect(fake.createCalls).toHaveLength(3);
    expect(confirmation()).toBeDefined();

    const printed = spies.flatMap((spy) => spy.mock.calls.flat().map((arg) => String(arg)));
    for (const secret of [NAME, PHONE, NOTE, '23125']) {
      expect(
        printed.some((text) => text.includes(secret)),
        secret,
      ).toBe(false);
      expect(window.location.href).not.toContain(encodeURIComponent(secret));
      expect(window.location.href).not.toContain(secret);
    }
    expect(window.location.pathname).toBe('/neu');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

// --- Sendestand im Entwurf (übersteht das Aushängen der Seite) ------------------------------------------

describe('NewOrderPage anlegen: Sendestand übersteht das Aushängen', () => {
  it('zeigt nach Aus- und Einhängen während des Sendens „Wird angelegt …“ und schickt keine zweite Anfrage', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi({ create: () => pending.promise });
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    await togglePage();
    await togglePage();

    expect(ticket().textContent ?? '').toMatch(/Wird angelegt/);
    const button = createButton();
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    await advance();
    expect(fake.createCalls).toHaveLength(1);
  });

  it('zeigt eine Ablehnung, die ankommt, während die Seite nicht angezeigt wird, beim Zurückkommen', async () => {
    const pending = deferred<CreateOrderOutcome>();
    await readyWithFunghi(fakeApi({ create: () => pending.promise }));
    await fillCustomer();
    await clickCreate();

    await togglePage();
    pending.resolve({ status: 'rejected', error: 'closed', paths: [] });
    await advance();
    await togglePage();

    expect(rejectionNotice().textContent ?? '').toMatch(/Nicht angelegt/);
    expect(isReadOnly(nameField())).toBe(false);
  });

  it('zeigt nach dem Anlegen im Hintergrund die Bestätigung, mit dem Abgleich zur Vorschau', async () => {
    const pending = deferred<CreateOrderOutcome>();
    await readyWithFunghi(
      fakeApi({
        create: () => pending.promise,
        detail: () => ({ status: 'ok', order: detail(2450) }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    await togglePage();
    pending.resolve(CREATED);
    await advance();
    await togglePage();

    const text = confirmation().textContent ?? '';
    expect(text).toContain(formatCents(2450));
    expect(text).toContain(formatCents(PREVIEW_TOTAL));
    expect(text).toMatch(/Vorschau/);
  });

  it('meldet eine spät eintreffende 401 auch nach dem Aushängen nach oben; ob sie noch gilt, entscheidet die Hülle', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const handlers = await readyWithFunghi(fakeApi({ create: () => pending.promise }));
    await fillCustomer();
    await clickCreate();

    await togglePage();
    pending.resolve({ status: 'session_expired' });
    await advance();

    expect(handlers.onSessionExpired).toHaveBeenCalledTimes(1);
  });
});

// --- Nach unklarem Ausgang ist keine Ablehnung sicher --------------------------------------------------

describe('NewOrderPage anlegen: nach unklarem Ausgang', () => {
  it('bleibt bei Ablehnung der Wiederholung gesperrt und rät, in der Übersicht nachzusehen', async () => {
    const fake = fakeApi({
      create: (_body, call) =>
        call === 1 ? { status: 'unclear' } : { status: 'rejected', error: 'closed', paths: [] },
    });
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    fireEvent.click(retryButton());
    await advance();

    expect(isReadOnly(nameField())).toBe(true);
    expect(screen.getByRole('alert').textContent ?? '').toMatch(
      /In der Übersicht prüfen, ob die Bestellung schon da ist/,
    );
    expect(screen.queryByRole('button', { name: 'Bestellung anlegen' })).toBeNull();
  });

  it('bietet „Übersicht öffnen“ an, ohne die Eingabe zu verwerfen', async () => {
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    const handlers = await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Übersicht öffnen' }));

    expect(handlers.onShowOverview).toHaveBeenCalledTimes(1);
    expect(handlers.onDiscard).not.toHaveBeenCalled();
  });

  it('verwirft die Eingabe erst nach Rückfrage im Blatt', async () => {
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    const handlers = await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    await advance();
    const sheet = screen.getByRole('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.textContent ?? '').toContain(
      'Erst in der Übersicht nachsehen, ob die Bestellung schon da ist. Sonst auf Papier aufnehmen.',
    );
    expect(document.activeElement).toBe(within(sheet).getByRole('heading'));
    expect(handlers.onDiscard).not.toHaveBeenCalled();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
    await advance();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(handlers.onDiscard).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    await advance();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );
    expect(handlers.onDiscard).toHaveBeenCalledTimes(1);
    // Das Schließen des Blatts geht im Verlauf zurück; der Schritt kommt erst nach dem Klick an.
    await historySettled();
  });
});

// --- Antworten richtig einordnen ------------------------------------------------------------------------

describe('NewOrderPage anlegen: Antworten einordnen', () => {
  it('sagt nach 401 beim ersten Senden „Nicht angelegt, bitte erneut senden“, nicht „unklar“', async () => {
    const fake = fakeApi({
      create: (_body, call) => (call === 1 ? { status: 'session_expired' } : CREATED),
    });
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).toMatch(/Nicht angelegt, bitte erneut senden/);
    expect(text).not.toMatch(/Unklar/);
    fireEvent.click(retryButton());
    await advance();
    expect(fake.createCalls[1]).toStrictEqual(fake.createCalls[0]);
  });

  it('zeigt bei 403 „forbidden_origin“ beim ersten Senden eine eigene Ablehnung und gibt frei', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({ status: 'rejected', error: 'forbidden_origin', paths: [] }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    const text = rejectionNotice().textContent ?? '';
    expect(text).toMatch(/Nicht angelegt/);
    expect(text).toMatch(/neu laden/);
    expect(isReadOnly(nameField())).toBe(false);
  });

  it('nennt eine allgemeine Ablehnung nicht „nicht mehr auf der Karte“, aber einen nächsten Schritt', async () => {
    await readyWithFunghi(
      fakeApi({ create: () => ({ status: 'rejected', error: 'unknown', paths: [] }) }),
    );
    await fillCustomer();
    await clickCreate();

    const text = rejectionNotice().textContent ?? '';
    expect(text).toMatch(/Nicht angelegt/);
    expect(text).not.toMatch(/Karte/);
    expect(text).toMatch(/auf Papier/);
  });
});

// --- Datenschutz ----------------------------------------------------------------------------------------

describe('NewOrderPage anlegen: Datenschutz', () => {
  it('verwirft nach dem Anlegen Kundenangaben und Body im Entwurf', async () => {
    await readyWithFunghi(fakeApi());
    await fillCustomer();
    await clickCreate();

    expect(confirmation()).toBeDefined();
    const kept = JSON.stringify(heldDraft);
    expect(kept).not.toContain(NAME);
    expect(kept).not.toContain('23125');
    expect(kept).not.toContain(NOTE);
  });

  it('schaltet Rechtschreibprüfung und Vorschläge des Browsers in allen Kundenfeldern ab', async () => {
    renderView(fakeApi());
    await advance();

    for (const field of [nameField(), phoneField(), noteField()]) {
      expect(field.getAttribute('spellcheck')).toBe('false');
      expect(field.getAttribute('autocomplete')).toBe('off');
    }
  });
});

// --- Barrierefreiheit -----------------------------------------------------------------------------------

describe('NewOrderPage anlegen: Barrierefreiheit', () => {
  it('setzt nach „Erneut versuchen“ den Fokus auf den bleibenden Anlegen-Knopf, beschäftigt markiert', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi({
      create: (_body, call) => (call === 1 ? { status: 'unclear' } : pending.promise),
    });
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();

    fireEvent.click(retryButton());
    await advance();

    const button = createButton();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('markiert ein beanstandetes Feld mit aria-invalid und einer verbundenen Fehlermeldung; die Meldung oben nennt es', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({ status: 'rejected', error: 'invalid_input', paths: ['contact_name'] }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    // Der Feldname steht schon im Namen des Feldes; die Meldung wiederholt ihn nicht.
    expect(descriptionOf(nameField())).toContain('So nicht möglich. Erlaubt sind höchstens');
    expect(descriptionOf(nameField()).replace('Für den Abruf an der Theke.', '')).not.toMatch(
      /Name/,
    );
    expect(phoneField().getAttribute('aria-invalid')).not.toBe('true');
    expect(rejectionNotice().textContent ?? '').toMatch(/Name/);
  });

  it('beschreibt das Namensfeld mit einem Hinweis, ohne es zur Pflicht zu machen; freiwillige Felder heißen „(freiwillig)“', async () => {
    // Den Hinweis am Namen gibt es nur bei Mitnehmen (Prototyp); die Rufnummer nur bei Abholung.
    renderView(fakeApi());
    await advance();
    expect(screen.getByRole('textbox', { name: 'Rufnummer (freiwillig)' })).toBe(phoneField());
    cleanup();

    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();
    expect(descriptionOf(nameField())).toMatch(/Bestellnummer/);
    expect(nameField().hasAttribute('required')).toBe(false);
    expect(nameField().getAttribute('aria-required')).not.toBe('true');
    expect(screen.getByRole('textbox', { name: 'Notiz für die Küche (freiwillig)' })).toBe(
      noteField(),
    );
  });

  it('bildet die Grenz-Texte aus den Konstanten des Schemas', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(funghiButton());
    await advance();
    const group = within(ticket()).getByRole('group', { name: FUNGHI_LINE });
    const more = within(group).getByRole('button', { name: 'Eins mehr' });
    for (let step = 1; step < MAX_POSITION_QUANTITY + 1; step += 1) fireEvent.click(more);
    await advance();

    expect(ticket().textContent ?? '').toContain(`höchstens ${MAX_POSITION_QUANTITY}`);
  });
});

describe('NewOrderPage anlegen: Ansagen der Bestätigung', () => {
  async function created(fake: FakeApi): Promise<void> {
    await readyWithFunghi(fake);
    await fillCustomer();
    await clickCreate();
  }

  function confirmationStatus(): string {
    return within(confirmation()).getByRole('status').textContent ?? '';
  }

  it('hat ab dem ersten Zeichnen eine Status-Region, die erst ohne Ansage ist', async () => {
    const pending = deferred<GetOrderDetailResult>();
    await created(fakeApi({ detail: () => pending.promise }));

    expect(confirmationStatus()).toBe('');
  });

  it('sagt „Summe steht da.“ an, ohne Betrag', async () => {
    await created(fakeApi());

    expect(confirmationStatus()).toBe('Summe steht da.');
  });

  it('sagt eine Abweichung zur Vorschau an, ohne Betrag', async () => {
    await created(fakeApi({ detail: () => ({ status: 'ok', order: detail(2450) }) }));

    expect(confirmationStatus()).toBe('Summe weicht von der Vorschau ab.');
  });

  it('sagt einen Fehler beim Lesen an und bietet „Erneut laden“', async () => {
    const fake = fakeApi({
      detail: () =>
        fake.detailCalls.length === 1
          ? { status: 'network' }
          : { status: 'ok', order: detail(PREVIEW_TOTAL) },
    });
    await created(fake);

    expect(confirmationStatus()).toBe('Summe gerade nicht abrufbar.');
    fireEvent.click(within(confirmation()).getByRole('button', { name: 'Erneut laden' }));
    await advance();
    expect(fake.detailCalls).toHaveLength(2);
    expect(confirmation().textContent ?? '').toContain(formatCents(PREVIEW_TOTAL));
  });

  it('zeigt deutlich, wenn die eben angelegte Bestellung beim Lesen nicht zu finden ist', async () => {
    await created(fakeApi({ detail: () => ({ status: 'not_found' }) }));

    const text = confirmation().textContent ?? '';
    expect(text).toMatch(/nicht zu finden/);
    expect(text).toMatch(/Übersicht/);
    expect(text).not.toMatch(EURO_AMOUNT);
  });
});

// --- Feld-Ablehnung, Verwerfen, Vortag ------------------------------------------------------------------

describe('NewOrderPage anlegen: Feld-Ablehnung beim Ändern', () => {
  it('nimmt die Meldung am Feld weg, sobald das Feld geändert wird', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({ status: 'rejected', error: 'invalid_input', paths: ['contact_name'] }),
      }),
    );
    await fillCustomer();
    await clickCreate();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');

    typeInto(nameField(), 'Korrigiert (erfunden)');
    await advance();

    expect(nameField().getAttribute('aria-invalid')).not.toBe('true');
    expect(descriptionOf(nameField())).not.toContain('So nicht möglich');
  });
});

describe('NewOrderPage anlegen: Verwerfen nach abgelaufener Sitzung', () => {
  it('sagt im Blatt die Wahrheit: sicher nicht angelegt', async () => {
    await readyWithFunghi(fakeApi({ create: () => ({ status: 'session_expired' }) }));
    await fillCustomer();
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    await advance();

    const sheet = screen.getByRole('dialog');
    expect(sheet.textContent ?? '').toContain('Sicher nicht angelegt.');
    expect(sheet.textContent ?? '').not.toContain('ob die Bestellung schon da ist');
  });
});

describe('NewOrderPage anlegen: gesperrte Eingabe vom Vortag', () => {
  function lockedFromYesterday(outcome: CreateOrderOutcome): OrderDraft {
    const filled = createDraft(DRAFT_ID, 'pickup');
    const withLine = addItem(filled, FUNGHI_ID, FUNGHI_LARGE);
    if (!withLine.ok) throw new Error('test setup');
    const sent = submitDraft(withLine.draft, null);
    if (!sent.ok) throw new Error('test setup');
    return { ...applySendOutcome(sent.draft, sent.body, outcome), carriedFrom: '2026-10-06' };
  }

  for (const outcome of [{ status: 'unclear' }, { status: 'session_expired' }] as const) {
    it(`nennt den Tag und bietet nur „Übersicht öffnen“ und „Eingabe verwerfen“ (${outcome.status})`, async () => {
      const fake = fakeApi();
      renderView(fake, { initialDraft: lockedFromYesterday(outcome) });
      await advance();

      expect(knownLockNote().textContent ?? '').toContain(`vom ${formatBusinessDay('2026-10-06')}`);
      expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Übersicht öffnen' })).toBeDefined();
      expect(screen.getByRole('button', { name: 'Eingabe verwerfen' })).toBeDefined();
      expect(fake.createCalls).toHaveLength(0);
    });
  }
});

describe('NewOrderPage anlegen: letzte Feinheiten', () => {
  it('zeigt die Ablehnung in einer höflichen Status-Region, nicht als Alarm', async () => {
    await readyWithFunghi(
      fakeApi({ create: () => ({ status: 'rejected', error: 'closed', paths: [] }) }),
    );
    await fillCustomer();
    await clickCreate();

    expect(rejectionNotice().textContent ?? '').toMatch(/Nicht angelegt/);
    expect(within(ticket()).getByRole('alert').textContent ?? '').toBe('');
  });

  it('sagt bei einem abgeschlossenen Tag, was zu tun ist (Q50)', async () => {
    await readyWithFunghi(
      fakeApi({ create: () => ({ status: 'rejected', error: 'day_closed', paths: [] }) }),
    );
    await fillCustomer();
    await clickCreate();

    expect(rejectionNotice().textContent ?? '').toContain(
      'Nicht angelegt: der Tag ist schon abgeschlossen. Auf Papier aufnehmen und beim Inhaber melden.',
    );
  });

  it('zeigt sichtbar einen Hinweis, wenn das Senden nicht beginnen darf (Entwurf hat sich geändert)', async () => {
    const fake = fakeApi();
    renderView(fake, { refuseBeginSend: true });
    await advance();
    fireEvent.click(funghiButton());
    await advance(DELAY_MS);
    await fillCustomer();

    await clickCreate();

    expect(fake.createCalls).toHaveLength(0);
    expect(ticket().textContent ?? '').toMatch(/gerade geändert/);
  });
});

describe('NewOrderPage anlegen: Vortag mit eigenem Titel und echtem Weg', () => {
  function lockedFrom(outcome: CreateOrderOutcome): OrderDraft {
    const withLine = addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE);
    if (!withLine.ok) throw new Error('test setup');
    const sent = submitDraft(withLine.draft, null);
    if (!sent.ok) throw new Error('test setup');
    return { ...applySendOutcome(sent.draft, sent.body, outcome), carriedFrom: '2026-10-06' };
  }

  it('hat einen eigenen Titel ohne „erneut senden“, auch nach abgelaufener Sitzung', async () => {
    renderView(fakeApi(), { initialDraft: lockedFrom({ status: 'session_expired' }) });
    await advance();

    const text = knownLockNote().textContent ?? '';
    expect(text).not.toMatch(/erneut senden/i);
    expect(text).toMatch(/Vortag|vom/);
  });

  it('nennt den Weg, auf dem man die Bestellung findet: offene Bestellungen mit „Vortag“ in der Übersicht', async () => {
    renderView(fakeApi(), { initialDraft: lockedFrom({ status: 'unclear' }) });
    await advance();

    expect(knownLockNote().textContent ?? '').toMatch(/mit „Vortag“/);
  });
});

// --- Schritte „Artikel“ und „Kunde“ (Prototyp annahme-bestellung) ---------------------------------------

function stepTabs(): HTMLElement[] {
  return within(screen.getByRole('tablist', { name: 'Schritte' })).getAllByRole('tab');
}

describe('NewOrderPage: Schritte', () => {
  it('zeigt die Schritte „1 Artikel“ und „2 Kunde“ als Reiter; anfangs ist „Artikel“ gewählt und die Karte zu sehen', async () => {
    renderView(fakeApi());
    await advance();

    const tabs = stepTabs();
    expect(tabs.map((tab) => tab.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '1 Artikel',
      '2 Kunde',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1]);
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]?.id);
    expect(within(panel).getByRole('group', { name: 'Kategorie' })).toBeDefined();
  });

  it('hat die Rufnummer oben im Zettel, in beiden Schritten', async () => {
    renderView(fakeApi());
    await advance();

    expect(within(ticket()).getByRole('textbox', { name: /^Rufnummer/ })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    expect(within(ticket()).getByRole('textbox', { name: /^Rufnummer/ })).toBeDefined();
  });

  it('zeigt Name und Notiz nur im Schritt „Kunde“, nicht im Zettel', async () => {
    renderView(fakeApi());
    await advance();

    expect(screen.queryByRole('textbox', { name: /^Name/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /^Notiz/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('textbox', { name: /^Name/ })).toBeDefined();
    expect(within(panel).getByRole('textbox', { name: /^Notiz/ })).toBeDefined();
    expect(within(ticket()).queryByRole('textbox', { name: /^Name/ })).toBeNull();
  });

  it('bietet „Bestellung anlegen“ erst im Schritt „Kunde“; im Schritt „Artikel“ steht „Weiter: Kunde“', async () => {
    await readyWithFunghi(fakeApi());

    expect(screen.queryByRole('button', { name: 'Bestellung anlegen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    expect(within(ticket()).getByRole('button', { name: 'Bestellung anlegen' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Weiter: Kunde$/ })).toBeNull();
  });

  it('setzt nach „Weiter: Kunde“ den Fokus auf die Überschrift des Schritts und wählt den Reiter', async () => {
    renderView(fakeApi());
    await advance();

    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    await advance();

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Kunde' }));
    expect(stepTabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(stepTabs()[1]?.id);
  });

  it('wechselt über die Reiter, auch mit Pfeiltasten; der Fokus bleibt auf dem gewählten Reiter', async () => {
    renderView(fakeApi());
    await advance();

    const [items] = stepTabs();
    if (items === undefined) throw new Error('test setup');
    items.focus();
    fireEvent.keyDown(items, { key: 'ArrowRight' });
    await advance();
    expect(document.activeElement).toBe(stepTabs()[1]);
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeDefined();

    fireEvent.keyDown(stepTabs()[1] ?? items, { key: 'Home' });
    await advance();
    expect(document.activeElement).toBe(stepTabs()[0]);
    fireEvent.click(stepTabs()[1] ?? items);
    await advance();
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeDefined();
  });

  it('zeigt im Schritt „Kunde“ die Zahlung nach Bestellart und die Notiz für die Küche', async () => {
    renderView(fakeApi(), { orderType: 'pickup' });
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'Zahlung' })).toBeDefined();
    expect(panel.textContent ?? '').toContain(
      'Bezahlt wird bei der Abholung an der Kasse des Restaurants. flovu kassiert nicht.',
    );
    expect(within(panel).getByRole('textbox', { name: 'Notiz für die Küche (freiwillig)' })).toBe(
      noteField(),
    );
    // Die Zeit steht vor der Zahlung (FA-05 Schritt 5).
    expect(within(panel).getByRole('heading', { name: 'Abholzeit' })).toBeDefined();
  });

  it('nennt bei Mitnehmen die Zahlung an der Kasse und den Abruf über die Bestellnummer', async () => {
    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent ?? '').toContain(
      'Bezahlt wird an der Kasse des Restaurants. flovu kassiert nicht.',
    );
    expect(panel.textContent ?? '').toContain('Aufgerufen wird über die Bestellnummer');
  });

  it('öffnet bei Lieferung über den Reiter „Kunde und Adresse“ Name und Adresse', async () => {
    renderView(fakeApi(), { orderType: 'delivery' });
    await advance();

    const second = stepTabs()[1];
    expect(second?.getAttribute('aria-disabled')).not.toBe('true');
    if (second !== undefined) fireEvent.click(second);
    await advance();
    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeDefined();
    expect(screen.getByRole('combobox', { name: 'Zone' })).toBeDefined();
  });

  it('öffnet einen gesperrten Entwurf direkt im Schritt mit Hinweis und „Erneut versuchen“', async () => {
    const withLine = addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE);
    if (!withLine.ok) throw new Error('test setup');
    const sent = submitDraft(withLine.draft, null);
    if (!sent.ok) throw new Error('test setup');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    expect(locked.step).toBe('items');

    renderView(fakeApi(), { initialDraft: locked });
    await advance();

    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeDefined();
  });

  it('springt bei einer Ablehnung der Position in den Schritt „Artikel“', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({ status: 'rejected', error: 'invalid_input', paths: ['items.0.quantity'] }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    expect(stepTabs()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(within(ticket()).getByRole('group', { name: FUNGHI_LINE }));
  });
});

// --- Abgleich mit dem Prototyp und Barrierefreiheit der Schritte ----------------------------------------

function mockNarrow(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query.includes('760px'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe('NewOrderPage: Rufnummer wie im Prototyp', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hat bei Mitnehmen kein Rufnummernfeld (Gast am Tresen)', async () => {
    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();

    expect(screen.queryByRole('textbox', { name: /^Rufnummer/ })).toBeNull();
  });

  it('zeigt den Formathinweis sichtbar und verbunden; die Beschriftung bleibt „(freiwillig)“', async () => {
    renderView(fakeApi());
    await advance();

    expect(phoneField().getAttribute('aria-describedby')).not.toBeNull();
    expect(descriptionOf(phoneField())).toContain('ohne Vorwahl, z. B. 23125 017');
    expect(screen.getByRole('textbox', { name: 'Rufnummer (freiwillig)' })).toBe(phoneField());
  });

  it('rückt bis 760 px unter Bestellart und Schritte, über die Karte — ein einziges Feld', async () => {
    mockNarrow(true);
    renderView(fakeApi());
    await advance();

    const phones = screen.getAllByRole('textbox', { name: /^Rufnummer/ });
    expect(phones).toHaveLength(1);
    const phone = phones[0];
    if (phone === undefined) throw new Error('test setup');
    expect(ticket().contains(phone)).toBe(false);
    const tabs = screen.getByRole('tablist', { name: 'Schritte' });
    const map = screen.getByRole('heading', { level: 2, name: 'Karte' });
    const follows = (a: Node, b: Node) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(tabs, phone)).toBe(true);
    expect(follows(phone, map)).toBe(true);
  });

  it('steht über 760 px oben im Zettel', async () => {
    mockNarrow(false);
    renderView(fakeApi());
    await advance();

    expect(ticket().contains(phoneField())).toBe(true);
  });
});

describe('NewOrderPage: Texte wie im Prototyp', () => {
  it('nennt bei Lieferung Reiter 2 „Kunde und Adresse“ und bietet „Weiter: Kunde und Adresse“ an', async () => {
    renderView(fakeApi(), { orderType: 'delivery' });
    await advance();

    expect(stepTabs()[1]?.textContent?.replace(/\s+/g, ' ').trim()).toBe('2 Kunde und Adresse');
    const next = screen.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
    expect(next.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(next);
    await advance();
    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('sagt bei leerem Zettel im Schritt „Kunde“, wo Artikel aufgenommen werden', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    expect(ticket().textContent ?? '').toContain('Noch leer. Unter „1 Artikel“ aufnehmen.');
  });

  it('macht „Zahlung“ zur Überschrift der zweiten Ebene, mit Info-Symbol vor dem Hinweis', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));

    const heading = screen.getByRole('heading', { level: 2, name: 'Zahlung' });
    const hint = heading.parentElement?.querySelector('.zone');
    expect(hint?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('hat bei Abholung keinen zusätzlichen Hinweis am Namen; bei Mitnehmen bleibt er', async () => {
    renderView(fakeApi());
    await advance();
    expect(descriptionOf(nameField())).toBe('');
    cleanup();

    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();
    expect(descriptionOf(nameField())).toContain('Aufgerufen wird über die Bestellnummer');
  });

  it('zeigt in der Notiz die Platzhalter des Prototyps', async () => {
    renderView(fakeApi());
    await advance();
    expect(noteField().getAttribute('placeholder')).toBe('z. B. holt der Nachbar ab');
    cleanup();

    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();
    expect(noteField().getAttribute('placeholder')).toBe('z. B. Besteck dazu');
  });
});

describe('NewOrderPage: Blatt bei Abholung auch wegen der Rufnummer', () => {
  it('öffnet bei Abholung mit Namen, aber leerer Rufnummer das Blatt; „Trotzdem anlegen“ legt ohne Rufnummer an', async () => {
    const fake = fakeApi();
    await readyWithFunghi(fake);
    typeInto(nameField(), NAME);

    await clickCreate();

    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('list').textContent ?? '').toMatch(/Rufnummer/);
    expect(within(sheet).getByRole('list').textContent ?? '').not.toMatch(/Name/);
    expect(fake.createCalls).toHaveLength(0);
    fireEvent.click(within(sheet).getByRole('button', { name: /Trotzdem anlegen/ }));
    await advance();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('contact_phone');
  });

  it('öffnet bei Mitnehmen kein Blatt wegen der Rufnummer', async () => {
    const fake = fakeApi({ preview: (draft) => acceptedPreview(draft, { nameExpected: false }) });
    await readyWithFunghi(fake, { orderType: 'takeaway' });

    await clickCreate();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
  });
});

describe('NewOrderPage: Reiter barrierefrei', () => {
  it('setzt mit Pfeiltasten den Fokus auch auf einen gesperrten Reiter, ohne den Schritt zu wechseln; er nennt den Grund', async () => {
    const withLine = addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE);
    if (!withLine.ok) throw new Error('test setup');
    const sent = submitDraft(withLine.draft, null);
    if (!sent.ok) throw new Error('test setup');
    renderView(fakeApi(), {
      initialDraft: applySendOutcome(sent.draft, sent.body, { status: 'unclear' }),
    });
    await advance();
    const [items, customer] = stepTabs();
    if (items === undefined || customer === undefined) throw new Error('test setup');
    customer.focus();

    fireEvent.keyDown(customer, { key: 'ArrowLeft' });
    await advance();

    expect(document.activeElement).toBe(items);
    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(descriptionOf(items)).toMatch(/gesperrt/);
  });

  it('wechselt bei Lieferung mit Pfeiltasten in den Schritt „Kunde und Adresse“', async () => {
    renderView(fakeApi(), { orderType: 'delivery' });
    await advance();
    const [items, customer] = stepTabs();
    if (items === undefined || customer === undefined) throw new Error('test setup');
    items.focus();

    fireEvent.keyDown(items, { key: 'ArrowRight' });
    await advance();

    expect(document.activeElement).toBe(stepTabs()[1]);
    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('nennt am gesperrten Reiter „Artikel“ eines abgeschickten Entwurfs den Grund', async () => {
    const withLine = addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE);
    if (!withLine.ok) throw new Error('test setup');
    const sent = submitDraft(withLine.draft, null);
    if (!sent.ok) throw new Error('test setup');
    renderView(fakeApi(), {
      initialDraft: applySendOutcome(sent.draft, sent.body, { status: 'unclear' }),
    });
    await advance();

    const items = stepTabs()[0];
    expect(items?.getAttribute('aria-disabled')).toBe('true');
    if (items !== undefined) expect(descriptionOf(items)).toMatch(/gesperrt/);
  });

  it('bleibt beim Wechsel auf Lieferung im zweiten Schritt, der dann auch die Adresse zeigt; der Name bleibt', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    typeInto(nameField(), NAME);

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Lieferung',
      }),
    );
    await advance();

    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(stepTabs()[1]?.textContent?.replace(/\s+/g, ' ').trim()).toBe('2 Kunde und Adresse');
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('combobox', { name: 'Zone' })).toBeDefined();
    expect(valueOf(within(panel).getByRole('textbox', { name: /^Name/ }))).toBe(NAME);
  });

  it('gibt dem Panel in beiden Schritten einen gültigen Namen; der Eingabebereich heißt nicht „Karte“', async () => {
    renderView(fakeApi());
    await advance();

    const nameOf = (panel: HTMLElement) =>
      (panel.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
        .trim();
    expect(nameOf(screen.getByRole('tabpanel'))).not.toBe('');
    const tabs = screen.getByRole('tablist', { name: 'Schritte' });
    const area = tabs.closest('section, [role="region"]');
    expect(area === null || area.getAttribute('aria-labelledby') === null).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    expect(nameOf(screen.getByRole('tabpanel'))).not.toBe('');
  });

  it('setzt aria-controls nur am gewählten Reiter', async () => {
    renderView(fakeApi());
    await advance();

    const [items, customer] = stepTabs();
    expect(items?.getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id);
    expect(customer?.hasAttribute('aria-controls')).toBe(false);
  });

  it('sagt in der Fehlermeldung am Feld, was geht (Rufnummer: höchstens 50 Zeichen)', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({ status: 'rejected', error: 'invalid_input', paths: ['contact_phone'] }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    expect(descriptionOf(phoneField())).toMatch(/höchstens 50 Zeichen/);
  });

  // Ein unsichtbares Zeichen sieht man nicht; die Längenangabe führte in die Irre. Der Satz nennt den
  // Ausweg wie an den Adressfeldern.
  it('nennt bei einem unsichtbaren Zeichen in Name oder Notiz den Ausweg, bei zu langer Rufnummer die Länge', async () => {
    await readyWithFunghi(
      fakeApi({
        create: () => ({
          status: 'rejected',
          error: 'invalid_input',
          paths: ['contact_name', 'contact_phone', 'note'],
          formatPaths: ['contact_name', 'note'],
        }),
      }),
    );
    await fillCustomer();
    await clickCreate();

    for (const field of [nameField(), noteField()]) {
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(descriptionOf(field)).toContain(INVISIBLE_CHAR_TEXT);
      expect(descriptionOf(field)).not.toContain('höchstens');
    }
    expect(descriptionOf(phoneField())).toMatch(/höchstens 50 Zeichen/);
    expect(descriptionOf(phoneField())).not.toContain(INVISIBLE_CHAR_TEXT);
  });
});

// Hinweis einer Sperre, die beim Einhängen schon bestand: sichtbar, aber außerhalb der Alarm-Region
// (ein Vorleser liest ihn beim Öffnen nicht vor); die Region selbst bleibt leer.
function knownLockNote(): HTMLElement {
  expect(screen.getByRole('alert').textContent ?? '').toBe('');
  const note = document.querySelector('.ticket__alert:not([role]) .note');
  if (!(note instanceof HTMLElement)) throw new Error('no visible lock note');
  return note;
}

// --- Artikel „momentan aus“ ---------------------------------------------------------------------------

describe('NewOrderPage anlegen: Artikel „momentan aus“ sperrt „Bestellung anlegen“ vorab', () => {
  const REASON_END = 'ist inzwischen aus. Entfernen oder ersetzen.';

  function offPreview(
    orderType: 'pickup' | 'takeaway',
    itemIndex: number,
    nameExpected = true,
  ): PreviewOrderResult {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: orderType,
        goods: { ok: false, error: 'item_unavailable', item_index: itemIndex },
        charge: null,
      },
      verdict: { ok: false, error: 'item_unavailable' },
      contact_name_expected: nameExpected,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    return { status: 'ok', preview };
  }

  it('sperrt den Knopf ohne `disabled` und hängt den sichtbaren Grund an ihn', async () => {
    await readyWithFunghi(fakeApi({ preview: () => offPreview('pickup', 0) }));
    await fillCustomer();

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(descriptionOf(button)).toContain(REASON_END);
    expect(descriptionOf(button)).toContain(FUNGHI);
    expect(within(ticket()).getByText(new RegExp(escape(REASON_END)))).toBeDefined();
  });

  it('nennt den Artikel, den das Urteil nennt, nicht den ersten auf dem Zettel', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.items.length === 2 ? offPreview('pickup', 1) : acceptedPreview(draft),
    });
    await readyWithFunghi(fake);
    await addCola();
    await fillCustomer();

    const reason = descriptionOf(createButton());
    expect(reason).toContain(COLA);
    expect(reason).toContain(REASON_END);
    expect(reason).not.toContain(FUNGHI);
  });

  it('ein Tipp legt nichts an, sagt den Grund an und führt zur genannten Position', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.items.length === 2 ? offPreview('pickup', 1) : acceptedPreview(draft),
    });
    await readyWithFunghi(fake);
    await addCola();
    await fillCustomer();

    await clickCreate();

    expect(fake.createCalls).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(stepTabs()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(within(ticket()).getByRole('group', { name: COLA_LINE }));
    const said = screen
      .getAllByRole('status')
      .map((region) => region.textContent ?? '')
      .join(' ');
    expect(said).toContain(REASON_END);
    expect(said).not.toMatch(EURO_AMOUNT);
  });

  it('geht dem Blatt vor: fehlt auch der Name, öffnet sich kein Blatt', async () => {
    const fake = fakeApi({ preview: () => offPreview('pickup', 0) });
    await readyWithFunghi(fake);

    await clickCreate();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(0);
    expect(document.activeElement).toBe(within(ticket()).getByRole('group', { name: FUNGHI_LINE }));
  });

  it('sperrt auch bei Mitnehmen', async () => {
    const fake = fakeApi({ preview: () => offPreview('takeaway', 0, false) });
    await readyWithFunghi(fake, { orderType: 'takeaway' });

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(button)).toContain(REASON_END);

    await clickCreate();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('gibt den Knopf frei, sobald die Position entfernt ist und das Urteil sie nicht mehr nennt', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.items.length === 2 ? offPreview('pickup', 1) : acceptedPreview(draft),
    });
    await readyWithFunghi(fake);
    await addCola();
    await fillCustomer();
    expect(createButton().getAttribute('aria-disabled')).toBe('true');

    const cola = within(ticket()).getByRole('group', { name: COLA_LINE });
    fireEvent.click(within(cola).getByRole('button', { name: 'Entfernen' }));
    await advance(DELAY_MS);

    expect(createButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(descriptionOf(createButton())).not.toContain(REASON_END);
    expect(within(ticket()).queryByText(new RegExp(escape(REASON_END)))).toBeNull();

    await clickCreate();
    expect(fake.createCalls).toHaveLength(1);
  });

  for (const error of ['not_found', 'price_missing'] as const) {
    it(`sperrt nicht bei ${error}: das entscheidet erst der Server beim Anlegen`, async () => {
      const preview = OrderPreviewResponseSchema.parse({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error, item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error },
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: {
          now: { open: true },
          raster_minutes: [],
          preselected_minutes: null,
          requested: null,
        },
        manual_total: null,
      });
      await readyWithFunghi(fakeApi({ preview: () => ({ status: 'ok', preview }) }));
      await fillCustomer();

      expect(createButton().getAttribute('aria-disabled')).not.toBe('true');
    });
  }

  it('sperrt nicht, solange das Urteil noch aussteht', async () => {
    const pending = deferred<PreviewOrderResult>();
    await readyWithFunghi(fakeApi({ preview: () => pending.promise }));
    await fillCustomer();

    expect(createButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(descriptionOf(createButton())).not.toContain(REASON_END);
  });
});
