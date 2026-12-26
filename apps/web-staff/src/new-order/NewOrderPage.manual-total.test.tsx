import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryPlacesResponseSchema,
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type DeliveryPlace,
  type OrderDetail,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { GetOrderDetailResult } from '../api/orders';
import { fingerTap } from '../../test/finger-tap';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  createDraft,
  setAddressField,
  setCustomerField,
  setPlace,
  setRemember,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { LINE_WITHOUT_REMOVALS, POSITION_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Gesamtpreis von Hand auf „Neue Bestellung“ (ADR 0046, ADR 0048 §8; Prototyp annahme-bestellung,
// Summenzeile `sum__tap` und Blatt „Gesamtpreis ändern“): Steht eine angenommene Summe des Servers da und
// ist die Eingabe änderbar und online, ist die Summenzeile ein Knopf „…, Gesamtpreis ändern“. Er öffnet ein
// Blatt mit einem Feld „Gesamtpreis in Euro“; „Übernehmen“ setzt einen gültigen Betrag am Entwurf, der
// als `manual_total_cents` in Vorschau und Anlegen geht. Beide Beträge („Gesamtpreis von Hand … ·
// berechnet …“) nennt nur die Antwort des Servers. Ist der Betrag gleich der berechneten Summe, ist das
// keine Ausnahme. Kein Grund-Feld. Die Bestätigung vergleicht mit dem gesetzten Betrag und nennt bei einem
// gesetzten Preis zusätzlich die berechnete Summe, beides aus dem gelesenen Detail. Offline
// gibt es den Knopf nicht; ein gesetzter Betrag bleibt am Entwurf. Ansagen nennen nie einen Betrag. Die
// Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c1';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c2';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';

const FUNGHI = 'Pizza Funghi (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';
const NAME = 'Testkundin Preis (erfunden)';
const PHONE = '+49 30 23125 311';

// Absichtlich nicht aus Kartenpreisen nachrechenbar: die Oberfläche zeigt genau die Zahlen des Servers.
const COMPUTED = 1400;
const DELIVERY_COMPUTED = 2650;
const DELIVERY_SUBTOTAL = 2300;
const DELIVERY_FEE = 350;
const ZONE_ID = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';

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

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
  ],
  incomplete: [],
});

function altdorf(): DeliveryPlace {
  const place = PLACES.places[0];
  if (place === undefined) throw new Error('test setup: place');
  return place;
}

// --- Antworten des Servers -------------------------------------------------------------------------

function lines(draft: OrderQuoteDraft) {
  return draft.items.map((item, index) => ({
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
  }));
}

// Wie der Server: ein gesetzter, abweichender Betrag steht als `manual_total` neben der berechneten Summe;
// gleich berechnet → `null`.
function manualOf(draft: OrderQuoteDraft, computed: number) {
  const manual = draft.manual_total_cents;
  return manual === undefined || manual === computed
    ? null
    : { total_cents: manual, computed_total_cents: computed };
}

type PreviewMode = 'accepted' | 'manual_exceeds' | 'below_minimum' | 'item_unavailable';

function previewFor(
  draft: OrderQuoteDraft,
  mode: PreviewMode = 'accepted',
  computed: number = COMPUTED,
): PreviewOrderResult {
  if (draft.order_type === 'delivery') {
    const shortfall = mode === 'below_minimum' ? 500 : 0;
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: {
          ok: true,
          terms: {
            zone_id: ZONE_ID,
            zone_name: 'Zone Nord (erfunden)',
            delivery_fee_cents: DELIVERY_FEE,
            min_order_cents: 2000,
            delivery_time_minutes: 40,
          },
        },
        goods: {
          ok: true,
          lines: lines(draft),
          item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
          subtotal_cents: DELIVERY_SUBTOTAL,
          tax_cents: 0,
        },
        charge: {
          kind: 'delivery',
          computed_total_cents: DELIVERY_COMPUTED,
          exceeds_limits: false,
          minimum_order_shortfall_cents: shortfall,
        },
      },
      verdict:
        mode === 'below_minimum' ? { ok: false, error: 'below_minimum_order' } : { ok: true },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: mode === 'below_minimum' ? null : manualOf(draft, DELIVERY_COMPUTED),
    });
    return { status: 'ok', preview };
  }
  const orderType = draft.order_type;
  if (mode === 'item_unavailable') {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: orderType,
        goods: { ok: false, error: 'item_unavailable', item_index: 0 },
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
  const exceeds = mode === 'manual_exceeds' && draft.manual_total_cents !== undefined;
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: orderType,
      goods: {
        ok: true,
        lines: lines(draft),
        item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
        subtotal_cents: computed,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: computed, exceeds_limits: false },
    },
    verdict: exceeds ? { ok: false, error: 'manual_total_exceeds_limit' } : { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: exceeds ? null : manualOf(draft, computed),
  });
  return { status: 'ok', preview };
}

function detail(totalCents: number): OrderDetail {
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: '0042',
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
    subtotal_cents: COMPUTED,
    total_cents: totalCents,
    manual_total: totalCents === COMPUTED ? null : { computed_total_cents: COMPUTED },
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23',
        item_name: FUNGHI,
        variant_name: 'groß',
        unit_price_cents: COMPUTED,
        line_total_cents: COMPUTED,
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

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
}

function fakeApi(
  opts: {
    readonly preview?: (
      draft: OrderQuoteDraft,
      call: number,
    ) => PreviewOrderResult | Promise<PreviewOrderResult>;
    readonly create?: () => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    readonly detail?: () => GetOrderDetailResult;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
  const createCalls: CreateOrderBody[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: PLACES.places, incompleteCount: 0 };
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
        ? previewFor(draft)
        : opts.preview(draft, previewCalls.length);
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined ? CREATED : opts.create();
    },
    async getOrderDetail() {
      return opts.detail === undefined ? { status: 'ok', order: detail(COMPUTED) } : opts.detail();
    },
  };
  return { api, previewCalls, createCalls };
}

// --- Seite mit gehaltenem Entwurf ------------------------------------------------------------------

// Der zuletzt gehaltene Entwurf, für Prüfungen am Speicher.
let heldDraft: OrderDraft | null = null;

