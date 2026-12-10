import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type SessionInfo,
} from '@fluvo/schemas';
import { createNewOrderApi, type CreateOrderOutcome, type NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { useEffect } from 'react';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore, type DraftsStore } from './new-order/use-drafts-store';
import { historySettled } from '../test/history-settle';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Mehrere offene Eingaben auf „Neue Bestellung“ (Prototyp annahme-bestellung, Kopf): Auf `/neu` ersetzt
// eine eigene Kopfleiste den Kopf der Hülle — „Übersicht“ (zurück), die Marke, die offenen Eingaben als
// Umschalter (Knöpfe mit `aria-pressed` in der Gruppe „Offene Eingaben“) und „Neue Bestellung“. Jede
// Eingabe heißt „Bestellart · Stand“, mit den letzten drei Ziffern der Rufnummer. Höchstens drei; bei drei
// ist „Neue Bestellung“ mit sichtbarem Grund gesperrt. Jede Eingabe behält beim Umschalten Zettel,
// Schritt, Kundenangaben, Sendestand und ihre eigene Vorschau. Ein Ergebnis landet in seiner Eingabe,
// auch wenn eine andere angezeigt wird; die Hülle sagt es an. Eine gesperrte Eingabe blockiert keine
// andere: ein Kopfknopf öffnet dann eine neue, solange Platz ist. Erfundene Testdaten.

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const ORDER_ID = '0b8b0b8b-0b8b-4b8b-8b8b-0000000000aa';
const NAME_A = 'Anruferin Eins (erfunden)';
const NAME_B = 'Anrufer Zwei (erfunden)';
const PHONE_A = '+49 30 23125 501';
const PHONE_B = '+49 30 23125 502';

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0b8b0b8b-0b8b-4b8b-8b8b-000000002302', name: 'groß', price_cents: 1150 },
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
      item_totals: [{ item_id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000023', total_cents: 1150 }],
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
  order_number: '0077',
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

const LIMIT_TEXT = 'Höchstens 3 offene Eingaben. Erst eine anlegen oder verwerfen.';

const FULL_TEXT = '3 Eingaben offen — erst eine abschließen oder auf Papier aufnehmen.';

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0077' };

type CreateAnswer = (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>;

function makeApis(create: CreateAnswer): {
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  readonly newOrderApi: NewOrderApi;
  readonly createCalls: CreateOrderBody[];
  readonly previewCalls: () => number;
} {
  const createCalls: CreateOrderBody[] = [];
  let previews = 0;
  const ordersApi: OrdersApi = {
    async listOrders(view): Promise<ListOrdersResult> {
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
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      return { status: 'error' };
    },
  };
  const newOrderApi: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async previewOrder() {
      previews += 1;
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder(body): Promise<CreateOrderOutcome> {
      createCalls.push(body);
      return create(createCalls.length);
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'ok', order: DETAIL };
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
  };
  return { ordersApi, dayOrdersApi, newOrderApi, createCalls, previewCalls: () => previews };
}

function renderShell(create: CreateAnswer = () => CREATED) {
  const apis = makeApis(create);
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      newOrderApi={apis.newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  return apis;
}

// Ein Ergebnis, das der Test selbst auslöst.
function deferred(): {
  readonly answer: CreateAnswer;
  readonly finish: (outcome: CreateOrderOutcome) => void;
} {
  let resolve: (outcome: CreateOrderOutcome) => void = () => undefined;
  return {
    answer: () =>
      new Promise<CreateOrderOutcome>((done) => {
        resolve = done;
      }),
    finish: (outcome) => resolve(outcome),
  };
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

// --- Helfer: Kopf der Übersicht, Kopfleiste auf /neu ---------------------------------------------------

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function draftsGroup(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('group', { name: 'Offene Eingaben' });
}

function draftButtons(): HTMLElement[] {
  return within(draftsGroup()).getAllByRole('button');
}

function draftLabels(): string[] {
  return draftButtons().map((button) => (button.textContent ?? '').trim());
}

function draftButton(label: RegExp): HTMLElement {
  return within(draftsGroup()).getByRole('button', { name: label });
}

function pressedDraft(): string | undefined {
  return draftButtons()
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

function newDraftButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Neue Bestellung' });
}

// „Offene Eingabe“ bzw. „N offene Eingaben“ im Kopf der Übersicht (Prototyp annahme-uebersicht).
function resumeButton(name: string): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name });
}

function backButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Übersicht' });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function positionTexts(): string[] {
  const list = within(ticket()).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function pressedType(): string | undefined {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  return within(group)
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

function chooseType(label: 'Abholung' | 'Mitnehmen' | 'Lieferung'): void {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  fireEvent.click(within(group).getByRole('button', { name: label }));
}

function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  throw new Error('kein Eingabefeld');
}

function phoneBox(): HTMLElement {
  return screen.getByRole('textbox', { name: /^Rufnummer/ });
}

// Name gibt es erst im Schritt „Kunde“: dorthin, falls „Weiter: Kunde“ da ist.
function nameBox(): HTMLElement {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null && next !== null) {
    fireEvent.click(next);
  }
  return screen.getByRole('textbox', { name: /^Name/ });
}

async function addFunghi(): Promise<void> {
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
}

async function sumShown(): Promise<void> {
  await waitFor(() => expect(ticket().textContent ?? '').toMatch(/\d+,\d{2}\s*€/));
}

// Gesprochene Meldungen aller Status-Regionen (Hülle und Seite).
function said(): string {
  return screen
    .getAllByRole('status')
    .map((el) => el.textContent ?? '')
    .join(' | ');
}

// Ansagen nur für Vorleser (sichtbar steht der Grund schon da).
function srSaid(): string {
  return document.querySelector('.shell__sr')?.textContent ?? '';
}

function notesLandmark(): HTMLElement {
  return screen.getByRole('region', { name: 'Hinweise zur Annahme' });
}

// Sichtbare Meldungen der Hülle.
function notesRegion(): HTMLElement {
  const visible = within(notesLandmark())
    .getAllByRole('status')
    .find((el) => !el.classList.contains('visually-hidden'));
  if (visible === undefined) throw new Error('keine sichtbare Meldungsregion');
  return visible;
}

function openButton(name: RegExp): HTMLElement {
  return within(notesLandmark()).getByRole('button', { name });
}

// Von der Übersicht über den Kopfknopf eine Abholung beginnen: Artikel 23 und Rufnummer.
async function startPickupFromOverview(phone: string = PHONE_A): Promise<void> {
  await overviewReady();
  fireEvent.click(headButton('Abholung'));
  await addFunghi();
  fireEvent.change(phoneBox(), { target: { value: phone } });
}

// Die angezeigte Eingabe als Abholung mit Artikel 23, Rufnummer und Namen anlegen.
async function createShownPickup(phone: string, name: string): Promise<void> {
  if (pressedType() !== 'Abholung') chooseType('Abholung');
  if (positionTexts().length === 0) await addFunghi();
  fireEvent.change(phoneBox(), { target: { value: phone } });
  fireEvent.change(nameBox(), { target: { value: name } });
  await sumShown();
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
}

// Die angezeigte Eingabe als Mitnehmen mit Artikel 23 und Namen anlegen.
async function createShownTakeaway(name: string): Promise<void> {
  if (pressedType() !== 'Mitnehmen') chooseType('Mitnehmen');
  if (positionTexts().length === 0) await addFunghi();
  fireEvent.change(nameBox(), { target: { value: name } });
  await sumShown();
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
}

// Abholung A von der Übersicht aus abschicken; der Ausgang kommt aus `create`.
async function submitPickupA(): Promise<void> {
  await overviewReady();
  fireEvent.click(headButton('Abholung'));
  await addFunghi();
  await createShownPickup(PHONE_A, NAME_A);
}

// --- Kopfleiste ------------------------------------------------------------------------------------

describe('Shell: Kopfleiste auf „Neue Bestellung“', () => {
  it('zeigt „Übersicht“, Marke, die offenen Eingaben als Umschalter und „Neue Bestellung“', async () => {
    window.history.replaceState(null, '', '/neu');
    renderShell();
    await screen.findByRole('group', { name: 'Kategorie' });

    expect(screen.getAllByRole('banner')).toHaveLength(1);
    const banner = screen.getByRole('banner');
    expect(backButton()).toBeDefined();
    expect(banner.textContent ?? '').toContain('flovu');
    expect(draftLabels()).toEqual(['Lieferung · leer']);
    expect(pressedDraft()).toBe('Lieferung · leer');
    expect(newDraftButton().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('ersetzt dort den Kopf der Hülle: keine Kopfknöpfe Lieferung/Abholung/Mitnehmen', async () => {
    window.history.replaceState(null, '', '/neu');
    renderShell();
    await screen.findByRole('group', { name: 'Kategorie' });

    const banner = screen.getByRole('banner');
    expect(within(banner).queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
  });

  it('führt über „Übersicht“ nach /; die offenen Eingaben bleiben erhalten', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());

    fireEvent.click(backButton());
    await overviewReady();
    expect(window.location.pathname).toBe('/');

    // Die aktive Eingabe ist die neue Lieferung; derselbe Kopfknopf ändert an ihr nichts.
    fireEvent.click(headButton('Lieferung'));
    await screen.findByRole('group', { name: 'Kategorie' });
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501', 'Lieferung · leer']);
    expect(pressedDraft()).toBe('Lieferung · leer');
  });
});

describe('Shell: Beschriftung der offenen Eingaben', () => {
  it('nennt Bestellart und Stand und folgt dem Zettel', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('group', { name: 'Kategorie' });
    expect(draftLabels()).toEqual(['Abholung · leer']);

    await addFunghi();
    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 1 Artikel']));
    fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }));
    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 2 Artikel']));
  });

  it('zeigt von der Rufnummer nur die letzten drei Ziffern, nie Namen oder volle Rufnummer', async () => {
    renderShell();
    await startPickupFromOverview(PHONE_A);
    fireEvent.change(nameBox(), { target: { value: NAME_A } });

    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']));
    const names = draftButtons().map((button) => button.textContent ?? '');
    for (const name of names) {
      expect(name).not.toContain('23125');
      expect(name).not.toContain('+49');
      expect(name).not.toContain('Anruferin');
      expect(name).not.toContain('erfunden');
    }
  });

  it('nennt eine Eingabe im Senden „wird angelegt“ und nach unklarem Ausgang „ungeklärt“', async () => {
    const pending = deferred();
    renderShell(pending.answer);
    await submitPickupA();
    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · wird angelegt · …501']));

    await act(async () => {
      pending.finish({ status: 'unclear' });
    });

    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · ungeklärt · …501']));
  });
});

