import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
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
import type { ConnectionStatus } from './connectivity/connectivity';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';
import { historySettled } from '../test/history-settle';

// Fokus nach dem Beginn einer neuen Bestellung (Tablet mit Bildschirmtastatur): Ein Tipp auf einen
// Kopfknopf Lieferung/Abholung/Mitnehmen der Übersicht setzt den Fokus wie „+ Neue Bestellung“ direkt ins
// Suchfeld „Artikel · Nummer oder Name“, damit die Tastatur aufgeht und sofort getippt werden kann. Der
// Prototyp (annahme-bestellung, `newdraft`) tut das nur bei „+ Neue Bestellung“ (geprüft in
// Shell.new-order-drafts.test.tsx); bei den Kopfknöpfen ist es eine benannte Abweichung im Sinne von
// ADR 0044: der Vorleser hört den Feldnamen statt der Seitenüberschrift, die Status-Region der Hülle nennt
// deshalb die neue Bestellung mit ihrer Bestellart. Das gilt in der Übersicht wie auf „Heute“ und auch,
// während die Verbindung geprüft wird. Offline oder bei gestörtem Server (auf Papier aufnehmen) steht der
// Fokus auf der Seitenüberschrift, ohne diese Ansage; bei vollem Tablet bleibt die Übersicht mit dem Fokus,
// wo er war; der Wechsel in eine vorhandene Eingabe fokussiert die Seitenüberschrift; der Umschalter der
// Bestellart in der Seite behält seinen Fokus; schließt ein Blatt auf der Seite, nimmt die
// Seitenüberschrift ihm den Fokus nicht. Erfundene Testdaten.

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Fokus (erfunden)',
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
const PHONE_A = '+49 30 23125 711';

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0c9c0c9c-0c9c-4c9c-8c9c-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0c9c0c9c-0c9c-4c9c-8c9c-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0c9c0c9c-0c9c-4c9c-8c9c-000000002302', name: 'groß', price_cents: 1150 },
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
      item_totals: [{ item_id: '0c9c0c9c-0c9c-4c9c-8c9c-000000000023', total_cents: 1150 }],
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

const FULL_TEXT = '3 Eingaben offen — erst eine abschließen oder auf Papier aufnehmen.';

const SEARCH_LABEL = /^Artikel · Nummer oder Name/;

function makeApis(create: CreateOrderOutcome): {
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  readonly newOrderApi: NewOrderApi;
} {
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
    async createOrder(): Promise<CreateOrderOutcome> {
      return create;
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
  return { ordersApi, dayOrdersApi, newOrderApi };
}

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0078' };

function renderShell(
  connection: ConnectionStatus = 'online',
  create: CreateOrderOutcome = CREATED,
): void {
  const apis = makeApis(create);
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      newOrderApi={apis.newOrderApi}
      connection={connection}
      outageSayDelayMs={0}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

// --- Helfer ---------------------------------------------------------------------------------------

type TypeLabel = 'Lieferung' | 'Abholung' | 'Mitnehmen';

// Kopf der Übersicht steht (auch ohne Verbindung, wenn die Spalten nicht laden).
async function headReady(): Promise<void> {
  await screen.findByRole('group', { name: 'Neue Bestellung' });
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

function headButton(label: TypeLabel): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', { name: SEARCH_LABEL });
}

async function pageHeading(): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 1, name: 'Neue Bestellung' });
}

function draftsGroup(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('group', { name: 'Offene Eingaben' });
}

function draftButtons(): HTMLElement[] {
  return within(draftsGroup()).getAllByRole('button');
}

function newDraftButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Neue Bestellung' });
}

function backButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: 'Übersicht' });
}

function typeButton(label: TypeLabel): HTMLElement {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  return within(group).getByRole('button', { name: label });
}

function pressedType(): string | undefined {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  return within(group)
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

async function addFunghi(): Promise<void> {
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
}

// Name gibt es erst im Schritt „Kunde“: dorthin, falls „Weiter: Kunde“ da ist.
function nameBox(): HTMLElement {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null && next !== null) {
    fireEvent.click(next);
  }
  return screen.getByRole('textbox', { name: /^Name/ });
}