function DraftHolder({
  api,
  initialDraft,
  connection,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection: ConnectionStatus;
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
      previewDelayMs={DELAY_MS}
      onSessionExpired={() => undefined}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

interface View {
  setConnection(next: ConnectionStatus): Promise<void>;
}

async function renderPage(
  fake: FakeApi,
  draft: OrderDraft,
  connection: ConnectionStatus = 'online',
): Promise<View> {
  const view = render(<DraftHolder api={fake.api} initialDraft={draft} connection={connection} />);
  await advance();
  return {
    async setConnection(next) {
      view.rerender(<DraftHolder api={fake.api} initialDraft={draft} connection={next} />);
      await advance();
    },
  };
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Abholung mit Funghi, Name und Rufnummer: ließe sich sofort anlegen.
function pickupDraft(): OrderDraft {
  const withItem = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  const withName = ok(setCustomerField(withItem, 'name', NAME));
  return ok(setCustomerField(withName, 'phone', PHONE));
}

// Lieferung mit Funghi, Ort, Adresse und Kontakt (Schritt „Artikel“).
function deliveryDraft(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setPlace(draft, altdorf()));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  // Mit Straße gehört die Antwort auf „Adresse merken?“ dazu (FA-05 T3).
  draft = ok(setRemember(draft, 'no'));
  draft = ok(setCustomerField(draft, 'name', NAME));
  return ok(setCustomerField(draft, 'phone', PHONE));
}

// Die Vorschau zur Seite steht (Tipp-Pause abgewartet).
async function readyPage(
  fake: FakeApi,
  draft: OrderDraft = pickupDraft(),
  connection: ConnectionStatus = 'online',
): Promise<View> {
  const view = await renderPage(fake, draft, connection);
  await advance(DELAY_MS);
  return view;
}

// --- Zugriff über Rollen ---------------------------------------------------------------------------

const SUM_BUTTON = /Gesamtpreis ändern$/;
const EURO_AMOUNT = /\d+,\d{2}\s*€/;

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function sumButton(): HTMLElement {
  return within(ticket()).getByRole('button', { name: SUM_BUTTON });
}

function querySumButton(): HTMLElement | null {
  return within(ticket()).queryByRole('button', { name: SUM_BUTTON });
}

// Texte aller Status-Regionen im Blatt.
function sheetStatusTexts(): string[] {
  return within(sheet())
    .queryAllByRole('status')
    .map((el) => (el.textContent ?? '').trim());
}

function ticketHeading(): HTMLElement {
  return within(ticket()).getByRole('heading', { name: 'Bestellzettel' });
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog', { name: /Gesamtpreis/ });
}

function querySheet(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: /Gesamtpreis/ });
}

function amountField(): HTMLInputElement {
  const field = within(sheet()).getByRole('textbox', { name: /^Gesamtpreis in Euro/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return field;
}

function applyButton(): HTMLElement {
  return within(sheet()).getByRole('button', { name: /^Übernehmen$/ });
}

function queryRevertButton(): HTMLElement | null {
  return within(sheet()).queryByRole('button', { name: /^Zurücknehmen$/ });
}

// Einzelne Tipps mit dem Finger, jeder eine Sekunde nach dem vorigen: dichter aufeinander wären es Doppeltipps.
let tapAtMs = 0;
function tap(el: HTMLElement): void {
  tapAtMs += 1000;
  fingerTap(el, { detail: 1, x: 1000, y: 640, atMs: tapAtMs });
}

async function openSheet(): Promise<void> {
  tap(sumButton());
  await advance();
}

function typeAmount(text: string): void {
  fireEvent.change(amountField(), { target: { value: text } });
}

// Betrag setzen und die Antwort des Servers abwarten.
async function setAmount(text: string): Promise<void> {
  await openSheet();
  typeAmount(text);
  tap(applyButton());
  await advance(DELAY_MS);
}

function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function liveTexts(): string[] {
  return [...screen.queryAllByRole('status'), ...screen.queryAllByRole('alert')].map(
    (el) => el.textContent ?? '',
  );
}

function manualCalls(fake: FakeApi): OrderQuoteDraft[] {
  return fake.previewCalls.filter((call) => call.manual_total_cents !== undefined);
}

function amount(cents: number): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' })
    .format(cents / 100)
    .replace(/\s/g, ' ');
}

// Betrag wie auf dem Bildschirm, mit beliebigem Leerraum vor dem Euro-Zeichen.
function amountPattern(cents: number): string {
  return escape(amount(cents)).replace(' ', '\\s*');
}

function tabbablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  );
}

// Cola aus der Kategorie „Getränke“ auf den Zettel (ohne die Tipp-Pause abzuwarten).
function pickCola(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Getränke' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${escape(COLA)}, 0,33 l `) }));
}

async function clickCreate(): Promise<void> {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (next !== null) fireEvent.click(next);
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
  await advance();
}

beforeEach(() => {
  vi.useFakeTimers();
  heldDraft = null;
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// --- Zettel: Summe als Knopf ---------------------------------------------------------------------

describe('Gesamtpreis von Hand: die Summe ist ein Knopf, nur wenn eine angenommene Summe dasteht', () => {
  it('bietet bei angenommener Summe den Knopf „…, Gesamtpreis ändern“ im Zettel an', async () => {
    await readyPage(fakeApi());

    expect(sumButton().textContent ?? '').toMatch(new RegExp(amountPattern(COMPUTED)));
  });

  // Die Fälle ohne Knopf beginnen mit stehender Summe und Knopf: sie prüfen den Wechsel, nicht nur, dass
  // es keinen Knopf gibt.
  it('ohne Position (letzte entfernt) kein Knopf', async () => {
    await readyPage(fakeApi());
    expect(querySumButton()).not.toBeNull();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Entfernen' }));
    await advance(DELAY_MS);

    expect(querySumButton()).toBeNull();
  });

  it('während die Summe neu berechnet wird, kein Knopf', async () => {
    await readyPage(fakeApi());
    expect(querySumButton()).not.toBeNull();

    pickCola();
    await advance();

    expect(querySumButton()).toBeNull();
  });

  it('nach einem Fehler der Vorschau kein Knopf', async () => {
    await readyPage(
      fakeApi({
        preview: (draft, call) => (call === 1 ? previewFor(draft) : { status: 'network' }),
      }),
    );
    expect(querySumButton()).not.toBeNull();

    pickCola();
    await advance(DELAY_MS);

    expect(within(ticket()).getByRole('button', { name: 'Summe erneut berechnen' })).toBeTruthy();
    expect(querySumButton()).toBeNull();
  });

  it('während der Server bremst, kein Knopf', async () => {
    await readyPage(
      fakeApi({
        preview: (draft, call) =>
          call === 1 ? previewFor(draft) : { status: 'rate_limited', retryAfterSeconds: 30 },
      }),
    );
    expect(querySumButton()).not.toBeNull();

    pickCola();
    await advance(DELAY_MS);

    expect(querySumButton()).toBeNull();
  });

  it('bei einer Ablehnung (Position aus) kein Knopf', async () => {
    await readyPage(
      fakeApi({
        preview: (draft, call) =>
          call === 1 ? previewFor(draft) : previewFor(draft, 'item_unavailable'),
      }),
    );
    expect(querySumButton()).not.toBeNull();

    pickCola();
    await advance(DELAY_MS);

    expect(querySumButton()).toBeNull();
  });

  it('unter dem Mindestbestellwert steht die Summe, aber kein Knopf: der Betrag hebt keine Ablehnung auf', async () => {
    await readyPage(
      fakeApi({
        preview: (draft, call) =>
          call === 1 ? previewFor(draft) : previewFor(draft, 'below_minimum'),
      }),
      deliveryDraft(),
    );
    expect(querySumButton()).not.toBeNull();

    pickCola();
    await advance(DELAY_MS);

    expect(within(ticket()).getByText(/Unter dem Mindestbestellwert/)).toBeTruthy();
    expect(ticket().textContent ?? '').toMatch(/Summe\s*\d+,\d{2}\s*€/);
    expect(querySumButton()).toBeNull();
  });

  it('offline kein Knopf und kein Betrag', async () => {
    const view = await readyPage(fakeApi());
    expect(querySumButton()).not.toBeNull();

    await view.setConnection('offline');

    expect(querySumButton()).toBeNull();
    expect(ticket().textContent ?? '').not.toMatch(EURO_AMOUNT);
  });

  it('während die Bestellung angelegt wird (gesperrt), kein Knopf', async () => {
    let release: (outcome: CreateOrderOutcome) => void = () => undefined;
    const fake = fakeApi({
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          release = resolve;
        }),
    });
    await readyPage(fake);
    expect(querySumButton()).not.toBeNull();

    await clickCreate();

    expect(heldDraft?.submission.kind).toBe('sending');
    expect(querySumButton()).toBeNull();
    release({ status: 'unclear' });
    await advance();
    expect(heldDraft?.submission.kind).toBe('locked');
    expect(querySumButton()).toBeNull();
  });

  it('bei Lieferung mit angenommener Summe gibt es den Knopf ebenso', async () => {
    await readyPage(fakeApi(), deliveryDraft());

    expect(sumButton().textContent ?? '').toMatch(new RegExp(amountPattern(DELIVERY_COMPUTED)));
  });
});

