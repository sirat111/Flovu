import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdvanceOrderBodySchema,
  CancelOrderBodySchema,
  type AcknowledgeOrderBody,
  type AdvanceOrderBody,
  type CancelOrderBody,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
  type OrderType,
} from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { OrdersView } from './OrdersView';
import { fingerTap } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';

// Statuswechsel aus der Übersicht (Prototyp annahme-uebersicht, `row__act`, `sheet()`, `stages()`,
// `cancelSheet()`; K3: die Annahme löst die Enden aus, bis Fahrer- und Küchen-Oberflächen kommen).
// Jeder Wechsel ist nur vorwärts (Regel 4): vor dem Beenden eine kurze Rückfrage, danach kein
// „Rückgängig“. Stornieren und „Nie abgeholt / Nicht zugestellt“ verlangen einen Grund aus der festen
// Liste; Freitext nur bei „Sonstiges“. Der Server entscheidet: ein Konflikt (409) oder eine nicht
// mehr vorhandene Bestellung führen zu einem Hinweis und neuem Laden. Die API wird hereingereicht.
// Erfundene, erkennbar unechte Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

const DELIVERY_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000412';
const PICKUP_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000413';
const TAKEAWAY_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000414';
const CONTACT = 'Erika Beispiel (erfunden)';

function delivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: DELIVERY_ID,
    order_number: '0412',
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
    due_at: null,
    contact_name: CONTACT,
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

function pickup(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: PICKUP_ID,
    order_number: '0413',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:10:00.000Z', // 18:10 Europe/Berlin
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 895,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

function takeaway(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...pickup(),
    id: TAKEAWAY_ID,
    order_number: '0414',
    order_type: 'takeaway',
    contact_name: null,
    total_cents: 1250,
    ...overrides,
  };
}

function detailOf(item: OpenOrderListItem, overrides: Partial<OrderDetail> = {}): OrderDetail {
  const isDelivery = item.order_type === 'delivery';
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
    subtotal_cents: isDelivery ? item.total_cents - 350 : item.total_cents,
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
        unit_price_cents: isDelivery ? item.total_cents - 350 : item.total_cents,
        line_total_cents: isDelivery ? item.total_cents - 350 : item.total_cents,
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
          contact_phone: '+49 30 23125 001',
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
    ...overrides,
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

interface Routes {
  readonly open?: Answer<ListOrdersResult>[];
  readonly details?: readonly OrderDetail[];
  readonly advance?: Answer<OrderCommandResult>[];
  readonly cancel?: Answer<OrderCommandResult>[];
  readonly acknowledge?: Answer<OrderCommandResult>[];
}

interface Sent {
  readonly id: string;
  readonly body: unknown;
}

interface Recorded {
  readonly api: OrdersApi;
  readonly openViews: OrderListView[];
  // `body` ohne den Idempotenz-Schlüssel; die Schlüssel stehen getrennt, je Aufruf in derselben Reihenfolge.
  readonly advances: Sent[];
  readonly cancels: Sent[];
  readonly advanceKeys: (string | undefined)[];
  readonly cancelKeys: (string | undefined)[];
  readonly acknowledges: Sent[];
}

const DEFAULT_ORDERS = [delivery(), pickup(), takeaway()];

function makeApi(routes: Routes = {}): Recorded {
  const openViews: OrderListView[] = [];
  const advances: Sent[] = [];
  const cancels: Sent[] = [];
  const advanceKeys: (string | undefined)[] = [];
  const cancelKeys: (string | undefined)[] = [];
  const acknowledges: Sent[] = [];
  const details = routes.details ?? DEFAULT_ORDERS.map((item) => detailOf(item));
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
      return take(routes.open, openList(DEFAULT_ORDERS));
    },
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      const order = details.find((d) => d.id === id);
      return order === undefined ? { status: 'not_found' } : { status: 'ok', order };
    },
    async advanceOrder(id: string, body: AdvanceOrderBody) {
      const { idempotency_key: key, ...rest } = body;
      advances.push({ id, body: rest });
      advanceKeys.push(key);
      return take(routes.advance, { status: 'ok', changed: true });
    },
    async cancelOrder(id: string, body: CancelOrderBody) {
      const { idempotency_key: key, ...rest } = body;
      cancels.push({ id, body: rest });
      cancelKeys.push(key);
      return take(routes.cancel, { status: 'ok', changed: true });
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(id: string, body: AcknowledgeOrderBody) {
      acknowledges.push({ id, body });
      return take(routes.acknowledge, { status: 'ok', changed: true });
    },
  };
  return { api, openViews, advances, cancels, advanceKeys, cancelKeys, acknowledges };
}

function renderView(api: OrdersApi, onSessionExpired: () => void = () => undefined) {
  return render(
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={onSessionExpired}
    />,
  );
}

const DELIVERIES = 'Lieferungen';
const COUNTER = 'Abholung und Mitnehmen';

function lane(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function rowOf(laneName: string, orderNumber: string): HTMLElement {
  const rows = within(lane(laneName)).getAllByRole('listitem');
  const row = rows.find((li) => (li.textContent ?? '').includes(orderNumber));
  if (row === undefined) throw new Error(`no row for ${orderNumber}`);
  return row;
}

interface Kind {
  readonly type: OrderType;
  readonly laneName: string;
  readonly id: string;
  readonly number: string;
  readonly action: string;
  readonly past: string;
  readonly to: 'delivered' | 'handed_over';
}

const KINDS: readonly Kind[] = [
  {
    type: 'delivery',
    laneName: DELIVERIES,
    id: DELIVERY_ID,
    number: '0412',
    action: 'Geliefert',
    past: 'geliefert',
    to: 'delivered',
  },
  {
    type: 'pickup',
    laneName: COUNTER,
    id: PICKUP_ID,
    number: '0413',
    action: 'Abgeholt',
    past: 'abgeholt',
    to: 'handed_over',
  },
  {
    type: 'takeaway',
    laneName: COUNTER,
    id: TAKEAWAY_ID,
    number: '0414',
    action: 'Übergeben',
    past: 'übergeben',
    to: 'handed_over',
  },
];

const [DELIVERY_KIND] = KINDS;
if (DELIVERY_KIND === undefined) throw new Error('test setup: no kinds');

function actionButton(kind: Kind): HTMLElement {
  return within(rowOf(kind.laneName, kind.number)).getByRole('button', {
    name: new RegExp(`^${kind.action}\\b.*${kind.number}`),
  });
}

async function ready(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: DELIVERIES });
}

async function openConfirmFromRow(kind: Kind): Promise<HTMLElement> {
  await ready();
  fireEvent.click(actionButton(kind));
  return screen.findByRole('alertdialog', {
    name: `Bestellung ${kind.number} als ${kind.past} beenden?`,
  });
}

function statusTexts(): string[] {
  return screen.queryAllByRole('status').map((el) => el.textContent ?? '');
}

// Das Grund-Blatt hat einen eigenen Eintrag im Verlauf; schließt es (Knopf, Escape, Befehl, abgelaufene
// Sitzung), geht es einen Schritt zurück. Diesen Schritt warten Tests mit Grund-Blatt hier ab.
let reasonSheetOpened = false;

afterEach(async () => {
  if (reasonSheetOpened) {
    reasonSheetOpened = false;
    await historySettled();
  }
  window.history.replaceState(null, '', '/');
});

