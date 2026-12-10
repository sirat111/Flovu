import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OrderDetail, RescheduleOrderBody } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type {
  GetOrderTimeResult,
  ListOrdersResult,
  OrderAmendApi,
  OrdersApi,
  RescheduleOrderOutcome,
} from '../api/orders';
import { OrdersView } from './OrdersView';

// Zeit umstellen aus der Übersicht (Prototyp annahme-uebersicht, Zeitwahl): Auslöser in der Jetzt-Leiste und im
// Detailblatt, die Zeiten kommen vom Server, die App rechnet keine Uhrzeit. Der Befehl ändert nur die Zeit; danach
// lädt die Liste neu. Eine Wiederholung nach unklarem Ausgang schickt denselben Schlüssel. Die Uhr des Servers kommt
// mit der Liste. Erfundene Testdaten.

const TZ = 'Europe/Berlin';
const DAY = '2026-11-04';
const ORDER_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000411';
const SERVER_TIME = '2026-11-04T18:00:00.000Z';
const OVERDUE = '2026-11-04T17:48:00.000Z';

function item(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: ORDER_ID,
    order_number: '0411',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: DAY,
    received_at: '2026-11-04T17:28:00.000Z',
    due_at: OVERDUE,
    contact_name: 'Testkundin (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

function detail(extra: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: '0411',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: 20,
    quoted_minutes: null,
    current_revision: 1,
    business_date: DAY,
    received_at: '2026-11-04T17:28:00.000Z',
    due_at: OVERDUE,
    subtotal_cents: 2340,
    total_cents: 2340,
    manual_total: null,
    combo_groups: [],
    positions: [],
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
    ...extra,
  };
}

const MINUTES_OPTIONS: GetOrderTimeResult = {
  status: 'ok',
  options: {
    kind: 'minutes',
    confirmed_minutes: 20,
    due_at: OVERDUE,
    options: [
      { minutes: 20, due_at: OVERDUE },
      { minutes: 40, due_at: '2026-11-04T18:08:00.000Z' },
      { minutes: 60, due_at: '2026-11-04T18:28:00.000Z' },
    ],
  },
};

const CLOCK_OPTIONS: GetOrderTimeResult = {
  status: 'ok',
  options: { kind: 'requested', due_at: '2026-11-04T19:00:00.000Z', clock: '20:00' },
};