// --- Blatt -----------------------------------------------------------------------------------------

describe('Gesamtpreis von Hand: Blatt', () => {
  it('öffnet als modales Blatt mit dem Fokus auf der Überschrift', async () => {
    await readyPage(fakeApi());
    await openSheet();

    const dialog = sheet();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const heading = within(dialog).getByRole('heading');
    expect(document.activeElement).toBe(heading);
  });

  it('hat ein beschriftetes Feld für Dezimalzahlen, vorbelegt mit dem zahlbaren Betrag', async () => {
    await readyPage(fakeApi());
    await openSheet();

    const field = amountField();
    expect(field.getAttribute('inputmode')).toBe('decimal');
    expect(field.value).toBe('14,00');
    // Sichtbare Beschriftung, nicht nur `aria-label`.
    const label = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
    expect(label?.textContent ?? '').toMatch(/Gesamtpreis in Euro/);
  });

  it('nennt die berechnete Summe aus der Antwort des Servers', async () => {
    await readyPage(fakeApi());
    await openSheet();

    expect(sheet().textContent ?? '').toMatch(new RegExp(`berechnet: ${amountPattern(COMPUTED)}`));
  });

  it('nennt bei Lieferung die berechnete Summe mit der Liefergebühr der Zone', async () => {
    await readyPage(fakeApi(), deliveryDraft());
    await openSheet();

    expect(sheet().textContent ?? '').toMatch(
      new RegExp(
        `berechnet: ${amountPattern(DELIVERY_COMPUTED)} \\(inkl\\. Liefergebühr ${amountPattern(DELIVERY_FEE)}\\)`,
      ),
    );
    expect(amountField().value).toBe('26,50');
  });

  it('hat kein Grund-Feld: genau ein Eingabefeld, keine Auswahl', async () => {
    await readyPage(fakeApi());
    await openSheet();

    expect(within(sheet()).getAllByRole('textbox')).toHaveLength(1);
    expect(within(sheet()).queryByRole('combobox')).toBeNull();
  });

  it('„Zurücknehmen“ gibt es nur, wenn ein Betrag gesetzt ist', async () => {
    await readyPage(fakeApi());
    await openSheet();

    expect(queryRevertButton()).toBeNull();
  });

  it.each([
    ['Text', 'abc'],
    ['leer', ''],
    ['über der Obergrenze', '10000,01'],
    ['drei Nachkommastellen', '12,345'],
  ])(
    'ungültige Eingabe (%s): Fehlertext am Feld, Blatt bleibt offen, nichts gesetzt',
    async (_label, text) => {
      const fake = fakeApi();
      await readyPage(fake);
      await openSheet();

      typeAmount(text);
      tap(applyButton());
      await advance(DELAY_MS);

      expect(querySheet()).not.toBeNull();
      const field = amountField();
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const alert = within(sheet()).getByRole('alert');
      expect((alert.textContent ?? '').trim()).not.toBe('');
      expect(descriptionOf(field)).toContain((alert.textContent ?? '').trim());
      expect(manualCalls(fake)).toHaveLength(0);
      expect(heldDraft?.manualTotalCents).toBeNull();
    },
  );

  it('ohne Fehler ist das Feld nicht als ungültig markiert', async () => {
    await readyPage(fakeApi());
    await openSheet();

    expect(amountField().getAttribute('aria-invalid')).not.toBe('true');
    expect(within(sheet()).queryByRole('alert')).toBeNull();
  });

  it('Escape schließt ohne Wirkung; der Fokus geht zurück auf den Summen-Knopf', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await openSheet();
    typeAmount('12,50');

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await advance(DELAY_MS);

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);
    expect(document.activeElement).toBe(sumButton());
  });

  it('die Zurück-Geste schließt ohne Wirkung; der Fokus geht zurück auf den Summen-Knopf', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await openSheet();
    typeAmount('12,50');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await advance(DELAY_MS);

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);
    expect(document.activeElement).toBe(sumButton());
  });

  it('legt beim Öffnen einen Eintrag im Verlauf an, ohne die Adresse zu ändern', async () => {
    await readyPage(fakeApi());
    const before = window.history.length;

    await openSheet();

    expect(window.history.length).toBe(before + 1);
    expect(window.location.pathname).toBe('/neu');
  });

  it('Tab und Umschalt+Tab kreisen im Blatt', async () => {
    await readyPage(fakeApi());
    await openSheet();
    const dialog = sheet();
    const items = tabbablesIn(dialog);
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) throw new Error('nichts fokussierbar');
    expect(items).toContain(amountField());
    expect(items).toContain(applyButton());

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('Gesamtpreis von Hand: Tipp-Schutz im Blatt', () => {
  it('der Doppeltipp auf die Summe löst „Übernehmen“ nicht aus (kein pointerdown im Blatt)', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await openSheet();
    typeAmount('12,50');

    fireEvent.click(applyButton(), { detail: 1 });
    await advance(DELAY_MS);

    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
  });

  it('der zweite Klick einer Klickfolge zählt nie', async () => {
    await readyPage(fakeApi());
    await openSheet();
    typeAmount('12,50');

    fireEvent.pointerDown(applyButton());
    fireEvent.click(applyButton(), { detail: 2 });
    await advance();

    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
  });

  it('ein Klick über die Tastatur (detail 0) wirkt ohne pointerdown', async () => {
    await readyPage(fakeApi());
    await openSheet();
    typeAmount('12,50');

    fireEvent.click(applyButton(), { detail: 0 });
    await advance();

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBe(1250);
  });
});

// --- Setzen, Anzeige, Zurücknehmen ----------------------------------------------------------------

