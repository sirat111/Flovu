import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryAddressSchema,
  DeliveryPlacesResponseSchema,
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
  type CreateOrderBody,
  type DeliveryPlace,
  type OrderDetail,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type {
  CreateOrderOutcome,
  GetDeliveryPlacesResult,
  NewOrderApi,
  PreviewOrderResult,
} from '../api/new-order';
import type { GetOrderDetailResult } from '../api/orders';
import { formatCents } from '../orders/format';
import { NewOrderPage, type NewOrderPageProps } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  setAddressField,
  setCustomerField,
  setPlace,
  setRemember,
  setStep,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { LINE_WITHOUT_REMOVALS, POSITION_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Seite „Neue Bestellung“: Lieferung aufnehmen und anlegen (Prototyp annahme-bestellung, Schritt 2
// „Kunde und Adresse“). Der Ort kommt aus der Liste des Liefergebiets (`GET /api/delivery-places`),
// als Auswahl ohne „anderen Ort“; liegt der Ort nicht im Liefergebiet, bietet die Seite die
// Abholung an. Straße und Hausnummer sind einfache Textfelder. Ohne Ort fragt die Seite ohne Adresse
// und zeigt den Warenwert des Servers; die Liefergebühr folgt mit dem Ort (ADR 0040, Nachtrag
// 2026-11-03). Mit Ort zeigt die Seite Zone, Liefergebühr, Warenwert, Summe, Mindestbestellwert,
// Fehlbetrag und Lieferzeit genau so, wie der Server sie nennt — die Zahlen der Tests sind absichtlich
// nicht nachrechenbar. Eine Ablehnung steht neben den Beträgen, die der Server gerechnet hat, und führt
// zum betroffenen Feld. Angelegt wird mit derselben
// Genau-einmal-Logik wie bei Abholung (ADR 0043); nach dem Anlegen ist die Adresse aus dem Entwurf
// verworfen (ADR 0042). Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const DRAFT_B = '0e5e0e5e-0e5e-4e5e-8e5e-000000000002';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const FUNGHI = 'Pizza Funghi (erfunden)';

const ZONE_NORTH = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const ZONE_SOUTH = '0d1d0d1d-0d1d-4d1d-8d1d-000000000003';

const NAME = 'Testkunde Lieferung (erfunden)';
const PHONE = '+49 30 23125 401';
const NOTE = 'Hinterhaus, zweimal klingeln (erfunden)';
const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';

const PLACE_TEXT = 'Bitte wählen';
const ZONE_UNKNOWN_TEXT = 'Liefergebiet steht fest, sobald die Zone gewählt ist.';
const PLACE_MISSING = 'Erst die Zone wählen: Liefergebühr und Lieferzeit hängen daran.';
const GAP_SHEET_HINT =
  'Die Bestellung trägt dann „Adresse nachtragen“. Nachtragen geht später im Detailblatt der Übersicht.';
const INVISIBLE_CHAR_TEXT =
  'So nicht möglich, vermutlich ein unsichtbares Zeichen. Feld leeren und neu tippen.';
const OUTSIDE_HINT = 'Nicht im Liefergebiet? Oben auf Abholung umstellen.';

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

// Zonen wie aus `pnpm seed` (ADR 0053): zwei allein auf ihrer PLZ, zwei auf derselben PLZ.
const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
      name: 'Teststadt-Mitte (erfunden)',
      postal_code: '99910',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
      name: 'Neudorf/Nord (erfunden)',
      postal_code: '99912',
    },
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000004',
      name: 'Neudorf/Süd (erfunden)',
      postal_code: '99912',
    },
  ],
  incomplete: [{ zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000009', problem: 'ambiguous_name' }],
});

function placeNamed(name: string): DeliveryPlace {
  const found = PLACES.places.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error('test setup: place');
  return found;
}

const ALTDORF = placeNamed('Altdorf (erfunden)');
const CENTRE = placeNamed('Teststadt-Mitte (erfunden)');
const NEUDORF_SOUTH = placeNamed('Neudorf/Süd (erfunden)');

// --- Antworten des Servers -----------------------------------------------------------------------

interface DeliveryNumbers {
  readonly zoneName: string;
  readonly feeCents: number;
  readonly minOrderCents: number;
  readonly minutes: number | null;
  readonly subtotalCents: number;
  readonly totalCents: number;
  readonly lineTotalCents: number;
}

// Absichtlich nicht nachrechenbar: Summe ist nicht Warenwert plus Gebühr, die Zeile nicht der
// Kartenpreis.
const NORTH: DeliveryNumbers = {
  zoneName: 'Zone Nord (erfunden)',
  feeCents: 222,
  minOrderCents: 1000,
  minutes: 40,
  subtotalCents: 1111,
  totalCents: 9876,
  lineTotalCents: 1234,
};

const SOUTH: DeliveryNumbers = {
  zoneName: 'Zone Süd (erfunden)',
  feeCents: 444,
  minOrderCents: 1500,
  minutes: 45,
  subtotalCents: 1111,
  totalCents: 5432,
  lineTotalCents: 1234,
};

function quoteLines(draft: OrderQuoteDraft, lineTotalCents: number) {
  return draft.items.map((item) => ({
    item_name: FUNGHI,
    item_number: '23',
    variant_name: 'groß',
    quantity: item.quantity,
    unit_price_cents: 1150,
    tax_rate: 'reduced',
    piece_total_cents: lineTotalCents,
    line_total_cents: lineTotalCents,
    tax_cents: 0,
    options_snapshot: [],
    ...LINE_WITHOUT_REMOVALS,
  }));
}

function terms(numbers: DeliveryNumbers, zoneId = ZONE_NORTH) {
  return {
    zone_id: zoneId,
    zone_name: numbers.zoneName,
    delivery_fee_cents: numbers.feeCents,
    min_order_cents: numbers.minOrderCents,
    delivery_time_minutes: numbers.minutes,
  };
}

// Angenommene Lieferung zum gefragten Zettel.
function deliveryAccepted(
  draft: OrderQuoteDraft,
  numbers: DeliveryNumbers = NORTH,
): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: terms(numbers) },
      goods: {
        ok: true,
        lines: quoteLines(draft, numbers.lineTotalCents),
        item_totals: itemTotalsFor(draft.items, () => numbers.lineTotalCents),
        subtotal_cents: numbers.subtotalCents,
        tax_cents: 0,
      },
      charge: {
        kind: 'delivery',
        computed_total_cents: numbers.totalCents,
        exceeds_limits: false,
        minimum_order_shortfall_cents: 0,
      },
    },
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: true },
      raster_minutes: [15, 40],
      preselected_minutes: 40,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// Noch kein Ort: nur der Warenwert, keine Zone, keine Gebühr, keine Summe.
const AWAITING_SUBTOTAL_CENTS = 1357;
const AWAITING_LINE_CENTS = 1246;

function deliveryAwaitingPlace(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { awaiting_place: true },
      goods: {
        ok: true,
        lines: quoteLines(draft, AWAITING_LINE_CENTS),
        item_totals: itemTotalsFor(draft.items, () => AWAITING_LINE_CENTS),
        subtotal_cents: AWAITING_SUBTOTAL_CENTS,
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

// Noch kein Ort, und die Position ist inzwischen aus: Das hängt nicht am Ort, einen Warenwert gibt es nicht.
function deliveryAwaitingItemOff(): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { awaiting_place: true },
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

// Unter dem Mindestwert: der Fehlbetrag ist absichtlich nicht Mindestwert minus Warenwert.
const SHORTFALL_CENTS = 77;
const BELOW_MIN: DeliveryNumbers = { ...NORTH, minOrderCents: 5000, totalCents: 3333 };

function deliveryBelowMinimum(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: terms(BELOW_MIN) },
      goods: {
        ok: true,
        lines: quoteLines(draft, BELOW_MIN.lineTotalCents),
        item_totals: itemTotalsFor(draft.items, () => BELOW_MIN.lineTotalCents),
        subtotal_cents: BELOW_MIN.subtotalCents,
        tax_cents: 0,
      },
      charge: {
        kind: 'delivery',
        computed_total_cents: BELOW_MIN.totalCents,
        exceeds_limits: false,
        minimum_order_shortfall_cents: SHORTFALL_CENTS,
      },
    },
    verdict: { ok: false, error: 'below_minimum_order' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: true },
      raster_minutes: [15, 40],
      preselected_minutes: 40,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// Der Ort gehört zu keiner Zone (mehrdeutig oder inzwischen entfernt).
function deliveryOutside(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: false, error: 'outside_delivery_area' },
      goods: {
        ok: true,
        lines: quoteLines(draft, 1234),
        item_totals: itemTotalsFor(draft.items, () => 1234),
        subtotal_cents: 1111,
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

function pickupAccepted(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines: quoteLines(draft, 1150),
        item_totals: itemTotalsFor(draft.items, () => 1150),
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
  return { status: 'ok', preview };
}

// Die Summe der angelegten Bestellung weicht absichtlich von der Vorschau ab.
const DETAIL_TOTAL = 4711;

function detail(totalCents: number): OrderDetail {
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: '0042',
    order_type: 'delivery',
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
    subtotal_cents: totalCents - NORTH.feeCents,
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
        unit_price_cents: 1150,
        line_total_cents: 1150,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: NAME,
      contact_phone: PHONE,
      note: null,
      address: {
        street: STREET,
        house_number: HOUSE,
        postal_code: '99911',
        city_district: 'Altdorf (erfunden)',
        floor: null,
      },
    },
    delivery: { zone_name: NORTH.zoneName, fee_cents: NORTH.feeCents },
    ended_at: null,
    reason_code: null,
  });
}

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };

// --- API-Double ----------------------------------------------------------------------------------

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  // Vorschau einer Lieferung ohne Ort: eigene Zählung, `previewCalls` hat alles andere.
  readonly noPlaceCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
  readonly placeCalls: () => number;
}

function fakeApi(
  opts: {
    readonly places?: (call: number) => GetDeliveryPlacesResult | Promise<GetDeliveryPlacesResult>;
    readonly preview?: (
      draft: OrderQuoteDraft,
      call: number,
    ) => PreviewOrderResult | Promise<PreviewOrderResult>;
    readonly create?: (
      body: CreateOrderBody,
      call: number,
    ) => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    readonly detail?: (id: string) => GetOrderDetailResult | Promise<GetOrderDetailResult>;
    // Antwort auf eine Lieferung ohne Ort; ohne Angabe der Warenwert.
    readonly previewWithoutPlace?: (
      draft: OrderQuoteDraft,
    ) => PreviewOrderResult | Promise<PreviewOrderResult>;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
  const noPlaceCalls: OrderQuoteDraft[] = [];
  const createCalls: CreateOrderBody[] = [];
  let placeCount = 0;
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      placeCount += 1;
      return opts.places === undefined
        ? { status: 'ok', places: PLACES.places, incompleteCount: 0 }
        : opts.places(placeCount);
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(draft) {
      // Ohne Ort kann der Server nur den Warenwert nennen: eine eigene Antwort und eigene Zählung,
      // `preview` und `previewCalls` gelten für alles, was mit Ort oder als Abholung gerechnet wird.
      if (draft.order_type === 'delivery' && draft.delivery_address === undefined) {
        noPlaceCalls.push(draft);
        return opts.previewWithoutPlace === undefined
          ? deliveryAwaitingPlace(draft)
          : opts.previewWithoutPlace(draft);
      }
      previewCalls.push(draft);
      if (opts.preview !== undefined) return opts.preview(draft, previewCalls.length);
      return draft.order_type === 'delivery' ? deliveryAccepted(draft) : pickupAccepted(draft);
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined ? CREATED : opts.create(body, createCalls.length);
    },
    async getOrderDetail(id) {
      return opts.detail === undefined
        ? { status: 'ok', order: detail(DETAIL_TOTAL) }
        : opts.detail(id);
    },
  };
  return { api, previewCalls, noPlaceCalls, createCalls, placeCalls: () => placeCount };
}

// Der zuletzt gehaltene Entwurf, für Prüfungen am Speicher.
let heldDraft: OrderDraft | null = null;

// Testhilfe: hält den Entwurf wie die Hülle
// (`draft`/`onDraftChange`/`onDraftUpdate`/`onBeginSend`).
function DraftHolder({
  api,
  initialDraft,
  onSessionExpired,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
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
      onSessionExpired={onSessionExpired}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function renderView(
  fake: FakeApi,
  opts: { readonly initialDraft?: OrderDraft; readonly onSessionExpired?: () => void } = {},
): void {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={opts.initialDraft ?? createDraft(DRAFT_ID, 'delivery')}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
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

// --- Zugriff über Rollen -------------------------------------------------------------------------

const EURO_AMOUNT = /\d+,\d{2}\s*€/;
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';
const BOTH_SHEET_TITLE = 'Unter dem Mindestbestellwert, nicht alles ausgefüllt — trotzdem anlegen?';

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function ticketText(): string {
  return ticket().textContent ?? '';
}

function panelText(): string {
  return screen.getByRole('tabpanel').textContent ?? '';
}

// Eine Summe mit Betrag im Zettel („Summe 12,34 €“), gleich welcher.
function showsTotal(): boolean {
  return /Summe\s*\d+,\d{2}\s*€/.test(ticketText());
}

function totalPattern(cents: number): RegExp {
  return new RegExp(`Summe\\s*${escape(formatCents(cents))}`);
}

function stepTabs(): HTMLElement[] {
  return within(screen.getByRole('tablist', { name: 'Schritte' })).getAllByRole('tab');
}

function nextButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
}

// In den Schritt „Kunde und Adresse“, falls „Weiter“ da ist.
function toAddressStep(): void {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde und Adresse$/ });
  if (next !== null) fireEvent.click(next);
}

function placeField(): HTMLSelectElement {
  if (screen.queryByRole('combobox', { name: 'Zone' }) === null) toAddressStep();
  const field = screen.getByRole('combobox', { name: 'Zone' });
  if (!(field instanceof HTMLSelectElement)) throw new Error('Ort ist keine Auswahl');
  return field;
}

function optionTexts(select: HTMLSelectElement): string[] {
  return Array.from(select.options, (option) => option.textContent?.trim() ?? '');
}

// Der Name der Zone eines Eintrags; die PLZ steht dahinter („Name · PLZ“).
function zoneNameOf(text: string): string {
  return text.replace(/ · [^·]+$/, '');
}

function chosenPlace(): string {
  return zoneNameOf(placeField().selectedOptions[0]?.textContent?.trim() ?? '');
}

// Wählt einen Ort über seinen sichtbaren Namen („Bitte wählen“ nimmt die Wahl zurück).
function choosePlace(name: string): void {
  const select = placeField();
  const option = Array.from(select.options).find(
    (o) => zoneNameOf(o.textContent?.trim() ?? '') === name,
  );
  if (option === undefined) throw new Error(`Ort „${name}“ nicht angeboten`);
  fireEvent.change(select, { target: { value: option.value } });
}