// --- Neue Eingabe, Grenze, Umschalten ---------------------------------------------------------------

describe('Shell: „+ Neue Bestellung“', () => {
  it('öffnet eine weitere Eingabe als Lieferung, ohne die erste zu verlieren', async () => {
    renderShell();
    await startPickupFromOverview();

    fireEvent.click(newDraftButton());

    await waitFor(() =>
      expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501', 'Lieferung · leer']),
    );
    expect(pressedDraft()).toBe('Lieferung · leer');
    expect(pressedType()).toBe('Lieferung');
    expect(positionTexts()).toEqual([]);
    expect(valueOf(phoneBox())).toBe('');
  });

  it('setzt den Fokus ins Suchfeld der neuen Eingabe und sagt sie nur für Vorleser an', async () => {
    renderShell();
    await startPickupFromOverview();

    fireEvent.click(newDraftButton());

    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ }),
      ),
    );
    await waitFor(() => expect(srSaid()).toContain('Neue Bestellung, Lieferung'));
    expect(notesRegion().textContent ?? '').not.toContain('Neue Bestellung, Lieferung');
  });

  it('sperrt „Neue Bestellung“ bei drei offenen Eingaben mit sichtbarem Grund', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    await waitFor(() => expect(draftButtons()).toHaveLength(3));

    const button = newDraftButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    const why = document.getElementById(describedBy ?? '');
    expect(why?.textContent ?? '').toBe(LIMIT_TEXT);
    // Sichtbar, nicht nur für Vorleser.
    expect(why?.closest('.visually-hidden')).toBeNull();
  });

  it('öffnet bei drei offenen Eingaben keine vierte und sagt den Grund an', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    await waitFor(() => expect(draftButtons()).toHaveLength(3));

    fireEvent.click(newDraftButton());

    expect(draftButtons()).toHaveLength(3);
    await waitFor(() => expect(srSaid()).toContain(LIMIT_TEXT));
    // Sichtbar steht der Grund schon am Knopf; nicht noch einmal in den Meldungen.
    expect(notesRegion().textContent ?? '').not.toContain(LIMIT_TEXT);
  });

  it('gibt „Neue Bestellung“ wieder frei, sobald eine Eingabe geschlossen ist', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    await waitFor(() => expect(draftButtons()).toHaveLength(3));

    fireEvent.click(draftButton(/^Abholung · ungeklärt/));
    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );

    await waitFor(() => expect(draftButtons()).toHaveLength(2));
    // Die verworfene Seite geht beim Aushängen einen Schritt im Verlauf zurück; der kommt noch in diesem
    // Test an.
    await historySettled();
    expect(newDraftButton().getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe('Shell: zwischen Eingaben umschalten', () => {
  it('behält Zettel, Schritt und Kundenangaben jeder Eingabe', async () => {
    renderShell();
    await startPickupFromOverview(PHONE_A);
    fireEvent.change(nameBox(), { target: { value: NAME_A } });
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    fireEvent.change(phoneBox(), { target: { value: PHONE_B } });

    fireEvent.click(draftButton(/^Abholung/));

    await waitFor(() => expect(pressedType()).toBe('Abholung'));
    expect(positionTexts()).toHaveLength(1);
    expect(valueOf(phoneBox())).toBe(PHONE_A);
    // Schritt „Kunde“ ist geblieben: der Name steht da, ohne „Weiter: Kunde“.
    expect(screen.queryByRole('button', { name: /^Weiter: Kunde$/ })).toBeNull();
    expect(valueOf(screen.getByRole('textbox', { name: /^Name/ }))).toBe(NAME_A);

    fireEvent.click(draftButton(/^Lieferung/));
    await waitFor(() => expect(pressedType()).toBe('Lieferung'));
    expect(positionTexts()).toEqual([]);
    expect(valueOf(phoneBox())).toBe(PHONE_B);
  });

  it('zeigt je Eingabe ihre eigene Summe; eine leere Eingabe zeigt keinen Betrag', async () => {
    renderShell();
    await startPickupFromOverview();
    await sumShown();

    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    expect(ticket().textContent ?? '').not.toMatch(/\d+,\d{2}\s*€/);

    fireEvent.click(draftButton(/^Abholung/));
    await sumShown();
  });

  it('lässt den Fokus auf dem gewählten Umschalter, ohne zusätzliche Ansage', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));

    fireEvent.click(draftButton(/^Abholung/));

    await waitFor(() => expect(document.activeElement).toBe(draftButton(/^Abholung/)));
    expect(draftButton(/^Abholung/).getAttribute('aria-pressed')).toBe('true');
    expect(said()).not.toContain('Abholung · 1 Artikel · …501');
  });
});