describe('Gesamtpreis von Hand: setzen und anzeigen', () => {
  it('„Übernehmen“ setzt den Betrag, schließt das Blatt und fragt die Vorschau mit manual_total_cents', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await openSheet();
    typeAmount('12,50');

    tap(applyButton());
    await advance();

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBe(1250);
    await advance(DELAY_MS);
    expect(fake.previewCalls.at(-1)).toMatchObject({ manual_total_cents: 1250 });
  });

  it('nimmt den Punkt der Tablet-Tastatur als Dezimaltrenner', async () => {
    await readyPage(fakeApi());
    await setAmount('12.50');

    expect(heldDraft?.manualTotalCents).toBe(1250);
  });

  it('zeigt beide Beträge erst aus der Antwort des Servers, als Text', async () => {
    let answerManual: (result: PreviewOrderResult) => void = () => undefined;
    const fake = fakeApi({
      preview: (draft) =>
        draft.manual_total_cents === undefined
          ? previewFor(draft)
          : new Promise<PreviewOrderResult>((resolve) => {
              answerManual = resolve;
            }),
    });
    await readyPage(fake);
    await openSheet();
    typeAmount('12,50');
    tap(applyButton());
    await advance(DELAY_MS);

    // Die Anfrage ist unterwegs: kein Betrag aus dem Entwurf.
    expect(ticket().textContent ?? '').not.toMatch(/Gesamtpreis von Hand/);
    expect(ticket().textContent ?? '').not.toMatch(new RegExp(amountPattern(1250)));

    const last = fake.previewCalls.at(-1);
    if (last === undefined) throw new Error('keine Vorschau');
    answerManual(previewFor(last));
    await advance();

    const changed = ticket().querySelector('.sum__changed');
    expect(changed?.textContent ?? '').toMatch(
      new RegExp(
        `Gesamtpreis von Hand ${amountPattern(1250)} · berechnet ${amountPattern(COMPUTED)}`,
      ),
    );
  });

  it('der Summen-Knopf heißt „Summe 14,00 €, Gesamtpreis ändern“ (Leerraum zwischen Wort und Betrag)', async () => {
    await readyPage(fakeApi());

    expect(
      within(ticket()).getByRole('button', {
        name: new RegExp(`^Summe ${amountPattern(COMPUTED)}, Gesamtpreis ändern$`),
      }),
    ).toBe(sumButton());
  });

  it('bei gesetztem Betrag beschreibt der Hinweis „… berechnet …“ den Summen-Knopf', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');

    expect(descriptionOf(sumButton())).toMatch(new RegExp(`berechnet ${amountPattern(COMPUTED)}`));
  });

  it('ohne gesetzten Betrag hat der Summen-Knopf keine Beschreibung mit „berechnet“', async () => {
    await readyPage(fakeApi());

    expect(descriptionOf(sumButton())).not.toMatch(/berechnet/);
  });

  it('das Feld hat enterkeyhint „done“ und markiert beim Fokus seinen Text', async () => {
    await readyPage(fakeApi());
    await openSheet();
    const field = amountField();

    act(() => {
      field.focus();
    });

    expect(field.getAttribute('enterkeyhint')).toBe('done');
    expect(field.value.length).toBeGreaterThan(0);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it('der Knopf bleibt nach dem Setzen erreichbar; das Blatt ist mit dem gesetzten Betrag vorbelegt und bietet „Zurücknehmen“', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');

    await openSheet();

    expect(amountField().value).toBe('12,50');
    expect(queryRevertButton()).not.toBeNull();
  });

  it('sagt das Setzen ohne Betrag an', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');

    const texts = liveTexts();
    expect(texts.some((text) => text.includes('Gesamtpreis von Hand gesetzt.'))).toBe(true);
    expect(texts.filter((text) => EURO_AMOUNT.test(text))).toEqual([]);
    expect(texts.filter((text) => /12,50|1250/.test(text))).toEqual([]);
  });

  it('nimmt 0 € an („aufs Haus“)', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await setAmount('0');

    expect(heldDraft?.manualTotalCents).toBe(0);
    expect(fake.previewCalls.at(-1)).toMatchObject({ manual_total_cents: 0 });
  });

  it('Lieferung: Betrag mit Liefergebühr setzen; der Zettel nennt beide Beträge des Servers', async () => {
    const fake = fakeApi();
    await readyPage(fake, deliveryDraft());
    await setAmount('20,00');

    expect(fake.previewCalls.at(-1)).toMatchObject({
      order_type: 'delivery',
      manual_total_cents: 2000,
    });
    expect(ticket().querySelector('.sum__changed')?.textContent ?? '').toMatch(
      new RegExp(
        `Gesamtpreis von Hand ${amountPattern(2000)} · berechnet ${amountPattern(DELIVERY_COMPUTED)}`,
      ),
    );
  });

  it('gleich der berechneten Summe ist keine Ausnahme: das Blatt bleibt offen mit sichtbarem Hinweis am Feld, nichts gesetzt; „Abbrechen“ schließt', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await openSheet();
    typeAmount('14,00');

    tap(applyButton());
    await advance(DELAY_MS);

    expect(querySheet()).not.toBeNull();
    const hint = within(sheet())
      .getAllByRole('status')
      .find((el) => (el.textContent ?? '').includes('entspricht der berechneten Summe'));
    if (hint === undefined) throw new Error('kein Hinweis im Blatt');
    // Für Sehende: nicht in einer versteckten Statusregion.
    expect(hint.closest('.visually-hidden')).toBeNull();
    expect(descriptionOf(amountField())).toContain('entspricht der berechneten Summe');
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);

    tap(within(sheet()).getByRole('button', { name: /^Abbrechen$/ }));
    await advance();
    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(ticket().textContent ?? '').not.toMatch(/Gesamtpreis von Hand/);
  });

  it('gleich der berechneten Summe bei gesetztem Betrag: zurückgenommen, Blatt zu, Ansage ohne Betrag', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await setAmount('12,50');
    await openSheet();
    typeAmount('14,00');

    tap(applyButton());
    await advance(DELAY_MS);

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(fake.previewCalls.at(-1)).not.toHaveProperty('manual_total_cents');
    const texts = liveTexts();
    expect(texts.some((text) => text.includes('entspricht der berechneten Summe'))).toBe(true);
    expect(texts.filter((text) => EURO_AMOUNT.test(text))).toEqual([]);
  });

  it('„gleich berechnet“ gilt nach der Antwort beim Tipp, nicht nach dem Stand beim Öffnen', async () => {
    // Nach der Rückkehr der Verbindung rechnet der Server die Summe neu (anderer Kartenpreis).
    const fake = fakeApi({
      preview: (draft, call) => previewFor(draft, 'accepted', call === 1 ? COMPUTED : 1500),
    });
    const view = await readyPage(fake);
    await openSheet();
    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);

    typeAmount('15,00');
    tap(applyButton());
    await advance(DELAY_MS);

    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);
  });

  it('ohne aktuelle Antwort (wird berechnet) übernimmt das Blatt nichts und sagt warum', async () => {
    let answerSecond: (result: PreviewOrderResult) => void = () => undefined;
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1
          ? previewFor(draft)
          : new Promise<PreviewOrderResult>((resolve) => {
              answerSecond = resolve;
            }),
    });
    const view = await readyPage(fake);
    await openSheet();
    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);

    typeAmount('12,50');
    tap(applyButton());
    await advance();

    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    const notes = [
      ...within(sheet()).queryAllByRole('status'),
      ...within(sheet()).queryAllByRole('alert'),
    ].map((el) => (el.textContent ?? '').trim());
    expect(notes.some((text) => text !== '')).toBe(true);
    const last = fake.previewCalls.at(-1);
    if (last !== undefined) answerSecond(previewFor(last));
    await advance();

    // Die Antwort ist da: der Hinweis gilt nicht mehr, die berechnete Summe steht.
    expect(sheetStatusTexts()).toEqual(sheetStatusTexts().map(() => ''));
    expect(sheet().textContent ?? '').not.toMatch(/wird (gerade )?berechnet/);
    expect(sheet().textContent ?? '').toMatch(new RegExp(`berechnet: ${amountPattern(COMPUTED)}`));
  });

  it('„entspricht der berechneten Summe“ verschwindet, wenn sich die berechnete Summe ändert', async () => {
    const fake = fakeApi({
      preview: (draft, call) => previewFor(draft, 'accepted', call === 1 ? COMPUTED : 1500),
    });
    const view = await readyPage(fake);
    await openSheet();
    typeAmount('14,00');
    tap(applyButton());
    await advance();
    expect(sheetStatusTexts().join(' ')).toContain('entspricht der berechneten Summe');

    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);

    expect(sheet().textContent ?? '').toMatch(new RegExp(`berechnet: ${amountPattern(1500)}`));
    expect(sheetStatusTexts().join(' ')).not.toContain('entspricht der berechneten Summe');
  });

  it('scheitert die Vorschau bei offenem Blatt: „Summe gerade nicht verfügbar …“ statt „wird berechnet“, nichts übernommen', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? previewFor(draft) : { status: 'error' }),
    });
    const view = await readyPage(fake);
    await openSheet();
    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);

    expect(sheet().textContent ?? '').toContain(
      'Summe gerade nicht verfügbar — Blatt schließen und am Zettel neu versuchen.',
    );
    expect(sheet().textContent ?? '').not.toMatch(/wird (gerade )?berechnet/);

    typeAmount('12,50');
    tap(applyButton());
    await advance(DELAY_MS);

    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);
    expect(sheet().textContent ?? '').not.toMatch(/wird (gerade )?berechnet/);
  });

  it('der gesetzte Betrag bleibt bei einer weiteren Position stehen und geht mit in die neue Vorschau', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await setAmount('12,50');

    pickCola();
    await advance(DELAY_MS);

    expect(heldDraft?.lines).toHaveLength(2);
    expect(heldDraft?.manualTotalCents).toBe(1250);
    expect(fake.previewCalls.at(-1)).toMatchObject({ manual_total_cents: 1250 });
    expect(fake.previewCalls.at(-1)?.items).toHaveLength(2);
  });

  it('die Ablehnung „über der Obergrenze“ des Servers steht als Text im Zettel', async () => {
    await readyPage(fakeApi({ preview: (draft) => previewFor(draft, 'manual_exceeds') }));
    await setAmount('9999,99');

    expect(ticket().textContent ?? '').toContain(
      'Gesamtpreis von Hand über der Obergrenze für eine Bestellung.',
    );
  });

  it('die fette Summenzeile nennt den zahlbaren (gesetzten) Betrag', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');

    expect(sumButton().textContent ?? '').toMatch(new RegExp(amountPattern(1250)));
    expect(ticket().querySelector('.sum__changed')?.textContent ?? '').toMatch(
      new RegExp(`berechnet ${amountPattern(COMPUTED)}`),
    );
  });

  it('nach „Übernehmen“ steht der Fokus auf der Überschrift des Zettels', async () => {
    await readyPage(fakeApi());
    await openSheet();
    typeAmount('12,50');

    tap(applyButton());
    await advance();

    expect(querySheet()).toBeNull();
    expect(document.activeElement).toBe(ticketHeading());
  });
});