describe('Übersicht: Spalten', () => {
  it('heißt die Spalten genau „Lieferungen" und „Abholung und Mitnehmen"', async () => {
    renderView(makeApi().api);
    await ready();

    expect(screen.getByRole('heading', { level: 2, name: 'Lieferungen' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Abholung und Mitnehmen' })).toBeDefined();
  });
});

describe('Zeile: Statusknopf', () => {
  for (const kind of KINDS) {
    it(`zeigt bei ${kind.type} „${kind.action}" in der Zeile, mit der Nummer für Vorleser`, async () => {
      renderView(makeApi().api);
      await ready();

      const button = actionButton(kind);
      expect(button.tagName).toBe('BUTTON');
      expect(button.closest('.row__act')).not.toBeNull();
      expect(button.textContent ?? '').toContain(kind.action);
    });
  }

  it('bietet bei Abholung und Mitnehmen nie „Geliefert" und bei Lieferung nie „Abgeholt" an', async () => {
    renderView(makeApi().api);
    await ready();

    expect(
      within(rowOf(DELIVERIES, '0412')).queryByRole('button', { name: /Abgeholt|Übergeben/ }),
    ).toBeNull();
    expect(within(rowOf(COUNTER, '0413')).queryByRole('button', { name: /Geliefert/ })).toBeNull();
    expect(within(rowOf(COUNTER, '0414')).queryByRole('button', { name: /Geliefert/ })).toBeNull();
  });

  it('öffnet beim Statusknopf nicht das Detail-Blatt und ändert die Adresse nicht', async () => {
    renderView(makeApi().api);
    await openConfirmFromRow(DELIVERY_KIND);

    expect(screen.queryByRole('dialog', { name: 'Bestellung 0412' })).toBeNull();
    expect(window.location.search).toBe('');
  });
});

describe('Zeile: Rückfrage vor dem Beenden', () => {
  for (const kind of KINDS) {
    it(`fragt bei ${kind.type} „Bestellung ${kind.number} als ${kind.past} beenden?"`, async () => {
      renderView(makeApi().api);
      const dialog = await openConfirmFromRow(kind);

      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(within(dialog).getByRole('button', { name: 'Abbrechen' })).toBeDefined();
      expect(within(dialog).getByRole('button', { name: `Ja, ${kind.past}` })).toBeDefined();
    });
  }

  it('setzt den Fokus beim Öffnen auf „Abbrechen"', async () => {
    renderView(makeApi().api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Abbrechen' }),
      ),
    );
  });

  it('macht den Hintergrund inert, solange die Rückfrage offen ist', async () => {
    renderView(makeApi().api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    expect(lane(DELIVERIES).closest('[inert]')).not.toBeNull();
    expect(dialog.closest('[inert]')).toBeNull();
  });

  it('schließt mit „Abbrechen", ruft nichts auf und gibt den Fokus an den Statusknopf zurück', async () => {
    const { api, advances } = makeApi();
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(advances).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(actionButton(DELIVERY_KIND)));
    expect(lane(DELIVERIES).closest('[inert]')).toBeNull();
  });

  it('schließt mit Escape wie „Abbrechen"', async () => {
    const { api, advances } = makeApi();
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(advances).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(actionButton(DELIVERY_KIND)));
  });

  for (const kind of KINDS) {
    it(`ruft beim Bestätigen advanceOrder genau einmal mit { to: '${kind.to}' } (${kind.type})`, async () => {
      const { api, advances } = makeApi();
      renderView(api);
      const dialog = await openConfirmFromRow(kind);

      fireEvent.click(within(dialog).getByRole('button', { name: `Ja, ${kind.past}` }));

      await waitFor(() => expect(advances).toHaveLength(1));
      expect(advances[0]).toEqual({ id: kind.id, body: { to: kind.to } });
      expect(AdvanceOrderBodySchema.parse(advances[0]?.body)).toEqual({ to: kind.to });
    });
  }

  it('sperrt einen zweiten Tipp, solange der erste läuft', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, advances } = makeApi({ advance: [pending.promise] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);
    const confirm = within(dialog).getByRole('button', { name: 'Ja, geliefert' });

    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await act(async () => {
      await Promise.resolve();
    });

    expect(advances).toHaveLength(1);
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });
});

describe('Zeile: Ergebnis des Beendens', () => {
  for (const kind of KINDS) {
    it(`meldet bei Erfolg „Bestellung ${kind.number} als ${kind.past} beendet." und lädt neu`, async () => {
      const remaining = DEFAULT_ORDERS.filter((o) => o.id !== kind.id);
      const { api, openViews } = makeApi({
        open: [openList(DEFAULT_ORDERS), openList(remaining)],
      });
      renderView(api);
      const dialog = await openConfirmFromRow(kind);

      fireEvent.click(within(dialog).getByRole('button', { name: `Ja, ${kind.past}` }));

      await waitFor(() =>
        expect(
          statusTexts().some((t) =>
            t.includes(`Bestellung ${kind.number} als ${kind.past} beendet.`),
          ),
        ).toBe(true),
      );
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await waitFor(() => expect(openViews).toHaveLength(2));
      await waitFor(() => expect(lane(kind.laneName).textContent ?? '').not.toContain(kind.number));
    });
  }

  it('bietet nach dem Beenden kein „Rückgängig" an und nennt im Toast keine Personendaten', async () => {
    const { api } = makeApi();
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0412 als geliefert beendet.'))).toBe(
        true,
      ),
    );
    expect(screen.queryByRole('button', { name: /Rückgängig/i })).toBeNull();
    const toast = statusTexts().find((t) => t.includes('0412')) ?? '';
    expect(toast).not.toContain(CONTACT);
    expect(toast).not.toContain('Musterweg');
    expect(toast).not.toMatch(/Rückgängig/i);
  });

  it('lässt den Fokus nach dem Beenden nicht ins Leere fallen', async () => {
    const { api } = makeApi({ open: [openList(DEFAULT_ORDERS), openList([pickup(), takeaway()])] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.isConnected).toBe(true);
  });

  const stale: readonly OrderCommandResult[] = [{ status: 'conflict' }, { status: 'not_found' }];
  for (const result of stale) {
    it(`zeigt bei ${result.status} einen Hinweis und lädt die Liste neu`, async () => {
      const { api, openViews, advances } = makeApi({ advance: [result] });
      renderView(api);
      const dialog = await openConfirmFromRow(DELIVERY_KIND);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent ?? '').toContain('Bestellung 0412 ließ sich nicht beenden');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await waitFor(() => expect(openViews).toHaveLength(2));
      expect(advances).toHaveLength(1);
      expect(statusTexts().some((t) => t.includes('beendet.'))).toBe(false);
    });
  }

  it('meldet eine abgelaufene Sitzung nach oben', async () => {
    const onSessionExpired = vi.fn();
    const { api } = makeApi({ advance: [{ status: 'session_expired' }] });
    renderView(api, onSessionExpired);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  const failures: readonly [OrderCommandResult, RegExp][] = [
    [{ status: 'network' }, /Keine Verbindung/i],
    [{ status: 'timeout' }, /zu lange gedauert/i],
    [{ status: 'error' }, /schiefgelaufen/i],
    [{ status: 'bad_request' }, /schiefgelaufen/i],
  ];
  for (const [result, text] of failures) {
    it(`lässt die Rückfrage bei ${result.status} offen, mit Fehlertext und „Erneut versuchen"`, async () => {
      const { api, advances } = makeApi({ advance: [result, { status: 'ok', changed: true }] });
      renderView(api);
      const dialog = await openConfirmFromRow(DELIVERY_KIND);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

      await waitFor(() => expect(dialog.textContent ?? '').toMatch(text));
      expect(screen.getByRole('alertdialog')).toBe(dialog);
      expect(statusTexts().some((t) => t.includes('beendet.'))).toBe(false);

      fireEvent.click(within(dialog).getByRole('button', { name: /Erneut versuchen/i }));

      await waitFor(() => expect(advances).toHaveLength(2));
      expect(advances[1]).toEqual({ id: DELIVERY_ID, body: { to: 'delivered' } });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });
  }
});

// ---------------------------------------------------------------------------------------------------
// Detail-Blatt: Wellen-Status, Haupt-Aktion, Kasse-Hinweis, Nebenaktionen mit Grund.