// --- Gesperrt, Ergebnisse im Hintergrund ---------------------------------------------------------------

describe('Shell: eine gesperrte Eingabe blockiert die anderen nicht', () => {
  it('legt während einer ungeklärten Eingabe eine zweite an, mit eigenem Schlüssel', async () => {
    const apis = renderShell((call) => (call === 1 ? { status: 'unclear' } : CREATED));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);

    expect(await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeDefined();
    expect(apis.createCalls).toHaveLength(2);
    expect(apis.createCalls[1]?.idempotency_key).not.toBe(apis.createCalls[0]?.idempotency_key);
    expect(apis.createCalls[1]?.order_type).toBe('takeaway');
    expect(draftLabels()[0]).toBe('Abholung · ungeklärt · …501');
  });

  it('legt eine zweite an, während die erste noch gesendet wird', async () => {
    const pending = deferred();
    const apis = renderShell((call) => (call === 1 ? pending.answer(call) : CREATED));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);

    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);

    expect(await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeDefined();
    expect(apis.createCalls).toHaveLength(2);
    expect(draftLabels()[0]).toBe('Abholung · wird angelegt · …501');
  });
});

describe('Shell: Ergebnis landet in seiner Eingabe', () => {
  it('sperrt bei unklarem Ausgang nur die abgeschickte Eingabe; die angezeigte bleibt und wird nicht gestört', async () => {
    const pending = deferred();
    renderShell(pending.answer);
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    const phone = phoneBox();
    phone.focus();

    await act(async () => {
      pending.finish({ status: 'unclear' });
    });

    await waitFor(() => expect(draftLabels()[0]).toBe('Abholung · ungeklärt · …501'));
    expect(pressedDraft()).toBe('Lieferung · leer');
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(document.activeElement).toBe(phone);
    await waitFor(() => expect(said()).toMatch(/ungeklärt/));
  });

  it('zeigt ein „angelegt“ im Hintergrund nicht in der angezeigten Eingabe, sagt es aber an', async () => {
    const pending = deferred();
    renderShell(pending.answer);
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));

    await act(async () => {
      pending.finish(CREATED);
    });

    await waitFor(() => expect(draftLabels()[0]).toMatch(/0077.*angelegt/));
    expect(pressedDraft()).toBe('Lieferung · leer');
    expect(screen.queryByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeNull();
    await waitFor(() => expect(said()).toMatch(/Bestellung 0077 angelegt/));

    // Die Bestätigung steht in ihrer Eingabe.
    fireEvent.click(draftButton(/0077/));
    expect(await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeDefined();
  });

  it('nimmt der angezeigten Eingabe den Fokus nicht, wenn eine andere abgelehnt wird', async () => {
    const pending = deferred();
    renderShell(pending.answer);
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    const phone = phoneBox();
    phone.focus();

    await act(async () => {
      pending.finish({ status: 'rejected', error: 'invalid_input', paths: ['items.0.quantity'] });
    });

    await waitFor(() => expect(draftLabels()[0]).toBe('Abholung · 1 Artikel · …501'));
    expect(pressedDraft()).toBe('Lieferung · leer');
    expect(document.activeElement).toBe(phone);
  });
});

