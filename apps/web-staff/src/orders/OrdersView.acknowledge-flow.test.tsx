import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AcknowledgeOrderBody,
  CallbackTicketView,
  OpenOrderListItem,
  OrderDetail,
  OrderListView,
} from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { createNewOrderApi } from '../api/new-order';
import { CHECKED_AT, ticket } from '../callbacks/callback.test-support';
import type { CallbackTicketsView } from '../callbacks/use-callback-tickets';
import { fingerTap, holdPageClock } from '../../test/finger-tap';
import { OrdersView } from './OrdersView';

// Ablauf rund um das Quittieren: solange ein Befehl läuft, zeigt der getippte Knopf „läuft" und alle
// anderen Befehlsknöpfe sind gesperrt — ein Tipp darauf sagt „Bitte warten, ein Befehl läuft.", statt
// still zu verpuffen. Die Antwort eines Befehls schließt nur, was zu ihm gehört; ein Blatt, das
// inzwischen für eine andere Bestellung offen ist, bleibt offen. Nach jedem Befehl wird neu geladen,
// auch wenn gerade ein Abruf läuft; die Antwort des älteren Abrufs überschreibt den neuen Stand nicht.
// Ist unklar, ob ein Befehl angekommen ist (Zeitlimit, Verbindung weg, unlesbare Antwort), sagt die
// Ansicht das ehrlich und lädt neu; ein Hinweis verschwindet, sobald die Liste ihn widerlegt.
// Erfundene, erkennbar unechte Testdaten; die API wird hereingereicht.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

const VOICE_DELIVERY_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000512';
const VOICE_PICKUP_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000513';
const MANUAL_PICKUP_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000514';
const MANUAL_DELIVERY_ID = '0d0d0d0d-0d0d-4d0d-8d0d-000000000515';

function voiceDelivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: VOICE_DELIVERY_ID,
    order_number: '0512',
    order_type: 'delivery',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

function voicePickup(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...voiceDelivery(),
    id: VOICE_PICKUP_ID,
    order_number: '0513',
    order_type: 'pickup',
    contact_name: 'Max Muster (erfunden)',
    total_cents: 895,
    delivery_address: null,
    received_at: '2026-10-06T16:10:00.000Z',
    due_at: null,
    ...overrides,
  };
}

function manualPickup(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...voicePickup(),
    id: MANUAL_PICKUP_ID,
    order_number: '0514',
    channel: 'manual',
    acknowledged: true,
    contact_name: null,
    received_at: '2026-10-06T16:15:00.000Z',
    due_at: null,
    ...overrides,
  };
}

function manualDelivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...voiceDelivery(),
    id: MANUAL_DELIVERY_ID,
    order_number: '0515',
    channel: 'manual',
    acknowledged: true,
    contact_name: 'Familie Beispiel (erfunden)',
    received_at: '2026-10-06T16:20:00.000Z',
    due_at: null,
    ...overrides,
  };
}

function detailOf(item: OpenOrderListItem): OrderDetail {
  const isDelivery = item.order_type === 'delivery';
  const subtotal = isDelivery ? item.total_cents - 350 : item.total_cents;
  return {
    id: item.id,
    order_number: item.order_number,
    order_type: item.order_type,
    status: 'received',
    channel: item.channel,
    acknowledged: item.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: item.business_date,
    received_at: item.received_at,
    due_at: null,
    subtotal_cents: subtotal,
    total_cents: item.total_cents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: subtotal,
        line_total_cents: subtotal,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
    customer: isDelivery
      ? {
          contact_name: item.contact_name,
          contact_phone: '+49 30 23125 013',
          note: null,
          address: {
            street: 'Musterweg',
            house_number: '12',
            postal_code: '99901',
            city_district: null,
            floor: null,
          },
        }
      : null,
    delivery: isDelivery ? { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 } : null,
    ended_at: null,
    reason_code: null,
  };
}

function openList(orders: readonly OpenOrderListItem[]): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [...orders],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };
}

type Answer<T> = T | Promise<T>;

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

// Der Reihe nach; die letzte Antwort gilt für alle weiteren Aufrufe.
function take<T>(answers: Answer<T>[] | undefined, fallback: T): Answer<T> {
  if (answers === undefined || answers.length === 0) return fallback;
  if (answers.length > 1) {
    const first = answers.shift();
    if (first !== undefined) return first;
  }
  return answers[0] ?? fallback;
}

const BEFORE = [voiceDelivery(), voicePickup(), manualPickup(), manualDelivery()];
const AFTER = [
  voiceDelivery({ acknowledged: true }),
  voicePickup(),
  manualPickup(),
  manualDelivery(),
];

interface Routes {
  readonly open?: Answer<ListOrdersResult>[];
  readonly acknowledge?: Answer<OrderCommandResult>[];
  // Je Bestell-ID der Reihe nach; ohne Eintrag gilt das Detail aus BEFORE.
  readonly details?: Readonly<Record<string, Answer<GetOrderDetailResult>[]>>;
}

interface Recorded {
  readonly api: OrdersApi;
  readonly openViews: OrderListView[];
  readonly acknowledges: string[];
  readonly acknowledgeKeys: (string | undefined)[];
  readonly detailCalls: string[];
  readonly otherCommands: string[];
}