async function openSheet(number: string): Promise<HTMLElement> {
  await ready();
  fireEvent.click(screen.getByRole('button', { name: `Bestellung ${number} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

function stagesOf(dialog: HTMLElement): string[] {
  const list = within(dialog).getByRole('list', { name: 'Stand der Bestellung' });
  expect(list.tagName).toBe('OL');
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');
}

describe('Detail-Blatt: Stand der Bestellung', () => {
  it('zeigt drei Stufen: Eingegangen mit Zeit und Kanal, Quittiert, Geliefert offen (Lieferung von Hand)', async () => {
    renderView(makeApi().api);
    const stages = stagesOf(await openSheet('0412'));

    expect(stages).toHaveLength(3);
    expect(stages[0]).toContain('Eingegangen');
    expect(stages[0]).toMatch(/18:05\s*·\s*Von Hand/);
    // Der Eingang legt Bestellungen von Hand quittiert an; ohne Druckzustand behauptet die Stufe keinen Druck.
    expect(stages[1]).toContain('Quittiert');
    expect(stages[1]).not.toMatch(/Bon gedruckt/);
    expect(stages[2]).toContain('Geliefert');
    expect(stages[2]).toContain('offen');
  });

  it('zeigt bei einer unquittierten KI-Bestellung „Quittieren · noch offen", ohne Restzeit', async () => {
    const voice = delivery({ channel: 'voice', acknowledged: false });
    renderView(makeApi({ open: [openList([voice])], details: [detailOf(voice)] }).api);
    const stages = stagesOf(await openSheet('0412'));

    expect(stages[0]).toMatch(/18:05\s*·\s*KI/);
    expect(stages[1]).toContain('Quittieren');
    expect(stages[1]).toContain('noch offen');
    expect(stages[1]).not.toMatch(/\d+:\d{2}|Sek|Min/);
  });

  it('nennt bei Abholung und Mitnehmen die letzte Stufe „Übergeben"', async () => {
    renderView(makeApi().api);
    const stages = stagesOf(await openSheet('0413'));

    expect(stages[2]).toContain('Übergeben');
    expect(stages[2]).not.toContain('Geliefert');
  });
});

describe('Detail-Blatt: Haupt-Aktion', () => {
  for (const kind of KINDS) {
    it(`bietet bei ${kind.type} „${kind.action}" an und fragt vorher nach`, async () => {
      const { api, advances } = makeApi();
      renderView(api);
      const sheet = await openSheet(kind.number);

      fireEvent.click(within(sheet).getByRole('button', { name: new RegExp(`^${kind.action}`) }));

      const confirm = await screen.findByRole('alertdialog', {
        name: `Bestellung ${kind.number} als ${kind.past} beenden?`,
      });
      fireEvent.click(within(confirm).getByRole('button', { name: `Ja, ${kind.past}` }));

      await waitFor(() => expect(advances).toEqual([{ id: kind.id, body: { to: kind.to } }]));
    });
  }

  it('schließt mit Escape nur die Rückfrage, das Blatt bleibt offen', async () => {
    const { api, advances } = makeApi();
    renderView(api);
    const sheet = await openSheet('0412');
    fireEvent.click(within(sheet).getByRole('button', { name: /^Geliefert/ }));
    const confirm = await screen.findByRole('alertdialog');

    fireEvent.keyDown(confirm, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Bestellung 0412' })).toBeDefined();
    expect(advances).toHaveLength(0);
  });

  it('schließt bei Erfolg das Blatt, lädt neu und meldet es', async () => {
    const { api, openViews } = makeApi();
    renderView(api);
    const sheet = await openSheet('0412');
    fireEvent.click(within(sheet).getByRole('button', { name: /^Geliefert/ }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Ja, geliefert' }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(openViews).toHaveLength(2));
    expect(statusTexts().some((t) => t.includes('Bestellung 0412 als geliefert beendet.'))).toBe(
      true,
    );
    await historySettled();
    expect(window.location.search).toBe('');
  });

  it('zeigt keine Aktionen bei einer schon beendeten Bestellung', async () => {
    const ended = detailOf(delivery(), {
      status: 'delivered',
      ended_at: '2026-10-06T16:40:00.000Z',
    });
    renderView(makeApi({ details: [ended] }).api);
    const sheet = await openSheet('0412');

    expect(within(sheet).queryByRole('button', { name: /^Geliefert/ })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Stornieren' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Nicht zugestellt' })).toBeNull();
  });
});

describe('Detail-Blatt: Gesamtpreis von Hand (ADR 0048 §7)', () => {
  const ITEM = pickup({ total_cents: 1250, manual_total: true });
  const DETAIL = detailOf(ITEM, {
    subtotal_cents: 1400,
    manual_total: { computed_total_cents: 1400 },
  });

  function renderManual() {
    renderView(makeApi({ open: [openList([ITEM])], details: [DETAIL] }).api);
  }

  it('nennt im Blatt „Berechnet“ und „Gesamtpreis von Hand“ mit beiden Beträgen', async () => {
    renderManual();
    const sheet = await openSheet('0413');

    expect(sheet.textContent ?? '').toMatch(/Berechnet\s*14,00\s€/);
    expect(sheet.textContent ?? '').toMatch(/Gesamtpreis von Hand\s*12,50\s€/);
  });

  it('„an der Kasse“ nennt den zahlbaren Betrag, nicht den berechneten', async () => {
    renderManual();
    const sheet = await openSheet('0413');

    const hint = within(sheet).getByText(/flovu kassiert nicht/);
    expect(hint.textContent ?? '').toMatch(
      /flovu kassiert nicht: 12,50\s€ an der Kasse des Restaurants\./,
    );
    expect(hint.textContent ?? '').not.toMatch(/14,00/);
  });

  it('die Haupt-Aktion bekommt den zahlbaren Betrag per aria-describedby', async () => {
    renderManual();
    const sheet = await openSheet('0413');

    const main = within(sheet).getByRole('button', { name: /^Abgeholt/ });
    const ids = (main.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toMatch(/flovu kassiert nicht: 12,50\s€ an der Kasse des Restaurants\./);
    expect(described).not.toMatch(/14,00/);
  });
});

describe('Detail-Blatt: Kasse-Hinweis', () => {
  it('sagt bei Abholung „flovu kassiert nicht: 8,95 € an der Kasse des Restaurants."', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0413');

    const hint = within(sheet).getByText(/flovu kassiert nicht/);
    expect(hint.textContent ?? '').toMatch(
      /flovu kassiert nicht: 8,95\s€ an der Kasse des Restaurants\./,
    );
  });

  it('hängt den Kasse-Hinweis per aria-describedby an die Haupt-Aktion', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0414');

    const main = within(sheet).getByRole('button', { name: /^Übergeben/ });
    const ids = (main.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toMatch(/flovu kassiert nicht: 12,50\s€ an der Kasse des Restaurants\./);
  });

  it('zeigt bei Lieferung keinen Kasse-Hinweis', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0412');

    expect(within(sheet).queryByText(/flovu kassiert nicht/)).toBeNull();
  });
});

describe('Detail-Blatt: Nebenaktionen', () => {
  it('bietet bei Lieferung „Stornieren" und „Nicht zugestellt" an, nicht „Nie abgeholt"', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0412');

    expect(within(sheet).getByRole('button', { name: 'Stornieren' })).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Nicht zugestellt' })).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: 'Nie abgeholt' })).toBeNull();
  });

  for (const number of ['0413', '0414']) {
    it(`bietet bei Bestellung ${number} „Stornieren" und „Nie abgeholt" an, nicht „Nicht zugestellt"`, async () => {
      renderView(makeApi().api);
      const sheet = await openSheet(number);

      expect(within(sheet).getByRole('button', { name: 'Stornieren' })).toBeDefined();
      expect(within(sheet).getByRole('button', { name: 'Nie abgeholt' })).toBeDefined();
      expect(within(sheet).queryByRole('button', { name: 'Nicht zugestellt' })).toBeNull();
    });
  }
});

interface EndKind {
  readonly label: string;
  readonly number: string;
  readonly id: string;
  readonly title: string;
  readonly confirm: string;
  readonly chips: readonly string[];
}