// --- Kopfknöpfe der Übersicht -------------------------------------------------------------------------

describe('Shell: Kopfknöpfe bei gesperrter aktiver Eingabe', () => {
  it('öffnen eine neue Eingabe mit der gewählten Bestellart; die gesperrte bleibt', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(window.location.pathname).toBe('/neu');
    expect(pressedType()).toBe('Mitnehmen');
    expect(positionTexts()).toEqual([]);
    expect(draftLabels()).toEqual(['Abholung · ungeklärt · …501', 'Mitnehmen · leer']);
    expect(notesRegion().textContent ?? '').not.toMatch(/erst klären/);
  });

  it('öffnen nichts Neues, wenn schon drei Eingaben mit Inhalt offen sind, und nennen den Grund', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    // Leere Eingaben würde ein Kopfknopf weiterverwenden; darum haben alle drei Inhalt.
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(draftButton(/^Abholung · ungeklärt/));
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(FULL_TEXT));
    expect(window.location.pathname).toBe('/');
  });
});

// --- Hinweis-Region der Hülle -------------------------------------------------------------------------

describe('Shell: Hinweis-Region führt zur betroffenen Eingabe', () => {
  it('führt „1 Bestellung ungeklärt — öffnen“ zur ungeklärten Eingabe, auch wenn eine andere aktiv war', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(newDraftButton());
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(openButton(/^1 Bestellung ungeklärt — öffnen$/));

    await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(pressedDraft()).toBe('Abholung · ungeklärt · …501');
    const title = screen.getByText('Unklar, ob die Bestellung angelegt ist');
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('zählt mehrere ungeklärte Eingaben und führt zur ersten', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(newDraftButton());
    await createShownPickup(PHONE_B, NAME_B);
    await waitFor(() => expect(draftLabels()[1]).toBe('Abholung · ungeklärt · …502'));
    fireEvent.click(newDraftButton());
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(openButton(/^2 Bestellungen ungeklärt — öffnen$/));

    await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(pressedDraft()).toBe('Abholung · ungeklärt · …501');
  });
});

// --- Schließen und nachrücken -------------------------------------------------------------------------

describe('Shell: Eingaben schließen', () => {
  it('macht nach „Eingabe verwerfen“ eine andere offene Eingabe aktiv, statt eine frische anzulegen', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(draftButton(/^Abholung · ungeklärt/));

    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );

    await waitFor(() => expect(draftLabels()).toEqual(['Lieferung · 1 Artikel']));
    expect(pressedDraft()).toBe('Lieferung · 1 Artikel');
    expect(positionTexts()).toHaveLength(1);
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('Eingabe verworfen.'));
    // Die verworfene Seite geht beim Aushängen einen Schritt im Verlauf zurück; der kommt noch in diesem
    // Test an.
    await historySettled();
  });

  it('schließt nach „Zur Übersicht“ die angelegte Eingabe; die andere offene bleibt und ist aktiv', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);
    const done = await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });

    fireEvent.click(within(done).getByRole('button', { name: 'Zur Übersicht' }));
    await overviewReady();
    // Die aktive Eingabe ist jetzt die Abholung; „Offene Eingabe“ führt ohne neue Eingabe zu ihr.
    fireEvent.click(resumeButton('Offene Eingabe'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']);
    expect(positionTexts()).toHaveLength(1);
    expect(valueOf(phoneBox())).toBe(PHONE_A);
  });

  it('ersetzt nach „Nächste Bestellung“ die angelegte Eingabe durch eine frische; die andere bleibt', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);
    const done = await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });

    fireEvent.click(within(done).getByRole('button', { name: /Nächste Bestellung/ }));

    await waitFor(() =>
      expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501', 'Mitnehmen · leer']),
    );
    expect(pressedDraft()).toBe('Mitnehmen · leer');
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
  });
});
// --- Entscheidungen zu Kopfknöpfen, „Offene Eingabe“, Verwerfen und angelegten Eingaben -----------------

