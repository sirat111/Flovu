import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AcknowledgeOrderBodySchema,
  type AcknowledgeOrderBody,
  type OpenOrderListItem,
  type OrderDetail,
  type OrderListView,
} from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { OrdersView } from './OrdersView';
import { historySettled } from '../../test/history-settle';

// Quittieren aus der Übersicht (Prototyp annahme-uebersicht, Spalte „Quittieren“, `nowBar()`,
// `stages()`): Quittieren setzt ein Merkmal, keinen Zustand (ADR 0010) — deshalb ein Tipp ohne
// Rückfrage, idempotent auf dem Server. Der Tipp ruft den Befehl genau einmal, meldet „Bestellung NNNN
// quittiert.“, lädt neu und setzt den Fokus auf „Neu laden“. `changed:false` heißt „war bereits
// quittiert“; Konflikt oder verschwundene Bestellung führen zum Hinweis „inzwischen geändert“; jeder
// andere Fehler bleibt sichtbar. Ob quittiert werden muss, sagt nur `acknowledged`. Erfundene, erkennbar
// unechte Testdaten; die API wird hereingereicht.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

const VOICE_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000512';
const VOICE_PICKUP_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000513';
const MANUAL_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000514';
const CONTACT = 'Erika Beispiel (erfunden)';

function voiceDelivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: VOICE_ID,
    order_number: '0512',
    order_type: 'delivery',
    channel: 'voice',
    acknowledged: false,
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
    id: MANUAL_ID,
    order_number: '0514',
    channel: 'manual',
    acknowledged: true,
    contact_name: null,
    ...overrides,
  };
}

function detailOf(item: OpenOrderListItem, overrides: Partial<OrderDetail> = {}): OrderDetail {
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
          contact_phone: '+49 30 23125 012',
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

const BEFORE = [voiceDelivery(), manualPickup()];
const AFTER = [voiceDelivery({ acknowledged: true }), manualPickup()];

interface Routes {
  readonly open?: Answer<ListOrdersResult>[];
  readonly details?: readonly OrderDetail[];
  readonly acknowledge?: Answer<OrderCommandResult>[];
}

interface Sent {
  readonly id: string;
  readonly body: AcknowledgeOrderBody;
}

interface Recorded {
  readonly api: OrdersApi;
  readonly openViews: OrderListView[];
  readonly acknowledges: Sent[];
  readonly otherCommands: string[];
}

function makeApi(routes: Routes = {}): Recorded {
  const openViews: OrderListView[] = [];
  const acknowledges: Sent[] = [];
  const otherCommands: string[] = [];
  const details = routes.details ?? BEFORE.map((item) => detailOf(item));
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
      const order = details.find((d) => d.id === id);
      return order === undefined ? { status: 'not_found' } : { status: 'ok', order };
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
      acknowledges.push({ id, body });
      return take(routes.acknowledge, { status: 'ok', changed: true });
    },
  };
  return { api, openViews, acknowledges, otherCommands };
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

const ACK = /^Quittieren/;
const DELIVERIES = /^Lieferungen/;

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

function nowBar(): HTMLElement {
  return screen.getByRole('region', { name: 'Jetzt' });
}

function statusTexts(): string[] {
  return screen.queryAllByRole('status').map((el) => el.textContent ?? '');
}

function alertTexts(): string[] {
  return screen.queryAllByRole('alert').map((el) => el.textContent ?? '');
}

function stagesOf(dialog: HTMLElement): string[] {
  const list = within(dialog).getByRole('list', { name: 'Stand der Bestellung' });
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');
}

