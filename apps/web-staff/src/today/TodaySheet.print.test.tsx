import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  type OrderDetail,
  type OrderHistoryResponse,
  type RequestReprintBody,
} from '@fluvo/schemas';
import type { GetOrderDetailResult, GetOrderHistoryResult, TodaySheetApi } from '../api/orders';
import type { OrderReprintApi, ReprintOutcome } from '../api/order-reprint';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { recordLiveTexts } from '../../test/live-regions';
import { TodaySheet } from './TodaySheet';

// Abschnitt „Ausdrucken“ im Detailblatt der Seite „Heute“ (FA-06 4d, Prototyp annahme-heute `printHtml`): je
// Bon-Exemplar ein Knopf, der sofort und ohne Rückfrage einen Nachdruck anfordert. Gesperrt bleibt ein Knopf
// antippbar und nennt seinen Grund. Erfolg heißt nur „angefordert“: Den Druckzustand kennt die App hier nicht.
// Je Tipp ein neuer Idempotenz-Schlüssel; nur bei unklarem Ausgang bleibt er für das Exemplar stehen. Erfundene
// Testdaten.

const TIMEZONE = 'Europe/Berlin';
const PICKUP_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000861';
const DELIVERY_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000862';
const OTHER_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000863';

function detail(overrides: Partial<OrderDetail>): OrderDetail {
  return OrderDetailSchema.parse({
    id: PICKUP_ID,
    order_number: '8601',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 1250,
    total_cents: 1250,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1250,
        line_total_cents: 1250,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: 'Max Muster (erfunden)',
      contact_phone: '+49 30 23125 861',
      note: null,
      address: null,
    },
    delivery: null,
    ended_at: null,
    reason_code: null,
    ...overrides,
  });
}

const PICKUP = detail({});
const TAKEAWAY = detail({ order_type: 'takeaway', order_number: '8604' });
const DELIVERY = detail({
  id: DELIVERY_ID,
  order_number: '8602',
  order_type: 'delivery',
  total_cents: 1600,
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  customer: {
    contact_name: 'Büro Probe (erfunden)',
    contact_phone: '+49 30 23125 862',
    note: null,
    address: {
      street: 'Probeweg (erfunden)',
      house_number: '3',
      postal_code: '99901',
      city_district: null,
      floor: null,
    },
  },
});
const CANCELLED = detail({
  status: 'cancelled',
  ended_at: '2026-10-06T15:55:00.000Z',
  reason_code: 'kunde_abgesagt',
});
const UNACKNOWLEDGED = detail({ channel: 'voice', acknowledged: false });