function makeApi(routes: Routes = {}): Recorded {
  const openViews: OrderListView[] = [];
  const acknowledges: string[] = [];
  const acknowledgeKeys: (string | undefined)[] = [];
  const detailCalls: string[] = [];
  const otherCommands: string[] = [];
  const details = BEFORE.map((item) => detailOf(item));
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      openViews.push(view);
      return take(routes.open, openList(BEFORE));
    },
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      detailCalls.push(id);
      const order = details.find((d) => d.id === id);
      const fallback: GetOrderDetailResult =
        order === undefined ? { status: 'not_found' } : { status: 'ok', order };
      return take(routes.details?.[id], fallback);
    },
    async advanceOrder(id: string) {
      otherCommands.push(`advance:${id}`);
      return { status: 'ok', changed: true };
    },
    async cancelOrder(id: string) {
      otherCommands.push(`cancel:${id}`);
      return { status: 'ok', changed: true };
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(id: string, body: AcknowledgeOrderBody) {
      acknowledges.push(id);
      acknowledgeKeys.push(body.idempotency_key);
      return take(routes.acknowledge, { status: 'ok', changed: true });
    },
  };
  return { api, openViews, acknowledges, acknowledgeKeys, detailCalls, otherCommands };
}

function renderView(api: OrdersApi) {
  return render(
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={() => undefined}
    />,
  );
}

const ACK = /^Quittieren/;
const DELIVERIES = /^Lieferungen/;
const COUNTER = /^Abholung und Mitnehmen/;
const WAIT_TEXT = 'Bitte warten, ein Befehl läuft.';
const UNCLEAR = /Unklar, ob die Änderung angekommen ist/;
const NOTHING_CHANGED = 'Nichts wurde geändert';

function lane(name: RegExp): HTMLElement {
  return screen.getByRole('region', { name });
}

function rowOf(laneName: RegExp, orderNumber: string): HTMLElement {
  const rows = within(lane(laneName)).getAllByRole('listitem');
  const row = rows.find((li) => (li.textContent ?? '').includes(orderNumber));
  if (row === undefined) throw new Error(`no row for ${orderNumber}`);
  return row;
}

async function ready(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: ACK });
}

function rowAckButton(orderNumber: string): HTMLElement {
  return within(rowOf(ACK, orderNumber)).getByRole('button', { name: /^Quittieren/ });
}

function rowEndButton(laneName: RegExp, orderNumber: string, label: string): HTMLElement {
  return within(rowOf(laneName, orderNumber)).getByRole('button', {
    name: new RegExp(`^${label}\\b`),
  });
}

function nowBarAckButton(): HTMLElement {
  return within(screen.getByRole('region', { name: 'Jetzt' })).getByRole('button', {
    name: /^Quittieren/,
  });
}

function reloadButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Neu laden' });
}

function statusTexts(): string[] {
  return screen.queryAllByRole('status').map((el) => el.textContent ?? '');
}

function alertTexts(): string[] {
  return screen.queryAllByRole('alert').map((el) => el.textContent ?? '');
}

// Gesperrt heißt: echt `disabled` oder `aria-disabled="true"` (dann bleibt er fokussierbar).
function isDisabled(button: HTMLElement): boolean {
  return button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true';
}

function expectBusy(button: HTMLElement): void {
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(isDisabled(button)).toBe(true);
  expect(button.textContent ?? '').toMatch(/läuft/);
}

function expectIdle(button: HTMLElement): void {
  expect(button.getAttribute('aria-busy')).not.toBe('true');
  expect(isDisabled(button)).toBe(false);
  expect(button.textContent ?? '').not.toMatch(/läuft/);
}

// Ein gesperrter Knopf löst nichts aus. Ist er nur `aria-disabled`, verpufft der Tipp nicht still,
// sondern sagt an, warum nichts geschieht.
async function expectBlockedTap(button: HTMLElement, recorded: Recorded): Promise<void> {
  expect(isDisabled(button)).toBe(true);
  const ackCalls = recorded.acknowledges.length;
  const otherCalls = recorded.otherCommands.length;
  fireEvent.click(button);
  if (!button.hasAttribute('disabled')) {
    await waitFor(() => expect(statusTexts().some((t) => t.includes(WAIT_TEXT))).toBe(true));
  }
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByRole('dialog', { name: /stornieren$|nicht zugestellt$/ })).toBeNull();
  expect(recorded.acknowledges).toHaveLength(ackCalls);
  expect(recorded.otherCommands).toHaveLength(otherCalls);
}