async function openSheet(number: string): Promise<HTMLElement> {
  await ready();
  fireEvent.click(screen.getByRole('button', { name: `Bestellung ${number} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Quittieren in der Zeile: ein Tipp ohne Rückfrage', () => {
  it('ruft acknowledgeOrder genau einmal für diese Bestellung, ohne Rückfrage und ohne Blatt', async () => {
    const { api, acknowledges, otherCommands } = makeApi();
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(acknowledges).toHaveLength(1));
    expect(acknowledges[0]?.id).toBe(VOICE_ID);
    expect(AcknowledgeOrderBodySchema.parse(acknowledges[0]?.body)).toEqual(acknowledges[0]?.body);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(otherCommands).toEqual([]);
  });

  it('fängt einen Doppeltipp ab, solange der erste läuft', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, acknowledges } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();
    const button = rowAckButton('0512');

    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => {
      await Promise.resolve();
    });

    expect(acknowledges).toHaveLength(1);
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });

  it('sperrt auch einen Tipp in der Jetzt-Leiste, solange die Zeile quittiert', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, acknowledges } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(acknowledges).toHaveLength(1);
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });
});

describe('Quittieren in der Zeile: Ergebnis', () => {
  it('meldet „Bestellung 0512 quittiert.", lädt neu und stellt die Bestellung in ihre Art-Spalte', async () => {
    const { api, openViews } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() => expect(lane(ACK).textContent ?? '').not.toContain('0512'));
    expect(lane(DELIVERIES).textContent ?? '').toContain('0512');
  });

  it('nennt im Toast keine Personendaten und bietet kein „Rückgängig"', async () => {
    const { api } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    const toast = statusTexts().find((t) => t.includes('0512')) ?? '';
    expect(toast).not.toContain(CONTACT);
    expect(toast).not.toContain('Musterweg');
    expect(toast).not.toContain('23125');
    expect(screen.queryByRole('button', { name: /Rückgängig/i })).toBeNull();
  });

  it('spricht danach genau eine Live-Region', async () => {
    const withNotes: ListOrdersResult = {
      status: 'ok',
      view: 'open',
      list: {
        orders: [...AFTER],
        incomplete: [],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: true,
      },
    };
    const { api, openViews } = makeApi({ open: [openList(BEFORE), withNotes] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(openViews).toHaveLength(2));
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    expect(statusTexts().filter((t) => t.trim() !== '')).toHaveLength(1);
  });

  it('meldet bei changed false „Bestellung 0512 war bereits quittiert." statt Erfolg', async () => {
    const { api, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
      acknowledge: [{ status: 'ok', changed: false }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 war bereits quittiert.'))).toBe(
        true,
      ),
    );
    expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(false);
    await waitFor(() => expect(openViews).toHaveLength(2));
  });

  const stale: readonly OrderCommandResult[] = [{ status: 'conflict' }, { status: 'not_found' }];
  for (const result of stale) {
    it(`zeigt bei ${result.status} den Hinweis „inzwischen geändert" und lädt neu`, async () => {
      const { api, openViews, acknowledges } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));

      await waitFor(() =>
        expect(alertTexts().some((t) => t.includes('0512') && /inzwischen geändert/.test(t))).toBe(
          true,
        ),
      );
      await waitFor(() => expect(openViews).toHaveLength(2));
      expect(acknowledges).toHaveLength(1);
      expect(statusTexts().some((t) => t.includes('quittiert.'))).toBe(false);
      // Der Hinweis behauptet nicht, die Bestellung habe sich nicht beenden lassen.
      const note = alertTexts().find((t) => t.includes('0512')) ?? '';
      expect(note).not.toMatch(/beenden/);
      expect(note).not.toContain(CONTACT);
    });
  }

  const failures: readonly [OrderCommandResult, RegExp][] = [
    [{ status: 'network' }, /Keine Verbindung/i],
    [{ status: 'timeout' }, /zu lange gedauert/i],
    [{ status: 'error' }, /schiefgelaufen/i],
    [{ status: 'bad_request' }, /schiefgelaufen/i],
  ];
  for (const [result, text] of failures) {
    it(`zeigt bei ${result.status} einen sichtbaren Hinweis und lässt die Bestellung in „Quittieren"`, async () => {
      const { api, acknowledges } = makeApi({ acknowledge: [result] });
      renderView(api);
      await ready();

      fireEvent.click(rowAckButton('0512'));

      await waitFor(() => expect(alertTexts().some((t) => text.test(t))).toBe(true));
      expect(acknowledges).toHaveLength(1);
      expect(statusTexts().some((t) => t.includes('quittiert.'))).toBe(false);
      expect(lane(ACK).textContent ?? '').toContain('0512');
      const note = alertTexts().find((t) => text.test(t)) ?? '';
      expect(note).not.toContain(CONTACT);
    });
  }

  it('lässt nach einem Verbindungsfehler einen neuen Tipp zu', async () => {
    // Nach einem unklaren Fehler laedt die Ansicht neu; dieser Abruf liefert noch den alten Stand,
    // damit der zweite Tipp an derselben Bestellung moeglich bleibt.
    const { api, acknowledges } = makeApi({
      open: [openList(BEFORE), openList(BEFORE), openList(AFTER)],
      acknowledge: [{ status: 'network' }, { status: 'ok', changed: true }],
    });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));
    await waitFor(() => expect(alertTexts().some((t) => /Keine Verbindung/i.test(t))).toBe(true));

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(acknowledges).toHaveLength(2));
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
  });

  it('zeigt bei 403 „Das darfst du nicht." ohne „Erneut versuchen"', async () => {
    const { api } = makeApi({ acknowledge: [{ status: 'forbidden' }] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() =>
      expect(alertTexts().some((t) => t.includes('Das darfst du nicht.'))).toBe(true),
    );
    expect(screen.queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
    const note = alertTexts().find((t) => t.includes('Das darfst du nicht.')) ?? '';
    expect(note).not.toMatch(/erneut versuchen/i);
  });

  it('meldet eine abgelaufene Sitzung nach oben', async () => {
    const onSessionExpired = vi.fn();
    const { api } = makeApi({ acknowledge: [{ status: 'session_expired' }] });
    renderView(api, onSessionExpired);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(statusTexts().some((t) => t.includes('quittiert.'))).toBe(false);
  });

  it('übersteht eine API, die entgegen dem Vertrag wirft, mit sichtbarem Hinweis', async () => {
    const { api } = makeApi();
    const throwing: OrdersApi = {
      ...api,
      completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
      async acknowledgeOrder() {
        throw new Error('kaputt');
      },
    };
    renderView(throwing);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    await waitFor(() => expect(alertTexts().some((t) => /schiefgelaufen/i.test(t))).toBe(true));
  });
});