const CANCEL_CHIPS = [
  'Kunde hat abgesagt',
  'Fehleingabe oder doppelt angelegt',
  'Artikel nicht lieferbar',
  'Restaurant kann nicht liefern',
  'Sonstiges',
];

const END_KINDS: readonly EndKind[] = [
  {
    label: 'Stornieren',
    number: '0412',
    id: DELIVERY_ID,
    title: 'Bestellung 0412 stornieren',
    confirm: 'Stornieren',
    chips: CANCEL_CHIPS,
  },
  {
    label: 'Stornieren',
    number: '0413',
    id: PICKUP_ID,
    title: 'Bestellung 0413 stornieren',
    confirm: 'Stornieren',
    chips: CANCEL_CHIPS,
  },
  {
    label: 'Nicht zugestellt',
    number: '0412',
    id: DELIVERY_ID,
    title: 'Bestellung 0412 nicht zugestellt',
    confirm: 'Als nicht zugestellt beenden',
    chips: ['Nicht zustellbar', 'Kunde verweigert Annahme oder Zahlung', 'Sonstiges'],
  },
  {
    label: 'Nie abgeholt',
    number: '0413',
    id: PICKUP_ID,
    title: 'Bestellung 0413 nie abgeholt',
    confirm: 'Als nie abgeholt beenden',
    chips: ['Nicht abgeholt', 'Kunde verweigert Annahme oder Zahlung', 'Sonstiges'],
  },
  {
    label: 'Nie abgeholt',
    number: '0414',
    id: TAKEAWAY_ID,
    title: 'Bestellung 0414 nie abgeholt',
    confirm: 'Als nie abgeholt beenden',
    chips: ['Nicht abgeholt', 'Kunde verweigert Annahme oder Zahlung', 'Sonstiges'],
  },
];

const [CANCEL_DELIVERY, CANCEL_PICKUP, UNPAID_DELIVERY, UNPAID_PICKUP] = END_KINDS;
if (
  CANCEL_DELIVERY === undefined ||
  CANCEL_PICKUP === undefined ||
  UNPAID_DELIVERY === undefined ||
  UNPAID_PICKUP === undefined
) {
  throw new Error('test setup: end kinds');
}

async function openReasonSheet(kind: EndKind): Promise<HTMLElement> {
  reasonSheetOpened = true;
  const sheet = await openSheet(kind.number);
  fireEvent.click(within(sheet).getByRole('button', { name: kind.label }));
  return screen.findByRole('dialog', { name: kind.title });
}

function chipGroup(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('group', { name: 'Grund' });
}

function confirmButton(dialog: HTMLElement, kind: EndKind): HTMLElement {
  return within(dialog).getByRole('button', { name: kind.confirm });
}

function pick(dialog: HTMLElement, chip: string): void {
  fireEvent.click(within(chipGroup(dialog)).getByRole('button', { name: chip }));
}

describe('Grund-Blatt: Aufbau', () => {
  for (const kind of END_KINDS) {
    it(`öffnet „${kind.title}" mit den Gründen ${kind.chips.join(', ')}`, async () => {
      renderView(makeApi().api);
      const dialog = await openReasonSheet(kind);

      expect(dialog.getAttribute('aria-modal')).toBe('true');
      const chips = within(chipGroup(dialog)).getAllByRole('button');
      expect(chips.map((c) => c.textContent?.trim())).toEqual([...kind.chips]);
      for (const chip of chips) expect(chip.getAttribute('aria-pressed')).toBe('false');
      expect(confirmButton(dialog, kind)).toBeDefined();
    });
  }

  it('bietet „Reklamation" in der Annahme nie an', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    expect(within(dialog).queryByRole('button', { name: /Reklamation/i })).toBeNull();
  });

  it('erinnert beim Stornieren daran, dass es keinen Storno-Bon gibt', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    expect(dialog.textContent ?? '').toContain(
      'Es gibt keinen Storno-Bon: der Küche Bescheid sagen.',
    );
  });

  it('kennzeichnet genau den gewählten Grund mit aria-pressed', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    pick(dialog, 'Fehleingabe oder doppelt angelegt');
    pick(dialog, 'Kunde hat abgesagt');

    const pressed = within(chipGroup(dialog))
      .getAllByRole('button')
      .filter((c) => c.getAttribute('aria-pressed') === 'true')
      .map((c) => c.textContent?.trim());
    expect(pressed).toEqual(['Kunde hat abgesagt']);
  });

  it('führt mit „Zurück" zum Detail-Blatt zurück, ohne etwas aufzurufen', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: CANCEL_DELIVERY.title })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'Bestellung 0412' })).toBeDefined();
    expect(cancels).toHaveLength(0);
  });

  it('führt mit Escape zum Detail-Blatt zurück', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(UNPAID_PICKUP);

    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: UNPAID_PICKUP.title })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'Bestellung 0413' })).toBeDefined();
  });
});

// Das Grund-Blatt liegt über dem Detail-Blatt: Tab kreist nur in ihm, und Zurück-Taste oder Escape nehmen
// zuerst nur das Grund-Blatt weg. Das Detail-Blatt bleibt stehen, der Fokus geht auf den Knopf, der das
// Grund-Blatt geöffnet hat. Der Verlauf trägt dafür einen eigenen Eintrag ohne neue Adresse, der nur die
// Bestell-ID kennt (Regel 8); schließt das Blatt anders, kostet das danach keinen Zurück-Schritt.
describe('Grund-Blatt: Fokus und Zurück-Taste', () => {
  const START = { probe: 'start' };

  function triggerIn(sheet: HTMLElement): HTMLElement {
    return within(sheet).getByRole('button', { name: 'Stornieren' });
  }

  it('Tab vom letzten Knopf bleibt im Blatt', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    const last = confirmButton(dialog, CANCEL_DELIVERY);
    last.focus();

    fireEvent.keyDown(last, { key: 'Tab' });

    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });

  it('Umschalt+Tab vom ersten Knopf springt auf den letzten', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    const first = within(dialog).getByRole('button', { name: 'Zurück' });
    first.focus();

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });

    expect(document.activeElement).toBe(confirmButton(dialog, CANCEL_DELIVERY));
  });

  it('die Zurück-Taste schließt nur das Grund-Blatt; Fokus auf den Auslöser', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    act(() => window.history.back());
    await historySettled();

    expect(screen.queryByRole('dialog', { name: CANCEL_DELIVERY.title })).toBeNull();
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0412' });
    expect(new URLSearchParams(window.location.search).get('order')).toBe(DELIVERY_ID);
    await waitFor(() => expect(document.activeElement).toBe(triggerIn(sheet)));
    expect(cancels).toHaveLength(0);
  });

  it('das nächste Zurück schließt dann das Detail-Blatt', async () => {
    renderView(makeApi().api);
    await openReasonSheet(CANCEL_DELIVERY);

    act(() => window.history.back());
    await historySettled();
    await screen.findByRole('dialog', { name: 'Bestellung 0412' });
    act(() => window.history.back());
    await historySettled();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('Escape schließt nur das Grund-Blatt; Fokus auf den Auslöser', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await historySettled();

    expect(screen.queryByRole('dialog', { name: CANCEL_DELIVERY.title })).toBeNull();
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0412' });
    await waitFor(() => expect(document.activeElement).toBe(triggerIn(sheet)));
  });

  it('nach „Zurück“ im Grund-Blatt schließt „Schließen“ das Detail-Blatt ohne Rest im Verlauf', async () => {
    window.history.replaceState(START, '', '/');
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));
    await historySettled();
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0412' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await historySettled();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.history.state).toEqual(START);
  });

  it('nach der Zurück-Taste schließt „Schließen“ das Detail-Blatt ohne Rest im Verlauf', async () => {
    window.history.replaceState(START, '', '/');
    renderView(makeApi().api);
    await openReasonSheet(CANCEL_DELIVERY);

    act(() => window.history.back());
    await historySettled();
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0412' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await historySettled();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.history.state).toEqual(START);
  });

  it('nach dem Stornieren sind beide Blätter zu und der Verlauf steht am Anfang', async () => {
    window.history.replaceState(START, '', '/');
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(cancels).toHaveLength(1));
    await historySettled();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.history.state).toEqual(START);
    expect(window.location.search).toBe('');
  });

  it('mit dem Detail-Blatt aus der Adresse: nach dem Stornieren öffnet auch Zurück es nicht wieder', async () => {
    window.history.replaceState(START, '', '/');
    window.history.pushState(null, '', `/?order=${DELIVERY_ID}`);
    const { api, cancels } = makeApi();
    renderView(api);
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0412' });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    fireEvent.click(triggerIn(sheet));
    const dialog = await screen.findByRole('dialog', { name: CANCEL_DELIVERY.title });
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(cancels).toHaveLength(1));
    await historySettled();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('');
    act(() => window.history.back());
    await historySettled();
    expect(window.history.state).toEqual(START);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('der Eintrag im Verlauf trägt nur die Bestell-ID', async () => {
    renderView(makeApi().api);
    await openReasonSheet(CANCEL_DELIVERY);
    await historySettled();

    const stored = JSON.stringify(window.history.state);
    expect(stored).not.toContain(CONTACT);
    expect(stored).not.toContain('Musterweg');
  });
});