function ticketText(): string {
  return screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '';
}

// Ansagen nur für Vorleser.
function srSaid(): string {
  return document.querySelector('.shell__sr')?.textContent ?? '';
}

// Sichtbare Meldungen der Hülle.
function notesRegion(): HTMLElement {
  const landmark = screen.getByRole('region', { name: 'Hinweise zur Annahme' });
  const visible = within(landmark)
    .getAllByRole('status')
    .find((el) => !el.classList.contains('visually-hidden'));
  if (visible === undefined) throw new Error('keine sichtbare Meldungsregion');
  return visible;
}

// Lässt die Effekte nach einem Handgriff durchlaufen, ohne auf eine Uhr zu warten.
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

// Eine Abholung mit Artikel 23 und Rufnummer über den Kopfknopf beginnen.
async function startPickupWithContent(): Promise<void> {
  await overviewReady();
  fireEvent.click(headButton('Abholung'));
  await addFunghi();
  fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
    target: { value: PHONE_A },
  });
}

const TYPES: readonly TypeLabel[] = ['Lieferung', 'Abholung', 'Mitnehmen'];

// Startansicht mit dem Kopf der Hülle: Übersicht (`/`) oder „Heute“ (`/heute`).
const STARTS = [
  { start: 'Übersicht', path: '/' },
  { start: 'Heute', path: '/heute' },
] as const;

const CASES = STARTS.flatMap(({ start, path }) => TYPES.map((label) => ({ start, path, label })));

// --- Kopfknöpfe -------------------------------------------------------------------------------------

describe('Shell: Kopfknopf setzt den Fokus ins Suchfeld', () => {
  it.each(CASES)(
    '$start → „$label“: Fokus im Feld „Artikel · Nummer oder Name“',
    async ({ path, label }) => {
      window.history.replaceState(null, '', path);
      renderShell();
      await headReady();

      fireEvent.click(headButton(label));

      await waitFor(() => expect(pressedType()).toBe(label));
      await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    },
  );

  it.each(TYPES)(
    '„%s“: die Status-Region sagt die neue Bestellung mit ihrer Bestellart nur für Vorleser an',
    async (label) => {
      renderShell();
      await overviewReady();

      fireEvent.click(headButton(label));

      await waitFor(() => expect(pressedType()).toBe(label));
      await waitFor(() => expect(srSaid()).toMatch(new RegExp(`^Neue Bestellung, ${label}\\.`)));
      // Bei offener Tastatur ist der Umschalter der Bestellart ausgeblendet; die Ansage sagt, wann er
      // wieder da ist.
      expect(srSaid().trim()).toBe(
        `Neue Bestellung, ${label}. Bestellart oben umstellbar, sobald die Tastatur zu ist.`,
      );
      expect(notesRegion().textContent ?? '').not.toContain('Neue Bestellung,');
    },
  );

  it('setzt den Fokus auch dann ins Suchfeld, wenn schon eine andere Eingabe mit Inhalt offen ist', async () => {
    renderShell();
    await startPickupWithContent();
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await waitFor(() => expect(pressedType()).toBe('Mitnehmen'));
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
  });

  // Chrome auf Android öffnet die Bildschirmtastatur nur, wenn der Fokus noch innerhalb der Nutzeraktion
  // gesetzt wird; ein Fokus aus einem späteren Zeichnen lässt sie zu.
  it('setzt den Fokus noch während des Tipps ins Suchfeld, damit die Bildschirmtastatur aufgeht', async () => {
    renderShell();
    await overviewReady();
    let focusedDuringTap = false;
    const afterHandlers = () => {
      const box = screen.queryByRole('searchbox', { name: SEARCH_LABEL });
      focusedDuringTap = box !== null && document.activeElement === box;
    };
    window.addEventListener('click', afterHandlers);

    try {
      fireEvent.click(headButton('Abholung'));
    } finally {
      window.removeEventListener('click', afterHandlers);
    }

    expect(focusedDuringTap).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
  });

  it('setzt den Fokus auch während der Prüfung der Verbindung ins Suchfeld', async () => {
    renderShell('checking');
    await headReady();

    fireEvent.click(headButton('Abholung'));

    await waitFor(() => expect(pressedType()).toBe('Abholung'));
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
  });

  it('setzt den Fokus neben einer ungeklärten Eingabe ins Suchfeld; die sichtbare Meldung dazu steht', async () => {
    renderShell('online', { status: 'unclear' });
    await startPickupWithContent();
    fireEvent.change(nameBox(), {
      target: { value: 'Anruferin Fokus (erfunden)' },
    });
    await waitFor(() => expect(ticketText()).toMatch(/\d+,\d{2}\s*€/));
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(headButton('Mitnehmen'));

    await waitFor(() => expect(pressedType()).toBe('Mitnehmen'));
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    expect(notesRegion().textContent ?? '').toMatch(/ungeklärt — erst in der Übersicht prüfen/);
  });
});