describe('Quittieren in der Jetzt-Leiste', () => {
  it('quittiert mit einem Tipp, meldet es und zeigt danach „Alles im Fluss."', async () => {
    const { api, acknowledges } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() => expect(acknowledges).toHaveLength(1));
    expect(acknowledges[0]?.id).toBe(VOICE_ID);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() =>
      expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true),
    );
    await waitFor(() => expect(nowBar().textContent ?? '').toContain('Alles im Fluss.'));
  });

  it('setzt den Fokus danach auf „Neu laden"', async () => {
    const { api } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neu laden' })),
    );
  });

  it('nennt in der Leiste nach dem Quittieren keine Personendaten', async () => {
    const { api } = makeApi({ open: [openList(BEFORE), openList(AFTER)] });
    renderView(api);
    await ready();

    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() => expect(nowBar().textContent ?? '').toContain('Alles im Fluss.'));
    expect(nowBar().textContent ?? '').not.toContain(CONTACT);
  });

  it('zeigt bei zwei wartenden nach dem ersten Quittieren die zweite', async () => {
    const both = [voiceDelivery(), voicePickup()];
    const afterFirst = [voiceDelivery({ acknowledged: true }), voicePickup()];
    const { api } = makeApi({ open: [openList(both), openList(afterFirst)] });
    renderView(api);
    await ready();
    expect(nowBar().textContent ?? '').toMatch(/\+ 1 weitere zu quittieren/);

    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() => expect(nowBar().textContent ?? '').toContain('0513 · Abholung'));
    expect(nowBar().textContent ?? '').not.toMatch(/weitere/);
  });
});