describe('Shell: Kopfknöpfe der Übersicht öffnen immer eine neue Eingabe', () => {
  it('öffnet eine neue Eingabe, wenn die aktive schon Inhalt hat; die alte bleibt', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501', 'Mitnehmen · leer']);
    expect(pressedDraft()).toBe('Mitnehmen · leer');
    expect(positionTexts()).toEqual([]);
  });

  it('nutzt eine leere aktive Eingabe mit der gewählten Bestellart, statt eine weitere zu öffnen', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('group', { name: 'Kategorie' });
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(draftLabels()).toEqual(['Mitnehmen · leer']);
  });

  it('öffnet bei drei offenen Eingaben mit Inhalt nichts Neues und nennt den Grund', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Abholung'));

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(FULL_TEXT));
    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { level: 2, name: /^Alles im Fluss/ })).toBeDefined();
  });
});

describe('Shell: „Offene Eingabe“ im Kopf der Übersicht', () => {
  it('fehlt, solange keine Eingabe Inhalt hat, und erscheint mit der ersten Position', async () => {
    renderShell();
    await overviewReady();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: /offene Eingabe/i }),
    ).toBeNull();

    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('group', { name: 'Kategorie' });
    fireEvent.click(backButton());
    await overviewReady();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: /offene Eingabe/i }),
    ).toBeNull();

    fireEvent.click(headButton('Abholung'));
    await addFunghi();
    fireEvent.click(backButton());
    await overviewReady();
    expect(resumeButton('Offene Eingabe')).toBeDefined();
  });

  it('nennt die Zahl der Eingaben mit Inhalt und führt ohne neue Eingabe zurück nach /neu', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(resumeButton('2 offene Eingaben'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(window.location.pathname).toBe('/neu');
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501', 'Lieferung · 1 Artikel']);
    expect(pressedDraft()).toBe('Lieferung · 1 Artikel');
  });
});

describe('Shell: jede offene Eingabe lässt sich verwerfen', () => {
  it('fragt bei einer änderbaren Eingabe mit Inhalt nach und verwirft sie dann; eine andere rückt nach', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('heading').textContent ?? '').toBe(
      'Lieferung · 1 Artikel verwerfen?',
    );
    expect(sheet.textContent ?? '').toContain(
      '1 Artikel auf dem Zettel geht verloren. Es wird nichts angelegt und nichts gedruckt.',
    );
    expect(sheet.textContent ?? '').not.toContain('Übersicht');
    // Wie im Prototyp: weiter aufnehmen ist die große Haupthandlung, verwerfen die kleine.
    expect(within(sheet).getByRole('button', { name: 'Weiter aufnehmen' }).className).toContain(
      'btn--primary',
    );
    expect(within(sheet).getByRole('button', { name: 'Verwerfen' }).className).not.toContain(
      'btn--primary',
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']));
    expect(positionTexts()).toHaveLength(1);
    await waitFor(() =>
      expect(notesRegion().textContent ?? '').toContain(
        'Eingabe verworfen. Jetzt: Abholung · 1 Artikel · …501.',
      ),
    );
    await waitFor(() => expect(document.activeElement).toBe(draftButton(/^Abholung · 1 Artikel/)));
    // Die verworfene Seite geht beim Aushängen einen Schritt im Verlauf zurück; der kommt noch in diesem
    // Test an.
    await historySettled();
  });

  it('lässt die Eingabe stehen, wenn „Weiter aufnehmen“ gewählt wird', async () => {
    renderShell();
    await startPickupFromOverview();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Weiter aufnehmen',
      }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Das Blatt geht beim Schließen einen Schritt im Verlauf zurück; der kommt noch in diesem Test an.
    await historySettled();
    expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']);
    expect(positionTexts()).toHaveLength(1);
  });

  it('verwirft eine leere Eingabe ohne Rückfrage', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(draftButtons()).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']));
  });

  it('steht im Schritt „Kunde“ hinter dem Anlegen-Knopf, wie „Abbrechen“ im Prototyp', async () => {
    renderShell();
    await startPickupFromOverview();
    nameBox();

    const create = screen.getByRole('button', { name: 'Bestellung anlegen' });
    const discard = screen.getByRole('button', { name: 'Eingabe verwerfen' });
    expect(create.compareDocumentPosition(discard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gibt es während des Sendens nicht', async () => {
    renderShell(deferred().answer);
    await startPickupFromOverview();
    expect(screen.getByRole('button', { name: 'Eingabe verwerfen' })).toBeDefined();
    await createShownPickup(PHONE_A, NAME_A);
    await screen.findByText(/Wird angelegt/);

    expect(screen.queryByRole('button', { name: 'Eingabe verwerfen' })).toBeNull();
  });
});