// --- Was bleibt, wie es ist -------------------------------------------------------------------------

describe('Shell: Fokus beim Umschalten der Bestellart und beim Schließen eines Blatts', () => {
  it('bloßes Umschalten der Bestellart in der Seite lässt den Fokus auf dem Umschalter', async () => {
    window.history.replaceState(null, '', '/neu');
    renderShell();
    await screen.findByRole('group', { name: 'Kategorie' });
    const pickup = typeButton('Abholung');
    pickup.focus();

    fireEvent.click(pickup);

    await waitFor(() => expect(pressedType()).toBe('Abholung'));
    await settle();
    expect(document.activeElement).toBe(typeButton('Abholung'));
    expect(document.activeElement).not.toBe(searchBox());
  });

  it('„Weiter aufnehmen“ in der Rückfrage zum Verwerfen: Fokus zurück auf „Eingabe verwerfen“, nicht auf die Seitenüberschrift', async () => {
    renderShell();
    await startPickupWithContent();
    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    const sheet = await screen.findByRole('dialog');

    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter aufnehmen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    expect(document.activeElement).not.toBe(await pageHeading());
    await historySettled();
  });
});

describe('Shell: Kopfknopf ohne Verbindung — Fokus auf der Seitenüberschrift', () => {
  it.each(['offline', 'degraded'] as const)(
    '%s: Fokus auf „Neue Bestellung“, nicht im Suchfeld',
    async (connection) => {
      renderShell(connection);
      await headReady();

      fireEvent.click(headButton('Abholung'));

      const heading = await pageHeading();
      await waitFor(() => expect(document.activeElement).toBe(heading));
      await settle();
      expect(document.activeElement).toBe(heading);
    },
  );

  it.each(['offline', 'degraded'] as const)(
    '%s: keine Ansage „Neue Bestellung, …“ in der Status-Region',
    async (connection) => {
      renderShell(connection);
      await headReady();

      fireEvent.click(headButton('Abholung'));

      await pageHeading();
      await settle();
      expect(srSaid()).not.toContain('Neue Bestellung,');
    },
  );
});

describe('Shell: Kopfknopf bei vollem Tablet', () => {
  it('bleibt in der Übersicht, sagt den Grund und lässt den Fokus auf dem Kopfknopf', async () => {
    renderShell();
    await startPickupWithContent();
    fireEvent.click(newDraftButton());
    await addFunghi();
    fireEvent.click(newDraftButton());
    await addFunghi();
    await waitFor(() => expect(draftButtons()).toHaveLength(3));
    fireEvent.click(backButton());
    await overviewReady();
    const pickup = headButton('Abholung');
    pickup.focus();

    fireEvent.click(pickup);

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain(FULL_TEXT));
    await settle();
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByRole('searchbox', { name: SEARCH_LABEL })).toBeNull();
    expect(document.activeElement).toBe(headButton('Abholung'));
  });
});

describe('Shell: Wechsel in eine vorhandene Eingabe', () => {
  it('„Offene Eingabe“ in der Übersicht setzt den Fokus auf die Seitenüberschrift', async () => {
    renderShell();
    await startPickupWithContent();
    fireEvent.click(backButton());
    await overviewReady();

    fireEvent.click(
      within(screen.getByRole('banner')).getByRole('button', {
        name: 'Offene Eingabe',
      }),
    );

    const heading = await pageHeading();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await settle();
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement).not.toBe(searchBox());
  });
});