describe('Quittieren im Blatt', () => {
  it('macht „Quittieren" zur Haupt-Aktion einer unquittierten Bestellung, Stornieren bleibt erreichbar', async () => {
    renderView(makeApi().api);
    const sheet = await openSheet('0512');

    const main = within(sheet).getByRole('button', { name: /^Quittieren/ });
    expect(main.classList.contains('btn--big')).toBe(true);
    expect(main.classList.contains('btn--attention')).toBe(true);
    expect(within(sheet).queryByRole('button', { name: /^Geliefert/ })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Stornieren' })).toBeDefined();
  });

  it('zeigt im Wellen-Status vorher „Quittieren · noch offen"', async () => {
    renderView(makeApi().api);
    const stages = stagesOf(await openSheet('0512'));

    expect(stages[1]).toContain('Quittieren');
    expect(stages[1]).toContain('noch offen');
  });

  it('zeigt im Wellen-Status einer quittierten Bestellung „Quittiert", ohne einen Druck zu behaupten', async () => {
    const acked = voiceDelivery({ acknowledged: true });
    renderView(makeApi({ open: [openList([acked])], details: [detailOf(acked)] }).api);
    const sheet = await openSheet('0512');
    const stages = stagesOf(sheet);

    expect(stages[1]).toContain('Quittiert');
    expect(stages[1]).not.toMatch(/Bon gedruckt/);
    expect(stages[1]).not.toContain('noch offen');
    // Danach ist die Haupt-Aktion wieder das Beenden.
    expect(within(sheet).getByRole('button', { name: /^Geliefert/ })).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: /^Quittieren/ })).toBeNull();
  });

  it('quittiert aus dem Blatt mit einem Tipp, schließt es, meldet es und setzt den Fokus auf „Neu laden"', async () => {
    const { api, acknowledges, openViews } = makeApi({
      open: [openList(BEFORE), openList(AFTER)],
    });
    renderView(api);
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));

    await waitFor(() => expect(acknowledges).toHaveLength(1));
    expect(acknowledges[0]?.id).toBe(VOICE_ID);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(openViews).toHaveLength(2));
    expect(statusTexts().some((t) => t.includes('Bestellung 0512 quittiert.'))).toBe(true);
    await historySettled();
    expect(window.location.search).toBe('');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neu laden' })),
    );
  });

  it('fängt im Blatt einen Doppeltipp ab', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, acknowledges } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    const sheet = await openSheet('0512');
    const main = within(sheet).getByRole('button', { name: /^Quittieren/ });

    fireEvent.click(main);
    fireEvent.click(main);
    await act(async () => {
      await Promise.resolve();
    });

    expect(acknowledges).toHaveLength(1);
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });

  it('lässt eine unquittierte Bestellung über „Stornieren" beenden, ohne vorher zu quittieren', async () => {
    const { api, acknowledges } = makeApi();
    renderView(api);
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

    expect(await screen.findByRole('dialog', { name: 'Bestellung 0512 stornieren' })).toBeDefined();
    expect(acknowledges).toHaveLength(0);
  });
});

// Ein laufender Befehl sperrt die übrigen Knöpfe nur kurz (Doppeltipp); sie öffnen danach wieder ein Blatt. Die
// Ankündigung `aria-haspopup` bleibt deshalb stehen — weg fällt sie nur, wenn ein Grund sie dauerhaft sperrt.
describe('Quittieren läuft: andere Knöpfe kündigen ihr Blatt weiter an', () => {
  it('in der Zeile', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    await ready();

    fireEvent.click(rowAckButton('0512'));

    const pickup = within(rowOf(/^Abholung/, '0514')).getByRole('button', { name: /^Abgeholt/ });
    expect(pickup.getAttribute('aria-disabled')).toBe('true');
    expect(pickup.getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });

  it('im Blatt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi({ acknowledge: [pending.promise] });
    renderView(api);
    const sheet = await openSheet('0512');

    fireEvent.click(within(sheet).getByRole('button', { name: /^Quittieren/ }));

    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(cancel.getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => {
      pending.resolve({ status: 'ok', changed: true });
      await pending.promise;
    });
  });
});