describe('Gesamtpreis von Hand: zurücknehmen', () => {
  it('„Zurücknehmen“ nimmt den Betrag zurück; die Vorschau fragt ohne Feld, der Hinweis verschwindet', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await setAmount('12,50');
    await openSheet();
    const revert = queryRevertButton();
    if (revert === null) throw new Error('kein „Zurücknehmen“');

    tap(revert);
    await advance(DELAY_MS);

    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(fake.previewCalls.at(-1)).not.toHaveProperty('manual_total_cents');
    expect(ticket().textContent ?? '').not.toMatch(/Gesamtpreis von Hand/);
  });

  it('sagt das Zurücknehmen ohne Betrag an', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');
    await openSheet();
    const revert = queryRevertButton();
    if (revert === null) throw new Error('kein „Zurücknehmen“');

    tap(revert);
    await advance(DELAY_MS);

    const texts = liveTexts();
    expect(texts.some((text) => text.includes('Gesamtpreis zurückgenommen.'))).toBe(true);
    expect(texts.filter((text) => EURO_AMOUNT.test(text))).toEqual([]);
  });

  it('nach „Zurücknehmen“ steht der Fokus auf der Überschrift des Zettels', async () => {
    await readyPage(fakeApi());
    await setAmount('12,50');
    await openSheet();
    const revert = queryRevertButton();
    if (revert === null) throw new Error('kein „Zurücknehmen“');

    tap(revert);
    await advance();

    expect(querySheet()).toBeNull();
    expect(document.activeElement).toBe(ticketHeading());
  });
});

// --- Gesetzter Betrag ohne Summe ------------------------------------------------------------------

