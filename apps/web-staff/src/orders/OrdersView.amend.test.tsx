import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fingerTap, holdPageClock } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';
import { heldOrderPages } from '../../test/late-pages-double';
import {
  DeliveryPlacesResponseSchema,
  OrderPreviewResponseSchema,
  OrderingMenuSchema,
  type AmendOrderBody,
  type ChangeOrderNoteBody,
  type DeliveryPlacesResponse,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
  type OrderQuoteDraft,
  type ReprintNotice,
} from '@fluvo/schemas';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import type {
  AmendOrderOutcome,
  ChangeOrderNoteOutcome,
  GetOrderDetailResult,
  OrderAmendApi,
  OrdersApi,
} from '../api/orders';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { OrderPagesContext } from '../late/use-order-pages';
import { WorkHoldsProvider, createWorkHolds } from '../pwa/work-holds';
import { formatCents } from './format';
import { OrdersView, type OrdersViewProps } from './OrdersView';
import { LINE_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Bestellung ändern aus dem Detailblatt der Übersicht (FA-11, ADR 0022, Prototyp annahme-bestellung
// `?amend=`): eigene Ansicht mit Karte und Zettel, Beträge nur vom Server, genau eine Fassung (ADR 0043). Dazu
// das Blatt „Notiz ändern“. Keine Personendaten und keine Beträge in Ansagen. Erfundene Testdaten.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000713';
const NUMBER = '0414';
const NAME = 'Erika Beispiel (erfunden)';
const PHONE = '+49 30 23125 713';
const NOTE = 'Hinterhof links (erfunden)';
const STREET = 'Probeweg (erfunden)';
const FUNGHI = '0a7a0a7a-0a7a-4a7a-8a7a-000000002300';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const TIRAMISU = '0a7a0a7a-0a7a-4a7a-8a7a-000000002400';
const TIRAMISU_STD = '0a7a0a7a-0a7a-4a7a-8a7a-000000002401';
// Pflicht-Auswahl am Gericht (ADR 0055).
const PASTA = '0f6f0f6f-0f6f-4f6f-8f6f-000000000009';
const PASTA_STD = '0a7a0a7a-0a7a-4a7a-8a7a-000000000901';
const NOODLE = '0c9c0c9c-0c9c-4c9c-8c9c-000000000001';
const PIZZA_CAT = '0a7a0a7a-0a7a-4a7a-8a7a-000000000001';
const ZONE = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const PLACE_NORTH = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PLACE_SOUTH = '0d2d0d2d-0d2d-4d2d-8d2d-000000000002';

const NOTHING_CHANGED = 'Noch nichts geändert.';

// Der Abbau nimmt den Verlaufseintrag der Ansicht zurück; das wird hier abgewartet, und die Adresse trägt
// danach keine Bestellung mehr, die der nächste Test sonst gleich öffnete.
afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_CAT,
      name: 'Pizza',
      items: [
        {
          id: FUNGHI,
          name: 'Pizza Funghi',
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1100 }],
          options: [],
          ingredients: [],
        },
        {
          id: PASTA,
          name: 'Pasta della Casa',
          item_number: '9',
          available: true,
          variants: [{ id: PASTA_STD, name: 'Standard', price_cents: 990 }],
          options: [],
          ingredients: [],
          choice_groups: [
            {
              id: NOODLE,
              name: 'Nudelsorte',
              choices: [
                {
                  id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
                  name: 'Spaghetti',
                  surcharge_cents: 0,
                },
                {
                  id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000002',
                  name: 'Rigatoni',
                  surcharge_cents: 0,
                },
              ],
            },
          ],
        },
        {
          id: TIRAMISU,
          name: 'Tiramisu',
          item_number: '41',
          available: true,
          variants: [{ id: TIRAMISU_STD, name: 'Standard', price_cents: 500 }],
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
      zone_id: PLACE_NORTH,
      name: 'Nordviertel (erfunden)',
      postal_code: '99901',
    },
    {
      zone_id: PLACE_SOUTH,
      name: 'Suedviertel (erfunden)',
      postal_code: '99902',
    },
  ],
  incomplete: [],
});

function listItem(): OpenOrderListItem {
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
    total_cents: 2750,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: {
      street: STREET,
      house_number: '7R',
      city_district: 'Nordviertel (erfunden)',
    },
  };
}

function detail(overrides: Partial<OrderDetail> = {}): OrderDetail {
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
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    subtotal_cents: 2200,
    total_cents: 2450,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 2,
        item_number: '23',
        item_name: 'Pizza Funghi',
        variant_name: 'groß',
        unit_price_cents: 1100,
        line_total_cents: 2200,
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
      contact_phone: PHONE,
      note: NOTE,
      address: {
        street: STREET,
        house_number: '7R',
        postal_code: '99901',
        city_district: 'Nordviertel (erfunden)',
        floor: null,
      },
    },
    // Die Zone der Bestellung, wie der Server sie nennt; sie steht in der Auswahl (ADR 0053).
    delivery: { zone_name: 'Nordviertel (erfunden)', fee_cents: 250 },
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
    ...overrides,
  };
}

const PICKUP_CUSTOMER = { contact_name: NAME, contact_phone: PHONE, note: null, address: null };

function linesFor(draft: OrderQuoteDraft) {
  return draft.items.map((item) => ({
    item_number: '23',
    item_name: 'Pizza Funghi',
    variant_name: 'groß',
    quantity: item.quantity,
    unit_price_cents: 1100,
    piece_total_cents: 1100,
    line_total_cents: 1100 * item.quantity,
    tax_cents: 0,
    tax_rate: 'reduced',
    options_snapshot: [],
    ...LINE_WITHOUT_REMOVALS,
  }));
}

// Die Summen stehen fest und sind nicht aus dem Zettel gerechnet: Sie können nur vom Server stammen.
const SERVER_TOTAL = 3961;
// Die Suche nach Text sieht Leerraum vereinheitlicht, also auch das feste Leerzeichen vor dem Euro.
function euro(cents: number): string {
  return formatCents(cents).replace(/\s/g, ' ');
}

const SERVER_TOTAL_TEXT = euro(SERVER_TOTAL);

