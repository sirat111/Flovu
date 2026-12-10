import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type SessionInfo,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { historySettled } from '../test/history-settle';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';
import { expandExtras } from './new-order/extras-list.test-support';

// Zurück-Taste und Zurück-Geste des Tablets (`popstate`) auf „Neue Bestellung“, mit dem echten Verlauf
// von jsdom (`history.back()`): Jedes offene Blatt — Positionsblatt, Rückfrage „Trotzdem anlegen“,
// Rückfrage vor dem Verwerfen — hat einen eigenen Eintrag im Verlauf ohne neue Adresse. Das erste
// Zurück schließt das Blatt ohne Wirkung (nichts angelegt, nichts verworfen, Zettel unverändert), die
// Seite bleibt `/neu`. Das nächste Zurück führt ohne Rückfrage in die Übersicht; die Eingabe bleibt dort
// als „Offene Eingabe“ (ADR 0042). Schließt ein Blatt per Knopf, kostet das danach keinen zusätzlichen
// Zurück-Schritt. Der Zustand im Verlauf trägt nur eine Kennung, nie Kundenangaben oder Zettelinhalt
// (Regel 8). Kein Router (ADR 0034). Erfundene Testdaten.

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

const ORDER_ID = '0c9c0c9c-0c9c-4c9c-8c9c-0000000000aa';
const ITEM_ID = '0c9c0c9c-0c9c-4c9c-8c9c-000000000023';
const VARIANT_ID = '0c9c0c9c-0c9c-4c9c-8c9c-000000002302';
const CHEESE_ID = '0c9c0c9c-0c9c-4c9c-8c9c-0000000000c1';
const CHEESE_NAME = 'Extra Käse (erfunden)';
// Das Kästchen des Extras im Positionsblatt: Name, danach der Aufpreis.
const CHEESE_BOX = /^Extra Käse \(erfunden\)/;

const PHONE = '+49 30 23125 851';
const NOTE = 'gut durchgebacken (erfunden)';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0c9c0c9c-0c9c-4c9c-8c9c-000000000001',
      name: 'Pizza',
      items: [
        {
          id: ITEM_ID,
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [{ id: VARIANT_ID, name: 'groß', price_cents: 1150 }],
          options: [
            {
              id: CHEESE_ID,
              name: CHEESE_NAME,
              surcharges: [{ variant_id: VARIANT_ID, surcharge_cents: 150 }],
            },
          ],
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
      item_totals: [{ item_id: ITEM_ID, total_cents: 1150 }],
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
  order_number: '0078',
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

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0078' };

function renderShell(): { readonly createCalls: CreateOrderBody[] } {
  const createCalls: CreateOrderBody[] = [];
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
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder(body): Promise<CreateOrderOutcome> {
      createCalls.push(body);
      return CREATED;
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
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  return { createCalls };
}

// Vorlauf im Verlauf: ein Zurück über den Anfang des Tests hinaus landet auf einem Eintrag der
// Übersicht, statt ins Leere zu gehen (dann käme nie ein `popstate`).
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  for (let entry = 0; entry < 3; entry += 1) window.history.pushState(null, '', '/');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

// --- Helfer ----------------------------------------------------------------------------------------

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function draftLabels(): string[] {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Offene Eingaben' });
  return within(group)
    .getAllByRole('button')
    .map((button) => (button.textContent ?? '').trim());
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

async function sumShown(): Promise<void> {
  await waitFor(() => expect(ticket().textContent ?? '').toMatch(/\d+,\d{2}\s*€/));
}

// Von der Übersicht über den Kopfknopf eine Abholung mit Artikel 23 und Rufnummer beginnen.
async function startPickup(): Promise<void> {
  await overviewReady();
  fireEvent.click(headButton('Abholung'));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  fireEvent.change(phoneBox(), { target: { value: PHONE } });
  await sumShown();
  expect(window.location.pathname).toBe('/neu');
}

// Rückfrage „Trotzdem anlegen“: der erwartete Name fehlt (Schritt „Kunde“, Name leer gelassen).
async function openCreateSheet(): Promise<HTMLElement> {
  expect(valueOf(nameBox())).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).getByRole('button', { name: /Trotzdem anlegen/ })).toBeDefined();
  return sheet;
}

async function openDiscardSheet(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).getByRole('heading').textContent ?? '').toMatch(/verwerfen\?$/);
  return sheet;
}