describe('Gesamtpreis von Hand: gesetzt, aber keine Summe — nie unsichtbar', () => {
  // Noch kein Ort: Der Server nennt nur den Warenwert und nimmt den gesetzten Betrag nicht an.
  function awaitingPlace(draft: OrderQuoteDraft): PreviewOrderResult {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: {
          ok: true,
          lines: draft.items.map((item) => ({
            item_name: 'Pizza Funghi (erfunden)',
            item_number: '23',
            variant_name: 'groß',
            quantity: item.quantity,
            unit_price_cents: 1357,
            tax_rate: 'reduced',
            piece_total_cents: 1357,
            line_total_cents: 1357,
            tax_cents: 0,
            options_snapshot: [],
            ...LINE_WITHOUT_REMOVALS,
          })),
          item_totals: itemTotalsFor(draft.items, () => 1357),
          subtotal_cents: 1357,
          tax_cents: 0,
        },
        charge: null,
      },
      verdict: { ok: false, incomplete: 'delivery_place_missing' },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    return { status: 'ok', preview };
  }

  it('Lieferung ohne Ort: Warenwert des Servers, kein Knopf; der gesetzte Betrag steht nur als Merkmal', async () => {
    const fake = fakeApi({ preview: (draft) => awaitingPlace(draft) });
    const draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    await readyPage(fake, { ...draft, manualTotalCents: 4321 });

    expect(fake.previewCalls.at(-1)).toMatchObject({ manual_total_cents: 4321 });
    expect(fake.previewCalls.at(-1)).not.toHaveProperty('delivery_address');
    const text = ticket().textContent ?? '';
    expect(text).toMatch(new RegExp(`Warenwert\\s*${amountPattern(1357)}`));
    expect(querySumButton()).toBeNull();
    expect(text).toContain('Gesamtpreis von Hand gesetzt');
    expect(text).not.toMatch(new RegExp(amountPattern(4321)));
    expect(
      within(ticket()).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }),
    ).toBeTruthy();
  });

  // Der Kunde zahlt den gesetzten Betrag, wenn er angelegt wird. Solange der Server ihn nicht bestätigt,
  // steht deshalb keine Zahl fett da, die die Annahme als den zu nennenden Betrag lesen könnte.
  function outsidePlace(draft: OrderQuoteDraft): PreviewOrderResult {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: { ok: false, error: 'outside_delivery_area' },
        goods: {
          ok: true,
          lines: lines(draft),
          item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
          subtotal_cents: 1357,
          tax_cents: 0,
        },
        charge: null,
      },
      verdict: { ok: false, error: 'outside_delivery_area' },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    return { status: 'ok', preview };
  }

  function expectNoAmountToName(): void {
    expect(ticket().querySelectorAll('.total')).toHaveLength(0);
    expect(within(ticket()).queryByText('Summe')).toBeNull();
    expect(ticket().textContent ?? '').not.toMatch(/Summe\s*\d+,\d{2}\s*€/);
    expect(querySumButton()).toBeNull();
    expect(ticket().querySelector('[data-sum-tap]')).toBeNull();
    const text = ticket().textContent ?? '';
    expect(text).toContain('Gesamtpreis von Hand gesetzt');
    expect(text).not.toMatch(new RegExp(amountPattern(4321)));
    expect(
      within(ticket()).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }),
    ).toBeTruthy();
  }

  it('unter dem Mindestwert mit gesetztem Betrag: Warenwert, Gebühr und „Berechnet“ in normaler Schrift, keine fette Zeile', async () => {
    const fake = fakeApi({ preview: (draft) => previewFor(draft, 'below_minimum') });
    await readyPage(fake, { ...deliveryDraft(), manualTotalCents: 4321 });

    expectNoAmountToName();
    const text = ticket().textContent ?? '';
    expect(text).toMatch(new RegExp(`Warenwert\\s*${amountPattern(DELIVERY_SUBTOTAL)}`));
    expect(text).toMatch(new RegExp(`Liefergebühr .*${amountPattern(DELIVERY_FEE)}`));
    expect(text).toMatch(new RegExp(`Berechnet\\s*${amountPattern(DELIVERY_COMPUTED)}`));
  });

  it('gesetzter Betrag über dem Limit: „Berechnet“ in normaler Schrift und der Grund, keine fette Zeile', async () => {
    const fake = fakeApi({ preview: (draft) => previewFor(draft, 'manual_exceeds') });
    await readyPage(fake, { ...pickupDraft(), manualTotalCents: 4321 });

    expectNoAmountToName();
    const text = ticket().textContent ?? '';
    expect(text).toMatch(new RegExp(`Berechnet\\s*${amountPattern(COMPUTED)}`));
    expect(text).toContain('Gesamtpreis von Hand über der Obergrenze für eine Bestellung.');
  });

  it('ohne Ort mit gesetztem Betrag: der Warenwert steht in normaler Schrift', async () => {
    const fake = fakeApi({ preview: (draft) => awaitingPlace(draft) });
    const draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    await readyPage(fake, { ...draft, manualTotalCents: 4321 });

    expectNoAmountToName();
    const text = ticket().textContent ?? '';
    expect(text).toMatch(new RegExp(`Warenwert\\s*${amountPattern(1357)}`));
    expect(text).toContain('Liefergebühr folgt mit der Zone.');
  });

  it('außerhalb mit gesetztem Betrag: der Warenwert steht in normaler Schrift', async () => {
    const fake = fakeApi({ preview: (draft) => outsidePlace(draft) });
    await readyPage(fake, { ...deliveryDraft(), manualTotalCents: 4321 });

    expectNoAmountToName();
    const text = ticket().textContent ?? '';
    expect(text).toMatch(new RegExp(`Warenwert\\s*${amountPattern(1357)}`));
    expect(text).toContain('Außerhalb des Liefergebiets: keine Liefergebühr hinterlegt.');
  });

  it('nach „Zurücknehmen“ ist die Zeile wieder die fette Summe', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        previewFor(draft, draft.manual_total_cents === undefined ? 'accepted' : 'below_minimum'),
    });
    await readyPage(fake, { ...deliveryDraft(), manualTotalCents: 4321 });
    expect(ticket().querySelectorAll('.total')).toHaveLength(0);

    tap(within(ticket()).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }));
    await advance(DELAY_MS);

    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(querySumButton()).not.toBeNull();
    expect(ticket().textContent ?? '').toMatch(
      new RegExp(`Summe\\s*${amountPattern(DELIVERY_COMPUTED)}`),
    );
  });

  it('gesetzter Betrag gleich der angenommenen Summe: die Zeile ist die fette Summe, nicht „Berechnet“', async () => {
    const fake = fakeApi({ preview: (draft) => previewFor(draft, 'accepted') });
    await readyPage(fake, { ...deliveryDraft(), manualTotalCents: DELIVERY_COMPUTED });

    expect(ticket().querySelectorAll('.total')).toHaveLength(2);
    expect(ticket().textContent ?? '').toMatch(
      new RegExp(`Summe\\s*${amountPattern(DELIVERY_COMPUTED)}`),
    );
    expect(ticket().textContent ?? '').not.toContain('Berechnet');
  });

  it('ohne gesetzten Betrag bleibt die Zeile unter dem Mindestwert die fette Summe', async () => {
    const fake = fakeApi({ preview: (draft) => previewFor(draft, 'below_minimum') });
    await readyPage(fake, deliveryDraft());

    expect(ticket().querySelectorAll('.total')).toHaveLength(2);
    expect(ticket().textContent ?? '').toMatch(
      new RegExp(`Summe\\s*${amountPattern(DELIVERY_COMPUTED)}`),
    );
    expect(ticket().textContent ?? '').not.toContain('Berechnet');
  });

  it('bei einer Ablehnung des Servers steht „Gesamtpreis von Hand gesetzt“ mit „Zurücknehmen“; danach geht der Body ohne Feld', async () => {
    const fake = fakeApi({ preview: (draft) => previewFor(draft, 'manual_exceeds') });
    await readyPage(fake);
    await setAmount('9999,99');
    expect(querySumButton()).toBeNull();

    expect(ticket().textContent ?? '').toContain('Gesamtpreis von Hand gesetzt');
    // Nur das Merkmal, kein Betrag aus dem Entwurf.
    expect(ticket().textContent ?? '').not.toMatch(/9\.?999,99/);
    const revert = within(ticket()).getByRole('button', {
      name: /^Zurücknehmen: Gesamtpreis von Hand$/,
    });
    expect(revert.textContent ?? '').toContain('Zurücknehmen');

    tap(revert);
    await advance(DELAY_MS);

    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(ticket().textContent ?? '').not.toContain('Gesamtpreis von Hand gesetzt');
    expect(fake.previewCalls.at(-1)).not.toHaveProperty('manual_total_cents');
    await clickCreate();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('manual_total_cents');
  });

  it('bei leerem Zettel (letzte Position entfernt) bleibt der Betrag, die Zeile mit „Zurücknehmen“ steht; danach geht der Body ohne Feld', async () => {
    const fake = fakeApi();
    await readyPage(fake);
    await setAmount('12,50');

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Entfernen' }));
    await advance(DELAY_MS);

    expect(heldDraft?.lines).toHaveLength(0);
    expect(heldDraft?.manualTotalCents).toBe(1250);
    expect(querySumButton()).toBeNull();
    expect(ticket().textContent ?? '').toContain('Gesamtpreis von Hand gesetzt');
    expect(ticket().textContent ?? '').not.toMatch(new RegExp(amountPattern(1250)));

    tap(within(ticket()).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }));
    await advance();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(ticket().textContent ?? '').not.toContain('Gesamtpreis von Hand gesetzt');

    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`^23 ${escape(FUNGHI)}, groß `) }),
    );
    await advance(DELAY_MS);
    expect(fake.previewCalls.at(-1)).not.toHaveProperty('manual_total_cents');
    await clickCreate();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('manual_total_cents');
  });
});

// --- Anlegen ---------------------------------------------------------------------------------------