const HISTORY: OrderHistoryResponse = OrderHistoryResponseSchema.parse({
  entries: [
    {
      type: 'order.created',
      occurred_at: '2026-10-06T15:40:00.000Z',
      actor_kind: 'staff',
      reason_code: null,
      channel: 'manual',
      manual_total: false,
    },
  ],
  omitted: 0,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const TEXT = {
  hint: 'Nur das getippte Exemplar kommt aus dem Drucker.',
  offline: 'Keine Verbindung. Drucken geht wieder, sobald die Verbindung zurück ist.',
  degraded: 'Server gestört. Drucken geht wieder, sobald der Server antwortet.',
  cancelled: 'Storniert, deshalb kein Bon. Die Küche könnte ihn für eine offene Bestellung halten.',
  notAcknowledged:
    'Noch nicht quittiert. Erst in der Übersicht quittieren. Kommt dann kein Bon, hier noch einmal drucken.',
  noPrinter: 'Kein Drucker eingerichtet. Bitte den Inhaber ansprechen.',
  copyBusy: 'Dieses Exemplar wartet schon auf den Drucker.',
  rateLimited: 'Zu viele Druckaufträge kurz hintereinander. Bitte einen Moment warten.',
  failed: 'Drucken hat nicht geklappt. Bitte noch einmal versuchen.',
  unclear: 'Unklar, ob der Druckauftrag angekommen ist. Kommt kein Bon, bitte noch einmal tippen.',
} as const;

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

type Answer = ReprintOutcome | Promise<ReprintOutcome>;

interface Call {
  readonly orderId: string;
  readonly body: RequestReprintBody;
}

// Antworten der Reihe nach; die letzte gilt für alle weiteren Anfragen.
function reprintApi(answers: Answer[] = [{ status: 'requested' }]) {
  const calls: Call[] = [];
  const queue = [...answers];
  const api: OrderReprintApi = {
    requestReprint(orderId, body) {
      calls.push({ orderId, body });
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return Promise.resolve(next ?? { status: 'requested' });
    },
  };
  return { api, calls };
}

function sheetApi(order: OrderDetail, detailAnswers: GetOrderDetailResult[] = []) {
  const detailIds: string[] = [];
  const historyIds: string[] = [];
  const queue = [...detailAnswers];
  const api: TodaySheetApi = {
    async getOrderDetail(id) {
      detailIds.push(id);
      return queue.shift() ?? { status: 'ok', order };
    },
    async getOrderHistory(id): Promise<GetOrderHistoryResult> {
      historyIds.push(id);
      return { status: 'ok', history: HISTORY };
    },
  };
  return { api, detailIds, historyIds };
}

interface RenderOpts {
  readonly order?: OrderDetail;
  readonly answers?: Answer[];
  readonly detailAnswers?: GetOrderDetailResult[];
  readonly connection?: ConnectionStatus;
  readonly onSessionExpired?: () => void;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function renderSheet(opts: RenderOpts = {}) {
  const order = opts.order ?? PICKUP;
  const sheet = sheetApi(order, opts.detailAnswers);
  const reprint = reprintApi(opts.answers);
  const wait = vi.fn(opts.wait ?? (() => Promise.resolve()));
  const props = {
    api: sheet.api,
    orderNumber: order.order_number,
    timezone: TIMEZONE,
    onClose: () => undefined,
    onSessionExpired: opts.onSessionExpired ?? (() => undefined),
    onEditInOverview: () => undefined,
    reprintApi: reprint.api,
    reprintWait: wait,
  };
  const utils = render(
    <TodaySheet {...props} orderId={order.id} connection={opts.connection ?? 'online'} />,
  );
  const rerender = (next: { orderId?: string; connection?: ConnectionStatus }) =>
    utils.rerender(
      <TodaySheet
        {...props}
        orderId={next.orderId ?? order.id}
        connection={next.connection ?? opts.connection ?? 'online'}
      />,
    );
  return { ...sheet, ...reprint, wait, unmount: utils.unmount, rerender };
}

async function printRegion(order: OrderDetail = PICKUP): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${order.order_number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return within(dialog).getByRole('region', { name: 'Ausdrucken' });
}

function button(region: HTMLElement, name: string | RegExp): HTMLElement {
  return within(region).getByRole('button', { name });
}

// Die Status-Region des Abschnitts (für Ansagen); sichtbare Notizen stehen außerhalb davon.
function statusOf(region: HTMLElement): HTMLElement {
  return within(region).getByRole('status');
}

function tap(element: HTMLElement) {
  fireEvent.click(element, { detail: 1 });
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TodaySheet „Ausdrucken“: Aufbau', () => {
  it('steht als Abschnitt mit Überschrift „Ausdrucken“ unter dem Stand und über dem Verlauf', async () => {
    renderSheet();

    const region = await printRegion();
    const dialog = screen.getByRole('dialog');
    const stand = dialog.querySelector('.st');
    const history = within(dialog).getByRole('region', { name: 'Verlauf' });
    if (stand === null) throw new Error('Stand fehlt');

    expect(within(region).getByRole('heading', { level: 3, name: 'Ausdrucken' })).toBeDefined();
    expect(stand.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('erscheint erst, wenn das Detail geladen ist', async () => {
    const pending = deferred<GetOrderDetailResult>();
    const sheet = sheetApi(PICKUP);
    const getDetail = vi.spyOn(sheet.api, 'getOrderDetail').mockReturnValueOnce(pending.promise);
    render(
      <TodaySheet
        api={sheet.api}
        orderId={PICKUP.id}
        orderNumber={PICKUP.order_number}
        timezone={TIMEZONE}
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        reprintApi={reprintApi().api}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 8601' });
    expect(getDetail).toHaveBeenCalled();
    expect(within(dialog).queryByRole('region', { name: 'Ausdrucken' })).toBeNull();

    await act(async () => {
      pending.resolve({ status: 'ok', order: PICKUP });
      await pending.promise;
    });

    expect(await within(dialog).findByRole('region', { name: 'Ausdrucken' })).toBeDefined();
  });

  it('fehlt, wenn das Detail nicht geladen werden konnte', async () => {
    renderSheet({ detailAnswers: [{ status: 'network' }] });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 8601' });
    await within(dialog).findByRole('heading', { level: 3, name: 'Keine Verbindung.' });

    expect(within(dialog).queryByRole('region', { name: 'Ausdrucken' })).toBeNull();
  });

  it('bietet bei Lieferung „Station drucken“ und „Fahrer/Kunde drucken“ mit dem Hinweis an', async () => {
    renderSheet({ order: DELIVERY });

    const region = await printRegion(DELIVERY);
    const names = within(region)
      .getAllByRole('button')
      .map((b) => (b.textContent ?? '').trim());

    expect(names).toEqual(['Station drucken', 'Fahrer/Kunde drucken']);
    expect(within(region).getByText(TEXT.hint)).toBeDefined();
  });

  it.each([
    ['Abholung', PICKUP],
    ['Mitnahme', TAKEAWAY],
  ])('bietet bei %s genau einen Knopf „Bon drucken“ ohne Hinweis an', async (_name, order) => {
    renderSheet({ order });

    const region = await printRegion(order);
    const names = within(region)
      .getAllByRole('button')
      .map((b) => (b.textContent ?? '').trim());

    expect(names).toEqual(['Bon drucken']);
    expect(within(region).queryByText(TEXT.hint)).toBeNull();
  });

  it('hält die Status-Region schon beim Öffnen leer im Baum', async () => {
    renderSheet();

    const region = await printRegion();

    expect((statusOf(region).textContent ?? '').trim()).toBe('');
  });

  it('nutzt echte Knöpfe, die per Tastatur auslösen', async () => {
    const { calls } = renderSheet();
    const region = await printRegion();
    const print = button(region, 'Bon drucken');

    expect(print.tagName).toBe('BUTTON');
    expect(print.getAttribute('type')).toBe('button');
    expect(print.hasAttribute('disabled')).toBe(false);
    print.focus();
    // Enter und Leertaste lösen an einem Knopf einen Klick ohne Zeiger aus (detail 0).
    fireEvent.click(print, { detail: 0 });

    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it('hält den Fokus-Einschluss des Blatts mit den Druck-Knöpfen intakt', async () => {
    renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);
    const dialog = screen.getByRole('dialog');
    const station = button(region, 'Station drucken');
    const close = within(dialog).getByRole('button', { name: 'Schließen' });

    // Umschalt+Tab vom ersten Knopf landet auf dem letzten des Blatts, Tab dort wieder auf dem ersten.
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    const last = document.activeElement;
    expect(dialog.contains(last)).toBe(true);
    expect(last).not.toBe(close);
    station.focus();
    expect(document.activeElement).toBe(station);
  });
});

describe('TodaySheet „Ausdrucken“: Anfordern', () => {
  it('fordert mit einem Tipp sofort und ohne Rückfrage genau das getippte Exemplar an', async () => {
    const { calls } = renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Station drucken'));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.orderId).toBe(DELIVERY_ID);
    expect(calls[0]?.body.copy_label).toBe('station');
    expect(calls[0]?.body.idempotency_key).toMatch(UUID);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('fordert „Fahrer/Kunde“ einzeln an, nie beide Exemplare auf einmal', async () => {
    const { calls } = renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Fahrer/Kunde drucken'));

    await waitFor(() => expect(calls).toHaveLength(1));
    await settle();
    expect(calls.map((c) => c.body.copy_label)).toEqual(['fahrer_kunde']);
  });

  it('fordert bei Abholung das einzelne Exemplar an', async () => {
    const { calls } = renderSheet();
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body.copy_label).toBe('single');
  });

  it('sperrt während der Anfrage nur diesen Knopf, beschriftet ihn und sendet beim zweiten Tipp nichts', async () => {
    const pending = deferred<ReprintOutcome>();
    const { calls } = renderSheet({
      order: DELIVERY,
      answers: [pending.promise, { status: 'requested' }],
    });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Station drucken'));
    const busy = await within(region).findByRole('button', { name: 'Station wird angefordert' });

    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(false);
    tap(busy);
    await settle();
    expect(calls).toHaveLength(1);

    // Das andere Exemplar bleibt bedienbar.
    const other = button(region, 'Fahrer/Kunde drucken');
    expect(other.getAttribute('aria-disabled')).toBeNull();
    tap(other);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.body.copy_label).toBe('fahrer_kunde');

    await act(async () => {
      pending.resolve({ status: 'requested' });
      await pending.promise;
    });
    expect(button(region, 'Station drucken').getAttribute('aria-disabled')).toBeNull();
  });

  it('nennt beim Bon „Bon wird angefordert“, solange die Anfrage läuft', async () => {
    const pending = deferred<ReprintOutcome>();
    renderSheet({ answers: [pending.promise] });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    expect(
      await within(region).findByRole('button', { name: 'Bon wird angefordert' }),
    ).toBeDefined();
    await act(async () => {
      pending.resolve({ status: 'requested' });
      await pending.promise;
    });
  });

  it('nennt bei „Fahrer/Kunde“ „Fahrer/Kunde wird angefordert“, solange die Anfrage läuft', async () => {
    const pending = deferred<ReprintOutcome>();
    renderSheet({ order: DELIVERY, answers: [pending.promise] });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Fahrer/Kunde drucken'));

    expect(
      await within(region).findByRole('button', { name: 'Fahrer/Kunde wird angefordert' }),
    ).toBeDefined();
    await act(async () => {
      pending.resolve({ status: 'requested' });
      await pending.promise;
    });
  });

  it('sagt beim zweiten Tipp während der Anfrage, dass schon angefordert wird', async () => {
    const pending = deferred<ReprintOutcome>();
    renderSheet({ answers: [pending.promise] });
    const region = await printRegion();
    tap(button(region, 'Bon drucken'));
    const busy = await within(region).findByRole('button', { name: 'Bon wird angefordert' });

    tap(busy);

    await waitFor(() => expect(statusOf(region).textContent).toBe('Bon wird angefordert.'));
    await act(async () => {
      pending.resolve({ status: 'requested' });
      await pending.promise;
    });
  });
});

describe('TodaySheet „Ausdrucken“: Erfolg', () => {
  it.each([
    ['Station drucken', 'Station angefordert', DELIVERY],
    ['Fahrer/Kunde drucken', 'Fahrer/Kunde angefordert', DELIVERY],
    ['Bon drucken', 'Bon angefordert', PICKUP],
  ])('sagt nach „%s“ „%s“ an und zeigt es als Notiz', async (name, title, order) => {
    renderSheet({ order });
    const region = await printRegion(order);

    tap(button(region, name));

    await waitFor(() =>
      expect(statusOf(region).textContent).toBe(
        `${title}. Der Bon druckt, sobald der Drucker ihn abholt.`,
      ),
    );
    const note = within(region).getByText(title, { selector: 'b' }).closest('.note');
    expect(note?.textContent).toContain('Der Bon druckt, sobald der Drucker ihn abholt.');
    expect(statusOf(region).contains(note ?? null)).toBe(false);
  });

  it('behauptet nie „gedruckt“', async () => {
    renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Station drucken'));

    await waitFor(() => expect(statusOf(region).textContent).toMatch(/angefordert/));
    expect(region.textContent ?? '').not.toMatch(/gedruckt/i);
  });

  it('lässt den Fokus auf dem getippten Knopf und gibt ihn wieder frei', async () => {
    renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);
    const station = button(region, 'Station drucken');
    station.focus();

    tap(station);
    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Station angefordert/));

    expect(document.activeElement).toBe(station);
    expect(station.isConnected).toBe(true);
    expect(station.getAttribute('aria-disabled')).toBeNull();
    expect((station.textContent ?? '').trim()).toBe('Station drucken');
  });

  it('lädt weder Detail noch Verlauf neu, weil der Verlauf Nachdrucke nicht zeigt', async () => {
    const { detailIds, historyIds } = renderSheet();
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));

    expect(detailIds).toHaveLength(1);
    expect(historyIds).toHaveLength(1);
  });
});

describe('TodaySheet „Ausdrucken“: gesperrt mit Grund', () => {
  it.each([
    ['offline', TEXT.offline],
    ['degraded', TEXT.degraded],
  ] as const)(
    'ohne Verbindung (%s): Knöpfe antippbar, Grund sichtbar, nichts gesendet',
    async (connection, reason) => {
      const { calls } = renderSheet({ order: DELIVERY, connection });
      const region = await printRegion(DELIVERY);
      const why = within(region).getByText(reason);

      for (const name of ['Station drucken', 'Fahrer/Kunde drucken']) {
        const b = button(region, name);
        expect(b.getAttribute('aria-disabled')).toBe('true');
        expect(b.hasAttribute('disabled')).toBe(false);
        expect(b.getAttribute('aria-describedby')).toBe(why.id);
        tap(b);
      }
      await settle();

      expect(calls).toHaveLength(0);
      expect(statusOf(region).textContent).toBe(reason);
    },
  );

  it('sperrt eine stornierte Bestellung mit Grund', async () => {
    const { calls } = renderSheet({ order: CANCELLED });
    const region = await printRegion(CANCELLED);
    const why = within(region).getByText(TEXT.cancelled);
    const print = button(region, 'Bon drucken');

    expect(print.getAttribute('aria-disabled')).toBe('true');
    expect(print.getAttribute('aria-describedby')).toBe(why.id);
    tap(print);
    await settle();

    expect(calls).toHaveLength(0);
    expect(statusOf(region).textContent).toBe(TEXT.cancelled);
  });

  it('sperrt eine noch nicht quittierte Bestellung schon vorab mit Grund', async () => {
    const { calls } = renderSheet({ order: UNACKNOWLEDGED });
    const region = await printRegion(UNACKNOWLEDGED);
    const why = within(region).getByText(TEXT.notAcknowledged);
    const print = button(region, 'Bon drucken');

    expect(print.getAttribute('aria-disabled')).toBe('true');
    expect(print.getAttribute('aria-describedby')).toBe(why.id);
    tap(print);
    await settle();

    expect(calls).toHaveLength(0);
    expect(statusOf(region).textContent).toBe(TEXT.notAcknowledged);
  });

  it('verlangt bei einer ohne Quittieren beendeten Bestellung kein Quittieren mehr', async () => {
    const ended: OrderDetail = { ...UNACKNOWLEDGED, status: 'handed_over' };
    renderSheet({ order: ended });
    const region = await printRegion(ended);

    expect(
      within(region).getByText('Ohne Quittieren beendet, deshalb kein Nachdruck.'),
    ).toBeDefined();
  });

  it('nennt ohne Verbindung den Verbindungsgrund vor dem Storno', async () => {
    renderSheet({ order: CANCELLED, connection: 'offline' });
    const region = await printRegion(CANCELLED);

    expect(within(region).getByText(TEXT.offline)).toBeDefined();
    expect(within(region).queryByText(TEXT.cancelled)).toBeNull();
  });

  it('zeigt ohne Sperre keinen Grund und kein aria-describedby', async () => {
    renderSheet({ connection: 'checking' });
    const region = await printRegion();
    const print = button(region, 'Bon drucken');

    expect(print.getAttribute('aria-disabled')).toBeNull();
    expect(print.getAttribute('aria-describedby')).toBeNull();
    expect(region.querySelector('.blocked')).toBeNull();
  });

  it('sperrt, sobald die Verbindung während des offenen Blatts wegfällt', async () => {
    const { calls, rerender } = renderSheet();
    const region = await printRegion();

    rerender({ connection: 'offline' });
    tap(button(region, 'Bon drucken'));
    await settle();

    expect(calls).toHaveLength(0);
    expect(within(region).getByText(TEXT.offline, { selector: '.blocked' })).toBeDefined();
  });
});

describe('TodaySheet „Ausdrucken“: Ablehnungen', () => {
  it.each([
    ['no_printer', TEXT.noPrinter],
    ['reprint_copy_busy', TEXT.copyBusy],
    ['not_acknowledged', TEXT.notAcknowledged],
    ['copy_not_for_order_type', TEXT.failed],
    ['replay_mismatch', TEXT.failed],
    ['idempotency_key_reused', TEXT.failed],
  ] as const)('zeigt und sagt bei %s den Grund', async (error, text) => {
    renderSheet({ answers: [{ status: 'refused', error }] });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(statusOf(region).textContent).toBe(text));
    const note = within(region).getByText(text, { selector: '.print__notes *' });
    expect(statusOf(region).contains(note)).toBe(false);
  });

  it.each([
    ['429', { status: 'rate_limited', retryAfterSeconds: 7 }, TEXT.rateLimited],
    ['400/403', { status: 'rejected' }, TEXT.failed],
    ['5xx oder fremde Antwort', { status: 'unclear', cause: 'server' }, TEXT.unclear],
    ['Netzausfall', { status: 'unclear', cause: 'connection' }, TEXT.offline],
  ] as const)('zeigt und sagt bei %s den passenden Text', async (_name, outcome, text) => {
    renderSheet({ answers: [outcome] });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(statusOf(region).textContent).toBe(text));
    expect(within(region).getByText(text, { selector: '.print__notes *' })).toBeDefined();
  });

  it.each([
    ['5xx oder fremde Antwort', [{ status: 'unclear', cause: 'server' }]],
    [
      '„läuft gerade“ nach dem letzten Versuch',
      [
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
      ],
    ],
  ] as const)(
    'behauptet bei offenem Ausgang (%s) kein Scheitern, sondern nennt ihn unklar',
    async (_name, answers) => {
      renderSheet({ answers: [...answers] });
      const region = await printRegion();

      tap(button(region, 'Bon drucken'));

      await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.unclear));
      expect(within(region).getByText(TEXT.unclear, { selector: '.print__notes *' })).toBeDefined();
      expect(region.textContent ?? '').not.toMatch(/nicht geklappt/);
    },
  );

  it('lädt bei order_cancelled das Detail neu und sperrt dann mit dem Storno-Grund', async () => {
    const { detailIds } = renderSheet({
      answers: [{ status: 'refused', error: 'order_cancelled' }],
      detailAnswers: [
        { status: 'ok', order: PICKUP },
        { status: 'ok', order: CANCELLED },
      ],
    });
    const region = await printRegion();
    const print = button(region, 'Bon drucken');
    print.focus();

    tap(print);

    await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.cancelled));
    await waitFor(() => expect(detailIds).toHaveLength(2));
    await waitFor(() =>
      expect(button(region, 'Bon drucken').getAttribute('aria-disabled')).toBe('true'),
    );
    expect(document.activeElement).toBe(print);
  });

  it('lässt den Fokus im Blatt, wenn das Neuladen nach order_cancelled scheitert', async () => {
    renderSheet({
      answers: [{ status: 'refused', error: 'order_cancelled' }],
      detailAnswers: [{ status: 'ok', order: PICKUP }, { status: 'network' }],
    });
    const region = await printRegion();
    const dialog = screen.getByRole('dialog');
    const print = button(region, 'Bon drucken');
    print.focus();

    tap(print);

    const failure = await within(dialog).findByRole('heading', {
      level: 3,
      name: 'Keine Verbindung.',
    });
    expect(within(dialog).queryByRole('region', { name: 'Ausdrucken' })).toBeNull();
    // Die Fehlerfläche des Blatts holt den Fokus auf ihre Überschrift; er geht nicht verloren.
    await waitFor(() => expect(document.activeElement).toBe(failure));
  });

  it('lässt den Fokus im Blatt, wenn das Neuladen nach order_cancelled „nicht vorhanden“ meldet', async () => {
    renderSheet({
      answers: [{ status: 'refused', error: 'order_cancelled' }],
      detailAnswers: [{ status: 'ok', order: PICKUP }, { status: 'not_found' }],
    });
    const region = await printRegion();
    const dialog = screen.getByRole('dialog');
    const print = button(region, 'Bon drucken');
    print.focus();

    tap(print);

    expect(await within(dialog).findByText(/nicht mehr vorhanden/)).toBeDefined();
    expect(within(dialog).queryByRole('region', { name: 'Ausdrucken' })).toBeNull();
    expect(document.activeElement).toBe(
      within(dialog).getByRole('heading', { level: 2, name: 'Bestellung 8601' }),
    );
  });

  it('zeigt bei 404 „nicht mehr vorhanden“ wie das Blatt und lässt den Fokus im Blatt', async () => {
    renderSheet({ answers: [{ status: 'not_found' }] });
    const region = await printRegion();
    const dialog = screen.getByRole('dialog');
    const print = button(region, 'Bon drucken');
    print.focus();

    tap(print);

    expect(await within(dialog).findByText(/nicht mehr vorhanden/)).toBeDefined();
    expect(within(dialog).queryByRole('region', { name: 'Ausdrucken' })).toBeNull();
    expect(document.activeElement).toBe(
      within(dialog).getByRole('heading', { level: 2, name: 'Bestellung 8601' }),
    );
  });

  it('meldet eine abgelaufene Sitzung genau einmal nach oben', async () => {
    const onSessionExpired = vi.fn();
    renderSheet({ onSessionExpired, answers: [{ status: 'session_expired' }] });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    tap(button(region, 'Bon drucken'));
    await settle();

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('sagt denselben Text bei einem erneuten Tipp noch einmal an', async () => {
    const said = recordLiveTexts();
    renderSheet({ answers: [{ status: 'refused', error: 'no_printer' }] });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.noPrinter));
    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(said().filter((text) => text === TEXT.noPrinter)).toHaveLength(2));
  });

  it('sagt den Sperrgrund bei jedem Tipp erneut an', async () => {
    const said = recordLiveTexts();
    renderSheet({ connection: 'offline' });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(said().filter((text) => text === TEXT.offline)).toHaveLength(2));
  });

  it('trägt weder Name noch Rufnummer in die Ansage', async () => {
    renderSheet({ order: DELIVERY });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Station drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toMatch(/angefordert/));

    expect(region.textContent ?? '').not.toMatch(/Büro Probe|23125|Probeweg/);
  });
});