async function openSheet(number: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: `Bestellung ${number} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

function sheetOf(number: string): HTMLElement {
  return screen.getByRole('dialog', { name: `Bestellung ${number}` });
}

async function settle(pending: Deferred<OrderCommandResult>, result: OrderCommandResult) {
  await act(async () => {
    pending.resolve(result);
    await pending.promise;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Quittieren läuft: der getippte Knopf', () => {
  it('zeigt in der Zeile „läuft", aria-busy und ist gesperrt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expectBusy(rowAckButton('0512')));
    await settle(pending, { status: 'ok', changed: true });
  });

  it('zeigt in der Jetzt-Leiste „läuft", aria-busy und ist gesperrt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();

    fireEvent.click(nowBarAckButton());

    await waitFor(() => expectBusy(nowBarAckButton()));
    await settle(pending, { status: 'ok', changed: true });
  });

  it('zeigt im Blatt „läuft", aria-busy und ist gesperrt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() =>
      expectBusy(within(sheetOf('0512')).getByRole('button', { name: /^Quittieren/ })),
    );
    await settle(pending, { status: 'ok', changed: true });
  });
});

describe('Quittieren läuft: alle anderen Befehlsknöpfe', () => {
  it('sperrt Quittieren der anderen Zeile, die Leiste und das Beenden — ein Tipp sagt „Bitte warten"', async () => {
    const pending = deferred<OrderCommandResult>();
    const recorded = makeApi({ acknowledge: [pending.promise] });
    renderView(recorded.api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(recorded.acknowledges).toHaveLength(1));

    expect(isDisabled(nowBarAckButton())).toBe(true);
    await expectBlockedTap(rowAckButton('0513'), recorded);
    await expectBlockedTap(rowEndButton(COUNTER, '0514', 'Abgeholt'), recorded);
    await expectBlockedTap(rowEndButton(DELIVERIES, '0515', 'Geliefert'), recorded);

    await settle(pending, { status: 'ok', changed: true });
  });

  it('sperrt im Blatt „Nicht zugestellt" und „Stornieren", solange dort quittiert wird', async () => {
    const pending = deferred<OrderCommandResult>();
    const recorded = makeApi({ acknowledge: [pending.promise] });
    renderView(recorded.api);
    await ready();
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));
    await waitFor(() => expect(recorded.acknowledges).toHaveLength(1));

    await expectBlockedTap(
      within(sheetOf('0512')).getByRole('button', { name: 'Nicht zugestellt' }),
      recorded,
    );
    await expectBlockedTap(
      within(sheetOf('0512')).getByRole('button', { name: 'Stornieren' }),
      recorded,
    );

    await settle(pending, { status: 'ok', changed: true });
  });

  it('macht nach Erfolg alles wieder bedienbar', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [pending.promise],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(isDisabled(rowEndButton(COUNTER, '0514', 'Abgeholt'))).toBe(true));

    await settle(pending, { status: 'ok', changed: true });

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expectIdle(rowAckButton('0513')));
    expectIdle(nowBarAckButton());
    expectIdle(rowEndButton(DELIVERIES, '0512', 'Geliefert'));
    expectIdle(rowEndButton(COUNTER, '0514', 'Abgeholt'));
    fireEvent.click(rowEndButton(COUNTER, '0514', 'Abgeholt'));
    expect(
      await screen.findByRole('alertdialog', { name: 'Bestellung 0514 als abgeholt beenden?' }),
    ).toBeDefined();
  });

  const failures: readonly OrderCommandResult[] = [{ status: 'forbidden' }, { status: 'network' }];
  for (const result of failures) {
    it(`macht nach ${result.status} alles wieder bedienbar`, async () => {
      const pending = deferred<OrderCommandResult>();
      const { api } = makeApi({ acknowledge: [pending.promise] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));
      await waitFor(() => expect(isDisabled(rowEndButton(COUNTER, '0514', 'Abgeholt'))).toBe(true));

      await settle(pending, result);

      await waitFor(() => expect(alertTexts().some((t) => t.includes('0512'))).toBe(true));
      await waitFor(() => expectIdle(rowAckButton('0512')));
      expectIdle(rowAckButton('0513'));
      expectIdle(nowBarAckButton());
      expectIdle(rowEndButton(COUNTER, '0514', 'Abgeholt'));
      fireEvent.click(rowEndButton(COUNTER, '0514', 'Abgeholt'));
      expect(
        await screen.findByRole('alertdialog', { name: 'Bestellung 0514 als abgeholt beenden?' }),
      ).toBeDefined();
    });
  }
});

describe('Antwort auf das Quittieren: nur die eigene Ebene', () => {
  it('öffnet während des Quittierens keine Rückfrage an einer anderen Bestellung, auch nicht mit der Antwort', async () => {
    const pending = deferred<OrderCommandResult>();
    const recorded = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [pending.promise],
    });
    renderView(recorded.api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(recorded.acknowledges).toHaveLength(1));
    await expectBlockedTap(rowEndButton(COUNTER, '0514', 'Abgeholt'), recorded);

    await settle(pending, { status: 'ok', changed: true });

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(recorded.otherCommands).toEqual([]);
  });

  it('lässt das Blatt einer anderen Bestellung offen, wenn die Antwort für die Zeile kommt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [pending.promise],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await openSheet('0514');

    await settle(pending, { status: 'ok', changed: true });

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    const sheet = sheetOf('0514');
    expect(new URLSearchParams(window.location.search).get('order')).toBe(MANUAL_PICKUP_ID);
    expect(sheet.contains(document.activeElement)).toBe(true);
  });

  it('lässt nach Escape und neuem Blatt das neue Blatt offen, wenn die Antwort für das alte kommt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [pending.promise],
    });
    renderView(api);
    await ready();
    const first = await openSheet('0512');
    fireEvent.click(within(first).getByRole('button', { name: /^Quittieren/ }));

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openSheet('0514');

    await settle(pending, { status: 'ok', changed: true });

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    const sheet = sheetOf('0514');
    expect(new URLSearchParams(window.location.search).get('order')).toBe(MANUAL_PICKUP_ID);
    expect(sheet.contains(document.activeElement)).toBe(true);
  });
});

describe('Nach dem Quittieren wird immer neu geladen', () => {
  it('lädt nach dem Quittieren neu, auch wenn gerade ein Abruf läuft, und der ältere Abruf überschreibt nichts', async () => {
    const hanging = deferred<ListOrdersResult>();
    const { api, openViews, acknowledges } = makeApi({
      open: [openList(BEFORE), hanging.promise, openList(AFTER)],
    });
    renderView(api);
    await ready();

    fireEvent.click(reloadButton());
    await waitFor(() => expect(openViews).toHaveLength(2));

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(acknowledges).toHaveLength(1));

    await waitFor(() => expect(openViews).toHaveLength(3));
    await waitFor(() => expect(lane(ACK).textContent ?? '').not.toContain('0512'));

    await act(async () => {
      hanging.resolve(openList(BEFORE));
      await hanging.promise;
    });

    expect(lane(ACK).textContent ?? '').not.toContain('0512');
    expect(lane(DELIVERIES).textContent ?? '').toContain('0512');
  });
});

describe('Hinweis „nicht quittiert" verschwindet mit dem neuen Stand', () => {
  const NOTE = 'Bestellung 0512 ist nicht quittiert.';

  it('nimmt den Hinweis weg, wenn die neu geladene Liste die Bestellung als quittiert führt', async () => {
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [{ status: 'forbidden' }],
    });
    renderView(api);
    await ready();
    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(alertTexts().some((t) => t.includes(NOTE))).toBe(true));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(lane(ACK).textContent ?? '').not.toContain('0512'));
    expect(alertTexts().some((t) => t.includes(NOTE))).toBe(false);
  });

  it('nimmt den Hinweis weg, wenn die Bestellung in der neu geladenen Liste fehlt', async () => {
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList([voicePickup(), manualPickup(), manualDelivery()])],
      acknowledge: [{ status: 'forbidden' }],
    });
    renderView(api);
    await ready();
    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(alertTexts().some((t) => t.includes(NOTE))).toBe(true));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('0512')).toBeNull());
    expect(alertTexts().some((t) => t.includes('0512'))).toBe(false);
  });

  it('nimmt den Hinweis nach einem Zeitlimit weg, wenn das Neuladen zeigt, dass es doch angekommen ist', async () => {
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [{ status: 'timeout' }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(lane(ACK).textContent ?? '').not.toContain('0512'));
    expect(alertTexts().some((t) => t.includes('0512'))).toBe(false);
  });

  it('lässt den Hinweis stehen, solange die neu geladene Liste die Bestellung weiter als unquittiert führt', async () => {
    const { api, openViews } = makeApi({ acknowledge: [{ status: 'forbidden' }] });
    renderView(api);
    await ready();
    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(alertTexts().some((t) => t.includes(NOTE))).toBe(true));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(openViews).toHaveLength(2));
    expect(alertTexts().some((t) => t.includes(NOTE))).toBe(true);
  });
});

describe('Ehrliche Texte, wenn unklar ist, ob das Quittieren ankam', () => {
  const unclear: readonly OrderCommandResult[] = [
    { status: 'timeout' },
    { status: 'error' },
    { status: 'network' },
  ];
  for (const result of unclear) {
    it(`sagt bei ${result.status} nicht „Nichts wurde geändert", sondern „Unklar …" und lädt neu`, async () => {
      const { api, openViews } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));

      await waitFor(() => expect(alertTexts().some((t) => UNCLEAR.test(t))).toBe(true));
      expect(alertTexts().some((t) => t.includes(NOTHING_CHANGED))).toBe(false);
      await waitFor(() => expect(openViews).toHaveLength(2));
    });
  }

  const headline: readonly OrderCommandResult[] = [{ status: 'timeout' }, { status: 'error' }];
  for (const result of headline) {
    it(`behauptet bei ${result.status} nicht „ist nicht quittiert", sondern nennt das Quittieren unklar`, async () => {
      const { api } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));

      await waitFor(() =>
        expect(
          alertTexts().some((t) => t.includes('0512') && t.includes('Quittieren unklar')),
        ).toBe(true),
      );
      expect(alertTexts().some((t) => t.includes('ist nicht quittiert'))).toBe(false);
    });
  }

  it('sagt auch im Blatt bei timeout „Unklar …" statt einer Aufforderung, die nichts klärt', async () => {
    const { api } = makeApi({ acknowledge: [{ status: 'timeout' }] });
    renderView(api);
    await ready();
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));

    const alert = await within(sheetOf('0512')).findByRole('alert');
    expect(alert.textContent ?? '').toMatch(UNCLEAR);
    expect(alert.textContent ?? '').not.toContain(NOTHING_CHANGED);
  });

  const rejected: readonly OrderCommandResult[] = [
    { status: 'forbidden' },
    { status: 'bad_request' },
  ];
  for (const result of rejected) {
    it(`bleibt bei ${result.status} (vom Server abgelehnt) bei „ist nicht quittiert" und „Nichts wurde geändert"`, async () => {
      const { api } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));

      await waitFor(() =>
        expect(alertTexts().some((t) => t.includes('Bestellung 0512 ist nicht quittiert.'))).toBe(
          true,
        ),
      );
      expect(alertTexts().some((t) => t.includes(NOTHING_CHANGED))).toBe(true);
      expect(alertTexts().some((t) => UNCLEAR.test(t))).toBe(false);
    });
  }
});