describe('Gesamtpreis von Hand: anlegen', () => {
  it('schickt manual_total_cents im Body von POST /api/orders — gültig nach dem Schema der Route', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(1250) }) });
    await readyPage(fake);
    await setAmount('12,50');

    await clickCreate();

    expect(fake.createCalls).toHaveLength(1);
    const body = fake.createCalls[0];
    expect(body?.manual_total_cents).toBe(1250);
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('ohne gesetzten Betrag trägt der Body das Feld nicht', async () => {
    const fake = fakeApi();
    await readyPage(fake);

    await clickCreate();

    expect(fake.createCalls[0]).not.toHaveProperty('manual_total_cents');
  });

  it('die Bestätigung warnt nicht, wenn der Server den gesetzten Betrag angelegt hat', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(1250) }) });
    await readyPage(fake);
    await setAmount('12,50');

    await clickCreate();
    await advance();

    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').toMatch(new RegExp(amountPattern(1250)));
    expect(done.textContent ?? '').not.toMatch(/Vorschau war/);
  });

  it('die Bestätigung warnt mit dem gesetzten Betrag, wenn der Server eine andere Summe nennt', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(COMPUTED) }) });
    await readyPage(fake);
    await setAmount('12,50');

    await clickCreate();
    await advance();

    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').toMatch(new RegExp(`Vorschau war ${amountPattern(1250)}`));
  });
});

describe('Gesamtpreis von Hand: die Bestätigung nennt die Beträge des Servers (ADR 0048 §7)', () => {
  // Gesetzter und berechneter Betrag frei wählbar; `detail` legt den berechneten fest auf `COMPUTED`.
  function detailWith(totalCents: number, computedCents: number): OrderDetail {
    return OrderDetailSchema.parse({
      ...detail(totalCents),
      subtotal_cents: computedCents,
      manual_total: { computed_total_cents: computedCents },
    });
  }

  function deliveryDetail(totalCents: number): OrderDetail {
    return OrderDetailSchema.parse({
      ...detail(totalCents),
      order_type: 'delivery',
      subtotal_cents: DELIVERY_SUBTOTAL,
      manual_total: { computed_total_cents: DELIVERY_COMPUTED },
      delivery: { zone_name: 'Zone Nord (erfunden)', fee_cents: DELIVERY_FEE },
      customer: {
        contact_name: NAME,
        contact_phone: PHONE,
        note: null,
        address: {
          street: 'Linienweg (erfunden)',
          house_number: '7a',
          postal_code: '99911',
          city_district: null,
          floor: null,
        },
      },
    });
  }

  function done(): HTMLElement {
    return screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
  }

  function doneText(): string {
    return done().textContent ?? '';
  }

  function hintPattern(computedCents: number): RegExp {
    return new RegExp(`Gesamtpreis von Hand · berechnet ${amountPattern(computedCents)}`);
  }

  function announcement(): string {
    return within(done()).getByRole('status').textContent ?? '';
  }

  async function createdWithAmount(
    answer: () => GetOrderDetailResult,
    text = '12,50',
  ): Promise<void> {
    await readyPage(fakeApi({ detail: answer }));
    await setAmount(text);
    await clickCreate();
    await advance();
  }

  it('steht bei der Summe „Gesamtpreis von Hand · berechnet …“, ohne Abweichungswarnung', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detail(1250) }));

    expect(doneText()).toMatch(new RegExp(`Summe\\s*${amountPattern(1250)}`));
    expect(doneText()).toMatch(hintPattern(COMPUTED));
    expect(doneText()).not.toMatch(/weicht von der Vorschau ab|Vorschau war/);
  });

  it('der Hinweis ist sichtbarer Text, nicht nur eine Ansage', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detail(1250) }));

    const hint = within(done()).getByText(/Gesamtpreis von Hand · berechnet/);
    expect(hint.closest('.visually-hidden')).toBeNull();
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    expect(hint.closest('[role="status"]')).toBeNull();
  });

  it('der berechnete Betrag kommt aus dem gelesenen Detail, nicht aus Entwurf oder Vorschau', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detailWith(1250, 1500) }));

    expect(doneText()).toMatch(hintPattern(1500));
    expect(doneText()).not.toMatch(new RegExp(amountPattern(COMPUTED)));
    expect(doneText()).not.toMatch(/Vorschau war/);
  });

  it('nennt bei 0 € („aufs Haus“) die Summe 0,00 € und den berechneten Betrag', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detail(0) }), '0,00');

    expect(doneText()).toMatch(new RegExp(`Summe\\s*${amountPattern(0)}`));
    expect(doneText()).toMatch(hintPattern(COMPUTED));
    expect(doneText()).not.toMatch(/Vorschau war/);
  });

  it('nennt bei Lieferung als berechnet den Betrag mit Liefergebühr', async () => {
    await readyPage(
      fakeApi({ detail: () => ({ status: 'ok', order: deliveryDetail(2000) }) }),
      deliveryDraft(),
    );
    await setAmount('20,00');
    // Der Knopf nennt bei Lieferung zusätzlich, was im Schritt noch fehlt.
    const next = screen.queryByRole('button', { name: /^Weiter: Kunde/ });
    if (next !== null) fireEvent.click(next);
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();
    await advance();

    expect(doneText()).toMatch(new RegExp(`Summe\\s*${amountPattern(2000)}`));
    expect(doneText()).toMatch(hintPattern(DELIVERY_COMPUTED));
    expect(doneText()).not.toMatch(/Vorschau war/);
  });

  it('nennt der Server einen anderen gesetzten Betrag (erste Anfrage gewinnt): Warnung bleibt, nur Beträge des Servers', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detailWith(1300, 1500) }));

    expect(doneText()).toMatch(new RegExp(`Summe\\s*${amountPattern(1300)}`));
    expect(doneText()).toMatch(hintPattern(1500));
    expect(doneText()).toMatch(/Summe weicht von der Vorschau ab/);
    expect(doneText()).toMatch(new RegExp(`Vorschau war ${amountPattern(1250)}`));
    // 12,50 € nennt die Vorschau-Antwort des Servers; 14,00 € wäre die veraltete berechnete Summe.
    expect(doneText()).not.toMatch(new RegExp(amountPattern(COMPUTED)));
  });

  it('nennt den Hinweis auch, wenn der Entwurf keinen Preis trug, der Server aber einen führt', async () => {
    await readyPage(fakeApi({ detail: () => ({ status: 'ok', order: detail(1250) }) }));
    await clickCreate();
    await advance();

    expect(doneText()).toMatch(hintPattern(COMPUTED));
    expect(doneText()).toMatch(/Summe weicht von der Vorschau ab/);
  });

  it('ohne gesetzten Preis am Server steht kein Hinweis, auch wenn der Entwurf einen trug', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detail(COMPUTED) }));

    expect(doneText()).not.toContain('Gesamtpreis von Hand');
    expect(doneText()).not.toContain('berechnet');
    expect(doneText()).toMatch(/Summe weicht von der Vorschau ab/);
  });

  it('ohne gesetzten Preis überhaupt steht kein Hinweis und keine Warnung', async () => {
    await readyPage(fakeApi());
    await clickCreate();
    await advance();

    expect(doneText()).not.toContain('Gesamtpreis von Hand');
    expect(doneText()).not.toContain('berechnet');
    expect(announcement()).toBe('Summe steht da.');
  });

  it('solange das Lesen scheitert, steht kein Hinweis; nach „Erneut laden“ steht er da', async () => {
    let calls = 0;
    await createdWithAmount(() => {
      calls += 1;
      return calls === 1 ? { status: 'network' } : { status: 'ok', order: detail(1250) };
    });

    expect(doneText()).toMatch(/Summe gerade nicht abrufbar/);
    expect(doneText()).not.toContain('Gesamtpreis von Hand');

    fireEvent.click(within(done()).getByRole('button', { name: 'Erneut laden' }));
    await advance();

    expect(doneText()).toMatch(hintPattern(COMPUTED));
  });

  it('sagt bei gesetztem Preis „Summe steht da, Gesamtpreis von Hand.“ an, ohne Betrag', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detail(1250) }));

    expect(announcement()).toBe('Summe steht da, Gesamtpreis von Hand.');
  });

  it('sagt auch eine Abweichung bei gesetztem Preis ohne Betrag an', async () => {
    await createdWithAmount(() => ({ status: 'ok', order: detailWith(1300, 1500) }));

    expect(announcement()).toMatch(/Summe weicht von der Vorschau ab/);
    expect(announcement()).not.toMatch(EURO_AMOUNT);
  });
});