describe('Shell: eine gesehene angelegte Eingabe ist mit dem Wegschalten erledigt', () => {
  it('schließt die Bestätigung, wenn man zu einer anderen Eingabe schaltet', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);
    await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });
    expect(draftLabels()[1]).toBe('Mitnehmen · 0077 angelegt');

    fireEvent.click(draftButton(/^Abholung/));

    await waitFor(() => expect(draftLabels()).toEqual(['Abholung · 1 Artikel · …501']));
    expect(pressedType()).toBe('Abholung');
    expect(screen.queryByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeNull();
  });
});
// --- Bestätigung je Eingabe, Fokus beim Umschalten ------------------------------------------------------

const ORDER_ID_B = '0b8b0b8b-0b8b-4b8b-8b8b-0000000000bb';

describe('Shell: jede Eingabe hat ihre eigene Bestätigung', () => {
  it('zeigt beim Umschalten zu einer im Hintergrund angelegten Eingabe nie die Summe der anderen', async () => {
    const pendingA = deferred();
    const apis = makeApis((call) =>
      call === 1
        ? pendingA.answer(call)
        : { status: 'created', orderId: ORDER_ID_B, orderNumber: '0078' },
    );
    // B liest sofort 9,90 €, A bleibt beim Lesen hängen.
    const newOrderApi: NewOrderApi = {
      ...apis.newOrderApi,
      async getOrderDetail(id): Promise<GetOrderDetailResult> {
        if (id === ORDER_ID_B) {
          return {
            status: 'ok',
            order: {
              ...DETAIL,
              id: ORDER_ID_B,
              order_number: '0078',
              total_cents: 990,
            },
          };
        }
        return new Promise<GetOrderDetailResult>(() => undefined);
      },
    };
    render(
      <ShellWithDrafts
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={newOrderApi}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => undefined}
      />,
    );
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await createShownTakeaway(NAME_B);
    const doneB = await screen.findByRole('region', {
      name: 'Bestellung 0078 angelegt',
    });
    await waitFor(() => expect(doneB.textContent ?? '').toMatch(/9,90\s*€/));
    await act(async () => {
      pendingA.finish(CREATED);
    });
    await waitFor(() => expect(draftLabels()[0]).toMatch(/0077 angelegt/));

    fireEvent.click(draftButton(/0077 angelegt/));

    const doneA = await screen.findByRole('region', {
      name: 'Bestellung 0077 angelegt',
    });
    expect(doneA.textContent ?? '').not.toMatch(/9,90/);
    expect(doneA.textContent ?? '').toContain('Summe wird geladen');
  });

  it('lässt den Fokus beim Umschalten auf dem Umschalter, ohne kurz über eine Überschrift zu springen', async () => {
    const pendingA = deferred();
    renderShell((call) => (call === 1 ? pendingA.answer(call) : CREATED));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await addFunghi();
    await act(async () => {
      pendingA.finish({ status: 'unclear' });
    });
    await waitFor(() => expect(draftLabels()[0]).toMatch(/ungeklärt/));
    const focused: Element[] = [];
    const record = (event: FocusEvent) => {
      if (event.target instanceof Element) focused.push(event.target);
    };
    document.addEventListener('focusin', record);

    try {
      const target = draftButton(/^Abholung · ungeklärt/);
      target.focus();
      fireEvent.click(target);
      await screen.findByRole('button', { name: 'Erneut versuchen' });
      fireEvent.click(draftButton(/^Lieferung/));
      await waitFor(() => expect(pressedDraft()).toBe('Lieferung · 1 Artikel'));

      expect(document.activeElement).toBe(draftButton(/^Lieferung/));
      expect(focused.filter((el) => /^H[1-6]$/.test(el.tagName))).toEqual([]);
    } finally {
      document.removeEventListener('focusin', record);
    }
  });
});

describe('Shell: Vorschau je Eingabe gemerkt', () => {
  it('fragt beim Zurückschalten nicht neu und zeigt die Summe sofort', async () => {
    const apis = renderShell();
    await startPickupFromOverview();
    await sumShown();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    const calls = apis.previewCalls();

    fireEvent.click(draftButton(/^Abholung/));

    expect(ticket().textContent ?? '').toMatch(/\d+,\d{2}\s*€/);
    await act(async () => {
      await Promise.resolve();
    });
    expect(apis.previewCalls()).toBe(calls);
  });
});

// --- Volles Tablet -------------------------------------------------------------------------------------

describe('Shell: volles Tablet', () => {
  it('schließt eine im Hintergrund angelegte, ungesehene Eingabe, statt „voll“ zu melden, und sagt es kurz', async () => {
    const pendingA = deferred();
    renderShell((call) => (call === 1 ? pendingA.answer(call) : CREATED));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    await act(async () => {
      pendingA.finish(CREATED);
    });
    await waitFor(() => expect(draftLabels()[0]).toMatch(/0077 angelegt/));
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await screen.findByRole('group', { name: 'Kategorie' });
    expect(window.location.pathname).toBe('/neu');
    expect(draftLabels()).toEqual([
      'Lieferung · 1 Artikel',
      'Lieferung · 1 Artikel',
      'Mitnehmen · leer',
    ]);
    await waitFor(() =>
      expect(notesRegion().textContent ?? '').toMatch(
        /Bestellung 0077 angelegt — Bestätigung geschlossen/,
      ),
    );
  });
});

// --- Ungeklärte Eingaben auffällig ---------------------------------------------------------------------

const UNCLEAR_NOTE =
  'Bestellung Abholung · …501 ungeklärt — erst in der Übersicht prüfen, ob sie schon da ist.';