function acceptedDelivery(
  draft: OrderQuoteDraft,
  verdict: unknown = { ok: true },
): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: {
        ok: true,
        terms: {
          zone_id: ZONE,
          zone_name: 'Zone Nord',
          delivery_fee_cents: 250,
          min_order_cents: 1500,
          delivery_time_minutes: 40,
        },
      },
      goods: {
        ok: true,
        lines: linesFor(draft),
        item_totals: draft.items.map((item) => ({ item_id: item.item_id, total_cents: 1 })),
        subtotal_cents: SERVER_TOTAL - 250,
        tax_cents: 0,
      },
      charge: {
        kind: 'delivery',
        computed_total_cents: SERVER_TOTAL,
        exceeds_limits: false,
        minimum_order_shortfall_cents:
          (verdict as { error?: string }).error === 'below_minimum_order' ? 300 : 0,
      },
    },
    verdict,
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function acceptedPickup(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: draft.order_type,
      goods: {
        ok: true,
        lines: linesFor(draft),
        item_totals: draft.items.map((item) => ({ item_id: item.item_id, total_cents: 1 })),
        subtotal_cents: 1999,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: 1999, exceeds_limits: false },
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

function closedDelivery(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: false,
      reopens_at: '2026-10-07T09:00:00.000Z',
      order_type: 'delivery',
      goods: {
        ok: true,
        lines: linesFor(draft),
        item_totals: draft.items.map((item) => ({ item_id: item.item_id, total_cents: 1 })),
        subtotal_cents: 1234,
        tax_cents: 0,
      },
      charge: null,
    },
    verdict: { ok: false, error: 'closed' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function outsideDelivery(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { ok: false, error: 'outside_delivery_area' },
      goods: {
        ok: true,
        lines: linesFor(draft),
        item_totals: draft.items.map((item) => ({ item_id: item.item_id, total_cents: 1 })),
        subtotal_cents: 1234,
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

interface Options {
  readonly details?: readonly OrderDetail[];
  readonly amendAnswers?: readonly AmendOrderOutcome[];
  readonly noteAnswers?: readonly ChangeOrderNoteOutcome[];
  readonly preview?: (draft: OrderQuoteDraft) => PreviewOrderResult;
  readonly places?: DeliveryPlacesResponse['places'];
}

function makeApis({
  details = [detail()],
  places = PLACES.places,
  amendAnswers = [{ status: 'ok', revision: 2, changed: true, warnings: [] }],
  noteAnswers = [{ status: 'ok', changed: true }],
  preview,
}: Options = {}) {
  const amendSent: AmendOrderBody[] = [];
  const noteSent: ChangeOrderNoteBody[] = [];
  const previews: OrderQuoteDraft[] = [];
  const detailQueue = [...details];
  const amendQueue = [...amendAnswers];
  const noteQueue = [...noteAnswers];
  const unused = () => Promise.resolve({ status: 'error' as const });
  let detailReads = 0;
  // Was der Server ab jetzt liest: etwa nachdem ein anderes Gerät gespeichert hat.
  const serveDetail = (order: OrderDetail): void => {
    detailQueue.length = 0;
    detailQueue.push(order);
  };
  const readDetail = async (): Promise<GetOrderDetailResult> => {
    detailReads += 1;
    const next = detailQueue.length > 1 ? detailQueue.shift() : detailQueue[0];
    return next === undefined ? { status: 'not_found' } : { status: 'ok', order: next };
  };
  let listLoads = 0;
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      listLoads += 1;
      return {
        status: 'ok',
        view: 'open',
        list: {
          orders: [listItem()],
          incomplete: [],
          server_time: '2026-10-06T10:05:00.000Z',
          preorder_highlight_minutes: 30,
          truncated: false,
        },
      };
    },
    getOrderDetail: readDetail,
    advanceOrder: unused,
    cancelOrder: unused,
    acknowledgeOrder: unused,
    completeDeliveryAddress: unused,
  };
  const orders: OrderAmendApi = {
    async amendOrder(_id, body) {
      amendSent.push(body);
      const answer = amendQueue.length > 1 ? amendQueue.shift() : amendQueue[0];
      return answer ?? { status: 'unclear' };
    },
    async changeOrderNote(_id, body) {
      noteSent.push(body);
      const answer = noteQueue.length > 1 ? noteQueue.shift() : noteQueue[0];
      return answer ?? { status: 'error' };
    },
    getOrderTime: async () => ({ status: 'error' }),
    rescheduleOrder: async () => ({ status: 'error' }),
  };
  const ordering: NewOrderApi = {
    getMenu: async () => ({ status: 'ok', menu: MENU }),
    getDeliveryPlaces: async () => ({ status: 'ok', places, incompleteCount: 0 }),
    previewOrder: async (draft) => {
      previews.push(draft);
      if (preview !== undefined) return preview(draft);
      return draft.order_type === 'delivery' ? acceptedDelivery(draft) : acceptedPickup(draft);
    },
    searchMenu: async () => ({ status: 'ok', suggestions: [] }),
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    createOrder: async () => ({ status: 'unclear' }),
    getOrderDetail: readDetail,
  };
  return {
    api,
    orders,
    ordering,
    amendSent,
    noteSent,
    previews,
    listLoads: () => listLoads,
    detailReads: () => detailReads,
    serveDetail,
  };
}

type Apis = ReturnType<typeof makeApis>;

function renderView(apis: Apis, props: Partial<OrdersViewProps> = {}) {
  return render(
    <OrdersView
      api={apis.api}
      timezone="Europe/Berlin"
      businessDay="2026-10-06"
      onSessionExpired={() => undefined}
      amend={{
        orders: apis.orders,
        ordering: apis.ordering,
        previewDelayMs: 0,
        searchDelayMs: 0,
      }}
      {...props}
    />,
  );
}

function Overview({ apis, revision }: { readonly apis: Apis; readonly revision: string }) {
  return (
    <OrdersView
      api={apis.api}
      timezone="Europe/Berlin"
      businessDay="2026-10-06"
      onSessionExpired={() => undefined}
      ordersRevision={revision}
      amend={{
        orders: apis.orders,
        ordering: apis.ordering,
        previewDelayMs: 0,
        searchDelayMs: 0,
      }}
    />
  );
}

async function openDetail(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

async function openAmend(): Promise<HTMLElement> {
  const dialog = await openDetail();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Ändern' }));
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} ändern` });
  await screen.findByRole('list', { name: 'Positionen' });
  const page = heading.closest('section');
  if (page === null) throw new Error('Ansicht fehlt');
  return page;
}

function moreOf(page: HTMLElement): HTMLElement {
  return within(page).getByRole('button', { name: 'Eins mehr' });
}

function saveButton(page: HTMLElement): HTMLElement {
  return within(page).getByRole('button', { name: 'Änderung speichern' });
}

async function changeAndWaitForTotal(page: HTMLElement): Promise<void> {
  fireEvent.click(moreOf(page));
  await within(page).findByText(SERVER_TOTAL_TEXT);
}

// Die Übersicht darunter lädt nach, während jemand ändert; das darf ihm keinen Tipp nehmen.
describe('Schnelle Tipps auf „Eins mehr“, während eine Bestellung eintrifft', () => {
  it('zählen alle', async () => {
    const setClock = holdPageClock();
    const apis = makeApis();
    const waiting: OpenOrderListItem = {
      ...listItem(),
      id: ID.replace(/713$/, '714'),
      order_number: '0415',
      channel: 'voice',
      acknowledged: false,
    };
    const list = await apis.api.listOrders('open');
    if (list.status !== 'ok' || list.view !== 'open') throw new Error('keine offene Liste');
    const lists = [list, { ...list, list: { ...list.list, orders: [listItem(), waiting] } }];
    const api: OrdersApi = {
      ...apis.api,
      listOrders: async (view) =>
        view === 'open' ? (lists.shift() ?? list) : apis.api.listOrders(view),
    };
    const { rerender } = render(<Overview apis={{ ...apis, api }} revision="1" />);
    const page = await openAmend();
    const HERE = { x: 900, y: 300 };
    const quantity = () =>
      within(within(page).getByRole('group', { name: /^Menge / })).getByText(/^\d+$/).textContent;
    const before = Number(quantity());

    setClock(1000);
    fingerTap(moreOf(page), { detail: 1, ...HERE, atMs: 1000 });
    setClock(1100);
    rerender(<Overview apis={{ ...apis, api }} revision="2" />);
    await waitFor(() => expect(lists).toEqual([]));
    await screen.findAllByText(/0415/);
    for (const atMs of [1250, 1400, 1550]) {
      fingerTap(moreOf(page), { detail: 1, ...HERE, atMs });
    }
    expect(quantity()).toBe(String(before + 4));
  });
});

// Die Ansicht gehört nicht zum Start der App und kommt gleich danach.
describe('before the page of „Ändern“ has arrived', () => {
  async function openBeforeArrival() {
    const pages = heldOrderPages();
    const holds = createWorkHolds();
    const apis = makeApis();
    render(
      <WorkHoldsProvider value={holds}>
        <OrderPagesContext value={pages.late}>
          <OrdersView
            api={apis.api}
            timezone="Europe/Berlin"
            businessDay="2026-10-06"
            onSessionExpired={() => undefined}
            amend={{
              orders: apis.orders,
              ordering: apis.ordering,
              previewDelayMs: 0,
              searchDelayMs: 0,
            }}
          />
        </OrderPagesContext>
      </WorkHoldsProvider>,
    );
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ändern' }));
    const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} ändern` });
    return { pages, holds, heading };
  }

  it('says so, blocks no new version and then shows the order', async () => {
    const { pages, holds, heading } = await openBeforeArrival();
    expect(heading.getAttribute('aria-describedby')).toBe(screen.getByText('Einen Moment…').id);
    expect(document.title).toBe(`Bestellung ${NUMBER} ändern · flovu`);
    expect(document.activeElement).toBe(heading);
    expect(holds.isHeld()).toBe(false);

    await pages.arrive();
    const ticket = await screen.findByRole('list', { name: 'Positionen' });
    const page = ticket.closest('section');
    if (page === null) throw new Error('Ansicht fehlt');
    await changeAndWaitForTotal(page);
    expect(document.title).toBe(`Bestellung ${NUMBER} ändern · flovu`);
    expect(holds.isHeld()).toBe(true);
  });

  it('names the failure, retries on tap and can be left', async () => {
    const titleBefore = document.title;
    const { pages, holds } = await openBeforeArrival();
    await pages.fail();
    const missing = screen.getByRole('heading', { name: '„Ändern“ lädt gerade nicht.' });
    expect(document.activeElement).toBe(missing);
    expect(screen.getByText(/Zettel in der Küche von Hand ergänzen/)).toBeTruthy();
    expect(holds.isHeld()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Einen Moment…')).toBeTruthy();
    expect(pages.calls()).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: 'Übersicht' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBeTruthy();
    expect(document.title).toBe(titleBefore);
  });
});