describe('TodaySheet „Ausdrucken“: Idempotenz-Schlüssel', () => {
  it('nimmt je Tipp einen neuen Schlüssel', async () => {
    const { calls } = renderSheet();
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));
    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(calls[0]?.body.idempotency_key).toMatch(UUID);
    expect(calls[1]?.body.idempotency_key).toMatch(UUID);
    expect(calls[1]?.body.idempotency_key).not.toBe(calls[0]?.body.idempotency_key);
  });

  it('nimmt nach einer fachlichen Ablehnung beim nächsten Tipp einen neuen Schlüssel', async () => {
    const { calls } = renderSheet({
      answers: [{ status: 'refused', error: 'no_printer' }, { status: 'requested' }],
    });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.noPrinter));
    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(calls[1]?.body.idempotency_key).not.toBe(calls[0]?.body.idempotency_key);
  });

  it.each([
    ['Netzausfall', { status: 'unclear', cause: 'connection' }],
    ['Serverfehler', { status: 'unclear', cause: 'server' }],
  ] as const)(
    'behält nach unklarem Ausgang (%s) den Schlüssel für dieses Exemplar, danach ist er verbraucht',
    async (_name, unclear) => {
      const { calls } = renderSheet({
        answers: [unclear, { status: 'requested' }, { status: 'requested' }],
      });
      const region = await printRegion();

      tap(button(region, 'Bon drucken'));
      await waitFor(() => expect(statusOf(region).textContent).not.toBe(''));
      tap(button(region, 'Bon drucken'));
      await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));
      tap(button(region, 'Bon drucken'));
      await waitFor(() => expect(calls).toHaveLength(3));

      expect(calls[1]?.body.idempotency_key).toBe(calls[0]?.body.idempotency_key);
      expect(calls[2]?.body.idempotency_key).not.toBe(calls[1]?.body.idempotency_key);
    },
  );

  it('behält den Schlüssel nur für das Exemplar mit unklarem Ausgang', async () => {
    const { calls } = renderSheet({
      order: DELIVERY,
      answers: [{ status: 'unclear', cause: 'server' }, { status: 'requested' }],
    });
    const region = await printRegion(DELIVERY);

    tap(button(region, 'Station drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.unclear));
    tap(button(region, 'Fahrer/Kunde drucken'));
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(calls[1]?.body.idempotency_key).not.toBe(calls[0]?.body.idempotency_key);
  });

  it('wiederholt bei „läuft gerade“ nach der genannten Wartezeit mit demselben Schlüssel', async () => {
    const { calls, wait } = renderSheet({
      answers: [{ status: 'in_progress', retryAfterSeconds: 1 }, { status: 'requested' }],
    });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(1000, expect.any(AbortSignal));
  });

  it('wartet höchstens 5 Sekunden je Versuch', async () => {
    const { wait } = renderSheet({
      answers: [{ status: 'in_progress', retryAfterSeconds: 300 }, { status: 'requested' }],
    });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));

    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));
    expect(wait).toHaveBeenCalledWith(5000, expect.any(AbortSignal));
  });

  it('gibt nach begrenzt vielen Versuchen auf und behält den Schlüssel', async () => {
    const { calls, wait } = renderSheet({
      answers: [
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'in_progress', retryAfterSeconds: 1 },
        { status: 'requested' },
      ],
    });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(statusOf(region).textContent).toBe(TEXT.unclear));
    expect(calls).toHaveLength(4);
    expect(wait).toHaveBeenCalledTimes(3);

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(calls).toHaveLength(5));
    expect(calls[4]?.body.idempotency_key).toBe(calls[0]?.body.idempotency_key);
  });

  it('hält den Knopf während des Wartens gesperrt', async () => {
    const gate = deferred<void>();
    const { calls } = renderSheet({
      answers: [{ status: 'in_progress', retryAfterSeconds: 1 }, { status: 'requested' }],
      wait: () => gate.promise,
    });
    const region = await printRegion();

    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(calls).toHaveLength(1));
    const busy = await within(region).findByRole('button', { name: 'Bon wird angefordert' });
    tap(busy);
    await settle();
    expect(calls).toHaveLength(1);

    await act(async () => {
      gate.resolve();
      await gate.promise;
    });
    await waitFor(() => expect(statusOf(region).textContent).toMatch(/Bon angefordert/));
  });
});