describe('Scheitert das Quittieren im Blatt, gibt es genau einen Alarm', () => {
  const failures: readonly OrderCommandResult[] = [{ status: 'forbidden' }, { status: 'network' }];
  for (const result of failures) {
    it(`zeigt bei ${result.status} genau ein role="alert" im ganzen Dokument, und zwar im Blatt`, async () => {
      const { api } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();
      const sheet = await openSheet('0512');

      fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));

      await within(sheetOf('0512')).findByRole('alert');
      // Auch inert gemachter Hintergrund zählt: Vorleser kündigen jede Alarm-Region an.
      const alerts = [...document.querySelectorAll('[role="alert"]')].filter(
        (el) => (el.textContent ?? '').trim() !== '',
      );
      expect(alerts).toHaveLength(1);
      expect(sheetOf('0512').contains(alerts[0] ?? null)).toBe(true);
    });
  }
});

describe('Fokus nach dem Quittieren in der Zeile', () => {
  it('setzt den Fokus auf den nächsten „Quittieren"-Knopf der Spalte', async () => {
    const { api } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(lane(ACK).textContent ?? '').not.toContain('0512'));
    await waitFor(() => expect(document.activeElement).toBe(rowAckButton('0513')));
  });

  it('setzt den Fokus nach dem letzten auf Überschrift oder Leertext der Spalte', async () => {
    const onlyOne = [voiceDelivery({ acknowledged: true }), voicePickup(), manualPickup()];
    const none = [
      voiceDelivery({ acknowledged: true }),
      voicePickup({ acknowledged: true }),
      manualPickup(),
    ];
    const { api } = makeApi({ open: [openList(onlyOne), openList(none)] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0513'));

    await waitFor(() => expect(within(lane(ACK)).queryAllByRole('listitem')).toHaveLength(0));
    await waitFor(() => {
      const active = document.activeElement;
      expect(active instanceof HTMLElement && lane(ACK).contains(active)).toBe(true);
      expect(active?.getAttribute('tabindex')).toBe('-1');
      const isHeading = active?.tagName === 'H2' && (active.textContent ?? '') === 'Quittieren';
      const isEmptyText = /Alles quittiert/.test(active?.textContent ?? '');
      expect(isHeading || isEmptyText).toBe(true);
    });
  });
});

// Alle Alarm-Regionen mit Inhalt, auch im inerten Hintergrund: Vorleser kündigen jede an.
function filledAlerts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
    (el) => (el.textContent ?? '').trim() !== '',
  );
}