describe('the way in', () => {
  it('an open order shows „Ändern“ and „Notiz ändern“ in the detail sheet', async () => {
    renderView(makeApis());

    const dialog = await openDetail();

    expect(within(dialog).getByRole('button', { name: 'Ändern' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Notiz ändern' })).toBeTruthy();
  });

  it('an ended order shows neither', async () => {
    renderView(
      makeApis({
        details: [detail({ status: 'delivered', ended_at: '2026-10-06T17:05:00.000Z' })],
      }),
    );

    const dialog = await openDetail();

    expect(within(dialog).queryByRole('button', { name: 'Ändern' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Notiz ändern' })).toBeNull();
  });

  it('offline „Ändern“ opens nothing and says why', async () => {
    renderView(makeApis(), { connection: 'offline' });

    const dialog = await openDetail();
    const button = within(dialog).getByRole('button', { name: 'Ändern' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);

    expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull();
  });
});

describe('the amend view: the time', () => {
  const ticketOf = (page: HTMLElement) =>
    within(page).getByRole('complementary', { name: 'Bestellzettel' });

  it('names the promised time of the order, not the value of the zone', async () => {
    // Die Zone der Vorschau nennt 40 Min, zugesagt sind 45.
    renderView(
      makeApis({
        details: [detail({ confirmed_minutes: 45, due_at: '2026-10-06T17:45:00.000Z' })],
      }),
    );
    const page = await openAmend();
    const ticket = ticketOf(page);
    await within(ticket).findByText('Lieferzeit 45 Min');
    expect(within(ticket).queryByText('Lieferzeit 40 Min')).toBeNull();
  });

  it('offers nothing to change the time: the view only reads it', async () => {
    renderView(
      makeApis({
        details: [detail({ confirmed_minutes: 45, due_at: '2026-10-06T17:45:00.000Z' })],
      }),
    );
    const page = await openAmend();
    expect(within(page).queryByRole('button', { name: '45 Min' })).toBeNull();
    expect(within(page).queryByRole('button', { name: 'Vorbestellung' })).toBeNull();
    expect(within(page).queryByLabelText('Uhrzeit')).toBeNull();
  });

  it('names a pre-order with its day and clock', async () => {
    renderView(
      makeApis({
        details: [
          detail({
            is_preorder: true,
            confirmed_minutes: null,
            due_at: '2026-10-06T17:00:00.000Z',
          }),
        ],
      }),
    );
    const page = await openAmend();
    expect(await within(ticketOf(page)).findByText(/^Vorbestellung: .* · 19:00$/)).toBeTruthy();
  });

  it('names no time for an order without one, and no value of the zone either', async () => {
    renderView(makeApis());
    const page = await openAmend();
    await within(ticketOf(page)).findByText(/Liefergebühr/);
    expect(within(ticketOf(page)).queryByText(/^Lieferzeit/)).toBeNull();
  });
});

describe('the amend view', () => {
  it('shows the contact read-only, the old total, and blocks saving while nothing changed', async () => {
    renderView(makeApis());

    const page = await openAmend();

    expect(within(page).getByText(NAME)).toBeTruthy();
    expect(within(page).getByText(PHONE)).toBeTruthy();
    expect(within(page).getByText(/Kontakt hier nur zum Lesen/)).toBeTruthy();
    expect(within(page).getByText(new RegExp(`Bisher ${euro(2450)}`))).toBeTruthy();
    expect(saveButton(page).getAttribute('aria-disabled')).toBe('true');
    expect(within(page).getByText(NOTHING_CHANGED)).toBeTruthy();
    // Kein Feld für den Kontakt (ADR 0006).
    expect(within(page).queryByRole('textbox', { name: /Name|Rufnummer/ })).toBeNull();
  });

  it('never offers to change the total by hand', async () => {
    renderView(makeApis());

    const page = await openAmend();
    await within(page).findByText(SERVER_TOTAL_TEXT);

    expect(within(page).queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });

  it('the total comes from the server and the old one is gone right after a change', async () => {
    const apis = makeApis();
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = apis.ordering.previewOrder;
    let first = true;
    apis.ordering.previewOrder = async (draft) => {
      if (first) {
        first = false;
        return inner(draft);
      }
      await gate;
      return inner(draft);
    };
    renderView(apis);
    const page = await openAmend();
    await within(page).findByText(SERVER_TOTAL_TEXT);

    fireEvent.click(moreOf(page));

    expect(within(page).queryByText(SERVER_TOTAL_TEXT)).toBeNull();
    expect(within(page).getByText('Summe wird berechnet …')).toBeTruthy();
    release();
    await within(page).findByText(SERVER_TOTAL_TEXT);
  });

  it('adds a dish with a mandatory choice as a new position and opens its sheet with the choice', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    fireEvent.click(within(page).getByRole('button', { name: /^9 Pasta della Casa.*aufnehmen$/ }));
    const sheet = await screen.findByRole('dialog', { name: '9 Pasta della Casa' });
    expect(within(sheet).getByRole('radiogroup', { name: 'Nudelsorte' })).toBeTruthy();
    expect(within(sheet).getByText(/Bitte Nudelsorte wählen./)).toBeTruthy();
  });

  it('keeps a position whose frozen choice is gone with the choice open and names it', async () => {
    const apis = makeApis({
      details: [
        detail({
          positions: [
            {
              position_no: 1,
              quantity: 1,
              item_number: '9',
              item_name: 'Pasta della Casa',
              variant_name: 'Standard',
              unit_price_cents: 990,
              line_total_cents: 990,
              choices: [{ group: 'Nudelsorte', name: 'Penne', surcharge_cents: 0 }],
              options: [],
              removals: [],
              credit_cents: 0,
              note: null,
              offer: null,
            },
          ],
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();
    expect(within(page).getByText('Nudelsorte wählen')).toBeTruthy();
    fireEvent.click(
      within(page).getByRole('button', {
        name: /^1 × 9 Pasta della Casa|9 Pasta della Casa.*: Extras und Notiz$/,
      }),
    );
    const sheet = await screen.findByRole('dialog', { name: '9 Pasta della Casa' });
    expect(within(sheet).getByText(/vorher: Penne/)).toBeTruthy();
    // Ein neues Stück stammt nicht aus der alten Position: kein Hinweis.
    fireEvent.pointerDown(sheet);
    fireEvent.click(within(sheet).getByRole('button', { name: /Noch ein Stück/ }), { detail: 1 });
    await waitFor(() => expect(within(sheet).queryByText(/vorher: Penne/)).toBeNull());
  });

  it('saving sends the untouched position as a reference and shows old and new total from the server', async () => {
    const apis = makeApis({
      details: [
        detail(),
        detail({ total_cents: SERVER_TOTAL, subtotal_cents: SERVER_TOTAL - 250 }),
      ],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    fireEvent.click(saveButton(page));

    const done = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent).toHaveLength(1);
    expect(apis.amendSent[0]).toMatchObject({
      items: [{ from_position_no: 1, quantity: 3 }],
    });
    expect(apis.amendSent[0]).not.toHaveProperty('order_type');
    const section = done.closest('section');
    if (section === null) throw new Error('Bestätigung fehlt');
    await within(section).findByText(new RegExp(`${euro(2450)} → ${SERVER_TOTAL_TEXT}`));
  });

  it('„Fertig“ closes the view, tells it without an amount, and the list loads anew', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    const before = apis.listLoads();

    fireEvent.click(await screen.findByRole('button', { name: 'Fertig' }));

    expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull();
    expect(await screen.findByText(`Bestellung ${NUMBER} geändert.`)).toBeTruthy();
    expect(screen.getByText(`Bestellung ${NUMBER} geändert.`).textContent).not.toContain('€');
    await waitFor(() => expect(apis.listLoads()).toBeGreaterThan(before));
  });

  it('below the minimum it warns and saving still works (FA-11)', async () => {
    const apis = makeApis({
      preview: (draft) => acceptedDelivery(draft, { ok: false, error: 'below_minimum_order' }),
      amendAnswers: [
        { status: 'ok', revision: 2, changed: true, warnings: ['below_minimum_order'] },
      ],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    expect(within(page).getByText(/Speichern geht trotzdem \(Änderung\)/)).toBeTruthy();
    expect(saveButton(page).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(
      screen.getByText(/Unter dem Mindestbestellwert; bei einer Änderung erlaubt/),
    ).toBeTruthy();
  });

  it('a closed restaurant blocks nothing: saving goes through (ADR 0040)', async () => {
    const apis = makeApis({ preview: closedDelivery });
    renderView(apis);
    const page = await openAmend();
    fireEvent.click(moreOf(page));
    await within(page).findByText(euro(1234));

    expect(saveButton(page).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent).toHaveLength(1);
  });

  it('with a total set by hand it says before saving that it goes away (ADR 0048)', async () => {
    renderView(
      makeApis({
        details: [detail({ total_cents: 1800, manual_total: { computed_total_cents: 2450 } })],
      }),
    );

    const page = await openAmend();

    expect(within(page).getByText(/Gesamtpreis von Hand.*entfällt/)).toBeTruthy();
  });

  it('no position left: it points to cancelling and does not save', async () => {
    const apis = makeApis({
      details: [
        detail({
          positions: [
            {
              position_no: 1,
              quantity: 1,
              item_number: '23',
              item_name: 'Pizza Funghi',
              variant_name: 'groß',
              unit_price_cents: 1100,
              line_total_cents: 1100,
              choices: [],
              options: [],
              removals: [],
              credit_cents: 0,
              note: null,
              offer: null,
            },
          ],
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();

    fireEvent.click(within(page).getByRole('button', { name: 'Entfernen' }));
    fireEvent.click(saveButton(page));

    expect(within(page).getAllByText(/Ganz absagen über „Stornieren“/).length).toBeGreaterThan(0);
    expect(apis.amendSent).toEqual([]);
  });

  it('a position no longer on the menu is marked; only after removing it can one save', async () => {
    const apis = makeApis({
      details: [
        detail({
          positions: [
            {
              position_no: 1,
              quantity: 1,
              item_number: '99',
              item_name: 'Pizza Hawaii',
              variant_name: 'groß',
              unit_price_cents: 1100,
              line_total_cents: 1100,
              choices: [],
              options: [],
              removals: [],
              credit_cents: 0,
              note: null,
              offer: null,
            },
            {
              position_no: 2,
              quantity: 1,
              item_number: '41',
              item_name: 'Tiramisu',
              variant_name: 'Standard',
              unit_price_cents: 500,
              line_total_cents: 500,
              choices: [],
              options: [],
              removals: [],
              credit_cents: 0,
              note: null,
              offer: null,
            },
          ],
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();

    const goneList = within(page).getByRole('list', { name: 'Nicht mehr auf der Karte' });
    expect(within(goneList).getAllByText(/Pizza Hawaii/).length).toBeGreaterThan(0);
    expect(within(goneList).getByText('Artikel nicht mehr auf der Karte')).toBeTruthy();
    expect(saveButton(page).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(saveButton(page));
    expect(apis.amendSent).toEqual([]);

    fireEvent.click(within(goneList).getByRole('button', { name: /Entfernen/ }));

    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({
      items: [{ from_position_no: 2, quantity: 1 }],
    });
  });

  it('„Abbrechen“ after a change asks first; the order stays as it was', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    fireEvent.click(moreOf(page));

    fireEvent.click(within(page).getByRole('button', { name: 'Abbrechen' }));

    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(
      within(sheet).getByText(new RegExp(`Bestellung ${NUMBER} bleibt, wie sie war`)),
    ).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull(),
    );
    expect(apis.amendSent).toEqual([]);
  });

  it('„Abbrechen“ without a change leaves right away', async () => {
    renderView(makeApis());
    const page = await openAmend();

    fireEvent.click(within(page).getByRole('button', { name: 'Abbrechen' }));

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull(),
    );
  });
});

// Das Logo führt immer zur Bereichswahl (ADR 0050). Es folgt derselben Regel wie jedes andere Verlassen der
// Ansicht: Was ungespeichert ist, geht erst nach der Rückfrage verloren.
describe('the logo', () => {
  function renderWithChoice(apis: Apis) {
    const toChoice = vi.fn();
    renderView(apis, { onShowAreaChoice: toChoice });
    return toChoice;
  }

  function logoOf(page: HTMLElement): HTMLElement {
    return within(page).getByRole('button', { name: /Zur Bereichswahl/ });
  }

  async function expectViewGone(): Promise<void> {
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull(),
    );
  }

  it('without a change it leads to the choice right away, without asking', async () => {
    const toChoice = renderWithChoice(makeApis());
    const page = await openAmend();

    fireEvent.click(logoOf(page));

    expect(toChoice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull();
    await expectViewGone();
  });

  it('with a change it asks first; „Verwerfen“ leads to the choice and saves nothing', async () => {
    const apis = makeApis();
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    fireEvent.click(moreOf(page));

    fireEvent.click(logoOf(page));

    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(toChoice).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    expect(toChoice).toHaveBeenCalledTimes(1);
    await expectViewGone();
    expect(apis.amendSent).toEqual([]);
  });

  it('„Weiter ändern“ stays with the ticket and does not go to the choice', async () => {
    const toChoice = renderWithChoice(makeApis());
    const page = await openAmend();
    fireEvent.click(moreOf(page));
    fireEvent.click(logoOf(page));
    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });

    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter ändern' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );
    expect(toChoice).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeTruthy();
  });

  it('„Abbrechen“ after an answered logo question leaves to the overview, not to the choice', async () => {
    const toChoice = renderWithChoice(makeApis());
    const page = await openAmend();
    fireEvent.click(moreOf(page));
    fireEvent.click(logoOf(page));
    const first = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    fireEvent.click(within(first).getByRole('button', { name: 'Weiter ändern' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );

    fireEvent.click(within(page).getByRole('button', { name: 'Abbrechen' }));
    const second = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    fireEvent.click(within(second).getByRole('button', { name: 'Verwerfen' }));

    await expectViewGone();
    expect(toChoice).not.toHaveBeenCalled();
  });

  it('while saving it waits, like every other way out', async () => {
    const apis = makeApis();
    const toChoice = vi.fn();
    renderView(apis, {
      onShowAreaChoice: toChoice,
      amend: {
        orders: { ...apis.orders, amendOrder: () => new Promise(() => undefined) },
        ordering: apis.ordering,
        previewDelayMs: 0,
        searchDelayMs: 0,
      },
    });
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByText('Wird gespeichert …');

    fireEvent.click(logoOf(page));

    expect(toChoice).not.toHaveBeenCalled();
    expect(within(page).getAllByText('Bitte warten, die Änderung wird gespeichert.')).toHaveLength(
      1,
    );
  });

  it('after an unclear outcome it asks to check first; „Verwerfen“ leads to the choice', async () => {
    const apis = makeApis({ amendAnswers: [{ status: 'unclear' }] });
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByRole('button', { name: 'Erneut versuchen' });

    fireEvent.click(logoOf(page));

    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(within(sheet).getByText(/nachsehen, ob die Änderung schon gilt/)).toBeTruthy();
    expect(toChoice).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    expect(toChoice).toHaveBeenCalledTimes(1);
  });

  it('„Eingabe verwerfen“ of the locked ticket after an answered logo question stays in the overview', async () => {
    const apis = makeApis({ amendAnswers: [{ status: 'unclear' }] });
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(logoOf(page));
    const first = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    fireEvent.click(within(first).getByRole('button', { name: 'Weiter ändern' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );

    fireEvent.click(within(page).getByRole('button', { name: 'Eingabe verwerfen' }));
    const second = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    fireEvent.click(within(second).getByRole('button', { name: 'Verwerfen' }));

    await expectViewGone();
    expect(toChoice).not.toHaveBeenCalled();
  });

  it('with a ticket overtaken by another device it asks first as well', async () => {
    const apis = makeApis({
      amendAnswers: [{ status: 'rejected', error: 'revision_changed', paths: [] }],
    });
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByText('Die Bestellung wurde inzwischen geändert');

    fireEvent.click(logoOf(page));

    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(toChoice).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    expect(toChoice).toHaveBeenCalledTimes(1);
  });

  it('after saving it closes the view and leads to the choice', async () => {
    const apis = makeApis();
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });

    fireEvent.click(logoOf(page));

    expect(toChoice).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} geändert` })).toBeNull(),
    );
  });

  it('with an order no longer open it leads to the choice right away', async () => {
    const apis = makeApis({
      details: [detail(), detail({ status: 'delivered', ended_at: '2026-10-06T17:05:00.000Z' })],
      amendAnswers: [{ status: 'rejected', error: 'not_amendable', paths: [] }],
    });
    const toChoice = renderWithChoice(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByText(`Nicht gespeichert: Bestellung ${NUMBER} ist nicht mehr offen`);

    fireEvent.click(logoOf(page));

    expect(toChoice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull();
  });

  it('while the ticket is still being prepared it leads to the choice right away', async () => {
    const apis = makeApis();
    const toChoice = vi.fn();
    renderView(apis, {
      onShowAreaChoice: toChoice,
      amend: {
        orders: apis.orders,
        ordering: { ...apis.ordering, getMenu: () => new Promise(() => undefined) },
        previewDelayMs: 0,
        searchDelayMs: 0,
      },
    });
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ändern' }));
    const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} ändern` });
    const page = heading.closest('section');
    if (page === null) throw new Error('Ansicht fehlt');

    fireEvent.click(logoOf(page));

    expect(toChoice).toHaveBeenCalledTimes(1);
    await expectViewGone();
  });
});

describe('exactly one revision', () => {
  it('a double tap sends once', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    const save = saveButton(page);
    act(() => {
      save.click();
      save.click();
    });

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent).toHaveLength(1);
  });

  it('after an unclear outcome the ticket is locked; retrying sends the same key and body', async () => {
    const apis = makeApis({
      amendAnswers: [
        { status: 'unclear' },
        { status: 'ok', revision: 2, changed: false, warnings: [] },
      ],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));

    const retry = await within(page).findByRole('button', { name: 'Erneut versuchen' });
    expect(within(page).getByText(/Unklar, ob die Änderung gespeichert ist/)).toBeTruthy();
    // Der Zettel ist gesperrt: Menge, Karte und Bestellart wirken nicht mehr.
    fireEvent.click(moreOf(page));
    expect(within(page).getByText('2')).toBeTruthy();
    fireEvent.click(within(page).getByRole('button', { name: /Abholung/ }));
    fireEvent.click(retry);

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent).toHaveLength(2);
    expect(apis.amendSent[1]).toEqual(apis.amendSent[0]);
  });

  it('after an unclear outcome discarding asks to check first', async () => {
    const apis = makeApis({ amendAnswers: [{ status: 'unclear' }] });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    await within(page).findByRole('button', { name: 'Erneut versuchen' });

    fireEvent.click(within(page).getByRole('button', { name: 'Eingabe verwerfen' }));

    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(within(sheet).getByText(/nachsehen, ob die Änderung schon gilt/)).toBeTruthy();
  });

  it('a retry rejected after an unclear outcome offers only discarding', async () => {
    const apis = makeApis({
      amendAnswers: [
        { status: 'unclear' },
        { status: 'rejected', error: 'not_amendable', paths: [] },
      ],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    fireEvent.click(await within(page).findByRole('button', { name: 'Erneut versuchen' }));

    await within(page).findByText(/Der Server lehnt die Wiederholung ab/);
    expect(within(page).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(within(page).getByRole('button', { name: 'Eingabe verwerfen' })).toBeTruthy();
  });

  it('a key used elsewhere is a safe rejection that asks to reload', async () => {
    const apis = makeApis({
      amendAnswers: [{ status: 'rejected', error: 'idempotency_key_reused', paths: [] }],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));

    expect(
      (
        await within(page).findAllByText(
          /Diese Änderung passt nicht zur Bestellung\. Seite neu laden und erneut versuchen\./,
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it('after a safe rejection one can edit again and the next send has a new key', async () => {
    const apis = makeApis({
      amendAnswers: [
        { status: 'rejected', error: 'item_unavailable', paths: [] },
        { status: 'ok', revision: 2, changed: true, warnings: [] },
      ],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));

    await within(page).findByText(/Nicht gespeichert/);
    fireEvent.click(moreOf(page));
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent).toHaveLength(2);
    expect(apis.amendSent[1]?.idempotency_key).not.toBe(apis.amendSent[0]?.idempotency_key);
    expect(apis.amendSent[1]?.items?.[0]?.quantity).toBe(4);
  });

  it('an order no longer open says so and leads back to the overview', async () => {
    const apis = makeApis({
      details: [detail(), detail({ status: 'delivered', ended_at: '2026-10-06T17:05:00.000Z' })],
      amendAnswers: [{ status: 'rejected', error: 'not_amendable', paths: [] }],
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));

    expect(
      await within(page).findByText(`Nicht gespeichert: Bestellung ${NUMBER} ist nicht mehr offen`),
    ).toBeTruthy();
    // Einmal beim Öffnen, einmal nach der Ablehnung: Der alte Stand gilt nicht mehr.
    await waitFor(() => expect(apis.detailReads()).toBe(2));
    fireEvent.click(within(page).getByRole('button', { name: 'Zur Übersicht' }));

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} ändern` })).toBeNull(),
    );
    expect(apis.amendSent).toHaveLength(1);
    // Das Detailblatt zeigt den echten Stand: Es gibt nichts mehr zu ändern.
    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await waitFor(() =>
      expect(within(dialog).queryByRole('button', { name: 'Ändern' })).toBeNull(),
    );
  });

  it('offline nothing goes out and the button says why', async () => {
    const apis = makeApis();
    const view = renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    view.rerender(
      <OrdersView
        api={apis.api}
        timezone="Europe/Berlin"
        businessDay="2026-10-06"
        onSessionExpired={() => undefined}
        amend={{
          orders: apis.orders,
          ordering: apis.ordering,
          previewDelayMs: 0,
          searchDelayMs: 0,
        }}
        connection="offline"
      />,
    );

    const save = saveButton(page);
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(within(page).getByText(/Offline: Änderung erst mit Verbindung speichern/)).toBeTruthy();
    fireEvent.click(save);
    expect(apis.amendSent).toEqual([]);
  });

  it('with a disturbed server the note names the server, not the connection', async () => {
    const apis = makeApis();
    const view = renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    view.rerender(
      <OrdersView
        api={apis.api}
        timezone="Europe/Berlin"
        businessDay="2026-10-06"
        onSessionExpired={() => undefined}
        amend={{
          orders: apis.orders,
          ordering: apis.ordering,
          previewDelayMs: 0,
          searchDelayMs: 0,
        }}
        connection="degraded"
      />,
    );

    const title = within(page).getByText('Server gestört.');
    expect(title.parentElement?.textContent).toContain(
      'Änderung erst speichern, wenn der Server wieder antwortet',
    );
    expect(title.parentElement?.textContent).not.toContain('mit Verbindung');
  });
});

describe('the announcements', () => {
  function said(): string {
    return screen
      .getAllByRole('status')
      .map((region) => region.textContent)
      .join(' | ');
  }

  it('a recalculated total is said without the amount', async () => {
    renderView(makeApis());
    const page = await openAmend();
    await within(page).findByText(SERVER_TOTAL_TEXT);
    expect(said()).not.toContain('Neue Summe berechnet.');

    await changeAndWaitForTotal(page);

    await waitFor(() => expect(said()).toContain('Neue Summe berechnet.'));
    expect(said()).not.toMatch(/€|39,61/);
  });

  it('below the minimum is said, with that saving still works', async () => {
    const apis = makeApis({
      preview: (draft) =>
        draft.items[0]?.quantity === 3
          ? acceptedDelivery(draft, { ok: false, error: 'below_minimum_order' })
          : acceptedDelivery(draft),
    });
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    await waitFor(() =>
      expect(said()).toContain(
        'Neue Summe berechnet. Unter dem Mindestbestellwert, Speichern geht trotzdem.',
      ),
    );
    expect(said()).not.toMatch(/€/);
  });

  it('a failed preview is said', async () => {
    const apis = makeApis({
      preview: (draft) =>
        draft.items[0]?.quantity === 3 ? { status: 'network' } : acceptedDelivery(draft),
    });
    renderView(apis);
    const page = await openAmend();
    await within(page).findByText(SERVER_TOTAL_TEXT);

    fireEvent.click(moreOf(page));

    await waitFor(() => expect(said()).toContain('Summe gerade nicht verfügbar'));
  });
});

describe('the steps', () => {
  it('the chosen step carries a tick as well, the other one none', async () => {
    renderView(makeApis());
    const page = await openAmend();

    const items = within(page).getByRole('tab', { name: /Artikel/ });
    const address = within(page).getByRole('tab', { name: /Adresse/ });
    expect(items.querySelector('svg')).not.toBeNull();
    expect(address.querySelector('svg')).toBeNull();

    fireEvent.click(address);

    await waitFor(() => expect(address.querySelector('svg')).not.toBeNull());
    expect(items.querySelector('svg')).toBeNull();
  });
});

describe('with a sheet open', () => {
  it('the head of the view is inert as well', async () => {
    renderView(makeApis());
    const page = await openAmend();
    const head = page.querySelector('header');
    expect(head?.hasAttribute('inert')).toBe(false);
    await within(page).findByText(SERVER_TOTAL_TEXT);

    fireEvent.click(within(page).getByRole('button', { name: /Extras und Notiz/ }));

    await waitFor(() => expect(head?.hasAttribute('inert')).toBe(true));
  });

  it('after closing it the head is free again', async () => {
    renderView(makeApis());
    const page = await openAmend();
    fireEvent.click(moreOf(page));
    fireEvent.click(within(page).getByRole('button', { name: 'Abbrechen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
    expect(page.querySelector('header')?.hasAttribute('inert')).toBe(true);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter ändern' }));

    await waitFor(() => expect(page.querySelector('header')?.hasAttribute('inert')).toBe(false));
  });
});

describe('another device saved in between', () => {
  const STALE_TITLE = 'Die Bestellung wurde inzwischen geändert';
  const OTHER = detail({
    current_revision: 2,
    subtotal_cents: 5500,
    total_cents: 5750,
    positions: [
      {
        position_no: 1,
        quantity: 5,
        item_number: '23',
        item_name: 'Pizza Funghi',
        variant_name: 'groß',
        unit_price_cents: 1100,
        line_total_cents: 5500,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
  });

  function staleApis() {
    return makeApis({
      amendAnswers: [
        { status: 'rejected', error: 'revision_changed', paths: [] },
        { status: 'ok', revision: 3, changed: true, warnings: [] },
      ],
    });
  }

  async function runIntoStale(apis: Apis): Promise<HTMLElement> {
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    apis.serveDetail(OTHER);
    fireEvent.click(saveButton(page));
    await within(page).findByText(STALE_TITLE);
    return page;
  }

  it('the first save names the loaded revision', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);

    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]?.expected_revision).toBe(1);
  });

  it('says so, shows what holds now, and keeps the own ticket', async () => {
    const page = await runIntoStale(staleApis());

    expect(within(page).getByText(/Auf einem anderen Gerät wurde gespeichert/)).toBeTruthy();
    expect(
      await within(page).findByText(new RegExp(`Jetzt gilt: Summe ${euro(5750)}`)),
    ).toBeTruthy();
    // Der eigene Zettel steht unverändert da: Menge 3, nicht die 5 des anderen Geräts.
    expect(within(page).getByText('3')).toBeTruthy();
    expect(within(page).queryByRole('button', { name: 'Änderung speichern' })).toBeNull();
  });

  it('the announcement of the current state carries no amount', async () => {
    const page = await runIntoStale(staleApis());
    await within(page).findByText(new RegExp(`Jetzt gilt: Summe ${euro(5750)}`));

    for (const region of [...screen.getAllByRole('status'), ...screen.getAllByRole('alert')]) {
      expect(region.textContent).not.toMatch(/€/);
    }
  });

  it('nothing is discarded unasked: leaving asks first, the own ticket stays until then', async () => {
    const apis = staleApis();
    const page = await runIntoStale(apis);

    fireEvent.click(within(page).getByRole('button', { name: 'Abbrechen' }));

    expect(await screen.findByRole('dialog', { name: 'Änderung verwerfen?' })).toBeTruthy();
    expect(apis.amendSent).toHaveLength(1);
  });

  it('loading the current state takes over its positions and total; saving names the new revision', async () => {
    const apis = staleApis();
    const page = await runIntoStale(apis);

    fireEvent.click(within(page).getByRole('button', { name: 'Aktuellen Stand laden' }));

    await within(page).findByText('5');
    expect(within(page).queryByText(STALE_TITLE)).toBeNull();
    expect(within(page).getByText(new RegExp(`Bisher ${euro(5750)}`))).toBeTruthy();
    expect(saveButton(page).getAttribute('aria-disabled')).toBe('true');

    await changeAndWaitForTotal(page);
    apis.serveDetail(detail({ current_revision: 3, subtotal_cents: 6600, total_cents: 6850 }));
    fireEvent.click(saveButton(page));

    const done = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[1]?.expected_revision).toBe(2);
    expect(apis.amendSent[1]?.idempotency_key).not.toBe(apis.amendSent[0]?.idempotency_key);
    // Die Vorlage des Satzes ist der Stand, auf dem gespeichert wurde, nicht der beim Öffnen.
    const section = done.closest('section');
    if (section === null) throw new Error('Bestätigung fehlt');
    await within(section).findByText(new RegExp(`${euro(5750)} → ${euro(6850)}`));
  });

  it('the state cannot be read: it says so and offers it again, the ticket stays', async () => {
    const apis = staleApis();
    const page = await runIntoStale(apis);
    const inner = apis.ordering.getOrderDetail;
    apis.ordering.getOrderDetail = async () => ({ status: 'network' });

    fireEvent.click(within(page).getByRole('button', { name: 'Aktuellen Stand laden' }));

    expect(
      (await within(page).findAllByText(/Stand gerade nicht abrufbar/)).length,
    ).toBeGreaterThan(0);
    expect(within(page).getByText('3')).toBeTruthy();

    apis.ordering.getOrderDetail = inner;
    fireEvent.click(within(page).getByRole('button', { name: 'Aktuellen Stand laden' }));
    await within(page).findByText('5');
  });

  it('the order has ended meanwhile: it says so and offers the way back', async () => {
    const apis = staleApis();
    const page = await runIntoStale(apis);
    apis.serveDetail(detail({ status: 'delivered', ended_at: '2026-10-06T17:05:00.000Z' }));

    fireEvent.click(within(page).getByRole('button', { name: 'Aktuellen Stand laden' }));

    expect(
      await within(page).findByText(`Nicht gespeichert: Bestellung ${NUMBER} ist nicht mehr offen`),
    ).toBeTruthy();
  });

  it('the detail sheet and the list load anew', async () => {
    const apis = staleApis();
    renderView(apis);
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    const lists = apis.listLoads();
    apis.serveDetail(OTHER);

    fireEvent.click(saveButton(page));
    await within(page).findByText(STALE_TITLE);

    await waitFor(() => expect(apis.listLoads()).toBeGreaterThan(lists));
  });
});

describe('changing the order type', () => {
  it('delivery to pickup: the type goes along, no address', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();

    fireEvent.click(within(page).getByRole('button', { name: 'Abholung' }));
    await within(page).findByText(euro(1999));
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({ order_type: 'pickup' });
    expect(apis.amendSent[0]).not.toHaveProperty('delivery_address');
  });

  it('pickup to takeaway: the type goes along', async () => {
    const apis = makeApis({
      details: [
        detail({
          order_type: 'pickup',
          delivery: null,
          total_cents: 2200,
          customer: PICKUP_CUSTOMER,
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();

    fireEvent.click(within(page).getByRole('button', { name: 'Mitnehmen' }));
    await within(page).findByText(euro(1999));
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({ order_type: 'takeaway' });
  });

  it('pickup to delivery leads to the address step and needs a whole address', async () => {
    const apis = makeApis({
      details: [
        detail({
          order_type: 'pickup',
          delivery: null,
          total_cents: 2200,
          customer: PICKUP_CUSTOMER,
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();

    fireEvent.click(within(page).getByRole('button', { name: 'Lieferung' }));
    fireEvent.click(within(page).getByRole('button', { name: /Weiter/ }));

    expect(
      await within(page).findByRole('heading', { name: 'Adresse für die Lieferung' }),
    ).toBeTruthy();
    expect(within(page).getByText(/Bisher Abholung/)).toBeTruthy();
    expect(saveButton(page).getAttribute('aria-disabled')).toBe('true');
    expect(within(page).getByText(/fehlt noch die Adresse/)).toBeTruthy();

    fireEvent.change(within(page).getByRole('combobox', { name: 'Straße' }), {
      target: { value: 'Neuer Weg (erfunden)' },
    });
    fireEvent.change(within(page).getByRole('textbox', { name: 'Hausnummer' }), {
      target: { value: '5R' },
    });
    fireEvent.change(within(page).getByLabelText('Zone'), { target: { value: PLACE_SOUTH } });
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({
      order_type: 'delivery',
      delivery_address: {
        street: 'Neuer Weg (erfunden)',
        house_number: '5R',
        postal_code: '99902',
        city_district: 'Suedviertel (erfunden)',
      },
    });
  });
});

describe('changing the address', () => {
  async function openAddressStep(page: HTMLElement): Promise<void> {
    fireEvent.click(within(page).getByRole('button', { name: /Ändern: Adresse/ }));
    await within(page).findByRole('heading', { name: 'Adresse ändern' });
  }

  // ADR 0053: Beim Ändern gilt die gespeicherte Zone der Bestellung; wird sie nicht mehr angeboten, wählt die
  // Annahme neu, auch wenn eine andere Zone auf derselben PLZ liegt.
  const NOT_OFFERED_ANY_MORE = {
    places: [
      {
        zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
        name: 'Nordviertel/West (erfunden)',
        postal_code: '99901',
      },
      { zone_id: PLACE_SOUTH, name: 'Nordviertel/Ost (erfunden)', postal_code: '99901' },
    ],
  } as const;
  const WEST = NOT_OFFERED_ANY_MORE.places[0].zone_id;

  it('a zone no longer offered asks to choose the zone anew, then sends the chosen one', async () => {
    const apis = makeApis(NOT_OFFERED_ANY_MORE);
    renderView(apis);
    const page = await openAmend();
    expect(
      within(page).getByText(/Zone neu wählen: Die Zone der Bestellung wird nicht mehr angeboten/),
    ).toBeTruthy();
    await openAddressStep(page);

    const zone = within(page).getByLabelText('Zone');
    if (!(zone instanceof HTMLSelectElement)) throw new Error('Zone ist keine Auswahl');
    expect(zone.value).toBe('');
    const note = within(page).getByText(
      'Die Zone Nordviertel (erfunden) wird nicht mehr angeboten. Bitte die Zone neu wählen.',
    );
    expect(zone.getAttribute('aria-describedby')?.split(' ')).toContain(note.id);

    fireEvent.change(zone, { target: { value: WEST } });
    expect(within(page).queryByText(/wird nicht mehr angeboten/)).toBeNull();
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({
      delivery_address: { postal_code: '99901', city_district: 'Nordviertel/West (erfunden)' },
    });
    expect(JSON.stringify(apis.amendSent[0])).not.toContain(WEST);
  });

  it('only positions changed while the zone is to be chosen: saving is blocked and leads to the address', async () => {
    const apis = makeApis(NOT_OFFERED_ANY_MORE);
    renderView(apis);
    const page = await openAmend();
    fireEvent.click(moreOf(page));

    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBe('true'));
    expect(page.textContent).toContain('Bitte zuerst die Zone neu wählen.');
    fireEvent.click(saveButton(page));

    await within(page).findByRole('heading', { name: 'Adresse ändern' });
    expect(apis.amendSent).toEqual([]);
  });

  it('a new address goes whole with a new place, marked as new on the ticket', async () => {
    const apis = makeApis();
    renderView(apis);
    const page = await openAmend();
    await openAddressStep(page);

    fireEvent.change(within(page).getByRole('textbox', { name: 'Hausnummer' }), {
      target: { value: '9R' },
    });
    fireEvent.change(within(page).getByLabelText('Zone'), { target: { value: PLACE_SOUTH } });

    expect(await within(page).findByText('neu')).toBeTruthy();
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).toMatchObject({
      order_type: 'delivery',
      delivery_address: { street: STREET, house_number: '9R', postal_code: '99902' },
    });
  });

  it('outside the area is visible and nothing is saved', async () => {
    const apis = makeApis({ preview: outsideDelivery });
    renderView(apis);
    const page = await openAmend();
    await openAddressStep(page);
    fireEvent.change(within(page).getByLabelText('Zone'), { target: { value: PLACE_SOUTH } });

    await within(page).findAllByText(/Außerhalb des Liefergebiets/);
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(saveButton(page));

    expect(apis.amendSent).toEqual([]);
  });

  it('a safe rejection outside the area, with the restaurant closed, is named', async () => {
    const apis = makeApis({
      preview: closedDelivery,
      amendAnswers: [{ status: 'rejected', error: 'outside_delivery_area', paths: [] }],
    });
    renderView(apis);
    const page = await openAmend();
    await openAddressStep(page);
    fireEvent.change(within(page).getByLabelText('Zone'), { target: { value: PLACE_SOUTH } });
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));

    expect(
      (await within(page).findAllByText(/Außerhalb des Liefergebiets/)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} geändert` })).toBeNull();
  });

  it('a gap in the address has no step here and points to the detail sheet', async () => {
    const apis = makeApis({
      details: [
        detail({
          delivery_address_pending: true,
          customer: {
            contact_name: NAME,
            contact_phone: null,
            note: null,
            address: {
              street: null,
              house_number: null,
              postal_code: '99901',
              city_district: 'Nordviertel (erfunden)',
              floor: null,
            },
          },
        }),
      ],
    });
    renderView(apis);
    const page = await openAmend();

    expect(within(page).queryByRole('tab', { name: /Adresse/ })).toBeNull();
    expect(within(page).getByText(/Adresse nachtragen: im Detailblatt der Übersicht/)).toBeTruthy();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(apis.amendSent[0]).not.toHaveProperty('delivery_address');
  });
});

describe('the note sheet', () => {
  async function openNote(): Promise<HTMLElement> {
    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Notiz ändern' }));
    return screen.findByRole('dialog', { name: 'Notiz ändern' });
  }

  function field(sheet: HTMLElement): HTMLElement {
    return within(sheet).getByRole('textbox', { name: /Notiz/ });
  }

  function save(sheet: HTMLElement): HTMLElement {
    return within(sheet).getByRole('button', { name: 'Notiz speichern' });
  }

  it('starts with the stored note and saves the new text', async () => {
    const apis = makeApis();
    renderView(apis);
    const sheet = await openNote();

    expect((field(sheet) as HTMLTextAreaElement).value).toBe(NOTE);
    fireEvent.change(field(sheet), { target: { value: '  Zweimal klingeln (erfunden) ' } });
    fireEvent.click(save(sheet));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notiz ändern' })).toBeNull());
    expect(apis.noteSent).toEqual([
      { idempotency_key: expect.any(String), note: 'Zweimal klingeln (erfunden)' },
    ]);
    expect(await screen.findByText(`Notiz von Bestellung ${NUMBER} geändert.`)).toBeTruthy();
  });

  it('an empty field clears the note with null', async () => {
    const apis = makeApis();
    renderView(apis);
    const sheet = await openNote();

    fireEvent.change(field(sheet), { target: { value: '   ' } });
    fireEvent.click(save(sheet));

    await waitFor(() => expect(apis.noteSent).toHaveLength(1));
    expect(apis.noteSent[0]?.note).toBeNull();
  });

  it('a double tap sends once', async () => {
    const apis = makeApis();
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    const button = save(sheet);
    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notiz ändern' })).toBeNull());
    expect(apis.noteSent).toHaveLength(1);
  });

  it('after a key used elsewhere the same text goes with a new key', async () => {
    const apis = makeApis({
      noteAnswers: [
        { status: 'conflict', error: 'idempotency_key_reused' },
        { status: 'ok', changed: true },
      ],
    });
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    fireEvent.click(save(sheet));
    await within(sheet).findAllByText(/Seite neu laden/);
    await within(sheet).findByRole('button', { name: 'Notiz speichern' });
    fireEvent.click(save(sheet));

    await waitFor(() => expect(apis.noteSent).toHaveLength(2));
    expect(apis.noteSent[1]?.idempotency_key).not.toBe(apis.noteSent[0]?.idempotency_key);
  });

  it('after a lost answer the same text goes with the same key, a changed text with a new one', async () => {
    const apis = makeApis({
      noteAnswers: [{ status: 'network' }, { status: 'network' }, { status: 'ok', changed: false }],
    });
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    fireEvent.click(save(sheet));
    await within(sheet).findByText(/Keine Verbindung/);
    fireEvent.click(save(sheet));
    await waitFor(() => expect(apis.noteSent).toHaveLength(2));
    await within(sheet).findByRole('button', { name: 'Notiz speichern' });
    expect(apis.noteSent[1]?.idempotency_key).toBe(apis.noteSent[0]?.idempotency_key);

    fireEvent.change(field(sheet), { target: { value: 'Tor (erfunden)' } });
    fireEvent.click(save(sheet));
    await waitFor(() => expect(apis.noteSent).toHaveLength(3));
    expect(apis.noteSent[2]?.idempotency_key).not.toBe(apis.noteSent[0]?.idempotency_key);
  });

  it('a note no longer changeable closes the sheet with a hint, the text is not saved', async () => {
    const apis = makeApis({ noteAnswers: [{ status: 'conflict', error: 'not_amendable' }] });
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    fireEvent.click(save(sheet));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notiz ändern' })).toBeNull());
    expect(await screen.findByText(/ließ sich nicht mehr ändern/)).toBeTruthy();
  });

  it('a replay mismatch keeps the sheet open and says the text is not saved', async () => {
    const apis = makeApis({ noteAnswers: [{ status: 'conflict', error: 'replay_mismatch' }] });
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    fireEvent.click(save(sheet));

    expect((await within(sheet).findAllByText(/Nicht gespeichert/)).length).toBeGreaterThan(0);
    expect((field(sheet) as HTMLTextAreaElement).value).toBe('Hof (erfunden)');
  });

  it('a key used elsewhere keeps the sheet open and asks to reload', async () => {
    const apis = makeApis({
      noteAnswers: [{ status: 'conflict', error: 'idempotency_key_reused' }],
    });
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Hof (erfunden)' } });

    fireEvent.click(save(sheet));

    expect(
      (
        await within(sheet).findAllByText(
          'Diese Änderung passt nicht zur Bestellung. Seite neu laden und erneut versuchen.',
        )
      ).length,
    ).toBeGreaterThan(0);
    const alerts = within(sheet)
      .getAllByRole('alert')
      .map((alert) => alert.textContent ?? '');
    expect(alerts.some((text) => text.includes('Seite neu laden und erneut versuchen.'))).toBe(
      true,
    );
    expect(within(sheet).queryByText(/Die Notiz wurde inzwischen geändert/)).toBeNull();
    expect((field(sheet) as HTMLTextAreaElement).value).toBe('Hof (erfunden)');
  });

  it('no announcement carries the text', async () => {
    const apis = makeApis();
    renderView(apis);
    const sheet = await openNote();
    fireEvent.change(field(sheet), { target: { value: 'Geheimer Hof (erfunden)' } });

    fireEvent.click(save(sheet));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notiz ändern' })).toBeNull());
    for (const region of screen.getAllByRole('status')) {
      expect(region.textContent).not.toContain('Geheimer Hof');
    }
  });
});

// Ein Pflicht-Hinweis, den „Ändern“ nicht protokollieren konnte, verschwindet nicht: Schließt die Ansicht, bietet ihn das
// Detail wieder an (ADR 0022 Punkt 9). Ist er dort entschieden, kommt er nicht noch einmal.
describe('a reprint notice left open in „Ändern“', () => {
  const NOTICE: ReprintNotice = {
    reason: 'amount',
    from_total_cents: 2450,
    to_total_cents: SERVER_TOTAL,
    notice_seq: 6,
    copies: 'both',
  };
  const OUT = [
    { copy_label: 'station', print: 'out' },
    { copy_label: 'fahrer_kunde', print: 'out' },
  ] as const;

  function savedWithNotice(outcome: ReprintDecisionOutcome, afterwards: OrderDetail) {
    const apis = makeApis({
      details: [
        detail(),
        { ...detail({ total_cents: SERVER_TOTAL }), reprint_notice: NOTICE },
        afterwards,
      ],
      amendAnswers: [
        {
          status: 'ok',
          revision: 2,
          changed: true,
          warnings: [],
          printCopies: [...OUT],
          reprintNotice: NOTICE,
        },
      ],
    });
    const changedBon: OrderChangedBonApi = {
      requestChangedBon: async () => ({ status: 'requested' }),
      recordReprintDecision: async () => outcome,
    };
    renderView(apis, {
      amend: {
        orders: apis.orders,
        ordering: apis.ordering,
        previewDelayMs: 0,
        searchDelayMs: 0,
        changedBon,
      },
    });
    return apis;
  }

  async function decideInAmend(): Promise<void> {
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
  }

  it('two quick back gestures while its notice is open leave the view and the notice in place', async () => {
    savedWithNotice({ status: 'recorded' }, detail({ total_cents: SERVER_TOTAL }));
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    const notice = await screen.findByRole('alertdialog');

    await act(async () => {
      window.history.back();
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    expect(
      screen.getByRole('heading', { name: `Bestellung ${NUMBER} geändert`, hidden: true }),
    ).toBeTruthy();
  });

  it('not recorded there: once the view closes the detail offers it again', async () => {
    savedWithNotice(
      { status: 'not_found' },
      { ...detail({ total_cents: SERVER_TOTAL }), reprint_notice: NOTICE },
    );
    await decideInAmend();
    fireEvent.click(await screen.findByRole('button', { name: 'Weiter' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Zettel von Hand ergänzen' }));

    expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} geändert` })).toBeNull();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
  });

  it('cancelled meanwhile, closed with „Fertig“: the overview says it is cancelled, not „geändert“', async () => {
    savedWithNotice(
      { status: 'refused', error: 'order_cancelled' },
      detail({ total_cents: SERVER_TOTAL }),
    );
    await decideInAmend();
    fireEvent.click(await screen.findByRole('button', { name: 'Weiter' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Fertig' }));

    expect(await screen.findByText(`Bestellung ${NUMBER} ist storniert.`)).toBeTruthy();
    expect(screen.queryByText(`Bestellung ${NUMBER} geändert.`)).toBeNull();
  });

  it('delivered meanwhile, closed with „Fertig“: the overview says it is completed, not „geändert“', async () => {
    savedWithNotice(
      { status: 'refused', error: 'order_ended' },
      detail({ total_cents: SERVER_TOTAL }),
    );
    await decideInAmend();
    fireEvent.click(await screen.findByRole('button', { name: 'Weiter' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Fertig' }));

    expect(await screen.findByText(`Bestellung ${NUMBER} ist abgeschlossen.`)).toBeTruthy();
    expect(screen.queryByText(`Bestellung ${NUMBER} geändert.`)).toBeNull();
  });

  it('left by „Übersicht“ after the choice: the detail asks the server again', async () => {
    const apis = savedWithNotice({ status: 'recorded' }, detail({ total_cents: SERVER_TOTAL }));
    await decideInAmend();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const reads = apis.detailReads();

    const back = document.querySelector<HTMLElement>('[data-amend-back]');
    if (back === null) throw new Error('test: no back button');
    fireEvent.click(back);

    await waitFor(() => expect(apis.detailReads()).toBeGreaterThan(reads));
  });

  // Das Detail meldete den Hinweis noch, als „Ändern“ offen war; gewählt ist er dort. Der Fokus landet nicht im Leeren.
  it('printed there and closed with „Fertig“: the focus stays on the page', async () => {
    savedWithNotice({ status: 'recorded' }, detail({ total_cents: SERVER_TOTAL }));
    const page = await openAmend();
    await changeAndWaitForTotal(page);
    fireEvent.click(saveButton(page));
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Drucken' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    fireEvent.click(await screen.findByRole('button', { name: 'Fertig' }));
    await act(async () => {
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: `Bestellung ${NUMBER} geändert` })).toBeNull(),
    );
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.isConnected).toBe(true);
  });

  it('recorded there: once the view closes the detail does not ask again', async () => {
    const apis = savedWithNotice({ status: 'recorded' }, detail({ total_cents: SERVER_TOTAL }));
    await decideInAmend();
    const reads = apis.detailReads();

    fireEvent.click(await screen.findByRole('button', { name: 'Zettel von Hand ergänzen' }));

    await waitFor(() => expect(apis.detailReads()).toBeGreaterThan(reads));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