function streetField(): HTMLInputElement {
  if (screen.queryByLabelText(/^Straße/) === null) toAddressStep();
  const field = screen.getByLabelText(/^Straße/);
  if (!(field instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
  return field;
}

function houseField(): HTMLInputElement {
  if (screen.queryByRole('textbox', { name: /^Hausnummer/ }) === null) toAddressStep();
  const field = screen.getByRole('textbox', { name: /^Hausnummer/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('Hausnummer ist kein Eingabefeld');
  return field;
}

function phoneField(): HTMLElement {
  return screen.getByRole('textbox', { name: /^Rufnummer/ });
}

function nameField(): HTMLElement {
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null) toAddressStep();
  return screen.getByRole('textbox', { name: /^Name/ });
}

function noteField(): HTMLElement {
  if (screen.queryByRole('textbox', { name: /^Notiz/ }) === null) toAddressStep();
  return screen.getByRole('textbox', { name: /^Notiz/ });
}

function typeInto(el: HTMLElement, value: string): void {
  fireEvent.change(el, { target: { value } });
}

function createButton(): HTMLElement {
  if (screen.queryByRole('button', { name: 'Bestellung anlegen' }) === null) toAddressStep();
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function pressedType(): string | undefined {
  return within(screen.getByRole('group', { name: 'Bestellart' }))
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

// Beschreibung über aria-describedby (ohne jest-dom).
function chooseOrderType(label: string): void {
  const types = screen.getByRole('group', { name: 'Bestellart' });
  fireEvent.click(within(types).getByRole('button', { name: label }));
}

function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function funghiButton(): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^23 ${escape(FUNGHI)}, groß `) });
}

// Lieferung mit Funghi groß; im Schritt „Kunde und Adresse“, noch ohne Ort.
async function deliveryWithFunghi(fake: FakeApi): Promise<void> {
  renderView(fake);
  await advance();
  fireEvent.click(funghiButton());
  await advance(DELAY_MS);
  toAddressStep();
  await advance();
}

// Dazu ein Ort; wartet die Tipp-Pause der Vorschau ab.
async function deliveryAt(fake: FakeApi, place: string): Promise<void> {
  await deliveryWithFunghi(fake);
  choosePlace(place);
  await advance(DELAY_MS);
}

// Mit Straße steht „Adresse merken?“ da; ausgefüllt heißt dann auch beantwortet (FA-05 T3).
async function fillAddress(street = STREET, house = HOUSE): Promise<void> {
  typeInto(streetField(), street);
  typeInto(houseField(), house);
  await advance();
  if (street.trim() === '') return;
  const remember = screen.getByRole('group', { name: 'Adresse merken?' });
  fireEvent.click(within(remember).getByRole('button', { name: 'Nein' }));
  await advance();
}

async function fillContact(): Promise<void> {
  typeInto(phoneField(), PHONE);
  typeInto(nameField(), NAME);
  typeInto(noteField(), NOTE);
  await advance();
}

async function clickCreate(): Promise<void> {
  fireEvent.click(createButton());
  await advance();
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
  window.history.replaceState(null, '', '/');
});

// --- Schritt „Kunde und Adresse“ -----------------------------------------------------------------

describe('NewOrderPage Lieferung: Schritt „Kunde und Adresse“', () => {
  it('führt mit „Weiter: Kunde und Adresse“ in den Schritt mit Kunde und Adresse', async () => {
    renderView(fakeApi());
    await advance();

    expect(nextButton().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(nextButton());
    await advance();

    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { level: 2, name: 'Kunde' })).toBeDefined();
    expect(within(panel).getByRole('heading', { level: 2, name: 'Adresse' })).toBeDefined();
    expect(within(panel).getByRole('textbox', { name: /^Name/ })).toBeDefined();
    expect(within(panel).getByLabelText(/^Straße/)).toBeDefined();
    expect(within(panel).getByRole('textbox', { name: /^Hausnummer/ })).toBeDefined();
    expect(within(panel).getByRole('combobox', { name: 'Zone' })).toBeDefined();
  });

  it('bietet als Zone genau die Zonen des Liefergebiets an, Name mit PLZ dahinter, „Bitte wählen“ vorn, ohne „andere Zone“', async () => {
    renderView(fakeApi());
    await advance();

    expect(optionTexts(placeField())).toEqual([
      PLACE_TEXT,
      'Altdorf (erfunden) · 99911',
      'Teststadt-Mitte (erfunden) · 99910',
      'Neudorf/Nord (erfunden) · 99912',
      'Neudorf/Süd (erfunden) · 99912',
    ]);
    expect(chosenPlace()).toBe(PLACE_TEXT);
  });

  it('hat Straße und Hausnummer als Textfelder mit den Grenzen des Schemas, ohne Vorschlag des Browsers', async () => {
    renderView(fakeApi());
    await advance();

    expect(streetField().maxLength).toBe(DeliveryAddressSchema.shape.street.maxLength);
    expect(houseField().maxLength).toBe(DeliveryAddressSchema.shape.house_number.maxLength);
    expect(streetField().getAttribute('autocomplete')).toBe('off');
    expect(houseField().getAttribute('autocomplete')).toBe('off');
  });

  it('nennt die Notiz „für Küche und Fahrer“ mit dem Platzhalter des Prototyps', async () => {
    renderView(fakeApi());
    await advance();

    const note = noteField();
    expect(screen.getByRole('textbox', { name: 'Notiz für Küche und Fahrer (freiwillig)' })).toBe(
      note,
    );
    expect(note.getAttribute('placeholder')).toBe('z. B. beim Nachbarn klingeln');
  });

  it('hat ein Feld „Stockwerk (freiwillig)“ mit der Grenze des Schemas', async () => {
    renderView(fakeApi());
    await advance();
    toAddressStep();

    const floor = screen.getByRole('textbox', { name: 'Stockwerk (freiwillig)' });
    if (!(floor instanceof HTMLInputElement)) throw new Error('Stockwerk ist kein Eingabefeld');
    expect(floor.maxLength).toBe(DeliveryAddressSchema.shape.floor.unwrap().maxLength);
    expect(floor.getAttribute('autocomplete')).toBe('off');
  });

  it('nennt unter der Zone immer die Abholung als Ausweg, schon vor jeder Wahl', async () => {
    renderView(fakeApi());
    await advance();

    const place = placeField();
    const panel = screen.getByRole('tabpanel');
    const hint = within(panel).getByText(OUTSIDE_HINT);
    expect(place.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(within(panel).queryByRole('button', { name: 'Zu Abholung wechseln' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Trotzdem liefern/ })).toBeNull();
  });

  it('wechselt über die Bestellart auch ohne gewählte Zone zur Abholung', async () => {
    renderView(fakeApi());
    await advance();
    toAddressStep();

    chooseOrderType('Abholung');
    await advance();

    expect(pressedType()).toBe('Abholung');
  });

  it('hat bei Lieferung keinen Abschnitt „Zahlung“ (wie im Prototyp)', async () => {
    renderView(fakeApi());
    await advance();
    toAddressStep();

    // Der Schritt mit Kunde und Adresse steht offen, nur ohne Zahlung.
    expect(
      within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Adresse' }),
    ).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Zahlung' })).toBeNull();
    expect(panelText()).not.toContain('Bezahlt wird');
  });

  it('zeigt, wenn die Zonen nicht laden, einen Hinweis und lädt sie auf Knopfdruck neu', async () => {
    const fake = fakeApi({
      places: (call) =>
        call === 1
          ? { status: 'network' }
          : { status: 'ok', places: PLACES.places, incompleteCount: 0 },
    });
    renderView(fake);
    await advance();
    toAddressStep();
    await advance();

    expect(panelText()).toContain('Zonen nicht geladen');
    fireEvent.click(screen.getByRole('button', { name: 'Zonen neu laden' }));
    await advance();

    expect(fake.placeCalls()).toBe(2);
    expect(optionTexts(placeField())).toContain('Altdorf (erfunden) · 99911');
  });

  it('meldet eine abgelaufene Sitzung beim Laden der Zonen', async () => {
    const onSessionExpired = vi.fn();
    renderView(fakeApi({ places: () => ({ status: 'session_expired' }) }), { onSessionExpired });
    await advance();

    expect(onSessionExpired).toHaveBeenCalled();
  });

  it('lädt die Zonen einmal, nicht bei jedem Schritt- oder Zonenwechsel', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();
    toAddressStep();
    choosePlace('Neudorf/Süd (erfunden)');
    await advance(DELAY_MS);

    expect(fake.placeCalls()).toBe(1);
  });
});

// --- Ohne Ort: Warenwert ----------------------------------------------------------------------------

// Die fetten Zeilen des Zettels (Baustein `.total`).
function boldRows(): string[] {
  return Array.from(ticket().querySelectorAll('.total')).map((el) => el.textContent ?? '');
}

const FEE_FOLLOWS = 'Liefergebühr folgt mit der Zone.';

describe('NewOrderPage Lieferung: ohne Zone der Warenwert des Servers', () => {
  it('fragt ohne Adresse und zeigt Warenwert und Zeilenbetrag, keine Summe', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);

    expect(fake.noPlaceCalls).toEqual([
      {
        order_type: 'delivery',
        items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      },
    ]);
    expect(boldRows()).toEqual(['Warenwert', formatCents(AWAITING_SUBTOTAL_CENTS)]);
    expect(ticketText()).toContain(formatCents(AWAITING_LINE_CENTS));
    expect(ticketText()).toContain(FEE_FOLLOWS);
    expect(showsTotal()).toBe(false);
    expect(panelText()).toContain(ZONE_UNKNOWN_TEXT);
    expect(panelText()).not.toMatch(EURO_AMOUNT);
  });

  it('fragt nach Straße und Hausnummer nicht neu: sie ändern keinen Betrag', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillAddress();
    await advance(DELAY_MS * 2);

    expect(fake.noPlaceCalls).toHaveLength(1);
    expect(fake.previewCalls).toHaveLength(0);
  });

  it('der Warenwert ist kein Knopf: ohne Summe nimmt der Server keinen gesetzten Betrag an', async () => {
    await deliveryWithFunghi(fakeApi());

    expect(within(ticket()).queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });

  it('Gebühr und Summe kommen mit der Zone dazu, der Hinweis geht', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');

    const text = ticketText();
    expect(text).toContain(`Liefergebühr ${NORTH.zoneName}`);
    expect(text).toMatch(totalPattern(NORTH.totalCents));
    expect(text).not.toContain(FEE_FOLLOWS);
    expect(boldRows()).not.toContain('Warenwert');
  });

  it('nimmt mit „Bitte wählen“ Gebühr und Summe wieder weg und zeigt den Warenwert', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');

    choosePlace(PLACE_TEXT);
    await advance(DELAY_MS);

    expect(fake.previewCalls).toHaveLength(1);
    expect(fake.noPlaceCalls).toHaveLength(2);
    expect(showsTotal()).toBe(false);
    expect(ticketText()).not.toContain(`Liefergebühr ${NORTH.zoneName}`);
    expect(boldRows()).toEqual(['Warenwert', formatCents(AWAITING_SUBTOTAL_CENTS)]);
    expect(ticketText()).toContain(FEE_FOLLOWS);
  });

  it('ohne Antwort steht kein Betrag da, solange noch gerechnet wird', async () => {
    const fake = fakeApi({ previewWithoutPlace: () => new Promise(() => undefined) });
    renderView(fake);
    await advance();
    fireEvent.click(funghiButton());
    await advance(DELAY_MS);

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    expect(ticketText()).toContain('Summe wird berechnet');
  });

  it.each([
    ['gescheitert', { status: 'network' } as const, 'Summe gerade nicht verfügbar'],
    ['gebremst', { status: 'rate_limited', retryAfterSeconds: 30 } as const, 'Summe kurz gebremst'],
    ['zurückgewiesen', { status: 'bad_request' } as const, 'Mit diesen Angaben'],
  ])('%s: kein Betrag, und der Stand wird angesagt', async (_name, answer, text) => {
    await deliveryWithFunghi(fakeApi({ previewWithoutPlace: () => answer }));

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    expect(ticketText()).toContain(text);
    expect(boldRows()).toEqual([]);
  });

  it('sagt eine gescheiterte Vorschau auch ohne Zone an, nie mit Betrag', async () => {
    await deliveryWithFunghi(fakeApi({ previewWithoutPlace: () => ({ status: 'network' }) }));

    expect(liveTexts().join(' ')).toContain('Summe gerade nicht verfügbar');
  });

  it('sagt ohne Zone einmal an, dass die Gebühr folgt, nie einen Betrag und nie eine Ablehnung', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();
    const said = recordAnnouncements();
    fireEvent.click(funghiButton());
    await advance(DELAY_MS);
    fireEvent.click(funghiButton());
    await advance(DELAY_MS);

    const texts = said.read();
    expect(texts.filter((text) => text === FEE_FOLLOWS)).toHaveLength(1);
    expect(texts.join(' ')).not.toMatch(EURO_AMOUNT);
    expect(texts.join(' ')).not.toMatch(/Keine Summe|Summe steht wieder da|geprüft/);
  });

  it('Position abgelehnt ohne Zone: kein Betrag, die Position ist markiert, der Grund steht da und wird angesagt', async () => {
    await deliveryWithFunghi(fakeApi({ previewWithoutPlace: () => deliveryAwaitingItemOff() }));

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    expect(boldRows()).toEqual([]);
    expect(ticketText()).toContain('Keine Summe: eine Position ist momentan aus.');
    expect(ticket().querySelector('.cart__off')).not.toBeNull();
    expect(ticketText()).not.toContain(FEE_FOLLOWS);
    expect(liveTexts().join(' ')).toContain('Keine Summe: eine Position ist momentan aus.');
  });

  it('Anlegen bleibt ohne Zone gesperrt: Grund am Knopf, keine Rückfrage, nichts angelegt', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillAddress();
    await fillContact();

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(button)).toContain('Zone');

    fireEvent.click(button);
    await advance();

    expect(fake.createCalls).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// --- Mit Ort: Beträge und Grund nebeneinander -----------------------------------------------------

describe('NewOrderPage Lieferung: Grund neben den Beträgen', () => {
  it('unter dem Mindestwert im Schritt „Artikel“: Warenwert, Gebühr, fette Summe, Grund mit Fehlbetrag, Lieferzeit, Zeilenbetrag', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();

    const text = ticketText();
    expect(text).toContain(`Warenwert${formatCents(BELOW_MIN.subtotalCents)}`);
    expect(text).toContain(`Liefergebühr ${BELOW_MIN.zoneName}${formatCents(BELOW_MIN.feeCents)}`);
    expect(boldRows()).toEqual(['Summe', formatCents(BELOW_MIN.totalCents)]);
    expect(text).toContain(formatCents(BELOW_MIN.lineTotalCents));
    expect(text).toContain(
      `Unter dem Mindestbestellwert von ${formatCents(BELOW_MIN.minOrderCents)}: noch ${formatCents(SHORTFALL_CENTS)}.`,
    );
    expect(text).toContain(`Lieferzeit ${BELOW_MIN.minutes} Min`);
    expect(text).not.toContain('Keine Summe');
    // Mindestwert und Fehlbetrag stehen je einmal im Zettel.
    expect(text.split(formatCents(SHORTFALL_CENTS))).toHaveLength(2);
    expect(text.split(formatCents(BELOW_MIN.minOrderCents))).toHaveLength(2);
    expect(within(ticket()).queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });

  it('unter dem Mindestwert im Schritt „Kunde“: alle Beträge bleiben; den Fehlbetrag nennt die Zonenbox, den Grund der Hinweis am Knopf, je einmal', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );
    await fillAddress();

    const text = ticketText();
    expect(text).toContain(`Warenwert${formatCents(BELOW_MIN.subtotalCents)}`);
    expect(text).toContain(`Liefergebühr ${BELOW_MIN.zoneName}${formatCents(BELOW_MIN.feeCents)}`);
    expect(boldRows()).toEqual(['Summe', formatCents(BELOW_MIN.totalCents)]);
    expect(text).toContain(`Lieferzeit ${BELOW_MIN.minutes} Min`);
    expect(text).toContain(
      `Unter dem Mindestbestellwert von ${formatCents(BELOW_MIN.minOrderCents)} — Anlegen nur als Ausnahme.`,
    );
    expect(text.split(formatCents(BELOW_MIN.minOrderCents))).toHaveLength(2);
    expect(text).not.toContain(formatCents(SHORTFALL_CENTS));
    expect(panelText()).toContain(
      `noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert`,
    );
  });

  it('unter dem Mindestwert im Schritt „Kunde“ ohne Straße: der Hinweis am Knopf nennt die Ausnahme, die Zonenbox den Fehlbetrag', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    expect(boldRows()).toEqual(['Summe', formatCents(BELOW_MIN.totalCents)]);
    expect(ticketText()).toContain('Anlegen nur als Ausnahme.');
    expect(panelText()).toContain(
      `noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert`,
    );
  });

  it('außerhalb: fetter Warenwert und Zeilenbetrag neben dem Grund, keine Summe und kein „Keine Summe“', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');

    expect(boldRows()).toEqual(['Warenwert', formatCents(1111)]);
    expect(ticketText()).toContain(formatCents(1234));
    expect(ticketText()).toContain('Außerhalb des Liefergebiets: keine Liefergebühr hinterlegt.');
    expect(ticketText()).not.toContain('Keine Summe');
    expect(showsTotal()).toBe(false);
    expect(within(ticket()).queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });

  it('Lieferung dorthin nicht eingerichtet: Warenwert und Grund', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryNotSetUp(draft) }),
      'Altdorf (erfunden)',
    );

    expect(boldRows()).toEqual(['Warenwert', formatCents(1111)]);
    expect(ticketText()).toContain(
      'Lieferung dorthin ist nicht eingerichtet: keine Liefergebühr hinterlegt.',
    );
    expect(ticketText()).not.toContain('Keine Summe');
  });

  it('geschlossen: Warenwert und Grund', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryClosed(draft) }), 'Altdorf (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: /^Dauer/ }));
    await advance(DELAY_MS);

    expect(boldRows()).toEqual(['Warenwert', formatCents(1111)]);
    expect(ticketText()).toContain('Geschlossen: das Restaurant öffnet');
    expect(ticketText()).not.toContain('Keine Summe');
  });

  it('über der Obergrenze: alle Beträge und der Grund, kein Knopf', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryOverLimits(draft) }),
      'Altdorf (erfunden)',
    );

    expect(boldRows()).toEqual(['Summe', formatCents(9876)]);
    expect(ticketText()).toContain(`Warenwert${formatCents(1111)}`);
    expect(ticketText()).toContain('Über der Obergrenze für eine Bestellung.');
    expect(ticketText()).not.toContain('Keine Summe');
    expect(within(ticket()).queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });

  it('gesetzter Preis über dem Limit: berechnete Beträge und der Grund', async () => {
    await deliveryAt(fakeApi({ preview: deliveryManualTotalOverLimit }), 'Altdorf (erfunden)');

    expect(ticketText()).toContain(formatCents(NORTH.totalCents));
    expect(ticketText()).toContain('Gesamtpreis von Hand über der Obergrenze für eine Bestellung.');
  });

  it('Position abgelehnt mit Zone: kein Betrag, Grund wie bisher', async () => {
    await deliveryAt(fakeApi({ preview: () => deliveryItemOff(0) }), 'Altdorf (erfunden)');

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    expect(boldRows()).toEqual([]);
    expect(ticketText()).toContain('Keine Summe: eine Position ist momentan aus.');
  });

  it('Ansagen nennen auch unter dem Mindestwert keinen Betrag', async () => {
    const fake = fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) });
    await deliveryWithFunghi(fake);
    const said = recordAnnouncements();
    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);

    expect(said.read().join(' ')).toContain('Mindestbestellwert nicht erreicht');
    expect(said.read().join(' ')).not.toMatch(EURO_AMOUNT);
    expect(liveTexts().join(' ')).not.toMatch(EURO_AMOUNT);
  });
});

// --- Mit Ort ----------------------------------------------------------------------------------------

describe('NewOrderPage Lieferung: Beträge mit Zone', () => {
  it('fragt mit Zone die Vorschau für PLZ und Ortsteil, ohne Straße und Hausnummer', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillAddress();
    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);

    expect(fake.previewCalls).toHaveLength(1);
    const body = fake.previewCalls[0];
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      order_type: 'delivery',
      items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      delivery_address: { postal_code: '99911', city_district: 'Altdorf (erfunden)' },
    });
  });

  it('schickt auch für eine Zone allein auf ihrer PLZ ihren Namen als Ortsteil, nie ihre ID', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Teststadt-Mitte (erfunden)');

    expect(fake.previewCalls[0]).toMatchObject({
      delivery_address: { postal_code: '99910', city_district: 'Teststadt-Mitte (erfunden)' },
    });
    expect(JSON.stringify(fake.previewCalls[0])).not.toContain(CENTRE.zone_id);
  });

  it('fragt beim Tippen von Straße oder Hausnummer keine neue Vorschau', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');

    await fillAddress();
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(1);
  });

  it('zeigt genau die Zahlen des Servers: Warenwert, Liefergebühr der Zone, Summe, Lieferzeit und Zeilensumme', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');

    const text = ticketText();
    expect(text).toContain('Warenwert');
    expect(text).toContain(formatCents(NORTH.subtotalCents));
    expect(text).toContain(`Liefergebühr ${NORTH.zoneName}`);
    expect(text).toContain(formatCents(NORTH.feeCents));
    expect(text).toMatch(totalPattern(NORTH.totalCents));
    expect(text).toContain(formatCents(NORTH.lineTotalCents));
    expect(text).toContain('Lieferzeit 40 Min');
    // Nichts selbst gerechnet: weder Warenwert plus Gebühr noch der Kartenpreis.
    expect(text).not.toContain(formatCents(NORTH.subtotalCents + NORTH.feeCents));
    expect(text).not.toContain(formatCents(1150));
  });

  it('nennt im Schritt die Zone mit Gebühr und erreichtem Mindestbestellwert, wie der Server sie nennt', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');

    const text = panelText();
    expect(text).toContain(NORTH.zoneName);
    expect(text).toContain(
      `Liefergebühr ${formatCents(NORTH.feeCents)} · Mindestbestellwert ${formatCents(NORTH.minOrderCents)} erreicht`,
    );
  });

  it('nennt unter dem Mindestwert den Fehlbetrag des Servers auch in der Zonenbox', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    const shortfall = `noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert ${formatCents(BELOW_MIN.minOrderCents)}`;
    expect(panelText()).toContain(`${BELOW_MIN.zoneName} · ${shortfall}`);
    expect(panelText()).toContain(
      `Liefergebühr ${formatCents(BELOW_MIN.feeCents)}, gezählt wird der Warenwert ohne Gebühr.`,
    );
    // Nicht nachgerechnet: Mindestwert minus Warenwert.
    expect(document.body.textContent ?? '').not.toContain(
      formatCents(BELOW_MIN.minOrderCents - BELOW_MIN.subtotalCents),
    );
  });

  it('bietet unter dem Mindestwert „Artikel ergänzen“: zurück in den Schritt „Artikel“, Fokus ins Suchfeld, Fehlbetrag bleibt im Zettel', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Artikel ergänzen' }));
    await advance();

    expect(stepTabs()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    expect(ticketText()).toContain(`: noch ${formatCents(SHORTFALL_CENTS)}.`);
    expect(ticketText()).toMatch(totalPattern(BELOW_MIN.totalCents));
  });

  it('bietet unter dem Mindestwert kein Anlegen an der Grenze vorbei', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    expect(screen.queryByRole('button', { name: /Trotzdem/ })).toBeNull();
  });

  it('sperrt „Bestellung anlegen“ unter dem Mindestwert nicht, nennt den Mindestwert des Servers und fragt erst nach', async () => {
    const fake = fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    const button = createButton();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(descriptionOf(button)).toContain(
      `Unter dem Mindestbestellwert von ${formatCents(BELOW_MIN.minOrderCents)} — Anlegen nur als Ausnahme.`,
    );
    fireEvent.click(button);
    await advance();
    expect(screen.getByRole('dialog', { name: MINIMUM_SHEET_TITLE })).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('markiert „Bestellung anlegen“ außerhalb des Liefergebiets als nicht verfügbar, mit Grund', async () => {
    const fake = fakeApi({ preview: (draft) => deliveryOutside(draft) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(button)).toContain('Außerhalb des Liefergebiets.');
    fireEvent.click(button);
    await advance();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('nimmt bei einem Zonenwechsel die alte Summe sofort weg und fragt für die neue Zone', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.order_type === 'delivery' &&
        draft.delivery_address?.city_district === 'Neudorf/Süd (erfunden)'
          ? deliveryAccepted(draft, SOUTH)
          : deliveryAccepted(draft, NORTH),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    expect(ticketText()).toMatch(totalPattern(NORTH.totalCents));

    choosePlace('Neudorf/Süd (erfunden)');

    // Noch vor der Antwort zum neuen Ort: keine alte Summe, keine alte Gebühr, keine alte Zone.
    expect(showsTotal()).toBe(false);
    expect(ticketText()).not.toContain(formatCents(NORTH.totalCents));
    expect(ticketText()).not.toContain(formatCents(NORTH.feeCents));
    expect(document.body.textContent ?? '').not.toContain(NORTH.zoneName);

    await advance(DELAY_MS);

    expect(fake.previewCalls).toHaveLength(2);
    expect(fake.previewCalls[1]).toMatchObject({
      delivery_address: { postal_code: '99912', city_district: 'Neudorf/Süd (erfunden)' },
    });
    expect(ticketText()).toMatch(totalPattern(SOUTH.totalCents));
    expect(ticketText()).toContain(`Liefergebühr ${SOUTH.zoneName}`);
  });

  it('verwirft eine späte Antwort zur alten Zone', async () => {
    let releaseOld: () => void = () => undefined;
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1
          ? new Promise<PreviewOrderResult>((resolve) => {
              releaseOld = () => resolve(deliveryAccepted(draft, NORTH));
            })
          : deliveryAccepted(draft, SOUTH),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    choosePlace('Neudorf/Süd (erfunden)');
    await advance(DELAY_MS);

    releaseOld();
    await advance();

    expect(ticketText()).toMatch(totalPattern(SOUTH.totalCents));
    expect(ticketText()).not.toContain(formatCents(NORTH.totalCents));
  });

  it('bietet außerhalb des Liefergebiets das Umstellen auf Abholung an, keinen eigenen Ausweg', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');

    expect(document.body.textContent ?? '').toContain(OUTSIDE_HINT);
    expect(screen.queryByRole('button', { name: 'Zu Abholung wechseln' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Trotzdem liefern/ })).toBeNull();
  });

  it('wechselt außerhalb des Liefergebiets über die Bestellart zur Abholung und rechnet sie neu', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.order_type === 'delivery' ? deliveryOutside(draft) : pickupAccepted(draft),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');

    chooseOrderType('Abholung');
    await advance(DELAY_MS);

    expect(pressedType()).toBe('Abholung');
    expect(fake.previewCalls.at(-1)).toEqual({
      order_type: 'pickup',
      items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
    });
    expect(ticketText()).toMatch(totalPattern(1150));
    // Ein Fehltipp kostet nichts: die Adresse bleibt im Entwurf; bei Abholung geht sie nie hinaus.
    expect(heldDraft?.address.place?.zone_id).toBe(ALTDORF.zone_id);
  });

  it('behält beim Wechsel über die Bestellart die Adresse (ein Vertippen kostet nichts)', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    await fillAddress();

    const types = screen.getByRole('group', { name: 'Bestellart' });
    fireEvent.click(within(types).getByRole('button', { name: 'Abholung' }));
    await advance();
    fireEvent.click(within(types).getByRole('button', { name: 'Lieferung' }));
    await advance();

    expect(chosenPlace()).toBe('Altdorf (erfunden)');
    expect(streetField().value).toBe(STREET);
  });
});

// --- Anlegen -------------------------------------------------------------------------------------

describe('NewOrderPage Lieferung: anlegen', () => {
  async function readyToCreate(fake: FakeApi): Promise<void> {
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress(`  ${STREET} `, ` ${HOUSE}`);
    await fillContact();
  }

  it('legt eine Lieferung an: genau eine Anfrage, Body nach dem Schema der Route mit PLZ und Ortsteil der Zone', async () => {
    const fake = fakeApi();
    await readyToCreate(fake);

    await clickCreate();

    expect(fake.createCalls).toHaveLength(1);
    const body = fake.createCalls[0];
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      order_type: 'delivery',
      items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
      note: NOTE,
    });
    expect(body).toHaveProperty('delivery_address', {
      street: STREET,
      house_number: HOUSE,
      postal_code: '99911',
      city_district: 'Altdorf (erfunden)',
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain(ALTDORF.zone_id);
    expect(text).not.toContain(ALTDORF.zone_id);
    expect(body).not.toHaveProperty('channel');
  });

  it('schickt ein ausgefülltes Stockwerk getrimmt in der Adresse mit', async () => {
    const fake = fakeApi();
    await readyToCreate(fake);
    typeInto(screen.getByRole('textbox', { name: 'Stockwerk (freiwillig)' }), ' 3. OG links ');
    await advance(DELAY_MS);

    await clickCreate();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toHaveProperty('delivery_address.floor', '3. OG links');
    expect(CreateOrderBodySchema.safeParse(fake.createCalls[0]).success).toBe(true);
    // Das Stockwerk ändert keinen Betrag: keine neue Vorschau.
    expect(fake.previewCalls).toHaveLength(1);
  });

  it('zeigt nach dem Anlegen die Summe der Bestellung vom Server, nicht die der Vorschau', async () => {
    const fake = fakeApi();
    await readyToCreate(fake);

    await clickCreate();
    await advance();

    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').toContain(formatCents(DETAIL_TOTAL));
    expect(done.textContent ?? '').toContain('Summe weicht von der Vorschau ab');
  });

  it('verwirft nach dem Anlegen Adresse und Zone aus dem Entwurf; nichts davon im Browser-Speicher oder in der Adresse', async () => {
    const fake = fakeApi();
    await readyToCreate(fake);

    await clickCreate();
    await advance();

    expect(heldDraft?.submission.kind).toBe('created');
    expect(heldDraft?.address).toEqual({ street: '', houseNumber: '', floor: '', place: null });
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toContain(STREET);
    expect(stored).not.toContain('Altdorf');
    expect(window.location.href).not.toContain('Linienweg');
    expect(window.location.href).not.toContain('99911');
  });

  it('legt ohne Zone nicht an: Knopf als nicht verfügbar markiert, mit Grund, der Tipp führt zur Zone', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillContact();
    await fillAddress();

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(descriptionOf(button)).toContain(PLACE_MISSING);

    fireEvent.click(button);
    await advance();
    expect(document.activeElement).toBe(placeField());
    expect(fake.createCalls).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ohne Zone sperrt die Zone, auch wenn Straße und Hausnummer fehlen', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillContact();

    fireEvent.click(createButton());
    await advance();

    expect(document.activeElement).toBe(placeField());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('fehlen Straße und Hausnummer, sperrt der Knopf nicht: Das Blatt nennt beides, „Trotzdem anlegen“ schickt nur die Zone', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillContact();
    expect(createButton().getAttribute('aria-disabled')).not.toBe('true');

    await clickCreate();

    const sheet = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    const listed = within(sheet).getByRole('list').textContent ?? '';
    expect(listed).toContain('Straße leer.');
    expect(listed).toContain('Hausnummer leer.');
    expect(listed).not.toContain('Name');
    expect(sheet.textContent).toContain(GAP_SHEET_HINT);
    expect(fake.createCalls).toHaveLength(0);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    const body = fake.createCalls[0];
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toHaveProperty('delivery_address', {
      postal_code: ALTDORF.postal_code,
      city_district: ALTDORF.name,
    });
  });

  it('fehlt nur die Hausnummer, nennt das Blatt nur sie, und die Straße geht mit', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillContact();
    typeInto(streetField(), STREET);
    await advance();

    await clickCreate();

    const sheet = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    const listed = within(sheet).getByRole('list').textContent ?? '';
    expect(listed).toContain('Hausnummer leer.');
    expect(listed).not.toContain('Straße');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls[0]).toHaveProperty('delivery_address.street', STREET);
    expect(fake.createCalls[0]).not.toHaveProperty('delivery_address.house_number');
  });

  it('fehlen nur Name und Rufnummer, steht kein Hinweis auf „Adresse nachtragen“ im Blatt', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    await fillAddress();

    await clickCreate();

    expect(screen.getByRole('dialog').textContent).not.toContain('Adresse nachtragen');
  });

  it('„Zurück zum Ausfüllen“ führt in die leere Straße und nennt sie als Hinweis, nicht als Fehler', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillContact();
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(streetField());
    expect(descriptionOf(streetField())).toContain('Straße leer.');
    expect(streetField().getAttribute('aria-invalid')).not.toBe('true');
    expect(fake.createCalls).toHaveLength(0);

    typeInto(streetField(), STREET);
    await advance();
    expect(descriptionOf(streetField())).not.toContain('Straße leer.');
  });

  it('nach „Zurück zum Ausfüllen“ nennt jedes leere Feld den Hinweis, bis es ausgefüllt ist', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(descriptionOf(phoneField())).toContain('Rufnummer leer.');
    expect(descriptionOf(nameField())).toContain('Name leer.');
    expect(descriptionOf(streetField())).toContain('Straße leer.');
    expect(descriptionOf(houseField())).toContain('Hausnummer leer.');

    typeInto(streetField(), STREET);
    await advance();

    expect(descriptionOf(streetField())).not.toContain('Straße leer.');
    expect(descriptionOf(houseField())).toContain('Hausnummer leer.');
  });

  it('nach „Trotzdem anlegen“ trägt kein gesperrtes Feld mehr einen Hinweis', async () => {
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillContact();
    await clickCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();
    await clickCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(descriptionOf(streetField())).not.toContain('Straße leer.');
    expect(descriptionOf(houseField())).not.toContain('Hausnummer leer.');
  });

  it('„Zurück zum Ausfüllen“ führt in die leere Hausnummer, wenn die Straße dasteht', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    await fillContact();
    typeInto(streetField(), STREET);
    await advance();
    await clickCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(document.activeElement).toBe(houseField());
    expect(descriptionOf(houseField())).toContain('Hausnummer leer.');
    expect(houseField().getAttribute('aria-invalid')).not.toBe('true');
  });

  it('nennt bei Lieferung fehlende Rufnummer und fehlenden Namen im Blatt; „Trotzdem anlegen“ legt mit Adresse an', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();

    await clickCreate();

    const sheet = screen.getByRole('dialog');
    const listed = within(sheet).getByRole('list').textContent ?? '';
    expect(listed).toContain('Rufnummer leer.');
    expect(listed).toContain('Name leer.');
    expect(fake.createCalls).toHaveLength(0);

    fireEvent.click(within(sheet).getByRole('button', { name: /Trotzdem anlegen/ }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('contact_phone');
    expect(fake.createCalls[0]).toHaveProperty('delivery_address.street', STREET);
  });

  it('legt bei verlorener Antwort genau einmal an: gesperrt, Adresse und Zone unveränderlich, „Erneut versuchen“ schickt denselben Body', async () => {
    const fake = fakeApi({
      create: (_body, call) => (call === 1 ? { status: 'unclear' } : CREATED),
    });
    await readyToCreate(fake);

    await clickCreate();

    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(streetField().readOnly).toBe(true);
    expect(houseField().readOnly).toBe(true);
    const lockedPlace = screen.getByRole('textbox', { name: 'Zone' });
    if (!(lockedPlace instanceof HTMLInputElement)) throw new Error('Ort ist kein Eingabefeld');
    expect(lockedPlace.readOnly).toBe(true);
    expect(lockedPlace.disabled).toBe(false);
    expect(lockedPlace.value).toBe('Altdorf (erfunden) · 99911');
    expect(screen.queryByRole('combobox', { name: 'Zone' })).toBeNull();
    typeInto(streetField(), 'Am Teich (erfunden)');
    await advance(DELAY_MS);
    expect(streetField().value).toBe(`  ${STREET} `);

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toEqual(fake.createCalls[0]);
    expect(fake.createCalls[1]?.idempotency_key).toBe(fake.createCalls[0]?.idempotency_key);
    expect(screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ })).toBeDefined();
  });

  it('zeigt die Ablehnung „außerhalb des Liefergebiets“ ohne Summe und führt zur Zone, mit dem Angebot der Abholung', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? deliveryAccepted(draft) : deliveryOutside(draft)),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    await readyToCreate(fake);

    await clickCreate();
    await advance(DELAY_MS);

    const notice = within(ticket()).getByRole('status');
    expect(notice.textContent ?? '').toContain('außerhalb des Liefergebiets');
    expect(document.activeElement).toBe(placeField());
    expect(placeField().getAttribute('aria-invalid')).toBe('true');
    expect(document.body.textContent ?? '').toContain(OUTSIDE_HINT);
    expect(showsTotal()).toBe(false);
    expect(fake.createCalls).toHaveLength(1);
  });

  it('nimmt die Markierung an der Zone weg, sobald eine andere Zone gewählt ist', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? deliveryAccepted(draft) : deliveryOutside(draft)),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    await readyToCreate(fake);
    await clickCreate();

    choosePlace('Neudorf/Süd (erfunden)');
    await advance();

    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');
    expect(within(ticket()).getByRole('status').textContent ?? '').not.toContain(
      'außerhalb des Liefergebiets',
    );
  });

  it('zeigt die Ablehnung „unter dem Mindestbestellwert“ neben den Beträgen und führt zu den Artikeln', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : deliveryBelowMinimum(draft),
      create: () => ({ status: 'rejected', error: 'below_minimum_order', paths: [] }),
    });
    await readyToCreate(fake);

    await clickCreate();
    await advance(DELAY_MS);

    expect(within(ticket()).getByRole('status').textContent ?? '').toContain(
      'unter dem Mindestbestellwert',
    );
    expect(stepTabs()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    expect(ticketText()).toMatch(totalPattern(BELOW_MIN.totalCents));
    expect(ticketText()).toContain(`: noch ${formatCents(SHORTFALL_CENTS)}.`);
  });

  it('markiert eine vom Server beanstandete Hausnummer am Feld und setzt den Fokus dorthin', async () => {
    const fake = fakeApi({
      create: () => ({
        status: 'rejected',
        error: 'invalid_input',
        paths: ['delivery_address.house_number'],
      }),
    });
    await readyToCreate(fake);

    await clickCreate();

    expect(stepTabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(houseField());
    expect(houseField().getAttribute('aria-invalid')).toBe('true');
    expect(streetField().getAttribute('aria-invalid')).not.toBe('true');
  });
});

// --- Mehrere Eingaben ----------------------------------------------------------------------------

describe('NewOrderPage Lieferung: Zone und Adresse je Eingabe', () => {
  function props(api: NewOrderApi, draft: OrderDraft): NewOrderPageProps {
    return {
      api,
      timezone: 'Europe/Berlin',
      draft,
      onDraftChange: () => true,
      onBeginSend: () => true,
      onDraftUpdate: () => undefined,
      onSessionExpired: () => undefined,
      onNewOrder: () => undefined,
      onShowOverview: () => undefined,
      onDiscard: () => undefined,
      previewDelayMs: 0,
      now: () => 1_000_000,
    };
  }

  function deliveryDraft(id: string, place: DeliveryPlace, street: string): OrderDraft {
    let draft = ok(addItem(createDraft(id, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, place));
    draft = ok(setAddressField(draft, 'street', street));
    return setStep(draft, 'customer');
  }

  it('zeigt beim Umschalten je Eingabe ihre Zone und ihre Straße; die Zonen lädt die Seite einmal', async () => {
    const fake = fakeApi();
    const a = deliveryDraft(DRAFT_ID, ALTDORF, STREET);
    const b = deliveryDraft(DRAFT_B, NEUDORF_SOUTH, 'Am Teich (erfunden)');
    const view = render(<NewOrderPage {...props(fake.api, a)} />);
    await advance();
    expect(chosenPlace()).toBe('Altdorf (erfunden)');

    view.rerender(<NewOrderPage {...props(fake.api, b)} />);
    await advance();
    expect(chosenPlace()).toBe('Neudorf/Süd (erfunden)');
    expect(streetField().value).toBe('Am Teich (erfunden)');

    view.rerender(<NewOrderPage {...props(fake.api, a)} />);
    await advance();
    expect(chosenPlace()).toBe('Altdorf (erfunden)');
    expect(streetField().value).toBe(STREET);
    expect(fake.placeCalls()).toBe(1);
  });

  it('rechnet eine Eingabe mit schon gewählter Zone sofort für diese Zone', async () => {
    const fake = fakeApi();
    render(<NewOrderPage {...props(fake.api, deliveryDraft(DRAFT_ID, CENTRE, STREET))} />);
    await advance();

    expect(fake.previewCalls[0]).toMatchObject({ delivery_address: { postal_code: '99910' } });
    expect(ticketText()).toMatch(totalPattern(NORTH.totalCents));
  });
});

// --- Ansagen, Sperre, Ablehnungen, Orte ----------------------------------------------------------

function liveTexts(): string[] {
  return [...screen.queryAllByRole('status'), ...screen.queryAllByRole('alert')].map(
    (el) => el.textContent ?? '',
  );
}

function inLiveRegion(el: Element): boolean {
  return el.closest('[aria-live], [role="status"], [role="alert"]') !== null;
}

function lockedDelivery(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setPlace(draft, ALTDORF));
  draft = ok(setAddressField(draft, 'street', STREET));
  draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
  const sent = submitDraft(draft, null);
  if (!sent.ok) throw new Error('test setup: submit');
  return applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
}

describe('NewOrderPage Lieferung: Liefergebiet ansagen ohne Betrag', () => {
  it('liest die Zonenbox nicht über eine Live-Region vor; keine Ansage nennt einen Betrag', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');

    expect(screen.getByRole('tabpanel').querySelector('[aria-live]')).toBeNull();
    for (const text of liveTexts()) expect(text).not.toMatch(EURO_AMOUNT);
  });

  it('hält „Artikel ergänzen“ aus jeder Live-Region heraus; auch unter dem Mindestwert keine Beträge in Ansagen', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    expect(inLiveRegion(screen.getByRole('button', { name: 'Artikel ergänzen' }))).toBe(false);
    for (const text of liveTexts()) expect(text).not.toMatch(EURO_AMOUNT);
  });

  it('sagt den Stand des Liefergebiets ohne Betrag an', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');

    expect(liveTexts()).toContain('Zone Nord (erfunden), Mindestbestellwert erreicht.');
  });

  it('sagt unter dem Mindestwert den Stand ohne Betrag an', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );

    expect(liveTexts()).toContain('Zone Nord (erfunden), Mindestbestellwert nicht erreicht.');
  });

  it('sagt den Stand nicht erneut an, wenn eine neue Vorschau Zone und Stand nicht ändert', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    expect(liveTexts().filter((text) => text.includes('Mindestbestellwert erreicht'))).toEqual([]);
  });

  it('sagt „außerhalb des Liefergebiets“ über den ganzen Ablauf nur einmal an', async () => {
    const said = recordAnnouncements();
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');

    expect(said.read().filter((text) => /außerhalb des Liefergebiets/i.test(text))).toHaveLength(1);
  });

  it('lässt die Zonenbox während der Neuberechnung stehen: „Liefergebiet wird geprüft …“, ohne Betrag', async () => {
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');

    choosePlace('Neudorf/Süd (erfunden)');

    expect(panelText()).toContain('Liefergebiet wird geprüft …');
    expect(panelText()).not.toMatch(EURO_AMOUNT);
  });
});

describe('NewOrderPage Lieferung: gesperrter Entwurf', () => {
  it('zeigt im gesperrten Entwurf kein „Artikel ergänzen“', async () => {
    renderView(fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }), {
      initialDraft: lockedDelivery(),
    });
    await advance(DELAY_MS);

    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Artikel ergänzen' })).toBeNull();
    const place = screen.getByRole('textbox', { name: 'Zone' });
    if (!(place instanceof HTMLInputElement)) throw new Error('Ort ist kein Eingabefeld');
    expect(place.readOnly).toBe(true);
  });
});

describe('NewOrderPage Lieferung: Zonen', () => {
  it('setzt nach „Zonen neu laden“ den Fokus auf die Zone', async () => {
    renderView(
      fakeApi({
        places: (call) =>
          call === 1
            ? { status: 'network' }
            : { status: 'ok', places: PLACES.places, incompleteCount: 0 },
      }),
    );
    await advance();
    toAddressStep();
    await advance();

    fireEvent.click(screen.getByRole('button', { name: 'Zonen neu laden' }));
    await advance();

    expect(document.activeElement).toBe(placeField());
  });

  it('nennt die Zahl nicht wählbarer Zonen, ohne Namen', async () => {
    renderView(
      fakeApi({ places: () => ({ status: 'ok', places: PLACES.places, incompleteCount: 2 }) }),
    );
    await advance();
    toAddressStep();
    await advance();

    expect(panelText()).toContain(
      '2 Zonen des Liefergebiets sind nicht wählbar — beim Inhaber melden.',
    );
  });

  it('nennt eine einzelne nicht wählbare Zone in der Einzahl', async () => {
    renderView(
      fakeApi({ places: () => ({ status: 'ok', places: PLACES.places, incompleteCount: 1 }) }),
    );
    await advance();
    toAddressStep();
    await advance();

    expect(panelText()).toContain(
      '1 Zone des Liefergebiets ist nicht wählbar — beim Inhaber melden.',
    );
  });

  it('sagt bei leerer Zonenliste, dass kein Liefergebiet eingerichtet ist', async () => {
    renderView(fakeApi({ places: () => ({ status: 'ok', places: [], incompleteCount: 0 }) }));
    await advance();
    toAddressStep();
    await advance();

    expect(panelText()).toContain('Kein Liefergebiet eingerichtet');
  });

  it('sagt einmal an, wenn das Laden der Zonen scheitert, während der Schritt offen ist', async () => {
    let fail: () => void = () => undefined;
    renderView(
      fakeApi({
        places: () =>
          new Promise<GetDeliveryPlacesResult>((resolve) => {
            fail = () => resolve({ status: 'network' });
          }),
      }),
    );
    await advance();
    toAddressStep();
    await advance();

    fail();
    await advance();

    expect(liveTexts().filter((text) => text.includes('Zonen nicht geladen'))).toHaveLength(1);
  });

  it('nur die Zone ist Pflicht; Straße und Hausnummer heißen weder Pflicht noch freiwillig', async () => {
    renderView(fakeApi());
    await advance();

    expect(placeField().getAttribute('aria-required')).toBe('true');
    expect(placeField().hasAttribute('required')).toBe(false);
    for (const field of [streetField(), houseField()]) {
      expect(field.getAttribute('aria-required')).not.toBe('true');
      expect(field.labels?.[0]?.textContent ?? '').not.toContain('freiwillig');
    }
  });
});

describe('NewOrderPage Lieferung: fehlendie Zone', () => {
  it('markiert nach dem ersten Versuch nur die Zone, mit Satz und `aria-invalid`', async () => {
    const fake = fakeApi();
    await deliveryWithFunghi(fake);
    await fillContact();
    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');

    fireEvent.click(createButton());
    await advance();

    expect(placeField().getAttribute('aria-invalid')).toBe('true');
    expect(descriptionOf(placeField())).toContain(PLACE_MISSING);
    expect(streetField().getAttribute('aria-invalid')).not.toBe('true');
    expect(houseField().getAttribute('aria-invalid')).not.toBe('true');
    expect(descriptionOf(streetField())).not.toContain('Straße');

    choosePlace('Altdorf (erfunden)');
    await advance();
    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');
  });
});

describe('NewOrderPage Lieferung: Ablehnungen', () => {
  async function readyToCreate(fake: FakeApi): Promise<void> {
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
  }

  it('nimmt beim Wechsel zur Abholung über die Bestellart eine Ablehnung an der Zone weg', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        draft.order_type !== 'delivery'
          ? pickupAccepted(draft)
          : call === 1
            ? deliveryAccepted(draft)
            : deliveryOutside(draft),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    await readyToCreate(fake);
    await clickCreate();
    expect(within(ticket()).getByRole('status').textContent ?? '').toContain('außerhalb');

    chooseOrderType('Abholung');
    await advance();

    expect(within(ticket()).getByRole('status').textContent ?? '').not.toContain('außerhalb');
  });

  it('nimmt „Nicht angelegt … Mindestbestellwert“ weg, sobald Artikel ergänzt sind', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : deliveryBelowMinimum(draft),
      create: () => ({ status: 'rejected', error: 'below_minimum_order', paths: [] }),
    });
    await readyToCreate(fake);
    await clickCreate();
    await advance(DELAY_MS);
    expect(within(ticket()).getByRole('status').textContent ?? '').toContain('Mindestbestellwert');

    fireEvent.click(funghiButton());
    await advance();

    expect(within(ticket()).getByRole('status').textContent ?? '').not.toContain(
      'Mindestbestellwert',
    );
  });

  for (const outcome of [
    { status: 'rejected', error: 'closed', paths: [] },
    { status: 'rejected', error: 'invalid_input', paths: ['contact_name'] },
  ] as const) {
    it(`lässt nach der Ablehnung „${outcome.error}“ keine alte Summe stehen`, async () => {
      const fake = fakeApi({
        preview: (draft, call) =>
          call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
        create: () => outcome,
      });
      await readyToCreate(fake);
      expect(showsTotal()).toBe(true);

      await clickCreate();

      expect(showsTotal()).toBe(false);
      expect(ticketText()).toContain('Summe wird berechnet');
    });
  }

  it('zeigt bei 400 auf die Vorschau einen eigenen Hinweis ohne Neuversuch', async () => {
    await deliveryAt(fakeApi({ preview: () => ({ status: 'bad_request' }) }), 'Altdorf (erfunden)');

    expect(ticketText()).toContain(
      'Mit diesen Angaben lässt sich keine Summe rechnen — Zone und Positionen prüfen oder Inhaber fragen.',
    );
    expect(screen.queryByRole('button', { name: 'Summe erneut berechnen' })).toBeNull();
    expect(showsTotal()).toBe(false);
  });

  it('markiert die Zone, wenn schon die Vorschau „außerhalb“ meldet, und führt der gesperrte Knopf dorthin', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');
    await fillAddress();

    expect(placeField().getAttribute('aria-invalid')).toBe('true');
    expect(descriptionOf(placeField())).toContain('Außerhalb des Liefergebiets');

    fireEvent.click(createButton());
    await advance();
    expect(document.activeElement).toBe(placeField());
  });

  it('führt der Knopf unter dem Mindestwert in das Blatt, das „Artikel ergänzen“ anbietet', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );
    await fillAddress();
    await fillContact();

    fireEvent.click(createButton());
    await advance();

    const sheet = screen.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
    expect(within(sheet).getByRole('button', { name: 'Artikel ergänzen' })).toBeDefined();
  });

  it('nennt auch beim Stockwerk den Ausweg, bei der Zone die Liste', async () => {
    const fake = fakeApi({
      create: (_body, call) => ({
        status: 'rejected',
        error: 'invalid_input',
        paths: [call === 1 ? 'delivery_address.floor' : 'delivery_address.postal_code'],
      }),
    });
    await readyToCreate(fake);
    await clickCreate();

    const floor = screen.getByRole('textbox', { name: /^Stockwerk/ });
    expect(descriptionOf(floor)).toContain(INVISIBLE_CHAR_TEXT);

    await clickCreate();

    expect(descriptionOf(placeField())).toContain(
      'So nicht möglich. Eine Zone aus der Liste wählen.',
    );
    expect(ticketText()).toContain('Zone prüfen');
  });

  it('nennt bei einer Beanstandung der Hausnummer den Ausweg: Feld leeren und neu tippen', async () => {
    const fake = fakeApi({
      create: () => ({
        status: 'rejected',
        error: 'invalid_input',
        paths: ['delivery_address.house_number'],
      }),
    });
    await readyToCreate(fake);
    await clickCreate();

    expect(descriptionOf(houseField())).toContain(INVISIBLE_CHAR_TEXT);
    expect(descriptionOf(houseField())).not.toContain('höchstens');
    expect(ticketText()).toContain('Feld leeren und neu tippen');
    expect(ticketText()).not.toContain('Hausnummer prüfen');
  });
});

describe('NewOrderPage Lieferung: keine Adressteile außerhalb des Arbeitsspeichers', () => {
  function leaked(): string {
    return [
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
      JSON.stringify(window.history.state),
      window.location.href,
    ].join(' ');
  }

  function expectNothingLeaked(): void {
    const text = leaked();
    expect(text).not.toContain('Linienweg');
    expect(text).not.toContain('Altdorf');
    expect(text).not.toContain(HOUSE);
  }

  it('hält Straße und Zone aus Browser-Speicher, Verlauf und Adresse — vor dem Anlegen und gesperrt', async () => {
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    expectNothingLeaked();

    await clickCreate();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expectNothingLeaked();
  });

  it('schreibt über Ablehnung und unklaren Ausgang keine Adressteile in die Konsole', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const fake = fakeApi({
      create: (_body, call) =>
        call === 1
          ? { status: 'rejected', error: 'invalid_input', paths: ['delivery_address.street'] }
          : { status: 'unclear' },
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    await clickCreate();
    typeInto(streetField(), 'Am Teich (erfunden)');
    await advance();
    await clickCreate();

    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(logged).not.toContain('Linienweg');
    expect(logged).not.toContain('Teich');
    expect(logged).not.toContain('Altdorf');
  });
});

// --- Ansagen über die Zeit, Wechsel der Eingabe, Hinweise am Ort ---------------------------------

// Zeichnet die Ansagen der Live-Regionen in ihrer Folge auf: je Änderung einer Region ihr Text.
function recordAnnouncements(): { read(): string[] } {
  const texts: string[] = [];
  const take = (records: readonly MutationRecord[]) => {
    const regions = new Set<Element>();
    for (const record of records) {
      const node = record.target instanceof Element ? record.target : record.target.parentElement;
      const region = node?.closest('[role="status"], [role="alert"], [aria-live]');
      if (region !== null && region !== undefined) regions.add(region);
    }
    for (const region of regions) {
      const text = region.textContent ?? '';
      if (text !== '') texts.push(text);
    }
  };
  const observer = new MutationObserver(take);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return {
    read() {
      take(observer.takeRecords());
      return texts;
    },
  };
}

const REACHED = 'Zone Nord (erfunden), Mindestbestellwert erreicht.';
const OUTSIDE_SAID =
  'Außerhalb des Liefergebiets. Bestellart oben umstellbar, sobald die Tastatur zu ist.';

function deliveryClosed(draft: OrderQuoteDraft): PreviewOrderResult {
  // Geschlossen jetzt und zur Wunschzeit.
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: false,
      reopens_at: '2026-10-06T15:00:00.000Z',
      order_type: 'delivery',
      goods: {
        ok: true,
        lines: quoteLines(draft, 1234),
        item_totals: itemTotalsFor(draft.items, () => 1234),
        subtotal_cents: 1111,
        tax_cents: 0,
      },
      charge: null,
    },
    verdict: { ok: false, error: 'closed' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: false, reopens_at: '2026-10-06T15:00:00.000Z' },
      raster_minutes: [],
      preselected_minutes: null,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

describe('NewOrderPage Lieferung: Ansagen ohne Betrag, über die Zeit', () => {
  it('sagt beim Tipp auf „Bestellung anlegen“ unter dem Mindestwert keinen Betrag an; sichtbar bleibt er', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) }),
      'Altdorf (erfunden)',
    );
    await fillAddress();
    await fillContact();
    expect(descriptionOf(createButton())).toContain(formatCents(BELOW_MIN.minOrderCents));

    fireEvent.click(createButton());
    await advance();

    for (const text of liveTexts()) expect(text).not.toMatch(EURO_AMOUNT);
    expect(document.activeElement?.textContent).toBe(MINIMUM_SHEET_TITLE);
  });

  it('sagt den Stand wieder an nach A → „Bitte wählen“ → A', async () => {
    const said = recordAnnouncements();
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    choosePlace(PLACE_TEXT);
    await advance(DELAY_MS);
    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(2);
  });

  it('sagt den Stand wieder an nach A → außerhalb → A', async () => {
    const said = recordAnnouncements();
    const fake = fakeApi({
      preview: (draft) =>
        draft.order_type === 'delivery' &&
        draft.delivery_address?.city_district === 'Neudorf/Süd (erfunden)'
          ? deliveryOutside(draft)
          : deliveryAccepted(draft),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    choosePlace('Neudorf/Süd (erfunden)');
    await advance(DELAY_MS);
    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);

    const texts = said.read();
    expect(texts.filter((text) => text === REACHED)).toHaveLength(2);
    expect(texts.filter((text) => text === OUTSIDE_SAID)).toHaveLength(1);
  });

  it('sagt bei zwei Zonen nacheinander außerhalb beide Ergebnisse an', async () => {
    const said = recordAnnouncements();
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');
    choosePlace('Neudorf/Süd (erfunden)');
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === OUTSIDE_SAID)).toHaveLength(2);
  });

  it('sagt den Stand wieder an nach Lieferung → Abholung → Lieferung mit gleicher Zone', async () => {
    const said = recordAnnouncements();
    await deliveryAt(fakeApi(), 'Altdorf (erfunden)');
    const types = screen.getByRole('group', { name: 'Bestellart' });
    fireEvent.click(within(types).getByRole('button', { name: 'Abholung' }));
    await advance(DELAY_MS);
    fireEvent.click(within(types).getByRole('button', { name: 'Lieferung' }));
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(2);
  });

  it('sagt unter dem Mindestwert und beim Erreichen nur den Stand der Zone an, keine zweite Ansage zur Summe', async () => {
    const said = recordAnnouncements();
    await deliveryAt(
      fakeApi({
        preview: (draft) =>
          (draft.items[0]?.quantity ?? 0) >= 2
            ? deliveryAccepted(draft)
            : deliveryBelowMinimum(draft),
      }),
      'Altdorf (erfunden)',
    );
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    const texts = said.read();
    expect(texts).toContain('Zone Nord (erfunden), Mindestbestellwert nicht erreicht.');
    expect(texts).toContain(REACHED);
    expect(texts.filter((text) => /Keine Summe|Summe steht wieder da/.test(text))).toEqual([]);
  });

  it('kündigt bei leerem Zettel keine Prüfung an und nennt in der Zonenbox, wann das Liefergebiet feststeht', async () => {
    renderView(fakeApi());
    await advance();
    toAddressStep();
    await advance();

    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);

    expect(panelText()).toContain(
      'Liefergebiet steht fest, sobald ein Artikel auf dem Zettel ist.',
    );
    // Der Vorleser nennt den gewählten Wert selbst; Pfeiltasten in der Auswahl lösen keinen Schwall
    // aus.
    expect(liveTexts().join(' ')).not.toContain('Ort gewählt');
    expect(liveTexts().join(' ')).not.toContain('wird geprüft');
  });

  it('nennt in der Zonenbox den betragsfreien Satz des Zettels, wenn die Vorschau scheitert', async () => {
    await deliveryAt(fakeApi({ preview: () => ({ status: 'network' }) }), 'Altdorf (erfunden)');

    expect(panelText()).toContain('Summe gerade nicht verfügbar');
    expect(panelText()).not.toMatch(EURO_AMOUNT);
  });

  it('nennt bei 400 auf die Vorschau neutral Zone und Positionen und markiert die Zone nicht (es kann an einer Position liegen)', async () => {
    await deliveryAt(fakeApi({ preview: () => ({ status: 'bad_request' }) }), 'Altdorf (erfunden)');

    expect(panelText()).toContain(
      'Mit diesen Angaben lässt sich keine Summe rechnen — Zone und Positionen prüfen oder Inhaber fragen.',
    );
    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');
  });

  it('markiert die Zone nicht, wenn die Vorschau nur „geschlossen“ meldet', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryClosed(draft) }), 'Altdorf (erfunden)');

    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');
  });
});

describe('NewOrderPage Lieferung: Hinweise an der Zone', () => {
  async function stepWith(result: GetDeliveryPlacesResult): Promise<void> {
    renderView(fakeApi({ places: () => result }));
    await advance();
    toAddressStep();
    await advance();
  }

  it('hängt „nicht wählbar“ per Beschreibung an die Zone', async () => {
    await stepWith({ status: 'ok', places: PLACES.places, incompleteCount: 2 });

    expect(descriptionOf(placeField())).toContain(
      '2 Zonen des Liefergebiets sind nicht wählbar — beim Inhaber melden.',
    );
  });

  it('hängt „Kein Liefergebiet eingerichtet“ per Beschreibung an die Zone', async () => {
    await stepWith({ status: 'ok', places: [], incompleteCount: 0 });

    expect(descriptionOf(placeField())).toContain('Kein Liefergebiet eingerichtet');
  });

  it('nennt bei leerer Liste mit nicht wählbaren Zonen deren Zahl statt „kein Liefergebiet“', async () => {
    await stepWith({ status: 'ok', places: [], incompleteCount: 3 });

    expect(descriptionOf(placeField())).toContain(
      '3 Zonen des Liefergebiets sind nicht wählbar — beim Inhaber melden. Bis dahin als Abholung aufnehmen.',
    );
    expect(panelText()).not.toContain('Kein Liefergebiet eingerichtet');
  });

  it('stellt den Hinweis zur Abholung hinter das Stockwerk, ohne Knopf', async () => {
    renderView(fakeApi());
    await advance();
    toAddressStep();
    await advance();

    const floor = screen.getByRole('textbox', { name: 'Stockwerk (freiwillig)' });
    const hint = screen.getByText(OUTSIDE_HINT);
    expect(floor.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.queryByRole('button', { name: 'Zu Abholung wechseln' })).toBeNull();
  });

  it('vergisst die Meldung an der Zone beim Wechsel weg von Lieferung', async () => {
    await deliveryWithFunghi(fakeApi());
    await fillContact();
    fireEvent.click(createButton());
    await advance();
    expect(placeField().getAttribute('aria-invalid')).toBe('true');

    const types = screen.getByRole('group', { name: 'Bestellart' });
    fireEvent.click(within(types).getByRole('button', { name: 'Abholung' }));
    await advance();
    fireEvent.click(within(types).getByRole('button', { name: 'Lieferung' }));
    await advance();

    expect(placeField().getAttribute('aria-invalid')).not.toBe('true');
    expect(descriptionOf(placeField())).not.toContain(PLACE_MISSING);
  });
});

describe('NewOrderPage Lieferung: Wechsel der Eingabe', () => {
  const TOGGLE = 'Testhilfe: Eingabe wechseln';

  it('zeigt nach einer Ablehnung, die ankam, während eine andere Eingabe offen war, keine alte Summe', async () => {
    let reject: () => void = () => undefined;
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          reject = () => resolve({ status: 'rejected', error: 'closed', paths: [] });
        }),
    });
    render(
      <SwitchableDrafts
        api={fake.api}
        first={readyDeliveryDraft(DRAFT_ID)}
        second={createDraft(DRAFT_B, 'delivery')}
      />,
    );
    await advance(DELAY_MS);
    expect(showsTotal()).toBe(true);
    fireEvent.click(createButton());
    await advance();

    fireEvent.click(screen.getByRole('button', { name: TOGGLE }));
    await advance();
    reject();
    await advance();
    fireEvent.click(screen.getByRole('button', { name: TOGGLE }));

    expect(showsTotal()).toBe(false);
    await advance(DELAY_MS);
    expect(showsTotal()).toBe(false);
    expect(fake.previewCalls).toHaveLength(2);
    expect(liveTexts().join(' ')).not.toContain('erreicht');
  });

  function props(api: NewOrderApi, draft: OrderDraft): NewOrderPageProps {
    return {
      api,
      timezone: 'Europe/Berlin',
      draft,
      onDraftChange: () => true,
      onBeginSend: () => true,
      onDraftUpdate: () => undefined,
      onSessionExpired: () => undefined,
      onNewOrder: () => undefined,
      onShowOverview: () => undefined,
      onDiscard: () => undefined,
      previewDelayMs: 0,
      now: () => 1_000_000,
    };
  }

  it('sagt beim Zurückschalten auf eine Eingabe mit gemerkter Vorschau den Stand der Zone nicht an', async () => {
    const fake = fakeApi();
    const a = readyDeliveryDraft(DRAFT_ID);
    const view = render(<NewOrderPage {...props(fake.api, a)} />);
    await advance();
    view.rerender(<NewOrderPage {...props(fake.api, createDraft(DRAFT_B, 'delivery'))} />);
    await advance();

    view.rerender(<NewOrderPage {...props(fake.api, a)} />);
    await advance();

    expect(showsTotal()).toBe(true);
    expect(liveTexts().join(' ')).not.toContain('erreicht');
  });

  it('sagt beim Zurückschalten auf eine Eingabe mit gemerkter Ablehnung den Stand der Summe nicht an', async () => {
    const fake = fakeApi({ preview: () => pickupRejected() });
    const a = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
    const view = render(<NewOrderPage {...props(fake.api, a)} />);
    await advance();
    expect(liveTexts().join(' ')).toContain('Keine Summe');
    view.rerender(<NewOrderPage {...props(fake.api, createDraft(DRAFT_B, 'pickup'))} />);
    await advance();

    view.rerender(<NewOrderPage {...props(fake.api, a)} />);
    await advance();

    expect(ticketText()).toContain('Keine Summe');
    expect(liveTexts().join(' ')).not.toContain('Keine Summe');
  });
});

function pickupRejected(): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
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

// --- Ablehnung an der eingehängten Seite, Erholung, Ansagen beim Ort -----------------------------

describe('NewOrderPage Lieferung: Ablehnung nach dem Zurückschalten', () => {
  const TOGGLE_BACK = 'Testhilfe: Eingabe wechseln';

  it('reagiert auf eine Ablehnung, die nach dem Zurückschalten ankommt: keine Summe, neue Vorschau, Fokus an der Zone, Knopf gesperrt', async () => {
    let reject: () => void = () => undefined;
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? deliveryAccepted(draft) : deliveryOutside(draft)),
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          reject = () => resolve({ status: 'rejected', error: 'outside_delivery_area', paths: [] });
        }),
    });
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    draft = ok(setAddressField(draft, 'street', STREET));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    draft = ok(setCustomerField(draft, 'name', NAME));
    draft = ok(setCustomerField(draft, 'phone', PHONE));
    draft = ok(setRemember(draft, 'no'));
    render(
      <SwitchableDrafts
        api={fake.api}
        first={setStep(draft, 'customer')}
        second={createDraft(DRAFT_B, 'delivery')}
      />,
    );
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: TOGGLE_BACK }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: TOGGLE_BACK }));
    await advance();
    expect(fake.previewCalls).toHaveLength(1);

    reject();
    await advance();

    expect(showsTotal()).toBe(false);
    expect(document.activeElement).toBe(placeField());
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);
    expect(showsTotal()).toBe(false);
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('zeigt nach einer Ablehnung eines Entwurfs vom Vortag keine alte Summe', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
    });
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    draft = ok(setAddressField(draft, 'street', STREET));
    draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const carried: OrderDraft = { ...sent.draft, carriedFrom: '2026-10-06' };
    const view = render(<NewOrderPage {...pageProps(fake.api, carried)} />);
    await advance();
    expect(showsTotal()).toBe(true);

    const rejected = applySendOutcome(carried, sent.body, {
      status: 'rejected',
      error: 'closed',
      paths: [],
    });
    expect(rejected.submission).toMatchObject({ kind: 'locked', reason: 'rejected' });
    view.rerender(<NewOrderPage {...pageProps(fake.api, rejected)} />);
    await advance();

    expect(showsTotal()).toBe(false);
    expect(fake.previewCalls).toHaveLength(2);
  });
});

describe('NewOrderPage Lieferung: Ansagen nach Erholung und beim Einhängen', () => {
  it('sagt nach einer gescheiterten Vorschau den Stand der Zone genau einmal wieder an, ohne Betrag und ohne „Summe steht wieder da“', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 2 ? { status: 'network' } : deliveryAccepted(draft)),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    expect(ticketText()).toContain('Summe gerade nicht verfügbar');
    const said = recordAnnouncements();

    fireEvent.click(screen.getByRole('button', { name: 'Summe erneut berechnen' }));
    await advance();

    const texts = said.read();
    expect(texts.filter((text) => text === REACHED)).toHaveLength(1);
    expect(texts.filter((text) => text.includes('Summe steht wieder da'))).toEqual([]);
    for (const text of texts) expect(text).not.toMatch(EURO_AMOUNT);
  });

  it('übernimmt beim Einhängen die erste Antwort still, auch wenn sie erst nach dem Einhängen kommt', async () => {
    const fake = fakeApi();
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    render(<NewOrderPage {...pageProps(fake.api, draft)} />);
    await advance();

    expect(showsTotal()).toBe(true);
    expect(liveTexts().join(' ')).not.toContain('erreicht');
  });

  it('sagt bei schnellen Zonenwechseln höchstens einmal „wird geprüft“ an, wenn die Anfrage hinausgeht', async () => {
    // Die Antwort bleibt aus, damit die Ansage nicht im selben Zeichnen von der Zone ersetzt wird.
    const fake = fakeApi({ preview: () => new Promise<PreviewOrderResult>(() => undefined) });
    await deliveryWithFunghi(fake);
    const said = recordAnnouncements();

    choosePlace('Altdorf (erfunden)');
    await advance(100);
    choosePlace('Teststadt-Mitte (erfunden)');
    await advance(100);
    choosePlace('Neudorf/Nord (erfunden)');
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === 'Liefergebiet wird geprüft …')).toHaveLength(1);
    expect(fake.previewCalls).toHaveLength(1);
  });
});

describe('NewOrderPage Lieferung: Beschreibung an der Zone ohne Doppelungen', () => {
  it('hängt den Abhol-Hinweis nicht an die Zone', async () => {
    renderView(fakeApi());
    await advance();

    expect(descriptionOf(placeField())).not.toContain(OUTSIDE_HINT);
  });

  it('nennt an der Zone bei Feldfehler und Ablehnung der Vorschau den Grund nur einmal', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? deliveryAccepted(draft) : deliveryOutside(draft)),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    await clickCreate();
    await advance(DELAY_MS);

    const description = descriptionOf(placeField());
    expect(description.match(/Außerhalb des Liefergebiets/g)).toHaveLength(1);
  });

  it('beschreibt die Zone bei „Zonen nicht geladen“ ohne den Knopf', async () => {
    renderView(fakeApi({ places: () => ({ status: 'network' }) }));
    await advance();

    expect(descriptionOf(placeField())).toContain('Zonen nicht geladen');
    expect(descriptionOf(placeField())).not.toContain('Zonen neu laden');
  });

  it('sagt bei abgelaufener Anmeldung, dass die Zonen danach neu geladen werden', async () => {
    renderView(fakeApi({ places: () => ({ status: 'session_expired' }) }));
    await advance();
    toAddressStep();

    expect(panelText()).toContain('Nach der Anmeldung werden die Zonen neu geladen.');
    expect(panelText()).not.toContain('Erneut laden');
  });
});

function pageProps(api: NewOrderApi, draft: OrderDraft): NewOrderPageProps {
  return {
    api,
    timezone: 'Europe/Berlin',
    draft,
    onDraftChange: () => true,
    onBeginSend: () => true,
    onDraftUpdate: () => undefined,
    onSessionExpired: () => undefined,
    onNewOrder: () => undefined,
    onShowOverview: () => undefined,
    onDiscard: () => undefined,
    previewDelayMs: 0,
    now: () => 1_000_000,
  };
}

// Zwei Eingaben wie in der Hülle: Entwurf je ID, Umschalter (die Seite hängt je Eingabe neu ein)
// und Wechsel der Ansicht (die ganze Seite hängt aus, wie beim Weg in die Übersicht). `onCommit`
// läuft nach jedem Zeichnen vor den Effekten der Seite: so lässt sich prüfen, was im ersten Bild
// stand.
function SwitchableDrafts({
  api,
  first,
  second,
  onCommit,
}: {
  readonly api: NewOrderApi;
  readonly first: OrderDraft;
  readonly second: OrderDraft;
  readonly onCommit?: () => void;
}) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, OrderDraft>>>({
    [first.id]: first,
    [second.id]: second,
  });
  const draftsRef = useRef(drafts);
  const [activeId, setActiveId] = useState(first.id);
  const [shown, setShown] = useState(true);
  // Wie die Hülle: nach einem Wechsel der Ansicht den Fokus auf die Hauptüberschrift (in ihrem
  // Effekt).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [viewSwitches, setViewSwitches] = useState(0);
  useEffect(() => {
    if (viewSwitches > 0) headingRef.current?.focus();
  }, [viewSwitches]);
  const commit = (next: Readonly<Record<string, OrderDraft>>) => {
    draftsRef.current = next;
    setDrafts(next);
  };
  const draft = drafts[activeId];
  return (
    <>
      <button
        type="button"
        onClick={() => setActiveId((id) => (id === first.id ? second.id : first.id))}
      >
        Testhilfe: Eingabe wechseln
      </button>
      <button
        type="button"
        onClick={() => {
          setShown((value) => !value);
          setViewSwitches((count) => count + 1);
        }}
      >
        Testhilfe: Ansicht wechseln
      </button>
      {draft === undefined || !shown ? null : (
        <NewOrderPage
          timezone="Europe/Berlin"
          api={api}
          draft={draft}
          onDraftChange={(expected, next) => {
            if (draftsRef.current[expected.id] !== expected) return false;
            commit({ ...draftsRef.current, [next.id]: next });
            return true;
          }}
          onBeginSend={(id, expected, sending) => {
            if (draftsRef.current[id] !== expected) return false;
            commit({ ...draftsRef.current, [id]: sending });
            return true;
          }}
          onDraftUpdate={(id, update) => {
            const current = draftsRef.current[id];
            if (current === undefined) return;
            const next = update(current);
            if (next !== current) commit({ ...draftsRef.current, [id]: next });
          }}
          previewDelayMs={DELAY_MS}
          now={() => 1_000_000}
          headingRef={headingRef}
          onSessionExpired={() => undefined}
          onNewOrder={() => undefined}
          onShowOverview={() => undefined}
          onDiscard={() => undefined}
        />
      )}
      {onCommit === undefined ? null : <CommitProbe onCommit={onCommit} />}
    </>
  );
}

// Läuft nach jedem Zeichnen des Elternteils im Layout-Schritt, nach dem Zeichnen der Seite davor.
function CommitProbe({ onCommit }: { readonly onCommit: () => void }) {
  useLayoutEffect(() => {
    onCommit();
  });
  return null;
}

function readyDeliveryDraft(id: string): OrderDraft {
  let draft = ok(addItem(createDraft(id, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setPlace(draft, ALTDORF));
  draft = ok(setAddressField(draft, 'street', STREET));
  draft = ok(setAddressField(draft, 'houseNumber', HOUSE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  // Mit Straße gehört die Antwort auf „Adresse merken?“ dazu (FA-05 T3).
  draft = ok(setRemember(draft, 'no'));
  return setStep(draft, 'customer');
}

function deliveryOverLimits(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: terms(NORTH) },
      goods: {
        ok: true,
        lines: quoteLines(draft, 1234),
        item_totals: itemTotalsFor(draft.items, () => 1234),
        subtotal_cents: 1111,
        tax_cents: 0,
      },
      charge: {
        kind: 'delivery',
        computed_total_cents: 9876,
        exceeds_limits: true,
        minimum_order_shortfall_cents: 0,
      },
    },
    verdict: { ok: false, error: 'invalid_input' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: true },
      raster_minutes: [15, 40],
      preselected_minutes: 40,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

describe('NewOrderPage Lieferung: Ablehnung als neue Fassung der Vorschau', () => {
  const SWITCH_DRAFT = 'Testhilfe: Eingabe wechseln';
  const SWITCH_VIEW = 'Testhilfe: Ansicht wechseln';

  it('zeigt schon im ersten Bild nach einer Ablehnung keine Summe', async () => {
    let reject: () => void = () => undefined;
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          reject = () => resolve({ status: 'rejected', error: 'closed', paths: [] });
        }),
    });
    const frames: boolean[] = [];
    render(
      <SwitchableDrafts
        api={fake.api}
        first={readyDeliveryDraft(DRAFT_ID)}
        second={createDraft(DRAFT_B, 'delivery')}
        onCommit={() => frames.push(showsTotal())}
      />,
    );
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    expect(showsTotal()).toBe(true);
    frames.length = 0;

    reject();
    await advance();

    expect(frames[0]).toBe(false);
  });

  it('springt nach Übersicht und zurück nicht mit dem Fokus ins Formular und fragt einmal neu', async () => {
    const fake = fakeApi({
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    render(
      <SwitchableDrafts
        api={fake.api}
        first={readyDeliveryDraft(DRAFT_ID)}
        second={createDraft(DRAFT_B, 'delivery')}
      />,
    );
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance(DELAY_MS);
    expect(document.activeElement).toBe(placeField());
    const before = fake.previewCalls.length;

    fireEvent.click(screen.getByRole('button', { name: SWITCH_VIEW }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: SWITCH_VIEW }));
    await advance(DELAY_MS);
    const heading = screen.getByRole('heading', { level: 1, name: 'Neue Bestellung' });

    expect(document.activeElement).toBe(heading);
    expect(fake.previewCalls).toHaveLength(before + 1);
  });

  it('setzt den Fokus auf „Erneut versuchen“, wenn der Ausgang unklar wird, nachdem man zurückgewechselt hat', async () => {
    let unclear: () => void = () => undefined;
    const fake = fakeApi({
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          unclear = () => resolve({ status: 'unclear' });
        }),
    });
    render(
      <SwitchableDrafts
        api={fake.api}
        first={readyDeliveryDraft(DRAFT_ID)}
        second={createDraft(DRAFT_B, 'delivery')}
      />,
    );
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: SWITCH_DRAFT }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: SWITCH_DRAFT }));
    await advance();

    unclear();
    await advance();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Erneut versuchen' }));
  });

  it('verarbeitet eine Ablehnung auch unter StrictMode: keine Summe, Fokus an der Zone', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    render(
      <StrictMode>
        <SwitchableDrafts
          api={fake.api}
          first={readyDeliveryDraft(DRAFT_ID)}
          second={createDraft(DRAFT_B, 'delivery')}
        />
      </StrictMode>,
    );
    await advance(DELAY_MS);
    expect(showsTotal()).toBe(true);

    fireEvent.click(createButton());
    await advance();

    expect(showsTotal()).toBe(false);
    expect(document.activeElement).toBe(placeField());
  });
});

describe('NewOrderPage Lieferung: Ansagen nach Problemen und bei Obergrenze', () => {
  it('sagt nach einer ersten Antwort „network“ beim Einhängen und dem Neuversuch den Stand genau einmal an', async () => {
    const said = recordAnnouncements();
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? { status: 'network' } : deliveryAccepted(draft)),
    });
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    render(<NewOrderPage {...pageProps(fake.api, draft)} />);
    await advance();
    expect(ticketText()).toContain('Summe gerade nicht verfügbar');

    fireEvent.click(screen.getByRole('button', { name: 'Summe erneut berechnen' }));
    await advance();

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(1);
  });

  it('sagt nach einer ersten Antwort 429 beim Einhängen den Stand nach der Bremse genau einmal an', async () => {
    const said = recordAnnouncements();
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? { status: 'rate_limited', retryAfterSeconds: 1 } : deliveryAccepted(draft),
    });
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    render(<NewOrderPage {...pageProps(fake.api, draft)} />);
    await advance();

    await advance(1_000);

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(1);
  });

  it('sagt bei Lieferung mit Zone über der Obergrenze den Grund an, nie den Betrag', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryOverLimits(draft) }),
      'Altdorf (erfunden)',
    );

    expect(liveTexts().join(' ')).toContain('Über der Obergrenze');
    expect(liveTexts().join(' ')).not.toMatch(EURO_AMOUNT);
  });

  it('sagt „wird geprüft“ nicht an, wenn vor der Anfrage zu Abholung gewechselt wird', async () => {
    const fake = fakeApi({ preview: () => new Promise<PreviewOrderResult>(() => undefined) });
    await deliveryWithFunghi(fake);
    const said = recordAnnouncements();

    choosePlace('Altdorf (erfunden)');
    await advance(100);
    const types = screen.getByRole('group', { name: 'Bestellart' });
    fireEvent.click(within(types).getByRole('button', { name: 'Abholung' }));
    await advance(DELAY_MS);

    expect(fake.previewCalls.at(-1)?.order_type).toBe('pickup');
    expect(said.read().filter((text) => text.includes('wird geprüft'))).toEqual([]);
  });

  it('nennt in der Zonenbox die Bremse des Servers', async () => {
    await deliveryAt(
      fakeApi({ preview: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }) }),
      'Altdorf (erfunden)',
    );

    expect(panelText()).toContain('Liefergebiet kurz gebremst — gleich erneut.');
  });
});

// --- Ein Satz zum Stand der Lieferung, Fassung je Sendeversuch -----------------------------------

const OVER_LIMIT_SAID = 'Über der Obergrenze für eine Bestellung.';
const FUNGHI_TWO = '23 Pizza Funghi (erfunden), groß: 2';

describe('NewOrderPage Lieferung: ein Satz zum Stand', () => {
  it('sagt nach dem Einhängen mit Zone und leerem Zettel den Stand zum ersten Artikel genau einmal an', async () => {
    const said = recordAnnouncements();
    const fake = fakeApi();
    renderView(fake, { initialDraft: ok(setPlace(createDraft(DRAFT_ID, 'delivery'), ALTDORF)) });
    await advance();

    fireEvent.click(funghiButton());
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(1);
  });

  it('sagt die Rückkehr von der Obergrenze zu „erreicht“ genau einmal an', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        (draft.items[0]?.quantity ?? 0) >= 2 ? deliveryAccepted(draft) : deliveryOverLimits(draft),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();
    const said = recordAnnouncements();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    expect(said.read().filter((text) => text === REACHED)).toHaveLength(1);
  });

  it('sagt beim Eintritt in die Obergrenze genau einen Satz an, keinen widersprüchlichen zweiten', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        (draft.items[0]?.quantity ?? 0) >= 2
          ? deliveryOverLimits(draft)
          : deliveryBelowMinimum(draft),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    fireEvent.click(stepTabs()[0] ?? document.body);
    await advance();
    const said = recordAnnouncements();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    expect(said.read()).toEqual([FUNGHI_TWO, OVER_LIMIT_SAID]);
  });
});

describe('NewOrderPage Lieferung: Fassung je Sendeversuch', () => {
  it('zeigt nach Ablehnung, erneutem Senden und Wechsel hin und zurück während des Sendens keine alte Summe', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? deliveryAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
      create: (_body, call) =>
        call === 1
          ? { status: 'rejected', error: 'closed', paths: [] }
          : new Promise<CreateOrderOutcome>(() => undefined),
    });
    render(
      <SwitchableDrafts
        api={fake.api}
        first={readyDeliveryDraft(DRAFT_ID)}
        second={createDraft(DRAFT_B, 'delivery')}
      />,
    );
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    expect(fake.createCalls).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Testhilfe: Eingabe wechseln' }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Testhilfe: Eingabe wechseln' }));
    await advance();

    expect(showsTotal()).toBe(false);
  });

  it('fragt nach dem Korrigieren des Namens keine neue Vorschau (genau keine weitere Anfrage)', async () => {
    const fake = fakeApi({
      create: () => ({ status: 'rejected', error: 'invalid_input', paths: ['contact_name'] }),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    await clickCreate();
    await advance(DELAY_MS);
    const before = fake.previewCalls.length;

    typeInto(nameField(), 'Testkunde Neu (erfunden)');
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(before);
  });
});

describe('NewOrderPage: Fokus nach unklarem Ausgang bei Abholung', () => {
  it('setzt den Fokus nach jedem unklaren Ausgang auf „Erneut versuchen“, auch nach einem erneuten Versuch', async () => {
    let draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setCustomerField(draft, 'name', NAME));
    draft = ok(setCustomerField(draft, 'phone', PHONE));
    const fake = fakeApi({ create: () => ({ status: 'unclear' }) });
    renderView(fake, { initialDraft: setStep(draft, 'customer') });
    await advance(DELAY_MS);

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Erneut versuchen' }));

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Erneut versuchen' }));
  });
});

// --- Bestellart-Wechsel, Ende des Anlegens, Wiederholung abgelehnt, Fehler beim Einhängen --------

function pickupReady(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  return setStep(draft, 'customer');
}

describe('NewOrderPage: Summen-Ansage beim Wechsel von und zu Lieferung', () => {
  it('meldet nach dem Wechsel zur Abholung über die Bestellart keinen veralteten Satz der Lieferung', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.order_type === 'delivery' ? deliveryOutside(draft) : pickupAccepted(draft),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    const said = recordAnnouncements();

    chooseOrderType('Abholung');
    await advance(DELAY_MS);

    expect(said.read().filter((text) => /Keine Summe|Summe steht wieder da/.test(text))).toEqual(
      [],
    );
  });

  it('meldet nach Abholung mit Problem → Lieferung → zurück den alten Satz nicht erneut, bevor eine neue Antwort da ist', async () => {
    const fake = fakeApi({ preview: () => pickupRejected() });
    renderView(fake, {
      initialDraft: ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE)),
    });
    await advance(DELAY_MS);
    expect(liveTexts().join(' ')).toContain('Keine Summe');
    const types = screen.getByRole('group', { name: 'Bestellart' });
    fireEvent.click(within(types).getByRole('button', { name: 'Lieferung' }));
    await advance();
    const said = recordAnnouncements();

    fireEvent.click(within(types).getByRole('button', { name: 'Abholung' }));
    await advance();

    expect(said.read().filter((text) => text.includes('Keine Summe'))).toEqual([]);
  });
});

describe('NewOrderPage: keine Vorschau nach dem Anlegen', () => {
  it('fragt nach dem Anlegen einer Abholung keine weitere Vorschau', async () => {
    const fake = fakeApi();
    renderView(fake, { initialDraft: pickupReady() });
    await advance(DELAY_MS);
    const before = fake.previewCalls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();
    expect(screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ })).toBeDefined();
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(before);
  });
});

describe('NewOrderPage: Wiederholung abgelehnt', () => {
  it('nimmt die alte Summe weg, wenn der Server die Wiederholung nach unklarem Ausgang ablehnt', async () => {
    const fake = fakeApi({
      preview: (draft, call) =>
        call === 1 ? pickupAccepted(draft) : new Promise<PreviewOrderResult>(() => undefined),
      create: (_body, call) =>
        call === 1 ? { status: 'unclear' } : { status: 'rejected', error: 'closed', paths: [] },
    });
    renderView(fake, { initialDraft: pickupReady() });
    await advance(DELAY_MS);
    expect(showsTotal()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();

    expect(heldDraft?.submission).toMatchObject({ kind: 'locked', reason: 'replay_rejected' });
    expect(showsTotal()).toBe(false);
  });
});

describe('NewOrderPage Lieferung: Fehler als erste Antwort nach dem Einhängen', () => {
  it('sagt einen Fehler als erste Antwort nach dem Einhängen an (nur eine Summe wird still übernommen)', async () => {
    const fake = fakeApi({ preview: () => ({ status: 'network' }) });
    let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(setPlace(draft, ALTDORF));
    render(<NewOrderPage {...pageProps(fake.api, draft)} />);
    await advance();

    expect(liveTexts().join(' ')).toContain('Summe gerade nicht verfügbar');
  });
});

// --- Ausnahme vom Mindestbestellwert (FA-05 Ausnahme 4b) -----------------------------------------

describe('NewOrderPage Lieferung: unter dem Mindestbestellwert trotzdem anlegen', () => {
  function minimumSheet(): HTMLElement {
    return screen.getByRole('dialog', { name: MINIMUM_SHEET_TITLE });
  }

  function noMinimumSheet(): boolean {
    return screen.queryByRole('dialog', { name: MINIMUM_SHEET_TITLE }) === null;
  }

  async function belowMinimumReady(
    opts: Parameters<typeof fakeApi>[0] = {},
    contact: 'all' | 'phone' = 'all',
  ): Promise<FakeApi> {
    const fake = fakeApi({ preview: (draft) => deliveryBelowMinimum(draft), ...opts });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    if (contact === 'all') await fillContact();
    else {
      typeInto(phoneField(), PHONE);
      await advance();
    }
    return fake;
  }

  it('öffnet beim Tipp ein Blatt mit dem Fehlbetrag des Servers, Fokus auf der Überschrift', async () => {
    const fake = await belowMinimumReady();

    await clickCreate();

    const sheet = minimumSheet();
    expect(document.activeElement).toBe(within(sheet).getByRole('heading', { level: 2 }));
    expect(sheet.textContent ?? '').toContain(
      `noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert ${formatCents(BELOW_MIN.minOrderCents)}`,
    );
    expect(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' })).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Artikel ergänzen' })).toBeDefined();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('„Trotzdem anlegen“ schickt genau einen Body mit waive_minimum_order', async () => {
    const fake = await belowMinimumReady();

    await clickCreate();
    fireEvent.click(within(minimumSheet()).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(noMinimumSheet()).toBe(true);
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toMatchObject({
      order_type: 'delivery',
      waive_minimum_order: true,
    });
    expect(CreateOrderBodySchema.safeParse(fake.createCalls[0]).success).toBe(true);
  });

  it('„Artikel ergänzen“ im Blatt führt zu den Artikeln, Fokus ins Suchfeld, nichts gesendet', async () => {
    const fake = await belowMinimumReady();

    await clickCreate();
    fireEvent.click(within(minimumSheet()).getByRole('button', { name: 'Artikel ergänzen' }));
    await advance();

    expect(noMinimumSheet()).toBe(true);
    expect(stepTabs()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    expect(fake.createCalls).toHaveLength(0);
  });

  it('Escape schließt das Blatt ohne Wirkung, Fokus zurück auf „Bestellung anlegen“', async () => {
    const fake = await belowMinimumReady();

    await clickCreate();
    fireEvent.keyDown(document, { key: 'Escape' });
    await advance();

    expect(noMinimumSheet()).toBe(true);
    expect(document.activeElement).toBe(createButton());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('ohne Ausnahme geht nie das Feld hinaus (Mindestwert erreicht: kein Blatt)', async () => {
    const fake = fakeApi();
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    await clickCreate();

    expect(noMinimumSheet()).toBe(true);
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('waive_minimum_order');
  });

  it('nennt in keiner Live-Region einen Betrag, weder mit offenem Blatt noch nach dem Anlegen', async () => {
    const said = recordAnnouncements();
    await belowMinimumReady();

    await clickCreate();
    for (const text of liveTexts()) expect(text).not.toMatch(EURO_AMOUNT);
    fireEvent.click(within(minimumSheet()).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();
    await advance();

    for (const text of said.read()) expect(text).not.toMatch(EURO_AMOUNT);
  });

  it('nach einer 409 „unter dem Mindestbestellwert“ mit Vorschau „erreicht“ steht am Knopf ein Hinweis ohne Betrag', async () => {
    const fake = fakeApi({
      create: () => ({ status: 'rejected', error: 'below_minimum_order', paths: [] }),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    await clickCreate();
    await advance(DELAY_MS);

    const button = createButton();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(descriptionOf(button)).toBe('Unter dem Mindestbestellwert — Anlegen nur als Ausnahme.');
  });

  it('fehlen Mindestwert und Name: genau EIN Blatt mit beiden Punkten; „Trotzdem anlegen“ sendet einmal mit Ausnahme', async () => {
    const fake = await belowMinimumReady({}, 'phone');

    await clickCreate();

    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs).toHaveLength(1);
    const sheet = screen.getByRole('dialog', { name: BOTH_SHEET_TITLE });
    expect(document.activeElement).toBe(within(sheet).getByRole('heading', { level: 2 }));
    const items = within(sheet)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(items).toHaveLength(2);
    expect(items[0]).toContain(
      `Unter dem Mindestbestellwert: noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert ${formatCents(BELOW_MIN.minOrderCents)}`,
    );
    expect(items[1]).toBe('Name leer.');
    expect(within(sheet).queryByRole('button', { name: 'Artikel ergänzen' })).toBeNull();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toMatchObject({ waive_minimum_order: true });
    expect(fake.createCalls[0]).not.toHaveProperty('contact_name');
  });

  it('ein Doppeltipp auf „Trotzdem anlegen“ trifft danach „Bestellung anlegen“: genau eine Anfrage, kein neues Blatt', async () => {
    const fake = await belowMinimumReady({}, 'phone');

    await clickCreate();
    fireEvent.click(
      within(screen.getByRole('dialog', { name: BOTH_SHEET_TITLE })).getByRole('button', {
        name: 'Trotzdem anlegen',
      }),
    );
    // Der zweite Tipp landet auf dem Knopf, der unter dem Blatt lag.
    fireEvent.click(createButton());
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hält den Inhalt des Blatts beim Öffnen fest: trifft „unter dem Mindestbestellwert“ erst danach ein, bleibt es beim Namen, gesendet wird ohne Ausnahme', async () => {
    let release: (() => void) | null = null;
    const fake = fakeApi({
      preview: (draft) =>
        new Promise<PreviewOrderResult>((resolve) => {
          release = () => resolve(deliveryBelowMinimum(draft));
        }),
    });
    await deliveryWithFunghi(fake);
    await fillAddress();
    typeInto(phoneField(), PHONE);
    choosePlace('Altdorf (erfunden)');
    await advance(DELAY_MS);
    expect(release).not.toBeNull();

    await clickCreate();
    const sheet = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    const before = within(sheet)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(before).toEqual(['Name leer.']);

    await act(async () => {
      release?.();
      await Promise.resolve();
    });
    await advance();

    const still = screen.getByRole('dialog', { name: 'Nicht alles ausgefüllt' });
    expect(
      within(still)
        .getAllByRole('listitem')
        .map((item) => item.textContent ?? ''),
    ).toEqual(['Name leer.']);
    fireEvent.click(within(still).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('waive_minimum_order');
  });

  // Die erste Vorschau meldet „unter Mindestwert“, jede weitere „erreicht“. Während das Blatt offen
  // ist, ändert ein Tipp im Zettel die Menge und löst eine neue Vorschau aus.
  async function sheetThenReached(): Promise<FakeApi> {
    const fake = await belowMinimumReady({
      preview: (draft, call) =>
        call === 1 ? deliveryBelowMinimum(draft) : deliveryAccepted(draft),
    });
    await clickCreate();
    expect(minimumSheet()).toBeDefined();
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    expect(fake.previewCalls.length).toBeGreaterThan(1);
    return fake;
  }

  it('hält „unter Mindestwert“ mit dem Fehlbetrag fest, auch wenn die Vorschau danach „erreicht“ meldet; „Trotzdem anlegen“ sendet mit Ausnahme', async () => {
    const fake = await sheetThenReached();

    const sheet = minimumSheet();
    expect(sheet.textContent ?? '').toContain(
      `noch ${formatCents(SHORTFALL_CENTS)} bis zum Mindestbestellwert ${formatCents(BELOW_MIN.minOrderCents)}`,
    );
    expect(within(sheet).getByRole('button', { name: 'Artikel ergänzen' })).toBeDefined();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).toMatchObject({ waive_minimum_order: true });
  });

  it('Escape im festgehaltenen Mindestwert-Blatt führt auf „Bestellung anlegen“, auch nach Vorschau „erreicht“', async () => {
    const fake = await sheetThenReached();

    fireEvent.keyDown(document, { key: 'Escape' });
    await advance();

    expect(noMinimumSheet()).toBe(true);
    expect(document.activeElement).toBe(createButton());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('die Liste im Blatt ist ausdrücklich eine Liste und nennt die Rufnummer vor dem Namen', async () => {
    const fake = fakeApi({ preview: (draft) => deliveryBelowMinimum(draft) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();

    await clickCreate();

    const sheet = screen.getByRole('dialog', { name: BOTH_SHEET_TITLE });
    const list = sheet.querySelector('ul');
    expect(list?.getAttribute('role')).toBe('list');
    const items = within(sheet)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(items.slice(1)).toEqual(['Rufnummer leer.', 'Name leer.']);
  });

  it('fehlen Mindestwert und Name: „Zurück zum Ausfüllen“ führt ins Namensfeld, legt nichts an; der Hinweis am Knopf bleibt', async () => {
    const fake = await belowMinimumReady({}, 'phone');

    await clickCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(nameField());
    expect(descriptionOf(createButton())).toContain('Anlegen nur als Ausnahme.');
    expect(fake.createCalls).toHaveLength(0);
  });

  it('fehlen Mindestwert und Name: nach „Zurück zum Ausfüllen“ steht „Name leer.“ am Feld', async () => {
    await belowMinimumReady({}, 'phone');

    await clickCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await advance();

    expect(descriptionOf(nameField())).toContain('Name leer.');
  });

  it('fehlen Mindestwert und Name: Escape schließt ohne Wirkung, Fokus zurück auf „Bestellung anlegen“', async () => {
    const fake = await belowMinimumReady({}, 'phone');

    await clickCreate();
    fireEvent.keyDown(document, { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(createButton());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('fehlen Mindestwert und Name: Zurück schließt wie Escape, Fokus zurück auf „Bestellung anlegen“', async () => {
    const fake = await belowMinimumReady({}, 'phone');

    await clickCreate();
    // Zurück-Geste: der Verlauf verlässt den Eintrag des Blatts (der Eintrag darunter hat keinen Zustand).
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(createButton());
    expect(fake.createCalls).toHaveLength(0);
  });

  it('fehlen Mindestwert und Name: keine Live-Region nennt einen Betrag', async () => {
    const said = recordAnnouncements();
    await belowMinimumReady({}, 'phone');

    await clickCreate();
    for (const text of liveTexts()) expect(text).not.toMatch(EURO_AMOUNT);
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();
    await advance();

    for (const text of said.read()) expect(text).not.toMatch(EURO_AMOUNT);
  });

  it('die Meldung nach einer 409 „unter dem Mindestbestellwert“ nennt die Ausnahme', async () => {
    const fake = fakeApi({
      create: () => ({ status: 'rejected', error: 'below_minimum_order', paths: [] }),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    await clickCreate();
    await advance(DELAY_MS);

    expect(within(ticket()).getByRole('status').textContent ?? '').toContain(
      'Nicht angelegt: unter dem Mindestbestellwert. Artikel ergänzen oder als Ausnahme anlegen.',
    );
  });

  it('verlorene Antwort nach „Trotzdem anlegen“: „Erneut versuchen“ schickt den identischen Body mit dem Feld', async () => {
    const fake = await belowMinimumReady({
      create: (_body, call) => (call === 1 ? { status: 'unclear' } : CREATED),
    });

    await clickCreate();
    fireEvent.click(within(minimumSheet()).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();

    expect(noMinimumSheet()).toBe(true);
    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toEqual(fake.createCalls[0]);
    expect(fake.createCalls[1]).toMatchObject({ waive_minimum_order: true });
  });

  it('die Bestätigung nach dem Anlegen zeigt keinen Vermerk zur Ausnahme', async () => {
    await belowMinimumReady();

    await clickCreate();
    fireEvent.click(within(minimumSheet()).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();
    await advance();

    const done = screen.getByRole('region', { name: /^Bestellung 0042 angelegt$/ });
    expect(done.textContent ?? '').not.toMatch(/Mindestbestellwert|Ausnahme/);
  });

  it('nach einer 409 „unter dem Mindestbestellwert“ bietet der nächste Tipp dasselbe Blatt an, ohne Betrag, den die Vorschau nicht nennt', async () => {
    const fake = fakeApi({
      create: (_body, call) =>
        call === 1 ? { status: 'rejected', error: 'below_minimum_order', paths: [] } : CREATED,
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    await clickCreate();
    await advance(DELAY_MS);
    expect(within(ticket()).getByRole('status').textContent ?? '').toContain(
      'unter dem Mindestbestellwert',
    );

    await clickCreate();
    const sheet = minimumSheet();
    // Die Vorschau nennt den Mindestwert erreicht: kein Fehlbetrag, den sie nicht kennt.
    expect(sheet.textContent ?? '').not.toMatch(EURO_AMOUNT);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[0]).not.toHaveProperty('waive_minimum_order');
    expect(fake.createCalls[1]).toMatchObject({ waive_minimum_order: true });
    expect(fake.createCalls[1]?.idempotency_key).not.toBe(fake.createCalls[0]?.idempotency_key);
  });

  it('außerhalb des Liefergebiets bleibt „Bestellung anlegen“ gesperrt, ohne Blatt', async () => {
    const fake = fakeApi({ preview: (draft) => deliveryOutside(draft) });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    await clickCreate();

    expect(createButton().getAttribute('aria-disabled')).toBe('true');
    expect(noMinimumSheet()).toBe(true);
    expect(fake.createCalls).toHaveLength(0);
  });

  it('die Zonenbox bietet nur „Artikel ergänzen“, kein „Trotzdem anlegen“', async () => {
    await belowMinimumReady();
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('button', { name: 'Artikel ergänzen' })).toBeDefined();
    expect(within(panel).queryByRole('button', { name: /Trotzdem/ })).toBeNull();
  });
});

// Gesamtpreis von Hand über der Summengrenze: das Urteil lehnt ab, die berechnete Rechnung bleibt
// innerhalb der Grenzen.
function deliveryManualTotalOverLimit(draft: OrderQuoteDraft): PreviewOrderResult {
  const accepted = deliveryAccepted(draft);
  if (accepted.status !== 'ok') throw new Error('test: accepted preview expected');
  const preview = OrderPreviewResponseSchema.parse({
    ...accepted.preview,
    verdict: { ok: false, error: 'manual_total_exceeds_limit' },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

describe('NewOrderPage Lieferung: Gesamtpreis von Hand über der Obergrenze', () => {
  it('nennt im Zettel den Grund neben der berechneten Summe', async () => {
    await deliveryAt(fakeApi({ preview: deliveryManualTotalOverLimit }), 'Altdorf (erfunden)');

    expect(ticketText()).toContain('Gesamtpreis von Hand über der Obergrenze für eine Bestellung.');
    expect(ticketText()).toContain(formatCents(NORTH.totalCents));
  });
});

// --- Artikel „momentan aus“ ---------------------------------------------------------------------------

function deliveryItemOff(itemIndex: number): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: true, terms: terms(NORTH) },
      goods: { ok: false, error: 'item_unavailable', item_index: itemIndex },
      charge: null,
    },
    verdict: { ok: false, error: 'item_unavailable' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: true },
      raster_minutes: [15, 40],
      preselected_minutes: 40,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

describe('NewOrderPage Lieferung: Artikel „momentan aus“ sperrt „Bestellung anlegen“ vorab', () => {
  async function readyWithItemOff(fake: FakeApi): Promise<void> {
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    await advance(DELAY_MS);
  }

  it('sperrt den Knopf mit sichtbarem Grund; ein Tipp legt nichts an, führt zur Position', async () => {
    const fake = fakeApi({ preview: () => deliveryItemOff(0) });
    await readyWithItemOff(fake);

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(button)).toMatch(/Pizza Funghi \(erfunden\).* ist inzwischen aus\./);
    expect(ticketText()).toContain('ist inzwischen aus. Entfernen oder ersetzen.');

    fireEvent.click(button);
    await advance();

    expect(fake.createCalls).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('group', { name: /^Menge 23 Pizza Funghi/ }),
    );
  });
});

// --- Abgelehnter Ort: der Weg zur Abholung ------------------------------------------------------------

function deliveryNotSetUp(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: false, error: 'delivery_unavailable' },
      goods: {
        ok: true,
        lines: quoteLines(draft, 1234),
        item_totals: itemTotalsFor(draft.items, () => 1234),
        subtotal_cents: 1111,
        tax_cents: 0,
      },
      charge: null,
    },
    verdict: { ok: false, error: 'delivery_unavailable' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

describe('NewOrderPage Lieferung: abgelehnter Zone nennt den Weg zur Abholung', () => {
  const WAY_SAID = 'Bestellart oben umstellbar, sobald die Tastatur zu ist.';
  const WAY_SHOWN = 'Oben auf Abholung umstellen.';

  function countOf(text: string, part: string): number {
    return text.split(part).length - 1;
  }

  for (const [label, refused, reason] of [
    ['außerhalb', deliveryOutside, 'Außerhalb des Liefergebiets'],
    ['nicht eingerichtet', deliveryNotSetUp, 'Lieferung dorthin ist nicht eingerichtet'],
  ] as const) {
    it(`${label}: der Ort ist mit dem Grund und mit dem Hinweis verknüpft, je einmal`, async () => {
      await deliveryAt(fakeApi({ preview: (draft) => refused(draft) }), 'Altdorf (erfunden)');

      const description = descriptionOf(placeField());
      expect(countOf(description, OUTSIDE_HINT)).toBe(1);
      expect(countOf(description, reason)).toBe(1);
    });

    it(`${label}: der Hinweis steht in der Zonenbox und nur einmal auf der Seite`, async () => {
      await deliveryAt(fakeApi({ preview: (draft) => refused(draft) }), 'Altdorf (erfunden)');

      const hints = screen.getAllByText(OUTSIDE_HINT);
      expect(hints).toHaveLength(1);
      expect(hints[0]?.closest('.zone--out')).not.toBeNull();
    });

    it(`${label}: die Ansage nennt den Grund und den Weg zur Bestellart`, async () => {
      const said = recordAnnouncements();
      await deliveryAt(fakeApi({ preview: (draft) => refused(draft) }), 'Altdorf (erfunden)');

      expect(said.read()).toContain(`${reason}. ${WAY_SAID}`);
    });
  }

  it('hat die Ablehnung auch eine Meldung am Feld, bleibt der Hinweis verknüpft, der Grund einmal', async () => {
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? deliveryAccepted(draft) : deliveryOutside(draft)),
      create: () => ({ status: 'rejected', error: 'outside_delivery_area', paths: [] }),
    });
    await deliveryAt(fake, 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    await clickCreate();
    await advance(DELAY_MS);

    const description = descriptionOf(placeField());
    expect(countOf(description, OUTSIDE_HINT)).toBe(1);
    expect(countOf(description, 'Außerhalb des Liefergebiets')).toBe(1);
  });

  it('ein Tipp auf den gesperrten Knopf nennt den Grund und den Weg', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();
    const said = recordAnnouncements();

    fireEvent.click(createButton());
    await advance();

    expect(said.read().at(-1)).toBe(`Außerhalb des Liefergebiets. ${WAY_SAID}`);
  });

  it('der sichtbare Grund am Knopf bleibt kurz, ohne den Satz zur Tastatur', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryOutside(draft) }), 'Altdorf (erfunden)');
    await fillAddress();
    await fillContact();

    expect(descriptionOf(createButton())).toBe('Außerhalb des Liefergebiets.');
  });

  for (const [label, error, reason] of [
    ['außerhalb', 'outside_delivery_area', 'außerhalb des Liefergebiets'],
    ['nicht eingerichtet', 'delivery_unavailable', 'Lieferung dorthin ist nicht eingerichtet'],
  ] as const) {
    it(`Ablehnung beim Anlegen, ${label}: nennt den neuen Weg`, async () => {
      const fake = fakeApi({
        preview: (draft) => deliveryAccepted(draft),
        create: () => ({ status: 'rejected', error, paths: [] }),
      });
      await deliveryAt(fake, 'Altdorf (erfunden)');
      await fillAddress();
      await fillContact();
      await clickCreate();

      const notice = within(ticket()).getByRole('status').textContent ?? '';
      expect(notice).toContain(`${reason}. ${WAY_SHOWN}`);
      expect(notice).not.toContain('Als Abholung aufnehmen');
    });
  }

  it('bei angenommener Zone bleibt der Hinweis unverknüpft und außerhalb der Zonenbox', async () => {
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryAccepted(draft) }),
      'Altdorf (erfunden)',
    );
    expect(descriptionOf(placeField())).not.toContain(OUTSIDE_HINT);
    expect(screen.getByText(OUTSIDE_HINT).closest('.zone--out')).toBeNull();
  });

  it('ist das Restaurant geschlossen, bleibt der Hinweis unverknüpft und außerhalb der Zonenbox', async () => {
    await deliveryAt(fakeApi({ preview: (draft) => deliveryClosed(draft) }), 'Altdorf (erfunden)');

    expect(descriptionOf(placeField())).not.toContain(OUTSIDE_HINT);
    expect(screen.getByText(OUTSIDE_HINT).closest('.zone--out')).toBeNull();
  });

  it('die Ansage nennt den Weg nicht, wenn die Zone angenommen ist', async () => {
    const said = recordAnnouncements();
    await deliveryAt(
      fakeApi({ preview: (draft) => deliveryAccepted(draft) }),
      'Altdorf (erfunden)',
    );

    expect(said.read().join(' ')).not.toContain(WAY_SAID);
  });

  it('im gesperrten Entwurf steht weder der Hinweis da noch hängt er an der Zone', async () => {
    renderView(fakeApi({ preview: (draft) => deliveryOutside(draft) }), {
      initialDraft: lockedDelivery(),
    });
    await advance(DELAY_MS);

    expect(screen.queryByText(OUTSIDE_HINT)).toBeNull();
    expect(descriptionOf(screen.getByRole('textbox', { name: 'Zone' }))).not.toContain(
      OUTSIDE_HINT,
    );
  });
});