describe('Gesamtpreis von Hand: Vergleichswert der Bestätigung kommt nur aus einer angenommenen Vorschau', () => {
  it('Betrag gesetzt, Vorschau wird gerade neu berechnet, anlegen: keine Warnung „Vorschau war …“', async () => {
    const fake = fakeApi({ detail: () => ({ status: 'ok', order: detail(1600) }) });
    await readyPage(fake);
    await setAmount('12,50');

    pickCola();
    await advance();
    expect(querySumButton()).toBeNull();
    await clickCreate();
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]?.manual_total_cents).toBe(1250);
    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').toMatch(new RegExp(amountPattern(1600)));
    expect(done.textContent ?? '').not.toMatch(/Vorschau war/);
  });
});

describe('Gesamtpreis von Hand: Mindestwert-Ausnahme zusammen mit gesetztem Betrag', () => {
  it('nennt die Vorschau den gesetzten Betrag nicht (unter dem Mindestwert), gibt es keinen Vergleichswert: Bestätigung ohne „Vorschau war …“', async () => {
    const fake = fakeApi({
      preview: (draft, call) => previewFor(draft, call <= 2 ? 'accepted' : 'below_minimum'),
      detail: () => ({ status: 'ok', order: detail(1600) }),
    });
    await readyPage(fake, deliveryDraft());
    await setAmount('20,00');
    expect(heldDraft?.manualTotalCents).toBe(2000);

    // Eine Änderung am Zettel; der Server meldet jetzt „unter dem Mindestwert“ (ohne `manual_total`).
    pickCola();
    await advance(DELAY_MS);
    expect(within(ticket()).getByText(/Unter dem Mindestbestellwert/)).toBeTruthy();

    const next = screen.queryByRole('button', { name: /^Weiter: Kunde/ });
    if (next !== null) fireEvent.click(next);
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();
    const confirm = screen.getByRole('dialog', { name: /Mindestbestellwert/ });
    tap(within(confirm).getByRole('button', { name: /^Trotzdem anlegen$/ }));
    await advance();
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toMatchObject({
      manual_total_cents: 2000,
      waive_minimum_order: true,
    });
    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').toMatch(new RegExp(amountPattern(1600)));
    expect(done.textContent ?? '').not.toMatch(/Vorschau war/);
  });
});

// --- Offline -------------------------------------------------------------------------------------

describe('Gesamtpreis von Hand: offline', () => {
  it('der Offline-Hinweis im Blatt steht in einer dauerhaft vorhandenen Status-Region und hängt am Feld', async () => {
    const view = await readyPage(fakeApi());
    await openSheet();
    const regionsOnline = within(sheet()).queryAllByRole('status');

    await view.setConnection('offline');

    const regionsOffline = within(sheet()).queryAllByRole('status');
    const region = regionsOffline.find((el) =>
      (el.textContent ?? '').includes('Keine Verbindung — Betrag kann nicht geprüft werden.'),
    );
    if (region === undefined) throw new Error('Offline-Hinweis nicht in einer Status-Region');
    // Dieselbe Region war schon online da (nur der Inhalt wechselt).
    expect(regionsOnline).toContain(region);
    expect(descriptionOf(amountField())).toContain(
      'Keine Verbindung — Betrag kann nicht geprüft werden.',
    );
  });

  it('nennt bei gestörtem Server den Server, nicht die Verbindung', async () => {
    const view = await readyPage(fakeApi());
    await openSheet();

    await view.setConnection('degraded');

    expect(descriptionOf(amountField())).toContain(
      'Server gestört — Betrag kann nicht geprüft werden.',
    );
    expect(sheet().textContent ?? '').not.toContain('Keine Verbindung');
  });

  it('Enter im Feld offline: nichts gesetzt, der Hinweis steht in der Status-Region', async () => {
    const fake = fakeApi();
    const view = await readyPage(fake);
    await openSheet();
    typeAmount('12,50');
    await view.setConnection('offline');

    fireEvent.keyDown(amountField(), { key: 'Enter' });
    await advance(DELAY_MS);

    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
    expect(manualCalls(fake)).toHaveLength(0);
    expect(sheetStatusTexts().join(' ')).toContain(
      'Keine Verbindung — Betrag kann nicht geprüft werden.',
    );
  });

  it('der gesetzte Betrag bleibt am Entwurf, der Knopf fehlt, angelegt wird nichts; nach der Rückkehr fragt die Vorschau mit dem Betrag', async () => {
    const fake = fakeApi();
    const view = await readyPage(fake);
    await setAmount('12,50');

    await view.setConnection('offline');

    expect(querySumButton()).toBeNull();
    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBe(1250);
    await clickCreate();
    expect(fake.createCalls).toHaveLength(0);

    const before = fake.previewCalls.length;
    await view.setConnection('online');
    // Die Antwort von vor der Störung gilt sofort nicht mehr: kein Betrag, kein Knopf.
    expect(querySumButton()).toBeNull();
    expect(ticket().textContent ?? '').not.toMatch(EURO_AMOUNT);
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(before + 1);
    expect(fake.previewCalls.at(-1)).toMatchObject({ manual_total_cents: 1250 });
    expect(querySumButton()).not.toBeNull();
  });

  it('geht die Verbindung bei offenem Blatt verloren: Blatt bleibt, „Übernehmen“ gesperrt mit Hinweis, kein Betrag des Servers, Schließen geht', async () => {
    const fake = fakeApi();
    const view = await readyPage(fake);
    await openSheet();
    typeAmount('12,50');

    await view.setConnection('offline');

    expect(querySheet()).not.toBeNull();
    expect(applyButton().getAttribute('aria-disabled')).toBe('true');
    expect(sheet().textContent ?? '').toContain(
      'Keine Verbindung — Betrag kann nicht geprüft werden.',
    );
    // Kein Betrag des Servers mehr im Blatt; nur der getippte Text im Feld bleibt.
    expect(sheet().textContent ?? '').not.toMatch(EURO_AMOUNT);
    expect(sheet().textContent ?? '').not.toMatch(/berechnet/);
    expect(amountField().value).toBe('12,50');
    expect(descriptionOf(applyButton())).toContain(
      'Keine Verbindung — Betrag kann nicht geprüft werden.',
    );
    tap(applyButton());
    await advance(DELAY_MS);
    expect(querySheet()).not.toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await advance();
    expect(querySheet()).toBeNull();
    expect(heldDraft?.manualTotalCents).toBeNull();
  });
});