describe('Grund-Blatt: Pflichtgrund', () => {
  it('sperrt das Bestätigen per aria-disabled mit Hinweis „Erst einen Grund wählen.", bis ein Grund gewählt ist', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    const confirm = confirmButton(dialog, CANCEL_DELIVERY);

    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    const ids = (confirm.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain('Erst einen Grund wählen.');

    fireEvent.click(confirm);
    await act(async () => {
      await Promise.resolve();
    });
    expect(cancels).toHaveLength(0);

    pick(dialog, 'Kunde hat abgesagt');
    expect(confirmButton(dialog, CANCEL_DELIVERY).getAttribute('aria-disabled')).not.toBe('true');
    expect(within(dialog).queryByText('Erst einen Grund wählen.')).toBeNull();
  });
});

describe('Grund-Blatt: Freitext nur bei „Sonstiges"', () => {
  it('zeigt kein Freitext-Feld, solange nicht „Sonstiges" gewählt ist', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    expect(within(dialog).queryByRole('textbox')).toBeNull();
    pick(dialog, 'Kunde hat abgesagt');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('zeigt bei „Sonstiges" ein Feld mit Höchstlänge 200, Datenschutz-Hinweis und Zähler', async () => {
    renderView(makeApi().api);
    const dialog = await openReasonSheet(UNPAID_DELIVERY);

    pick(dialog, 'Sonstiges');

    const field = within(dialog).getByRole('textbox', { name: /Was ist passiert\?/ });
    expect(field.getAttribute('maxlength')).toBe('200');
    const ids = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(described).toContain('Bitte keine Namen, Telefonnummern oder Adressen.');
    expect(described).toContain('0 von 200 Zeichen');

    fireEvent.change(field, { target: { value: 'Tür blieb zu' } });
    expect(dialog.textContent ?? '').toContain('12 von 200 Zeichen');
  });

  it('nimmt das Feld wieder weg, wenn ein anderer Grund gewählt wird, und schickt keinen Text mit', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    pick(dialog, 'Sonstiges');
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Doppelt (erfunden)' },
    });
    pick(dialog, 'Fehleingabe oder doppelt angelegt');

    expect(within(dialog).queryByRole('textbox')).toBeNull();
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(cancels).toHaveLength(1));
    expect(cancels[0]?.body).toEqual({ reason: 'fehleingabe' });
  });
});

describe('Grund-Blatt: Aufruf', () => {
  it('storniert mit cancelOrder(id, { reason })', async () => {
    const { api, cancels, advances } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_PICKUP);

    pick(dialog, 'Kunde hat abgesagt');
    fireEvent.click(confirmButton(dialog, CANCEL_PICKUP));

    await waitFor(() => expect(cancels).toHaveLength(1));
    expect(cancels[0]).toEqual({ id: PICKUP_ID, body: { reason: 'kunde_abgesagt' } });
    expect(CancelOrderBodySchema.parse(cancels[0]?.body)).toEqual({ reason: 'kunde_abgesagt' });
    expect(advances).toHaveLength(0);
  });

  it('schickt bei „Sonstiges" mit Text den Text als note mit', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    pick(dialog, 'Sonstiges');
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Testbestellung (erfunden)' },
    });
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(cancels).toHaveLength(1));
    expect(cancels[0]?.body).toEqual({ reason: 'sonstiges', note: 'Testbestellung (erfunden)' });
    expect(CancelOrderBodySchema.parse(cancels[0]?.body)).toEqual(cancels[0]?.body);
  });

  it('lässt note bei „Sonstiges" ohne Text weg (das Schema verlangt mindestens ein Zeichen)', async () => {
    const { api, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);

    pick(dialog, 'Sonstiges');
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(cancels).toHaveLength(1));
    expect(cancels[0]?.body).toEqual({ reason: 'sonstiges' });
    expect(cancels[0]?.body).not.toHaveProperty('note');
  });

  it('beendet eine Lieferung als nicht zugestellt mit advanceOrder(id, { to: ended_unpaid, reason })', async () => {
    const { api, advances, cancels } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(UNPAID_DELIVERY);

    pick(dialog, 'Nicht zustellbar');
    fireEvent.click(confirmButton(dialog, UNPAID_DELIVERY));

    await waitFor(() => expect(advances).toHaveLength(1));
    expect(advances[0]).toEqual({
      id: DELIVERY_ID,
      body: { to: 'ended_unpaid', reason: 'nicht_zustellbar' },
    });
    expect(AdvanceOrderBodySchema.parse(advances[0]?.body)).toEqual(advances[0]?.body);
    expect(cancels).toHaveLength(0);
  });

  it('beendet eine Abholung als nie abgeholt mit dem Grund nicht_abgeholt', async () => {
    const { api, advances } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(UNPAID_PICKUP);

    pick(dialog, 'Nicht abgeholt');
    fireEvent.click(confirmButton(dialog, UNPAID_PICKUP));

    await waitFor(() => expect(advances).toHaveLength(1));
    expect(advances[0]).toEqual({
      id: PICKUP_ID,
      body: { to: 'ended_unpaid', reason: 'nicht_abgeholt' },
    });
  });

  it('ruft bei einem Doppeltipp nur einmal auf', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, cancels } = makeApi({ cancel: [pending.promise] });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await act(async () => {
      await Promise.resolve();
    });

    expect(cancels).toHaveLength(1);
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });
});