describe('TodaySheet „Ausdrucken“: späte Antworten', () => {
  it('verarbeitet nach dem Schließen keine späte Antwort', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pending = deferred<ReprintOutcome>();
    const onSessionExpired = vi.fn();
    const { unmount } = renderSheet({ onSessionExpired, answers: [pending.promise] });
    const region = await printRegion();
    tap(button(region, 'Bon drucken'));

    unmount();
    await act(async () => {
      pending.resolve({ status: 'session_expired' });
      await pending.promise;
    });

    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('fragt nach dem Schließen während der Wartezeit nicht erneut', async () => {
    const gate = deferred<void>();
    const { calls, wait, unmount } = renderSheet({
      answers: [{ status: 'in_progress', retryAfterSeconds: 1 }, { status: 'requested' }],
      wait: () => gate.promise,
    });
    const region = await printRegion();
    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(wait).toHaveBeenCalledTimes(1));
    const signal = wait.mock.calls[0]?.[1];

    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      gate.resolve();
      await gate.promise;
    });

    expect(calls).toHaveLength(1);
  });

  it('zeigt eine Antwort zur vorigen Bestellung nicht an der neuen', async () => {
    const pending = deferred<ReprintOutcome>();
    const other = detail({ id: OTHER_ID, order_number: '8603' });
    const sheet = sheetApi(PICKUP);
    vi.spyOn(sheet.api, 'getOrderDetail').mockImplementation(async (id) => ({
      status: 'ok',
      order: id === OTHER_ID ? other : PICKUP,
    }));
    const reprint = reprintApi([pending.promise]);
    const view = (orderId: string) => (
      <TodaySheet
        api={sheet.api}
        orderId={orderId}
        orderNumber={null}
        timezone={TIMEZONE}
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        reprintApi={reprint.api}
      />
    );
    const { rerender } = render(view(PICKUP_ID));
    const region = await printRegion();
    tap(button(region, 'Bon drucken'));
    await waitFor(() => expect(reprint.calls).toHaveLength(1));

    rerender(view(OTHER_ID));
    const next = await printRegion(other);
    await act(async () => {
      pending.resolve({ status: 'requested' });
      await pending.promise;
    });

    expect(statusOf(next).textContent).toBe('');
    expect(within(next).queryByText(/angefordert/)).toBeNull();
    expect(button(next, 'Bon drucken').getAttribute('aria-busy')).toBeNull();
  });
});