function stagesText(sheet: HTMLElement): string {
  return within(sheet).getByRole('list', { name: 'Stand der Bestellung' }).textContent ?? '';
}

describe('Unklarer Ausgang im Blatt: das Blatt lädt die Bestellung nach', () => {
  it('zeigt nach timeout „Quittiert" ohne Knopf und ohne Alarm, wenn das neue Detail quittiert ist', async () => {
    const { api, detailCalls } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [{ status: 'timeout' }],
      details: {
        [VOICE_DELIVERY_ID]: [
          { status: 'ok', order: detailOf(voiceDelivery()) },
          { status: 'ok', order: detailOf(voiceDelivery({ acknowledged: true })) },
        ],
      },
    });
    renderView(api);
    await ready();
    const sheet = await openSheet('0512');
    expect(detailCalls).toEqual([VOICE_DELIVERY_ID]);

    fireEvent.click(within(sheet).getByRole('button', { name: ACK }));

    await waitFor(() => expect(detailCalls).toEqual([VOICE_DELIVERY_ID, VOICE_DELIVERY_ID]));
    await waitFor(() => expect(stagesText(sheetOf('0512'))).toContain('Quittiert'));
    expect(stagesText(sheetOf('0512'))).not.toContain('Quittieren');
    expect(within(sheetOf('0512')).queryByRole('button', { name: ACK })).toBeNull();
    expect(filledAlerts()).toHaveLength(0);
  });

  it('lässt nach timeout Alarm und Knopf stehen, wenn das neue Detail weiter unquittiert ist', async () => {
    const { api, detailCalls } = makeApi({ acknowledge: [{ status: 'timeout' }] });
    renderView(api);
    await ready();
    const sheet = await openSheet('0512');
    expect(detailCalls).toEqual([VOICE_DELIVERY_ID]);

    fireEvent.click(within(sheet).getByRole('button', { name: ACK }));

    await waitFor(() => expect(detailCalls).toEqual([VOICE_DELIVERY_ID, VOICE_DELIVERY_ID]));
    await waitFor(() => expect(stagesText(sheetOf('0512'))).toContain('Quittieren'));
    const alert = await within(sheetOf('0512')).findByRole('alert');
    expect(alert.textContent ?? '').toMatch(UNCLEAR);
    expectIdle(within(sheetOf('0512')).getByRole('button', { name: ACK }));
  });
});