function setup(
  opts: {
    readonly list?: readonly OpenOrderListItem[];
    readonly options?: GetOrderTimeResult;
    readonly answers?: readonly RescheduleOrderOutcome[];
    readonly order?: OrderDetail;
    readonly amend?: boolean;
  } = {},
) {
  const sent: RescheduleOrderBody[] = [];
  const listCalls = { count: 0 };
  const queue = [...(opts.answers ?? [{ status: 'ok', changed: true } as const])];
  const unused = async () => ({ status: 'error' }) as const;
  const open: ListOrdersResult = {
    status: 'ok',
    view: 'open',
    list: {
      orders: [...(opts.list ?? [item()])],
      incomplete: [],
      truncated: false,
      server_time: SERVER_TIME,
      preorder_highlight_minutes: 30,
    },
  };
  const api: OrdersApi = {
    async listOrders(view) {
      if (view === 'open') {
        listCalls.count += 1;
        return open;
      }
      return { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
    },
    getOrderDetail: async () => ({ status: 'ok', order: opts.order ?? detail() }),
    advanceOrder: unused,
    cancelOrder: unused,
    acknowledgeOrder: unused,
    completeDeliveryAddress: unused,
  };
  const orders: OrderAmendApi = {
    amendOrder: async () => ({ status: 'unclear' }),
    changeOrderNote: unused,
    getOrderTime: async () => opts.options ?? MINUTES_OPTIONS,
    async rescheduleOrder(_id, body) {
      sent.push(body);
      return queue.length > 1
        ? (queue.shift() ?? { status: 'error' })
        : (queue[0] ?? { status: 'error' });
    },
  };
  // Nur die Bestellzeit-Wege zählen hier; die Ansicht „Ändern“ öffnet kein Test dieser Datei.
  const noOrdering: unknown = {};
  const ordering = noOrdering as NewOrderApi;
  render(
    <OrdersView
      api={api}
      timezone={TZ}
      businessDay={DAY}
      onSessionExpired={() => undefined}
      {...(opts.amend === false ? {} : { amend: { orders, ordering } })}
    />,
  );
  return { sent, listCalls };
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function bar(): HTMLElement {
  return screen.getByRole('region', { name: 'Jetzt' });
}

async function openFromBar(): Promise<HTMLElement> {
  await settle();
  fireEvent.click(within(bar()).getByRole('button', { name: /Abholzeit ändern/ }));
  await settle();
  return screen.getByRole('dialog', { name: 'Abholzeit ändern' });
}

describe('OrdersView — changing the time', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('measures against the clock of the list: the bar names the minutes over the time', async () => {
    setup();
    await settle();
    expect(within(bar()).getByText('12 Min über der Zeit')).toBeTruthy();
  });

  it('the sheet offers the times of the server with the current one marked', async () => {
    setup();
    const sheet = await openFromBar();
    const current = within(sheet).getByRole('button', { pressed: true });
    expect(current.textContent).toContain('18:48');
    expect(current.textContent).toContain('jetzt');
    expect(current.textContent).toContain('20 Min');
    expect(within(sheet).getByRole('button', { name: /19:08.*40 Min/ })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: /19:28.*1 Std/ })).toBeTruthy();
  });

  it('a tap changes the time, closes the sheet, reloads the list and says so', async () => {
    const { sent, listCalls } = setup();
    const sheet = await openFromBar();
    const before = listCalls.count;
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ confirmed_minutes: 40 });
    expect(screen.queryByRole('dialog', { name: 'Abholzeit ändern' })).toBeNull();
    expect(listCalls.count).toBeGreaterThan(before);
    expect(screen.getByText('Zeit von Bestellung 0411 geändert.')).toBeTruthy();
  });

  it('is reached from the detail sheet too', async () => {
    const { sent } = setup();
    await settle();
    fireEvent.click(
      screen.getAllByRole('button', { name: /Bestellung 0411 öffnen/ })[0] as HTMLElement,
    );
    await settle();
    const detailSheet = screen.getByRole('dialog', { name: /Bestellung 0411/ });
    fireEvent.click(within(detailSheet).getByRole('button', { name: 'Abholzeit ändern' }));
    await settle();
    const sheet = screen.getByRole('dialog', { name: 'Abholzeit ändern' });
    fireEvent.click(within(sheet).getByRole('button', { name: /19:28/ }));
    await settle();
    expect(sent[0]).toMatchObject({ confirmed_minutes: 60 });
  });

  it('offers no change in the detail of a pre-order for another day', async () => {
    setup({
      list: [
        item({
          is_preorder: true,
          business_date: '2026-11-05',
          due_at: '2026-11-05T18:00:00.000Z',
        }),
      ],
      order: detail({
        is_preorder: true,
        confirmed_minutes: null,
        business_date: '2026-11-05',
        due_at: '2026-11-05T18:00:00.000Z',
      }),
    });
    await settle();
    fireEvent.click(
      screen.getAllByRole('button', { name: /Bestellung 0411 öffnen/ })[0] as HTMLElement,
    );
    await settle();
    const sheet = screen.getByRole('dialog', { name: /Bestellung 0411/ });
    expect(within(sheet).queryByRole('button', { name: /zeit ändern/i })).toBeNull();
    expect(within(sheet).getByText('Vorbestellung')).toBeTruthy();
    expect(within(sheet).getByText(/Do 5\.11\. · bis 19:00/)).toBeTruthy();
  });

  it('without the way to change nothing offers it', async () => {
    setup({ amend: false });
    await settle();
    expect(within(bar()).queryByRole('button', { name: /ändern/ })).toBeNull();
    expect(within(bar()).getByText(/18:48/)).toBeTruthy();
  });

  it('keeps the sheet open and names a time in the past; the next value takes a new key', async () => {
    const { sent } = setup({
      answers: [
        { status: 'conflict', error: 'time_past' },
        { status: 'ok', changed: true },
      ],
    });
    const sheet = await openFromBar();
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    expect(within(sheet).getByRole('alert').textContent).toContain('schon vorbei');
    fireEvent.click(within(sheet).getByRole('button', { name: /19:28/ }));
    await settle();
    expect(sent[0]?.idempotency_key).not.toBe(sent[1]?.idempotency_key);
  });

  it('keeps the sheet open on a key used elsewhere and asks to reload', async () => {
    setup({ answers: [{ status: 'conflict', error: 'idempotency_key_reused' }] });
    const sheet = await openFromBar();
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    expect(within(sheet).getByRole('alert').textContent).toContain(
      'Diese Änderung passt nicht zur Bestellung. Seite neu laden und erneut versuchen.',
    );
  });

  it('takes a new key for the same time after a key used elsewhere', async () => {
    const { sent } = setup({
      answers: [
        { status: 'conflict', error: 'idempotency_key_reused' },
        { status: 'ok', changed: true },
      ],
    });
    const sheet = await openFromBar();
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotency_key).not.toBe(sent[0]?.idempotency_key);
  });

  it('repeats an unclear outcome with the same key', async () => {
    const { sent } = setup({ answers: [{ status: 'network' }, { status: 'ok', changed: true }] });
    const sheet = await openFromBar();
    const option = within(sheet).getByRole('button', { name: /19:08/ });
    fireEvent.click(option);
    await settle();
    expect(within(sheet).getByRole('alert')).toBeTruthy();
    fireEvent.click(option);
    await settle();
    expect(sent).toHaveLength(2);
    expect(sent[0]?.idempotency_key).toBe(sent[1]?.idempotency_key);
  });

  it('an order that ended in between closes the sheet and says so over the list', async () => {
    setup({ answers: [{ status: 'conflict', error: 'not_open' }] });
    const sheet = await openFromBar();
    fireEvent.click(within(sheet).getByRole('button', { name: /19:08/ }));
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Abholzeit ändern' })).toBeNull();
    expect(screen.getByText(/ließ sich nicht mehr umstellen/)).toBeTruthy();
  });

  it('names when the times can no longer be read', async () => {
    setup({ options: { status: 'conflict' } });
    const sheet = await openFromBar();
    expect(within(sheet).getByText(/lässt sich nicht mehr ändern/)).toBeTruthy();
  });

  it('offers a retry when reading the times fails', async () => {
    setup({ options: { status: 'network' } });
    const sheet = await openFromBar();
    expect(within(sheet).getByRole('button', { name: 'Erneut versuchen' })).toBeTruthy();
  });

  describe('a pre-order due today', () => {
    const PRE = item({ is_preorder: true, due_at: '2026-11-04T18:20:00.000Z' });

    async function openFromDetail(): Promise<HTMLElement> {
      await settle();
      fireEvent.click(
        screen.getAllByRole('button', { name: /Bestellung 0411 öffnen/ })[0] as HTMLElement,
      );
      await settle();
      const detailSheet = screen.getByRole('dialog', { name: /Bestellung 0411/ });
      fireEvent.click(within(detailSheet).getByRole('button', { name: 'Abholzeit ändern' }));
      await settle();
      return screen.getByRole('dialog', { name: 'Abholzeit ändern' });
    }

    it('gets a new clock on the same day, not a raster', async () => {
      const { sent } = setup({
        list: [PRE],
        options: CLOCK_OPTIONS,
        order: detail({ is_preorder: true, confirmed_minutes: null, due_at: PRE.due_at }),
      });
      const sheet = await openFromDetail();
      const field = within(sheet).getByLabelText('Uhrzeit');
      expect(field).toHaveProperty('value', '20:00');
      fireEvent.change(field, { target: { value: '21:00' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Uhrzeit speichern' }));
      await settle();
      expect(sent[0]).toMatchObject({ requested_clock: '21:00' });
      expect(sent[0]).not.toHaveProperty('confirmed_minutes');
    });

    it('ties the hint and a rejection to the clock field', async () => {
      setup({
        list: [PRE],
        options: CLOCK_OPTIONS,
        answers: [{ status: 'conflict', error: 'closed' }],
        order: detail({ is_preorder: true, confirmed_minutes: null, due_at: PRE.due_at }),
      });
      const sheet = await openFromDetail();
      const field = within(sheet).getByLabelText('Uhrzeit');
      const described = () =>
        (field.getAttribute('aria-describedby') ?? '')
          .split(' ')
          .filter((id) => id !== '')
          .map((id) => document.getElementById(id)?.textContent ?? `fehlt: ${id}`);
      expect(described()).toEqual(['Die Vorbestellung bleibt am selben Tag.']);
      expect(field.getAttribute('aria-invalid')).toBeNull();

      fireEvent.change(field, { target: { value: '23:30' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Uhrzeit speichern' }));
      await settle();
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const alert = within(sheet).getByRole('alert');
      expect(described()).toEqual([
        'Die Vorbestellung bleibt am selben Tag.',
        alert.textContent ?? '',
      ]);
    });

    it('names a closed time and stays open', async () => {
      setup({
        list: [PRE],
        options: CLOCK_OPTIONS,
        answers: [{ status: 'conflict', error: 'closed' }],
        order: detail({ is_preorder: true, confirmed_minutes: null, due_at: PRE.due_at }),
      });
      const sheet = await openFromDetail();
      fireEvent.change(within(sheet).getByLabelText('Uhrzeit'), { target: { value: '23:30' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Uhrzeit speichern' }));
      await settle();
      expect(within(sheet).getByRole('alert').textContent).toContain('geschlossen');
    });
  });
});