describe('Shell: ungeklärte Eingaben fallen auf', () => {
  it('hebt den Umschalter einer ungeklärten Eingabe in Signalfarbe hervor, mit Symbol', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(newDraftButton());

    const unclear = draftButton(/^Abholung · ungeklärt/);
    expect(unclear.className).toContain('btn--attention');
    expect(unclear.querySelector('svg')).not.toBeNull();
    expect(draftButton(/^Lieferung/).className).not.toContain('btn--attention');
  });

  it('sagt bei „+ Neue Bestellung“ neben einer ungeklärten Eingabe sichtbar, was zu tun ist', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    fireEvent.click(newDraftButton());

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(UNCLEAR_NOTE));
  });

  it('sagt es auch bei einem Kopfknopf der Übersicht und nimmt es weg, sobald nichts mehr ungeklärt ist', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(UNCLEAR_NOTE));

    fireEvent.click(draftButton(/^Abholung · ungeklärt/));
    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Eingabe verwerfen',
      }),
    );
    await waitFor(() => expect(notesRegion().textContent ?? '').not.toContain(UNCLEAR_NOTE));
    // Die verworfene Seite geht beim Aushängen einen Schritt im Verlauf zurück; der kommt noch in diesem
    // Test an.
    await historySettled();
  });
});

// --- Ansagen ---------------------------------------------------------------------------------------------

function ShellWithStore(
  props: Omit<ShellProps, 'drafts'> & {
    readonly onStore: (store: DraftsStore) => void;
  },
) {
  const { onStore, ...rest } = props;
  const drafts = useDraftsStore(newDraftId);
  useEffect(() => onStore(drafts));
  return <Shell {...rest} drafts={drafts} />;
}

describe('Shell: Ansagen gebündelt und knapp', () => {
  it('fasst zwei Ausgänge im Hintergrund zu einer Meldung zusammen', async () => {
    const first = deferred();
    const second = deferred();
    renderShell((call) => (call === 1 ? first.answer(call) : second.answer(call)));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await createShownPickup(PHONE_B, NAME_B);
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(draftButtons()).toHaveLength(3));

    await act(async () => {
      first.finish({ status: 'unclear' });
      second.finish({ status: 'unclear' });
    });

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('…501'));
    const notes = within(notesRegion()).getAllByText(/./);
    expect(notes).toHaveLength(1);
    expect(notesRegion().textContent ?? '').toContain('…502');
  });

  it('nennt beim Tageswechsel die Zahl der verworfenen Eingaben', async () => {
    const apis = makeApis(() => CREATED);
    const holder: { current: DraftsStore | null } = { current: null };
    render(
      <ShellWithStore
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={apis.newOrderApi}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => undefined}
        onStore={(store) => {
          holder.current = store;
        }}
      />,
    );
    act(() => holder.current?.observeBusinessDay('2026-10-06'));
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();

    act(() => holder.current?.observeBusinessDay('2026-10-07'));

    await waitFor(() =>
      expect(notesRegion().textContent ?? '').toContain('2 Eingaben vom Vortag verworfen.'),
    );
  });

  it('nennt in den Meldungen der Hülle nie Namen oder volle Rufnummer, auch nach Ausgängen im Hintergrund', async () => {
    const first = deferred();
    renderShell((call) => (call === 1 ? first.answer(call) : CREATED));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await act(async () => {
      first.finish({ status: 'unclear' });
    });
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('…501'));
    await createShownPickup(PHONE_B, NAME_B);
    await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });

    const all = within(notesLandmark())
      .getAllByRole('status')
      .map((el) => el.textContent ?? '')
      .join(' ');
    expect(all).not.toContain('23125');
    expect(all).not.toContain('+49');
    expect(all).not.toContain('erfunden');
  });

  it('nimmt eine Meldung zu einer Eingabe im Hintergrund weg, sobald sie nicht mehr stimmt', async () => {
    const first = deferred();
    renderShell((call) => (call === 1 ? first.answer(call) : CREATED));
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await act(async () => {
      first.finish({ status: 'unclear' });
    });
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('…501'));

    // Die Eingabe ist inzwischen angelegt: „ungeklärt“ stimmt nicht mehr.
    fireEvent.click(draftButton(/^Abholung · ungeklärt/));
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });

    await waitFor(() => expect(notesRegion().textContent ?? '').not.toContain('ungeklärt'));
  });
});

// --- Verwerfen, Kopfleiste ---------------------------------------------------------------------------------

describe('Shell: Verwerfen der letzten Eingabe', () => {
  it('führt nach dem Verwerfen der letzten Eingabe zur Übersicht, wie im Prototyp', async () => {
    renderShell();
    await startPickupFromOverview();

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Verwerfen',
      }),
    );

    await overviewReady();
    expect(window.location.pathname).toBe('/');
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('Eingabe verworfen.'));
  });
});

describe('Shell: Kopfleiste zeigt, wie viele Eingaben offen sind', () => {
  it('nennt „2/3“ bei zwei offenen Eingaben', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());

    await waitFor(() => expect(within(screen.getByRole('banner')).getByText('2/3')).toBeDefined());
  });

  it('trägt an jedem Umschalter das Symbol der Bestellart, am gedrückten zusätzlich ein Häkchen', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(draftButtons()).toHaveLength(2));

    const pressed = draftButton(/^Lieferung · leer/);
    const other = draftButton(/^Abholung/);
    expect(other.querySelectorAll('svg')).toHaveLength(1);
    expect(pressed.querySelectorAll('svg')).toHaveLength(2);
  });
});