async function openPositionSheet(): Promise<HTMLElement> {
  fireEvent.click(within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).getByRole('button', { name: 'Fertig' })).toBeDefined();
  return sheet;
}

// Zurück-Taste des Geräts: ein echter Schritt im Verlauf; wartet auf das zugehörige `popstate`.
async function goBack(): Promise<void> {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    window.history.back();
    await popped;
  });
}

// Nach dem Schließen per Knopf: ein Rücksprung, den das Blatt dafür selbst auslöst, ist angekommen, und
// der Verlauf steht wieder auf dem Eintrag der Seite (die Hülle legt ihn ohne Zustand an).
async function historySettledOnPage(): Promise<void> {
  await historySettled();
  expect(window.history.state).toBeNull();
  expect(window.location.pathname).toBe('/neu');
}

// Der Zustand eines offenen Blatts: genau eine zufällige Kennung, sonst nichts (Regel 8).
function expectOnlySheetKey(state: unknown): void {
  if (typeof state !== 'object' || state === null) throw new Error('kein Zustand im Verlauf');
  expect(Object.keys(state)).toEqual(['fluvoSheet']);
  expect(Reflect.get(state, 'fluvoSheet')).toMatch(UUID);
}

// Über „Neue Bestellung“ im Kopf eine zweite Eingabe mit Artikel 23 öffnen; sie wird die aktive.
async function startSecondDraft(): Promise<void> {
  fireEvent.click(
    within(screen.getByRole('banner')).getByRole('button', { name: 'Neue Bestellung' }),
  );
  await waitFor(() => expect(draftLabels()).toHaveLength(2));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  await waitFor(() => expect(positionTexts()).toHaveLength(1));
}

async function expectOverviewWithOpenDraft(): Promise<void> {
  await overviewReady();
  expect(window.location.pathname).toBe('/');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    within(screen.getByRole('banner')).getByRole('button', { name: 'Offene Eingabe' }),
  ).toBeDefined();
}

// --- Rückfrage „Trotzdem anlegen“ ------------------------------------------------------------------

describe('Shell: Zurück bei offener Rückfrage „Trotzdem anlegen“', () => {
  it('schließt mit dem ersten Zurück nur das Blatt: nichts angelegt, Eingabe unverändert, Seite bleibt /neu', async () => {
    const { createCalls } = renderShell();
    await startPickup();
    const labelsBefore = draftLabels();
    const positionsBefore = positionTexts();
    await openCreateSheet();

    await goBack();

    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createCalls).toHaveLength(0);
    expect(draftLabels()).toEqual(labelsBefore);
    expect(positionTexts()).toEqual(positionsBefore);
    expect(valueOf(phoneBox())).toBe(PHONE);
  });

  it('setzt nach dem Zurück den Fokus wie Escape: auf das erste fehlende Feld', async () => {
    renderShell();
    await startPickup();
    await openCreateSheet();

    await goBack();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(nameBox()));
  });

  it('führt mit dem zweiten Zurück ohne Rückfrage in die Übersicht; die Eingabe bleibt offen', async () => {
    const { createCalls } = renderShell();
    await startPickup();
    await openCreateSheet();

    await goBack();
    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await goBack();

    await expectOverviewWithOpenDraft();
    expect(createCalls).toHaveLength(0);
  });

  it('schließt das Blatt mit Zurück auch dann, wenn vorher ein Positionsblatt per „Fertig“ zuging', async () => {
    const { createCalls } = renderShell();
    await startPickup();
    const sheet = await openPositionSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();
    await openCreateSheet();

    await goBack();

    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createCalls).toHaveLength(0);

    await goBack();
    await expectOverviewWithOpenDraft();
  });

  it('die Zurück-Geste führt wie Escape ins erste leere Feld und nennt dort den Hinweis', async () => {
    renderShell();
    await startPickup();
    await openCreateSheet();

    await goBack();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await waitFor(() => expect(document.activeElement).toBe(nameBox()));
    const described = (nameBox().getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? '');
    expect(described).toContain('Name leer.');
  });

  it('kostet nach „Zurück zum Ausfüllen“ keinen zusätzlichen Zurück-Schritt', async () => {
    renderShell();
    await startPickup();
    const sheet = await openCreateSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück zum Ausfüllen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();

    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('legt nach „Trotzdem anlegen“ genau einmal an, bleibt auf /neu, und das nächste Zurück führt in die Übersicht', async () => {
    const { createCalls } = renderShell();
    await startPickup();
    const sheet = await openCreateSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: /Trotzdem anlegen/ }));
    await waitFor(() => expect(createCalls).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();

    await goBack();

    await overviewReady();
    expect(window.location.pathname).toBe('/');
    expect(createCalls).toHaveLength(1);
  });

  it('legt im Verlauf nur eine zufällige Kennung ab, ohne die Adresse zu ändern', async () => {
    renderShell();
    await startPickup();
    expect(valueOf(nameBox())).toBe('');
    const address = window.location.href;

    await openCreateSheet();

    expectOnlySheetKey(window.history.state);
    expect(window.location.href).toBe(address);
  });
});