// Blatt und Rückfrage gehen unter dem Finger auf und zu: Der zweite Tipp eines Doppeltipps trifft dort, was niemand
// gesehen hat.
describe('Doppeltipp, der ein Blatt öffnet oder schließt', () => {
  const FIRST = { detail: 1, x: 700, y: 400, atMs: 1000 };
  const SECOND = { ...FIRST, detail: 2, atMs: 1200 };
  const ELSEWHERE = { ...FIRST, y: 560, atMs: 1300 };

  it('beendet mit dem zweiten Tipp keine Bestellung', async () => {
    const { api, advances } = makeApi();
    renderView(api);
    await ready();
    fingerTap(actionButton(DELIVERY_KIND), FIRST);
    const dialog = screen.getByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Ja, geliefert' });
    fingerTap(confirm, SECOND);
    expect(confirm.getAttribute('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(advances).toEqual([]);

    // Ein Tipp auf einen anderen Knopf zählt sofort.
    fingerTap(confirm, ELSEWHERE);
    await waitFor(() => expect(advances).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('schließt das Detail-Blatt mit dem zweiten Tipp nicht wieder', async () => {
    renderView(makeApi().api);
    await ready();
    fingerTap(screen.getByRole('button', { name: 'Bestellung 0412 öffnen' }), FIRST);
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0412' });
    const scrim = document.querySelector('.scrim');
    if (scrim === null) throw new Error('kein Schleier');
    fingerTap(scrim, SECOND);
    expect(screen.queryByRole('dialog', { name: 'Bestellung 0412' })).toBe(sheet);

    fingerTap(scrim, ELSEWHERE);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('öffnet mit dem zweiten Tipp auf „Schließen“ nicht, was unter dem Blatt lag', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0412');
    fingerTap(within(sheet).getByRole('button', { name: 'Schließen' }), FIRST);
    expect(screen.queryByRole('dialog')).toBeNull();
    fingerTap(actionButton(DELIVERY_KIND), SECOND);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await historySettled();
  });

  it('wählt im Grund-Blatt mit dem zweiten Tipp keinen Grund und schließt es nicht', async () => {
    renderView(makeApi().api);
    reasonSheetOpened = true;
    const sheet = await openSheet(CANCEL_DELIVERY.number);
    fingerTap(within(sheet).getByRole('button', { name: CANCEL_DELIVERY.label }), FIRST);
    const reasons = screen.getByRole('dialog', { name: CANCEL_DELIVERY.title });
    const reason = within(chipGroup(reasons)).getByRole('button', { name: 'Kunde hat abgesagt' });
    fingerTap(reason, SECOND);
    expect(reason.getAttribute('aria-pressed')).toBe('false');
    for (const scrim of document.querySelectorAll('.scrim')) fingerTap(scrim, SECOND);
    expect(screen.queryByRole('dialog', { name: CANCEL_DELIVERY.title })).toBe(reasons);
    fingerTap(reason, ELSEWHERE);
    expect(reason.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Grund-Blatt: Ergebnis', () => {
  it('schließt bei Erfolg beide Blätter, lädt neu und meldet das Storno', async () => {
    const { api, openViews } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(openViews).toHaveLength(2));
    expect(
      statusTexts().some((t) => t.includes('Bestellung 0412 storniert. Der Küche Bescheid sagen.')),
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /Rückgängig/i })).toBeNull();
    await historySettled();
    expect(window.location.search).toBe('');
  });

  it('Bon schon gedruckt: eine eigene Zeile bleibt stehen, bis sie geschlossen wird, auch nach späteren Meldungen', async () => {
    const STANDING =
      'Bestellung 0412 storniert. Bon ist schon gedruckt, bitte der Küche Bescheid sagen.';
    const { api } = makeApi({
      cancel: [{ status: 'ok', changed: true, printOutcome: 'already_out' }],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const line = (await screen.findByText(STANDING)).closest('.note');
    if (!(line instanceof HTMLElement)) throw new Error('test: no standing line');
    expect(line.closest('.toast')).toBeNull();

    // Eine spätere Meldung (Abgeholt in der Zeile) ersetzt sie nicht.
    const [, pickupKind] = KINDS;
    if (pickupKind === undefined) throw new Error('test setup: kinds');
    const confirm = await openConfirmFromRow(pickupKind);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ja, abgeholt' }));
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0413 als abgeholt beendet.'))).toBe(
        true,
      ),
    );
    expect(line.isConnected).toBe(true);

    fireEvent.click(within(line).getByRole('button', { name: 'Meldung schließen' }));

    expect(screen.queryByText(STANDING)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neu laden' }));
  });

  it('meldet ein Ende ohne Übergabe mit dem Grund als Text', async () => {
    const { api } = makeApi();
    renderView(api);
    const dialog = await openReasonSheet(UNPAID_DELIVERY);
    pick(dialog, 'Nicht zustellbar');

    fireEvent.click(confirmButton(dialog, UNPAID_DELIVERY));

    await waitFor(() =>
      expect(
        statusTexts().some((t) => t.includes('Bestellung 0412 beendet: Nicht zustellbar.')),
      ).toBe(true),
    );
    expect(statusTexts().join(' ')).not.toContain(CONTACT);
  });

  const stale: readonly OrderCommandResult[] = [{ status: 'conflict' }, { status: 'not_found' }];
  for (const result of stale) {
    it(`schließt bei ${result.status} beide Blätter, zeigt einen Hinweis und lädt neu`, async () => {
      const { api, openViews } = makeApi({ cancel: [result] });
      renderView(api);
      const dialog = await openReasonSheet(CANCEL_DELIVERY);
      pick(dialog, 'Kunde hat abgesagt');

      fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent ?? '').toContain('Bestellung 0412 ließ sich nicht beenden');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(openViews).toHaveLength(2));
    });
  }

  it('meldet eine abgelaufene Sitzung nach oben', async () => {
    const onSessionExpired = vi.fn();
    const { api } = makeApi({ advance: [{ status: 'session_expired' }] });
    renderView(api, onSessionExpired);
    const dialog = await openReasonSheet(UNPAID_PICKUP);
    pick(dialog, 'Nicht abgeholt');

    fireEvent.click(confirmButton(dialog, UNPAID_PICKUP));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('bleibt bei network offen, mit Fehlertext und gewähltem Grund, und versucht es erneut', async () => {
    const { api, cancels } = makeApi({
      cancel: [{ status: 'network' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(dialog.textContent ?? '').toMatch(/Keine Verbindung/i));
    expect(screen.getByRole('dialog', { name: CANCEL_DELIVERY.title })).toBe(dialog);
    expect(
      within(chipGroup(dialog))
        .getByRole('button', { name: 'Kunde hat abgesagt' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(cancels).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// ---------------------------------------------------------------------------------------------------
// Jetzt-Leiste in der Übersicht.

describe('Übersicht: Jetzt-Leiste', () => {
  it('steht vor den Spalten', async () => {
    renderView(makeApi().api);
    await ready();

    const now = screen.getByRole('region', { name: 'Jetzt' });
    const firstLane = lane(DELIVERIES);
    expect(now.compareDocumentPosition(firstLane) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('öffnet mit „Ansehen" das Blatt der unquittierten KI-Bestellung', async () => {
    const voice = delivery({ channel: 'voice', acknowledged: false });
    renderView(makeApi({ open: [openList([voice, pickup()])], details: [detailOf(voice)] }).api);
    await ready();

    const now = screen.getByRole('region', { name: 'Jetzt' });
    fireEvent.click(within(now).getByRole('button', { name: /Ansehen/ }));

    expect(await screen.findByRole('dialog', { name: 'Bestellung 0412' })).toBeDefined();
    expect(new URLSearchParams(window.location.search).get('order')).toBe(DELIVERY_ID);
  });
});

// ---------------------------------------------------------------------------------------------------
// Idempotenz: ein neuer Versuch nach einem Verbindungsfehler darf den Befehl nicht ein zweites Mal
// wirken lassen. Je geöffneter Ebene ein Schlüssel; „Erneut versuchen" schickt denselben, eine neue
// Ebene einen neuen.

describe('Befehle: Idempotenz-Schlüssel', () => {
  function validKey(key: string | undefined): string {
    expect(typeof key).toBe('string');
    const body = AdvanceOrderBodySchema.parse({ to: 'delivered', idempotency_key: key });
    if (body.idempotency_key === undefined) throw new Error('test: key dropped');
    return body.idempotency_key;
  }

  it('schickt bei „Erneut versuchen" in der Rückfrage denselben Schlüssel', async () => {
    const { api, advanceKeys } = makeApi({
      advance: [{ status: 'network' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: /Erneut versuchen/i }));

    await waitFor(() => expect(advanceKeys).toHaveLength(2));
    expect(validKey(advanceKeys[1])).toBe(validKey(advanceKeys[0]));
  });

  it('schickt für eine neue Rückfrage einen neuen Schlüssel', async () => {
    const { api, advanceKeys } = makeApi();
    renderView(api);
    const first = await openConfirmFromRow(DELIVERY_KIND);
    fireEvent.click(within(first).getByRole('button', { name: 'Ja, geliefert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    const [, pickupKind] = KINDS;
    if (pickupKind === undefined) throw new Error('test setup: kinds');
    const second = await openConfirmFromRow(pickupKind);
    fireEvent.click(within(second).getByRole('button', { name: 'Ja, abgeholt' }));

    await waitFor(() => expect(advanceKeys).toHaveLength(2));
    expect(validKey(advanceKeys[1])).not.toBe(validKey(advanceKeys[0]));
  });

  it('schickt im Grund-Blatt beim neuen Versuch denselben Schlüssel', async () => {
    const { api, cancelKeys } = makeApi({
      cancel: [{ status: 'timeout' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(dialog.textContent ?? '').toMatch(/zu lange gedauert/i));
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(cancelKeys).toHaveLength(2));
    expect(validKey(cancelKeys[1])).toBe(validKey(cancelKeys[0]));
  });

  // Der alte Schlüssel gehört schon einer anderen Aktion: derselbe würde wieder abgelehnt.
  it('schickt nach key_reused in der Rückfrage beim nächsten Tipp einen neuen Schlüssel', async () => {
    const { api, advanceKeys } = makeApi({
      advance: [{ status: 'key_reused' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
    await waitFor(() => expect(dialog.textContent ?? '').toContain('Seite neu laden'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(advanceKeys).toHaveLength(2));
    expect(validKey(advanceKeys[1])).not.toBe(validKey(advanceKeys[0]));
  });

  it('schickt nach key_reused im Grund-Blatt beim nächsten Tipp einen neuen Schlüssel', async () => {
    const { api, cancelKeys } = makeApi({
      cancel: [{ status: 'key_reused' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(dialog.textContent ?? '').toContain('Seite neu laden'));
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(cancelKeys).toHaveLength(2));
    expect(validKey(cancelKeys[1])).not.toBe(validKey(cancelKeys[0]));
  });

  it('schickt nach „Zurück" und erneutem Öffnen des Grund-Blatts einen neuen Schlüssel', async () => {
    const { api, cancelKeys } = makeApi({
      cancel: [{ status: 'network' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');
    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));
    await waitFor(() => expect(dialog.textContent ?? '').toMatch(/Keine Verbindung/i));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));

    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0412' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    const again = await screen.findByRole('dialog', { name: CANCEL_DELIVERY.title });
    pick(again, 'Kunde hat abgesagt');
    fireEvent.click(confirmButton(again, CANCEL_DELIVERY));

    await waitFor(() => expect(cancelKeys).toHaveLength(2));
    expect(validKey(cancelKeys[1])).not.toBe(validKey(cancelKeys[0]));
  });
});

// Tipp neben das Blatt (auf den Schleier) schließt es wie „Schließen" — Tastatur hat Escape.
describe('Schleier: Tipp daneben schließt', () => {
  function scrim(): HTMLElement {
    const el = document.querySelector('.scrim:not([hidden])');
    if (!(el instanceof HTMLElement)) throw new Error('kein sichtbarer Schleier');
    return el;
  }

  it('schließt das Detail-Blatt und leert die Adresse', async () => {
    renderView(makeApi().api);
    await openSheet('0412');

    fireEvent.click(scrim());

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('führt vom Grund-Blatt zurück zum Detail-Blatt', async () => {
    renderView(makeApi().api);
    await openReasonSheet(CANCEL_DELIVERY);

    fireEvent.click(scrim());

    await screen.findByRole('dialog', { name: 'Bestellung 0412' });
    expect(screen.queryByRole('dialog', { name: CANCEL_DELIVERY.title })).toBeNull();
  });

  it('schließt bei offener Rückfrage nichts', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0412');
    fireEvent.click(within(sheet).getByRole('button', { name: /^Geliefert/ }));
    await screen.findByRole('alertdialog');

    fireEvent.click(scrim());

    expect(screen.getByRole('alertdialog')).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Bestellung 0412' })).toBeDefined();
  });
});
// ---------------------------------------------------------------------------------------------------
// Ehrliche Meldungen: `changed:false` heißt, die Bestellung war schon beendet (zweites Tablet, Wieder-
// holung mit demselben Schlüssel) — dann keine Erfolgsmeldung, sondern „war bereits beendet“. 403 heißt,
// die Rolle darf das nicht: ein neuer Versuch hilft nicht, also kein „Erneut versuchen“. Nach einem
// Befehl spricht genau eine Live-Region, damit Vorleser nicht zwei Sätze übereinander hören.

describe('Befehle: changed false ist keine Erfolgsmeldung', () => {
  it('meldet nach „Ja, geliefert" mit changed false „Bestellung 0412 war bereits beendet."', async () => {
    const { api, openViews } = makeApi({
      advance: [{ status: 'ok', changed: false }],
    });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0412 war bereits beendet.'))).toBe(
        true,
      ),
    );
    expect(statusTexts().some((t) => t.includes('als geliefert beendet.'))).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(openViews).toHaveLength(2));
  });

  it('meldet nach dem Stornieren mit changed false „war bereits beendet." statt „storniert"', async () => {
    const { api } = makeApi({ cancel: [{ status: 'ok', changed: false }] });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0412 war bereits beendet.'))).toBe(
        true,
      ),
    );
    expect(statusTexts().some((t) => t.includes('storniert'))).toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('meldet nach „Nie abgeholt" mit changed false „war bereits beendet." ohne Grund', async () => {
    const { api } = makeApi({ advance: [{ status: 'ok', changed: false }] });
    renderView(api);
    const dialog = await openReasonSheet(UNPAID_PICKUP);
    pick(dialog, 'Nicht abgeholt');

    fireEvent.click(confirmButton(dialog, UNPAID_PICKUP));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0413 war bereits beendet.'))).toBe(
        true,
      ),
    );
    expect(statusTexts().some((t) => t.includes('beendet: Nicht abgeholt'))).toBe(false);
  });

  it('meldet bei changed true weiter den Erfolg', async () => {
    const { api } = makeApi({ advance: [{ status: 'ok', changed: true }] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0412 als geliefert beendet.'))).toBe(
        true,
      ),
    );
    expect(statusTexts().some((t) => t.includes('war bereits'))).toBe(false);
  });
});

describe('Befehle: Schlüssel schon vergeben', () => {
  it('zeigt in der Rückfrage die Bitte, neu zu laden, ohne „Erneut versuchen"', async () => {
    const { api, advances } = makeApi({ advance: [{ status: 'key_reused' }] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() =>
      expect(dialog.textContent ?? '').toContain(
        'Diese Änderung passt nicht zur Bestellung. Seite neu laden und erneut versuchen.',
      ),
    );
    expect(within(dialog).queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
    expect(advances).toHaveLength(1);
    expect(statusTexts().some((t) => t.includes('ließ sich nicht beenden'))).toBe(false);
  });
});

describe('Befehle: 403 ohne „Erneut versuchen"', () => {
  it('zeigt in der Rückfrage „Das darfst du nicht." und keinen Knopf „Erneut versuchen"', async () => {
    const { api, advances } = makeApi({ advance: [{ status: 'forbidden' }] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(document.body.textContent ?? '').toContain('Das darfst du nicht.'));
    expect(screen.queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
    expect(advances).toHaveLength(1);
    expect(statusTexts().some((t) => t.includes('beendet.'))).toBe(false);
    // Der Hinweis ist als Meldung erreichbar, nicht nur als Farbe.
    const alerts = screen.getAllByRole('alert').map((el) => el.textContent ?? '');
    expect(alerts.some((t) => t.includes('Das darfst du nicht.'))).toBe(true);
  });

  it('lässt nach 403 einen Weg zurück offen („Abbrechen")', async () => {
    const { api } = makeApi({ advance: [{ status: 'forbidden' }] });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
    await waitFor(() => expect(document.body.textContent ?? '').toContain('Das darfst du nicht.'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('zeigt im Grund-Blatt „Das darfst du nicht." ohne Aufforderung, es erneut zu versuchen', async () => {
    const { api, cancels } = makeApi({ cancel: [{ status: 'forbidden' }] });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(dialog.textContent ?? '').toContain('Das darfst du nicht.'));
    const alerts = within(dialog)
      .getAllByRole('alert')
      .map((el) => el.textContent ?? '');
    const forbidden = alerts.find((t) => t.includes('Das darfst du nicht.')) ?? '';
    expect(forbidden).not.toMatch(/erneut versuchen/i);
    expect(within(dialog).queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
    expect(cancels).toHaveLength(1);
    expect(statusTexts().some((t) => t.includes('storniert'))).toBe(false);
  });
});

describe('Befehle: genau eine Ansage nach Erfolg', () => {
  function listWithNotes(orders: readonly OpenOrderListItem[]): ListOrdersResult {
    return {
      status: 'ok',
      view: 'open',
      list: {
        orders: [...orders],
        incomplete: [
          {
            id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000499',
            order_number: '0499',
            business_date: BUSINESS_DAY,
            problem: 'delivery_without_address',
          },
        ],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: true,
      },
    };
  }

  function speakingRegions(): string[] {
    return statusTexts().filter((t) => t.trim() !== '');
  }

  it('spricht nach dem Beenden nur der Toast, nicht zusätzlich die Hinweise der neu geladenen Liste', async () => {
    const { api, openViews } = makeApi({
      open: [listWithNotes(DEFAULT_ORDERS), listWithNotes([pickup(), takeaway()])],
    });
    renderView(api);
    const dialog = await openConfirmFromRow(DELIVERY_KIND);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(lane(DELIVERIES).textContent ?? '').not.toContain('0412'));
    await waitFor(() =>
      expect(speakingRegions().some((t) => t.includes('als geliefert beendet.'))).toBe(true),
    );
    expect(speakingRegions()).toHaveLength(1);
  });

  it('spricht nach dem Stornieren genau eine Region', async () => {
    const { api, openViews } = makeApi({
      open: [listWithNotes(DEFAULT_ORDERS), listWithNotes([pickup(), takeaway()])],
    });
    renderView(api);
    const dialog = await openReasonSheet(CANCEL_DELIVERY);
    pick(dialog, 'Kunde hat abgesagt');

    fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(speakingRegions().some((t) => t.includes('storniert'))).toBe(true));
    expect(speakingRegions()).toHaveLength(1);
  });

  it('sagt die Hinweise beim Druck auf „Neu laden" weiterhin an', async () => {
    const { api, openViews } = makeApi({
      open: [listWithNotes(DEFAULT_ORDERS)],
    });
    renderView(api);
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() =>
      expect(speakingRegions().some((t) => t.includes('Liste gekürzt'))).toBe(true),
    );
  });
});

// ---------------------------------------------------------------------------------------------------
// Unklarer Ausgang beim Beenden: Zeitlimit, Verbindung weg oder unlesbare Antwort heißt nicht „nichts
// geändert" — die Anfrage kann angekommen sein. Rückfrage und Grund-Blatt sagen das ehrlich und die
// Liste wird neu geladen. Vom Server sicher Abgelehntes (403, 400) bleibt „Nichts wurde geändert".

const UNCLEAR_END = 'Unklar, ob die Änderung angekommen ist';
const NOTHING_CHANGED_END = 'Nichts wurde geändert';

describe('Befehle: unklarer Ausgang beim Beenden', () => {
  const unclear: readonly [OrderCommandResult, RegExp][] = [
    [{ status: 'timeout' }, /zu lange gedauert/i],
    [{ status: 'error' }, /schiefgelaufen/i],
    [{ status: 'network' }, /Keine Verbindung/i],
  ];
  for (const [result, text] of unclear) {
    it(`sagt in der Rückfrage bei ${result.status} „Unklar …" statt „Nichts wurde geändert" und lädt neu`, async () => {
      const { api, openViews } = makeApi({ advance: [result] });
      renderView(api);
      const dialog = await openConfirmFromRow(DELIVERY_KIND);
      expect(openViews).toHaveLength(1);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent ?? '').toMatch(text);
      expect(alert.textContent ?? '').toContain(UNCLEAR_END);
      expect(alert.textContent ?? '').not.toContain(NOTHING_CHANGED_END);
      await waitFor(() => expect(openViews).toHaveLength(2));
    });

    it(`sagt im Grund-Blatt beim Stornieren bei ${result.status} „Unklar …" und lädt neu`, async () => {
      const { api, openViews } = makeApi({ cancel: [result] });
      renderView(api);
      const dialog = await openReasonSheet(CANCEL_DELIVERY);
      pick(dialog, 'Kunde hat abgesagt');
      expect(openViews).toHaveLength(1);

      fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent ?? '').toMatch(text);
      expect(alert.textContent ?? '').toContain(UNCLEAR_END);
      expect(alert.textContent ?? '').not.toContain(NOTHING_CHANGED_END);
      await waitFor(() => expect(openViews).toHaveLength(2));
    });
  }

  const rejected: readonly OrderCommandResult[] = [
    { status: 'forbidden' },
    { status: 'bad_request' },
  ];
  for (const result of rejected) {
    it(`bleibt in der Rückfrage bei ${result.status} bei „Nichts wurde geändert" und lädt nicht neu`, async () => {
      const { api, openViews } = makeApi({ advance: [result] });
      renderView(api);
      const dialog = await openConfirmFromRow(DELIVERY_KIND);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));

      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent ?? '').toContain(NOTHING_CHANGED_END);
      expect(alert.textContent ?? '').not.toContain(UNCLEAR_END);
      await act(async () => {
        await Promise.resolve();
      });
      expect(openViews).toHaveLength(1);
    });

    it(`bleibt im Grund-Blatt bei ${result.status} bei „Nichts wurde geändert" und lädt nicht neu`, async () => {
      const { api, openViews } = makeApi({ cancel: [result] });
      renderView(api);
      const dialog = await openReasonSheet(CANCEL_DELIVERY);
      pick(dialog, 'Kunde hat abgesagt');

      fireEvent.click(confirmButton(dialog, CANCEL_DELIVERY));

      const alert = await within(dialog).findByRole('alert');
      expect(alert.textContent ?? '').toContain(NOTHING_CHANGED_END);
      expect(alert.textContent ?? '').not.toContain(UNCLEAR_END);
      await act(async () => {
        await Promise.resolve();
      });
      expect(openViews).toHaveLength(1);
    });
  }
});

describe('Grund-Blatt: nennt die Bestellung aus dem Detail des Servers', () => {
  const NAME = 'Erika Beispiel (erfunden)';

  async function openCancelSheet(api: OrdersApi): Promise<HTMLElement> {
    renderView(api);
    const sheet = await openSheet('0412');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    return screen.findByRole('dialog', { name: 'Bestellung 0412 stornieren' });
  }

  it('zeigt Adresse und Summe des Details, nicht die Werte der Liste', async () => {
    const item = delivery({ contact_name: NAME, total_cents: 2340 });
    const { api } = makeApi({
      open: [openList([item])],
      details: [detailOf(item, { total_cents: 2750 })],
    });
    const dialog = await openCancelSheet(api);

    const line = dialog.querySelector('.cancel__what')?.textContent ?? '';
    expect(line).toContain('Musterweg 12');
    expect(line).toMatch(/27,50\s€/);
    expect(line).not.toMatch(/23,40/);
  });

  it('sagt nach dem Stornieren weder Betrag noch Adresse noch Namen an', async () => {
    const item = delivery({ contact_name: NAME, total_cents: 2340 });
    const { api } = makeApi({ open: [openList([item])], details: [detailOf(item)] });
    const dialog = await openCancelSheet(api);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kunde hat abgesagt' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }));

    await waitFor(() =>
      expect(statusTexts().some((text) => text.includes('Bestellung 0412 storniert'))).toBe(true),
    );
    const said = statusTexts().join(' ');
    expect(said).not.toMatch(/€|\d+,\d{2}/);
    expect(said).not.toContain('Musterweg');
    expect(said).not.toContain(NAME);
  });
});