describe('Shell: „Offene Eingabe“ zählt nur änderbare Eingaben', () => {
  it('zeigt bei einer gesperrten Eingabe nur den Hinweis „… öffnen“, keinen zweiten Knopf', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitPickupA();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(backButton());
    await overviewReady();

    expect(openButton(/^1 Bestellung ungeklärt — öffnen$/)).toBeDefined();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', {
        name: /offene Eingabe/i,
      }),
    ).toBeNull();
  });
});
// --- Bremse fürs Gerät, abgelaufene Sitzung im Hintergrund, leere Eingabe für „+ Neue Bestellung“ ---------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('Shell: die Bremse des Servers gilt fürs Gerät', () => {
  it('schickt nach einer 429 auch nach dem Umschalten keine Vorschau vor Ablauf von Retry-After', async () => {
    let previewFetches = 0;
    const fetchStub: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/menu')) return json(MENU);
      if (url.endsWith('/api/orders/preview')) {
        previewFetches += 1;
        return previewFetches === 1
          ? json({ error: 'rate_limited' }, 429, { 'retry-after': '30' })
          : json(PREVIEW);
      }
      return json({ error: 'not_found' }, 404);
    };
    const clock = 1_000_000;
    const apis = makeApis(() => CREATED);
    render(
      <ShellWithDrafts
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={createNewOrderApi(fetchStub, 5_000, () => clock)}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => undefined}
      />,
    );
    await startPickupFromOverview();
    await waitFor(() => expect(ticket().textContent ?? '').toMatch(/gebremst/));
    expect(previewFetches).toBe(1);

    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    chooseType('Abholung');
    await addFunghi();

    await waitFor(() => expect(ticket().textContent ?? '').toMatch(/gebremst/));
    expect(previewFetches).toBe(1);
  });
});

describe('Shell: abgelaufene Sitzung bei einer Anlage im Hintergrund', () => {
  it('meldet eine 401 aus einer nicht angezeigten Eingabe an die Hülle', async () => {
    const pendingA = deferred();
    const apis = makeApis(pendingA.answer);
    let expired = 0;
    render(
      <ShellWithDrafts
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={apis.newOrderApi}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => {
          expired += 1;
        }}
      />,
    );
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    const phone = phoneBox();
    phone.focus();

    await act(async () => {
      pendingA.finish({ status: 'session_expired' });
    });

    await waitFor(() => expect(expired).toBe(1));
    // Der Fokus bleibt bei der angezeigten Eingabe.
    expect(document.activeElement).toBe(phone);
  });

  it('meldet eine späte 401 nicht mehr, wenn die Hülle schon ausgehängt ist', async () => {
    const pendingA = deferred();
    const apis = makeApis(pendingA.answer);
    let expired = 0;
    const view = render(
      <ShellWithDrafts
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={apis.newOrderApi}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => {
          expired += 1;
        }}
      />,
    );
    await submitPickupA();
    await screen.findByText(/Wird angelegt/);
    view.unmount();

    await act(async () => {
      pendingA.finish({ status: 'session_expired' });
    });

    expect(expired).toBe(0);
  });
});

describe('Shell: „+ Neue Bestellung“ nutzt eine leere Eingabe', () => {
  it('schaltet auf eine leere offene Eingabe, statt eine weitere zu öffnen', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(draftButtons()).toHaveLength(2));
    fireEvent.click(draftButton(/^Abholung/));
    await waitFor(() => expect(pressedType()).toBe('Abholung'));

    fireEvent.click(newDraftButton());

    await waitFor(() => expect(pressedDraft()).toBe('Lieferung · leer'));
    expect(draftButtons()).toHaveLength(2);
  });

  it('ist bei drei Eingaben nicht gesperrt, solange eine davon leer ist', async () => {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await waitFor(() => expect(draftButtons()).toHaveLength(3));

    expect(newDraftButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.queryByText(LIMIT_TEXT)).toBeNull();
  });
});

// --- Positionsblatt und Verlauf ---------------------------------------------------------------------

describe('Shell: Positionsblatt und Meldungen der Hülle', () => {
  const DISCARDED = 'Eingabe verworfen. Jetzt: Abholung · 1 Artikel · …501.';

  // Zwei Eingaben, die zweite verworfen: die Hülle meldet es sichtbar.
  async function withShellNote(): Promise<void> {
    renderShell();
    await startPickupFromOverview();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verwerfen' }),
    );
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(DISCARDED));
    // Die verworfene Seite geht beim Aushängen einen Schritt im Verlauf zurück; der kommt noch in diesem
    // Test an.
    await historySettled();
  }

  async function openPositionSheet(): Promise<HTMLElement> {
    fireEvent.click(within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }));
    return screen.findByRole('dialog');
  }

  // Ein asynchroner Rücksprung im Verlauf (popstate) hätte jetzt Zeit gehabt.
  async function settle(): Promise<void> {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  it('lässt die Meldung stehen, wenn das Blatt mit „Fertig“ schließt', async () => {
    await withShellNote();
    const sheet = await openPositionSheet();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
    await settle();
    // Das Schließen geht einen Schritt im Verlauf zurück; der kommt noch in diesem Test an.
    await historySettled();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(notesRegion().textContent ?? '').toContain(DISCARDED);
  });

  it('lässt die Meldung stehen, wenn die Zurück-Geste das Blatt schließt', async () => {
    await withShellNote();
    await openPositionSheet();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname).toBe('/neu');
    expect(notesRegion().textContent ?? '').toContain(DISCARDED);
  });
});