// --- Rückfrage vor dem Verwerfen -------------------------------------------------------------------

describe('Shell: Zurück bei offener Rückfrage vor dem Verwerfen', () => {
  it('schließt mit dem ersten Zurück nur das Blatt; die Eingabe wird nicht verworfen', async () => {
    renderShell();
    await startPickup();
    const labelsBefore = draftLabels();
    const positionsBefore = positionTexts();
    await openDiscardSheet();

    await goBack();

    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(draftLabels()).toEqual(labelsBefore);
    expect(positionTexts()).toEqual(positionsBefore);
    expect(valueOf(phoneBox())).toBe(PHONE);
  });

  it('setzt nach dem Zurück den Fokus auf „Eingabe verwerfen“, wie „Weiter aufnehmen“', async () => {
    renderShell();
    await startPickup();
    await openDiscardSheet();

    await goBack();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Eingabe verwerfen' }),
      ),
    );
  });

  it('führt mit dem zweiten Zurück in die Übersicht; die Eingabe bleibt offen', async () => {
    renderShell();
    await startPickup();
    await openDiscardSheet();

    await goBack();
    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('kostet nach „Weiter aufnehmen“ keinen zusätzlichen Zurück-Schritt', async () => {
    renderShell();
    await startPickup();
    const sheet = await openDiscardSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter aufnehmen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();

    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('bleibt nach dem Verwerfen der letzten Eingabe in der Übersicht, ohne Rücksprung nach /neu', async () => {
    renderShell();
    await startPickup();
    const sheet = await openDiscardSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    await overviewReady();
    await historySettled();

    expect(window.location.pathname).toBe('/');
    expect(window.history.state).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: /^Alles im Fluss/ })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: 'Offene Eingabe' }),
    ).toBeNull();
  });

  it('hinterlässt nach dem Verwerfen der letzten Eingabe keinen toten Eintrag: Zurück nach /neu, dann hinaus', async () => {
    renderShell();
    await startPickup();
    const sheet = await openDiscardSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));
    await overviewReady();
    await historySettled();

    await goBack();
    expect(window.location.pathname).toBe('/neu');
    await goBack();

    expect(window.location.pathname).toBe('/');
    await overviewReady();
  });

  it('verwirft bei weiteren offenen Eingaben die aktive, und ein Zurück verlässt danach /neu', async () => {
    renderShell();
    await startPickup();
    await startSecondDraft();
    const sheet = await openDiscardSheet();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(draftLabels()).toHaveLength(1));
    await historySettledOnPage();

    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('legt nach dem Verwerfen bei weiteren Eingaben für ein sofort geöffnetes Blatt genau einen Eintrag an', async () => {
    renderShell();
    await startPickup();
    await startSecondDraft();
    const sheet = await openDiscardSheet();

    // Die nachrückende Eingabe öffnet ein Blatt, bevor der Rücksprung des Verwerfens angekommen ist.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));
    fireEvent.click(within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }));
    expect(screen.getByRole('dialog')).toBeDefined();
    await historySettled();
    expectOnlySheetKey(window.history.state);

    await goBack();
    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('legt im Verlauf nur eine zufällige Kennung ab, ohne die Adresse zu ändern', async () => {
    renderShell();
    await startPickup();
    const address = window.location.href;

    await openDiscardSheet();

    expectOnlySheetKey(window.history.state);
    expect(window.location.href).toBe(address);
  });
});