// Das Blatt derselben Bestellung wird geöffnet, während das Quittieren läuft, und lädt noch, als der
// Befehl unklar endet: das Nachladen ersetzt dann den ersten Abruf und verhält sich wie ein normaler.
describe('Unklarer Ausgang, während das Blatt derselben Bestellung noch lädt', () => {
  async function openLoadingSheet(number: string): Promise<HTMLElement> {
    fireEvent.click(screen.getByRole('button', { name: `Bestellung ${number} öffnen` }));
    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${number}` });
    const said = within(dialog)
      .getAllByRole('status')
      .map((status) => status.textContent ?? '')
      .join(' ');
    expect(said).toContain('wird geladen');
    return dialog;
  }

  it('zeigt eine Fehlerfläche mit „Erneut versuchen", wenn auch das Nachladen scheitert', async () => {
    const pending = deferred<OrderCommandResult>();
    const firstDetail = deferred<GetOrderDetailResult>();
    const { api, detailCalls } = makeApi({
      acknowledge: [pending.promise],
      details: { [VOICE_DELIVERY_ID]: [firstDetail.promise, { status: 'network' }] },
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await openLoadingSheet('0512');
    await settle(pending, { status: 'timeout' });

    await waitFor(() => expect(detailCalls).toEqual([VOICE_DELIVERY_ID, VOICE_DELIVERY_ID]));
    const sheet = sheetOf('0512');
    await within(sheet).findByRole('button', { name: /Erneut versuchen/ });
    expect(within(sheet).queryByText(/wird geladen/)).toBeNull();
  });

  it('zeigt den nachgeladenen Stand ohne Hänger, wenn das Nachladen gelingt', async () => {
    const pending = deferred<OrderCommandResult>();
    const firstDetail = deferred<GetOrderDetailResult>();
    const { api, detailCalls } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [pending.promise],
      details: {
        [VOICE_DELIVERY_ID]: [
          firstDetail.promise,
          { status: 'ok', order: detailOf(voiceDelivery({ acknowledged: true })) },
        ],
      },
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await openLoadingSheet('0512');
    await settle(pending, { status: 'timeout' });

    await waitFor(() => expect(detailCalls).toEqual([VOICE_DELIVERY_ID, VOICE_DELIVERY_ID]));
    await waitFor(() => expect(stagesText(sheetOf('0512'))).toContain('Quittiert'));
    expect(within(sheetOf('0512')).queryByText(/wird geladen/)).toBeNull();
    expect(within(sheetOf('0512')).queryByRole('button', { name: ACK })).toBeNull();
  });

  it('meldet den Fehler nach dem Schließen als Alarm über der Liste, weil das ladende Blatt ihn nicht zeigen konnte', async () => {
    const pending = deferred<OrderCommandResult>();
    const firstDetail = deferred<GetOrderDetailResult>();
    const { api } = makeApi({
      acknowledge: [pending.promise],
      details: { [VOICE_DELIVERY_ID]: [firstDetail.promise] },
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await openLoadingSheet('0512');
    await settle(pending, { status: 'forbidden' });

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await waitFor(() =>
      expect(filledAlerts().some((el) => (el.textContent ?? '').includes('Bestellung 0512'))).toBe(
        true,
      ),
    );
  });
});

describe('Fehler beim Quittieren, während ein anderes Blatt offen ist', () => {
  const NOTE = 'Bestellung 0512 ist nicht quittiert.';

  it('zeigt den Fehler der Zeile genau einmal und nicht im inerten Hintergrund', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await openSheet('0514');
    await settle(pending, { status: 'forbidden' });

    await waitFor(() => expect(filledAlerts()).toHaveLength(1));
    const [alert] = filledAlerts();
    if (alert === undefined) throw new Error('no alert');
    expect(alert.textContent ?? '').toContain('Bestellung 0512');
    expect(alert.closest('[inert]')).toBeNull();
    expect(alert.closest('[hidden]')).toBeNull();
  });

  it('lässt den Fehler nach Schließen des Blatts stehen, ohne ihn erneut als Alarm einzuhängen', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();
    fireEvent.click(rowAckButton('0512'));
    await openSheet('0514');
    await settle(pending, { status: 'forbidden' });
    await waitFor(() => expect(filledAlerts()).toHaveLength(1));
    const [before] = filledAlerts();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.body.textContent ?? '').toContain(NOTE);
    // Erlaubt: derselbe Alarm-Knoten bleibt, oder der Text steht ohne Alarm-Rolle — nur kein neuer.
    const after = filledAlerts().filter((el) => (el.textContent ?? '').includes('0512'));
    expect(after.every((el) => el === before)).toBe(true);
  });
});

describe('Schließen des Blatts nach gescheitertem Quittieren', () => {
  it('hängt nach Escape keinen neuen Alarm in den Hintergrund', async () => {
    const { api } = makeApi({ acknowledge: [{ status: 'forbidden' }] });
    renderView(api);
    await ready();
    const sheet = await openSheet('0512');
    fireEvent.click(within(sheet).getByRole('button', { name: ACK }));
    await within(sheetOf('0512')).findByRole('alert');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      await Promise.resolve();
    });

    expect(filledAlerts()).toHaveLength(0);
  });
});

describe('Quittieren: Idempotenz-Schlüssel beim neuen Tipp', () => {
  it('schickt nach bad_request einen neuen Schlüssel — der Server hat den alten sicher abgelehnt', async () => {
    const { api, acknowledgeKeys } = makeApi({
      acknowledge: [{ status: 'bad_request' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() =>
      expect(alertTexts().some((t) => t.includes('Bestellung 0512 ist nicht quittiert.'))).toBe(
        true,
      ),
    );
    await waitFor(() => expectIdle(rowAckButton('0512')));
    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(acknowledgeKeys).toHaveLength(2));
    expect(acknowledgeKeys[0]).toEqual(expect.any(String));
    expect(acknowledgeKeys[1]).toEqual(expect.any(String));
    expect(acknowledgeKeys[1]).not.toBe(acknowledgeKeys[0]);
  });

  it('schickt nach key_reused einen neuen Schlüssel — der alte gehört einer anderen Aktion', async () => {
    const { api, acknowledgeKeys } = makeApi({
      acknowledge: [{ status: 'key_reused' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() =>
      expect(alertTexts().some((t) => t.includes('Bestellung 0512 ist nicht quittiert.'))).toBe(
        true,
      ),
    );
    await waitFor(() => expectIdle(rowAckButton('0512')));
    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(acknowledgeKeys).toHaveLength(2));
    expect(acknowledgeKeys[1]).toEqual(expect.any(String));
    expect(acknowledgeKeys[1]).not.toBe(acknowledgeKeys[0]);
  });

  it('schickt nach timeout denselben Schlüssel — vielleicht ist der erste angekommen', async () => {
    const { api, acknowledgeKeys, openViews } = makeApi({
      acknowledge: [{ status: 'timeout' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(alertTexts().some((t) => UNCLEAR.test(t))).toBe(true));
    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expectIdle(rowAckButton('0512')));
    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(acknowledgeKeys).toHaveLength(2));
    expect(acknowledgeKeys[0]).toEqual(expect.any(String));
    expect(acknowledgeKeys[1]).toBe(acknowledgeKeys[0]);
  });
});

// Die Übersicht mit offenen Rückruf-Zetteln; sie stehen zwischen der Leiste „Jetzt“ und den Spalten.
function OverviewWithCallers(props: {
  readonly api: OrdersApi;
  readonly callers: readonly CallbackTicketView[];
}) {
  const nothing = () => undefined;
  const view: CallbackTicketsView = {
    open: props.callers,
    openMore: 0,
    openCount: props.callers.length,
    hidden: new Set(),
    resolved: [],
    fresh: new Set(),
    nowMs: Date.parse(CHECKED_AT),
    unknownSince: null,
    said: null,
    failures: new Map(),
    hasLeft: () => false,
    undoTicket: null,
    markOpened: nothing,
    resolve: nothing,
    undo: nothing,
    commit: nothing,
  };
  const ordering = createNewOrderApi(() => Promise.reject(new Error('fragt hier niemand')));
  return (
    <OrdersView
      api={props.api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={nothing}
      callbacks={{ view, ordering, onTakeOver: () => null }}
    />
  );
}

// Quittiert wird ohne Rückfrage, und die nächste Bestellung rückt an dieselbe Stelle nach.
describe('Schnelle Tipps auf „Quittieren“', () => {
  const HERE = { x: 700, y: 200 };

  it.each([
    { where: 'in der Leiste', detail: 1, button: () => nowBarAckButton() },
    { where: 'in der Leiste', detail: 2, button: () => nowBarAckButton() },
    { where: 'in der Spalte', detail: 1, button: (number: string) => rowAckButton(number) },
  ])(
    'der zweite Tipp $where quittiert die nachgerückte Bestellung nicht (Klick $detail)',
    async ({ detail, button }) => {
      const { api, acknowledges } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
      renderView(api);
      await ready();
      fingerTap(button('0512'), { detail: 1, ...HERE, atMs: 1000 });
      await waitFor(() => expect(nowBarAckButton().textContent).toContain('0513'));

      fingerTap(button('0513'), { detail, ...HERE, atMs: 1300 });
      expectIdle(button('0513'));
      expect(acknowledges).toEqual([VOICE_DELIVERY_ID]);

      // Danach zählt ein Tipp wieder.
      fingerTap(button('0513'), { detail: 1, ...HERE, atMs: 2000 });
      await waitFor(() => expect(acknowledges).toEqual([VOICE_DELIVERY_ID, VOICE_PICKUP_ID]));
    },
  );

  // Mit „Quittieren läuft…“ rutscht der Knopf zur Seite, und unter dem Finger liegt die Zeile, die das Blatt öffnet.
  it('der zweite Tipp öffnet nicht das Blatt der Bestellung, die gerade quittiert wird', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, detailCalls } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();
    fingerTap(rowAckButton('0512'), { detail: 1, ...HERE, atMs: 1000 });
    expectBusy(rowAckButton('0512'));
    const open = screen.getByRole('button', { name: 'Bestellung 0512 öffnen' });
    fingerTap(open, { detail: 1, ...HERE, atMs: 1200 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(detailCalls).toEqual([]);

    // Danach öffnet ein Tipp sie wieder.
    fingerTap(open, { detail: 1, ...HERE, atMs: 1800 });
    expect(screen.getByRole('dialog', { name: 'Bestellung 0512' })).not.toBeNull();
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });

  const QUEUE = [1, 2, 3, 4, 5, 6].map((n) =>
    voicePickup({ id: `0d0d0d0d-0d0d-4d0d-8d0d-00000000060${n}`, order_number: `060${n}` }),
  );
  // Die Liste, nachdem die ersten `done` quittiert sind.
  const queueAfter = (done: number, orders = QUEUE) =>
    openList(orders.map((order, index) => ({ ...order, acknowledged: index < done })));

  // Rund zwei Tipps je Sekunde, unregelmäßig wie von Hand; die neue Liste steht je 120 ms nach dem Tipp da. Am Rechner
  // zählt der Browser so zügige Klicks als eine Folge.
  it.each([
    { by: 'mit dem Finger', detailOf: () => 1 },
    { by: 'mit der Maus', detailOf: (index: number) => index + 1 },
  ])('zügiges Quittieren im eigenen Takt lässt keinen Tipp aus ($by)', async ({ detailOf }) => {
    const setClock = holdPageClock();
    const { api, acknowledges } = makeApi({ open: QUEUE.map((_, done) => queueAfter(done)) });
    renderView(api);
    await ready();

    let atMs = 1000;
    const pauses = [430, 570, 500, 440, 560];
    for (const [index, pauseMs] of pauses.entries()) {
      setClock(atMs);
      fingerTap(nowBarAckButton(), { detail: detailOf(index), ...HERE, atMs });
      setClock(atMs + 120);
      await waitFor(() => expect(nowBarAckButton().textContent).toContain(`060${index + 2}`));
      atMs += pauseMs;
    }
    expect(acknowledges).toEqual(QUEUE.slice(0, -1).map((order) => order.id));
  });

  // Der Server bestätigt, die neue Liste braucht noch: Der erste Tipp ist längst vorbei, wenn die nächste nachrückt.
  async function acknowledgeFirstWithLateList(setClock: (atMs: number) => void) {
    const late = deferred<ListOrdersResult>();
    const recorded = makeApi({ open: [queueAfter(0), late.promise] });
    renderView(recorded.api);
    await ready();
    setClock(1000);
    fingerTap(nowBarAckButton(), { detail: 1, ...HERE, atMs: 1000 });
    setClock(1200);
    await waitFor(() => expect(recorded.openViews).toHaveLength(2));
    await waitFor(() => expectIdle(nowBarAckButton()));
    setClock(2000);
    await act(async () => {
      late.resolve(queueAfter(1));
      await late.promise;
    });
    expect(nowBarAckButton().textContent).toContain('0602');
    return recorded;
  }

  it('gleich nach einer späten Liste quittiert ein Tipp nicht, was gerade nachrückte', async () => {
    const { acknowledges } = await acknowledgeFirstWithLateList(holdPageClock());
    fingerTap(nowBarAckButton(), { detail: 1, ...HERE, atMs: 2100 });
    expectIdle(nowBarAckButton());
    expect(acknowledges).toEqual([QUEUE[0]?.id]);

    fingerTap(nowBarAckButton(), { detail: 1, ...HERE, atMs: 2600 });
    await waitFor(() => expect(acknowledges).toEqual([QUEUE[0]?.id, QUEUE[1]?.id]));
  });

  // Zeile für Zeile: Der Finger zielt auf die zweite Zeile, da rutscht die Spalte hoch, und dort steht die dritte.
  it('trifft beim Abarbeiten der Spalte nicht die Zeile, die gerade hochrutscht', async () => {
    const { acknowledges } = await acknowledgeFirstWithLateList(holdPageClock());
    const secondRow = { ...HERE, y: HERE.y + 70 };
    fingerTap(rowAckButton('0603'), { detail: 1, ...secondRow, atMs: 2100 });
    expectIdle(rowAckButton('0603'));
    expect(acknowledges).toEqual([QUEUE[0]?.id]);

    // Andere Knöpfe rutschen nicht mit und wirken sofort.
    fingerTap(screen.getByRole('button', { name: 'Bestellung 0604 öffnen' }), {
      detail: 1,
      x: 300,
      y: secondRow.y,
      atMs: 2150,
    });
    expect(screen.getByRole('dialog', { name: 'Bestellung 0604' })).not.toBeNull();
  });

  // Der Abschnitt „Zurückrufen“ steht über der Spalte: Fällt dort ein Zettel weg, rutschen alle Zeilen hoch.
  it('trifft nicht die falsche Zeile, wenn darüber ein Rückruf wegfällt', async () => {
    const setClock = holdPageClock();
    const { api, acknowledges } = makeApi({ open: [queueAfter(0)] });
    const view = render(<OverviewWithCallers api={api} callers={[ticket(1), ticket(2)]} />);
    await ready();
    setClock(2000);
    view.rerender(<OverviewWithCallers api={api} callers={[ticket(2)]} />);
    fingerTap(rowAckButton('0602'), { detail: 1, ...HERE, atMs: 2100 });
    expectIdle(rowAckButton('0602'));
    expect(acknowledges).toEqual([]);

    fingerTap(rowAckButton('0602'), { detail: 1, ...HERE, atMs: 2600 });
    await waitFor(() => expect(acknowledges).toEqual([QUEUE[1]?.id]));
  });

  it('eine neue Bestellung hinter den wartenden nimmt keinen Tipp weg', async () => {
    const setClock = holdPageClock();
    const { api, acknowledges, openViews } = makeApi({
      open: [queueAfter(0, QUEUE.slice(0, 2)), queueAfter(0, QUEUE.slice(0, 3))],
    });
    renderView(api);
    await ready();
    setClock(2000);
    fireEvent.click(reloadButton());
    await waitFor(() => expect(openViews).toHaveLength(2));
    await screen.findByRole('button', { name: 'Bestellung 0603 öffnen' });
    fingerTap(nowBarAckButton(), { detail: 1, ...HERE, atMs: 2100 });
    await waitFor(() => expect(acknowledges).toEqual([QUEUE[0]?.id]));
  });

  it('die erste Bestellung nach der Ruhe quittiert niemand, bevor er sie sehen konnte', async () => {
    const setClock = holdPageClock();
    const { api, acknowledges, openViews } = makeApi({
      open: [openList([manualPickup()]), openList([manualPickup(), voicePickup()])],
    });
    renderView(api);
    await screen.findByRole('button', { name: 'Bestellung 0514 öffnen' });
    setClock(2000);
    fireEvent.click(reloadButton());
    await waitFor(() => expect(openViews).toHaveLength(2));
    await screen.findByRole('button', { name: 'Bestellung 0513 öffnen' });
    fingerTap(nowBarAckButton(), { detail: 1, ...HERE, atMs: 2100 });
    expectIdle(nowBarAckButton());
    expect(acknowledges).toEqual([]);
  });
});