// --- Positionsblatt --------------------------------------------------------------------------------

describe('Shell: Zurück bei offenem Positionsblatt', () => {
  it('schließt mit dem ersten Zurück nur das Blatt; die Position behält ihr Extra', async () => {
    renderShell();
    await startPickup();
    const sheet = await openPositionSheet();
    expandExtras(sheet);
    fireEvent.click(within(sheet).getByRole('checkbox', { name: CHEESE_BOX }));
    await waitFor(() => expect(positionTexts().join(' ')).toContain(`+ ${CHEESE_NAME}`));
    const positionsBefore = positionTexts();

    await goBack();

    expect(window.location.pathname).toBe('/neu');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(positionTexts()).toEqual(positionsBefore);
  });

  it('führt nach „Fertig“ mit einem einzigen Zurück in die Übersicht', async () => {
    renderShell();
    await startPickup();
    const sheet = await openPositionSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();

    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('führt nach zweimal Öffnen und Schließen per „Fertig“ weiterhin mit einem Zurück in die Übersicht', async () => {
    renderShell();
    await startPickup();
    for (let round = 0; round < 2; round += 1) {
      const sheet = await openPositionSheet();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await historySettledOnPage();
    }

    await goBack();

    await expectOverviewWithOpenDraft();
  });

  it('lässt das Blatt stehen bei einem popstate, der den eigenen Eintrag nicht verlässt', async () => {
    renderShell();
    await startPickup();
    await openPositionSheet();
    const own: unknown = window.history.state;
    expect(own).not.toBeNull();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: own }));
    });

    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(window.history.state).toEqual(own);
    expect(window.location.pathname).toBe('/neu');
  });

  it('legt im Verlauf nur eine zufällige Kennung ab, auch mit Extra und Notiz im Entwurf', async () => {
    renderShell();
    await startPickup();
    const first = await openPositionSheet();
    expandExtras(first);
    fireEvent.click(within(first).getByRole('checkbox', { name: CHEESE_BOX }));
    fireEvent.change(within(first).getByRole('textbox', { name: /^Notiz/ }), {
      target: { value: NOTE },
    });
    fireEvent.click(within(first).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();
    expect(positionTexts().join(' ')).toContain(`+ ${CHEESE_NAME}`);
    expect(positionTexts().join(' ')).toContain(NOTE);
    const address = window.location.href;

    await openPositionSheet();

    expectOnlySheetKey(window.history.state);
    expect(window.location.href).toBe(address);
  });

  it('nimmt beim Einhängen einen fremden Blatt-Eintrag von vorher aus dem Verlauf', async () => {
    window.history.pushState({ fluvoSheet: '00000000-0000-4000-8000-000000000000' }, '', '/neu');
    renderShell();
    await screen.findByRole('group', { name: 'Kategorie' });

    expect(window.history.state).toBeNull();
    expect(window.location.pathname).toBe('/neu');
  });

  it('führt auch nach Schließen und sofortigem Wiederöffnen per „Fertig“ mit einem Zurück hinaus', async () => {
    renderShell();
    await startPickup();
    const first = await openPositionSheet();

    // Wieder geöffnet, bevor der Rücksprung des ersten Schließens angekommen ist.
    fireEvent.click(within(first).getByRole('button', { name: 'Fertig' }));
    fireEvent.click(within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }));
    await historySettled();
    expectOnlySheetKey(window.history.state);
    const second = screen.getByRole('dialog');
    fireEvent.click(within(second).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettledOnPage();

    await goBack();

    await expectOverviewWithOpenDraft();
  });
});
