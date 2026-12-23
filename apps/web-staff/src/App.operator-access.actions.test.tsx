import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OpenOrderListItem,
  OperatorPermission,
  OperatorSessionInfo,
  OrderDetail,
} from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import type { DayOrdersApi, OrderAmendApi, OrdersApi } from './api/orders';
import type { PrintingApi } from './api/printing';
import { App, type AppProps } from './App';
import { newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf, ticket } from './callbacks/callback.test-support';
import { createTransportSignal } from './connectivity/transport-signal';
import { expectLockedAtPlace } from './owner/operator-access.test-support';
import { fakeHealth } from '../test/health-doubles';
import { historySettled } from '../test/history-settle';

// Handeln im Betreiber-Zugriff (ADR 0075): Was der Server der Sitzung als Befugnis nennt, geht wie beim Personal — ein
// Tipp, genau eine Anfrage, danach genau ein neuer Stand. Weist der Server sie doch ab, steht es sichtbar da; ist der
// Zugriff vorbei, steht „Zugriff beendet“ da. Was keine Befugnis öffnet, bleibt einzeln gesperrt, mit dem Grund am Ort.
// Handeln öffnet keinen Takt und keine Live-Meldung. APIs hereingereicht, erfundene Testdaten.

const REASON = 'Im Betreiber-Zugriff gesperrt.';
const STEP_1: readonly OperatorPermission[] = ['orders', 'receipt'];
const ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000712';
const NUMBER = '0712';
const DAY = '2026-10-06';

const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a094',
  role: 'owner',
  restaurant: { name: 'Pizzeria Handeln (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: DAY,
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
  permissions: [...STEP_1],
};

const ORDER: OpenOrderListItem = {
  id: ID,
  order_number: NUMBER,
  order_type: 'delivery',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: DAY,
  received_at: '2026-10-06T09:55:00.000Z',
  due_at: '2026-10-06T10:30:00.000Z',
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
};

const DETAIL: OrderDetail = {
  id: ID,
  order_number: NUMBER,
  order_type: 'delivery',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: 30,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: DAY,
  received_at: ORDER.received_at,
  due_at: ORDER.due_at,
  subtotal_cents: 1990,
  total_cents: 2340,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '17',
      item_name: 'Pizza Beispiel (erfunden)',
      variant_name: null,
      unit_price_cents: 1990,
      line_total_cents: 1990,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
    },
  ],
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 012',
    note: null,
    address: {
      street: 'Musterweg',
      house_number: '12',
      postal_code: '99901',
      city_district: null,
      floor: null,
    },
  },
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  ended_at: null,
  reason_code: null,
};

const UNACKNOWLEDGED = { channel: 'voice', acknowledged: false } as const;

type Answer = 'ok' | 'forbidden' | 'session_expired';

interface Harness {
  // Was an den Server ging, in der Reihenfolge.
  readonly sent: string[];
  readonly reads: { open: number; day: number; printing: number };
  readonly callbacks: ReturnType<typeof fakeCallbacksApi>;
  session: GetSessionResult;
}

function renderApp(
  options: {
    readonly permissions?: readonly OperatorPermission[] | undefined;
    readonly path?: string;
    readonly order?: Partial<OpenOrderListItem>;
    readonly detail?: Partial<OrderDetail>;
    readonly answer?: Answer;
    readonly extra?: Partial<AppProps>;
  } = {},
): Harness {
  window.history.replaceState(null, '', options.path ?? '/');
  const { permissions: _all, ...bare } = OPERATOR;
  const permissions = 'permissions' in options ? options.permissions : STEP_1;
  const session: OperatorSessionInfo =
    permissions === undefined ? bare : { ...bare, permissions: [...permissions] };
  const callbacks = fakeCallbacksApi([listOf([ticket(7)])]);
  const h: Harness = {
    sent: [],
    reads: { open: 0, day: 0, printing: 0 },
    callbacks,
    session: { status: 'ok', session },
  };
  const answer = options.answer ?? 'ok';
  const reply = <T,>(name: string, ok: T) => {
    h.sent.push(name);
    if (answer === 'session_expired') h.session = { status: 'unauthenticated' };
    return Promise.resolve(answer === 'ok' ? ok : { status: answer });
  };
  const done = { status: 'ok', changed: true } as const;
  const order = { ...ORDER, ...options.order };
  const detail = { ...DETAIL, ...options.detail };
  const api: AuthApi = {
    getSession: async () => h.session,
    listPeople: async () => ({ status: 'ok', people: [] }),
    login: async () => ({ status: 'invalid' }),
    logout: async () => ({ status: 'ok' }),
  };
  const ordersApi: OrdersApi = {
    async listOrders(view) {
      if (view !== 'open') {
        return { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
      }
      h.reads.open += 1;
      return {
        status: 'ok',
        view,
        list: {
          orders: [order],
          incomplete: [],
          truncated: false,
          server_time: OPERATOR.server_time,
          preorder_highlight_minutes: 30,
        },
      };
    },
    getOrderDetail: async () => ({ status: 'ok', order: detail }),
    advanceOrder: (_id, body) => reply(`advance:${body.to}`, done),
    cancelOrder: (_id, body) => reply(`cancel:${body.reason}`, done),
    acknowledgeOrder: () => reply('acknowledge', done),
    completeDeliveryAddress: () => reply('address', done),
  };
  const orderAmendApi: OrderAmendApi = {
    amendOrder: async () => {
      h.sent.push('amend');
      return { status: 'unclear' };
    },
    changeOrderNote: () => reply('note', done),
    rescheduleOrder: () => reply('time', done),
    getOrderTime: async () => ({
      status: 'ok',
      options: {
        kind: 'minutes',
        confirmed_minutes: 30,
        due_at: '2026-10-06T10:30:00.000Z',
        options: [{ minutes: 45, due_at: '2026-10-06T10:45:00.000Z' }],
      },
    }),
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      h.reads.day += 1;
      return {
        status: 'ok',
        list: {
          orders: [
            {
              ...order,
              status: 'received',
              ended_at: null,
              reason_code: null,
              total_cents: order.total_cents,
            },
          ],
          incomplete: [],
          truncated: false,
          business_date: DAY,
        },
      };
    },
  };
  const printingApi: PrintingApi = {
    getPrintingStatus: async () => {
      h.reads.printing += 1;
      return { status: 'timeout' };
    },
    getOrderPrintCopies: async () => ({ status: 'ok', copies: [] }),
  };
  render(
    <App
      api={api}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      daySearchApi={{
        searchOrdersByPhoneSuffix: async (suffix) => {
          h.sent.push(`search:${suffix.length}`);
          return { status: 'ok', result: { order_ids: [], truncated: false } };
        },
      }}
      orderHistoryApi={{
        getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
      }}
      orderAmendApi={orderAmendApi}
      orderReprintApi={{
        requestReprint: async (_id, body) => {
          h.sent.push(`reprint:${body.copy_label}`);
          return { status: 'requested' };
        },
      }}
      orderChangedBonApi={{
        requestChangedBon: async () => {
          h.sent.push('changed-bon');
          return { status: 'requested' };
        },
        recordReprintDecision: async (_id, body) => {
          h.sent.push(`decision:${body.decision}`);
          return { status: 'recorded' };
        },
      }}
      printingApi={printingApi}
      newOrderApi={newOrderApi}
      callbackTicketsApi={callbacks.api}
      staffAccessApi={{ endAccess: async () => ({ status: 'ended' }) }}
      snapshotStorage={{
        read: async () => undefined,
        write: async () => undefined,
        remove: async () => undefined,
      }}
      snapshotBinding={async () => 'b'.repeat(64)}
      staffAccessMark
      healthApi={fakeHealth('reachable').api}
      {...options.extra}
    />,
  );
  return h;
}

const findRow = () => screen.findByRole('button', { name: `Bestellung ${NUMBER} öffnen` });

async function openDetail(): Promise<HTMLElement> {
  fireEvent.click(await findRow());
  const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
  await within(sheet).findByRole('list', { name: 'Positionen' });
  return sheet;
}

const press = (scope: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Der Text, auf den ein Element verweist; ein Verweis ins Leere fällt auf.
function describedText(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => {
      const found = document.querySelectorAll(`[id="${id}"]`);
      expect(found).toHaveLength(1);
      return found[0]?.textContent ?? '';
    })
    .join(' ');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

interface Action {
  readonly name: string;
  readonly sends: string;
  readonly order?: Partial<OpenOrderListItem>;
  readonly detail?: Partial<OrderDetail>;
  readonly run: () => Promise<void>;
}

const ACTIONS: readonly Action[] = [
  {
    name: 'weiterschalten',
    sends: 'advance:delivered',
    run: async () => {
      press(await openDetail(), 'Geliefert');
      press(await screen.findByRole('alertdialog'), 'Ja, geliefert');
    },
  },
  {
    name: 'quittieren',
    sends: 'acknowledge',
    order: UNACKNOWLEDGED,
    detail: UNACKNOWLEDGED,
    run: async () => {
      press(await screen.findByRole('region', { name: /^Quittieren/ }), /^Quittieren/);
    },
  },
  {
    name: 'stornieren',
    sends: 'cancel:kunde_abgesagt',
    run: async () => {
      press(await openDetail(), 'Stornieren');
      const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` });
      press(sheet, 'Kunde hat abgesagt');
      press(sheet, 'Stornieren');
    },
  },
  {
    name: 'als nicht zugestellt beenden',
    sends: 'advance:ended_unpaid',
    run: async () => {
      press(await openDetail(), 'Nicht zugestellt');
      const sheet = await screen.findByRole('dialog', { name: /nicht zugestellt/ });
      press(sheet, 'Nicht zustellbar');
      press(sheet, 'Als nicht zugestellt beenden');
    },
  },
  {
    name: 'Notiz ändern',
    sends: 'note',
    run: async () => {
      press(await openDetail(), 'Notiz ändern');
      const sheet = await screen.findByRole('dialog', { name: 'Notiz ändern' });
      fireEvent.change(within(sheet).getByRole('textbox', { name: /Notiz/ }), {
        target: { value: 'Klingel geht nicht (erfunden)' },
      });
      press(sheet, 'Notiz speichern');
    },
  },
  {
    name: 'Zeit ändern',
    sends: 'time',
    run: async () => {
      press(await openDetail(), 'Lieferzeit ändern');
      const sheet = await screen.findByRole('dialog', { name: 'Lieferzeit ändern' });
      fireEvent.click(await within(sheet).findByRole('button', { name: /45 Min/ }));
    },
  },
  {
    name: 'Adresse nachtragen',
    sends: 'address',
    order: { delivery_address_pending: true },
    detail: { delivery_address_pending: true },
    run: async () => {
      press(await openDetail(), 'Adresse nachtragen');
      const sheet = await screen.findByRole('dialog', { name: 'Adresse nachtragen' });
      for (const [name, value] of [
        [/^Straße/, 'Beispielgasse (erfunden)'],
        [/^Hausnummer/, '3'],
      ] as const) {
        fireEvent.change(within(sheet).getByRole('textbox', { name }), { target: { value } });
      }
      press(sheet, 'Adresse speichern');
    },
  },
];

describe('Betreiber-Zugriff: Bestellungen bearbeiten', () => {
  it.each(ACTIONS)('$name: ein Tipp, eine Anfrage, ein neuer Stand', async (action) => {
    const h = renderApp(action);
    await findRow();
    const before = h.reads.open;

    await action.run();

    await waitFor(() => expect(h.sent).toEqual([action.sends]));
    await waitFor(() => expect(h.reads.open).toBe(before + 1));
    await settle();
    expect(h.sent).toEqual([action.sends]);
    expect(h.reads.open).toBe(before + 1);
  });

  it.each(ACTIONS)('$name: eine Ablehnung des Servers steht sichtbar da', async (action) => {
    renderApp({ ...action, answer: 'forbidden' });

    await action.run();

    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .map((alert) => alert.textContent)
          .join(' '),
      ).toContain('Das darfst du nicht.'),
    );
  });

  it.each(ACTIONS)('$name: ist der Zugriff vorbei, steht „Zugriff beendet“ da', async (action) => {
    renderApp({ ...action, answer: 'session_expired' });

    await action.run();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
  });

  it('sperrt alles, wenn der Server keine Befugnisse nennt, mit dem Grund einmal über der Liste', async () => {
    const h = renderApp({
      permissions: undefined,
      order: UNACKNOWLEDGED,
      detail: UNACKNOWLEDGED,
    });
    await findRow();

    const lane = screen.getByRole('region', { name: /^Quittieren/ });
    const acknowledge = within(lane).getByRole('button', { name: /^Quittieren/ });
    expect(acknowledge.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(acknowledge)).toBe(REASON);
    fireEvent.click(acknowledge);
    const sheet = await openDetail();
    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(cancel)).toBe(REASON);
    fireEvent.click(cancel);

    await settle();
    expect(h.sent).toEqual([]);
    expect(screen.queryByRole('dialog', { name: /stornieren/ })).toBeNull();
  });
});

describe('Betreiber-Zugriff: einzeln Gesperrtes neben Offenem', () => {
  it('sperrt „Ändern“ mit dem Grund am Ort; „Stornieren“ daneben ist offen', async () => {
    const h = renderApp();
    const sheet = await openDetail();

    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(cancel.getAttribute('aria-disabled')).toBeNull();
    expect(cancel.hasAttribute('aria-describedby')).toBe(false);
    const amend = within(sheet).getByRole('button', { name: 'Ändern' });
    expectLockedAtPlace(amend);
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(1);

    fireEvent.click(amend);

    await settle();
    expect(document.querySelector('.amend')).toBeNull();
    expect(screen.getByRole('dialog', { name: `Bestellung ${NUMBER}` })).toBe(sheet);
    expect(h.sent).toEqual([]);
  });

  it('sagt den Grund bei jedem Tipp auf „Ändern“ neu an', async () => {
    renderApp();
    const sheet = await openDetail();
    const said = () =>
      within(sheet)
        .getAllByRole('status')
        .flatMap((region) => [...region.children])
        .filter((entry) => entry.textContent === REASON);

    press(sheet, 'Ändern');
    const [first] = said();
    press(sheet, 'Ändern');
    const [second] = said();

    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  });

  it('sperrt „Neue Bestellung“ mit dem Grund am Ort', async () => {
    renderApp();
    await findRow();

    const group = screen.getByRole('group', { name: 'Neue Bestellung' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of buttons) expectLockedAtPlace(button);
    fireEvent.click(within(group).getByRole('button', { name: /Lieferung/ }));

    expect(window.location.pathname).toBe('/');
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('lässt am Rückruf-Zettel „Erledigt“ und „In Annahme übernehmen“ gesperrt, mit dem Grund am Ort', async () => {
    const h = renderApp();
    const calls = await screen.findByRole('region', { name: /^Zurückrufen/ });
    press(calls, /^Ansehen/);
    const sheet = await screen.findByRole('dialog');

    const locked = [...sheet.querySelectorAll<HTMLElement>('[aria-disabled="true"]')];
    expect(locked.map((button) => button.textContent)).toContain('Erledigt');
    for (const button of locked) {
      expectLockedAtPlace(button);
      fireEvent.click(button);
    }

    await settle();
    expect(h.callbacks.resolved).toEqual([]);
    expect(window.location.pathname).toBe('/');
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(1);
  });
});

describe('Betreiber-Zugriff: Bon und Suche', () => {
  async function openToday(): Promise<HTMLElement> {
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    fireEvent.click(await findRow());
    const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    return sheet;
  }

  it('fordert einen Nachdruck an', async () => {
    const h = renderApp({ path: '/heute' });

    press(await openToday(), 'Fahrer/Kunde drucken');

    await waitFor(() => expect(h.sent).toEqual(['reprint:fahrer_kunde']));
  });

  it('sperrt den Nachdruck ohne diese Befugnis, mit dem Grund am Ort', async () => {
    const h = renderApp({ path: '/heute', permissions: ['orders'] });
    const sheet = await openToday();

    const button = within(sheet).getByRole('button', { name: 'Fahrer/Kunde drucken' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toBe(REASON);
    fireEvent.click(button);

    await settle();
    expect(h.sent).toEqual([]);
  });

  const NOTICE = {
    reprint_notice: {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 2340,
      to_total_cents: 2590,
      notice_seq: 2,
    },
  } as const;

  it.each(['/', '/heute'])(
    'bietet auf %s die Wahl zum geänderten Bon an und schickt sie einmal',
    async (path) => {
      const h = renderApp({ path, detail: NOTICE });
      fireEvent.click(await findRow());

      const dialog = await screen.findByRole('alertdialog');
      press(dialog, /Fahrer.*informiert/);

      await waitFor(() => expect(h.sent).toEqual(['decision:driver_informed']));
      await historySettled();
    },
  );

  it('sucht auf „Heute“ auch nach dem Ende der Rufnummer', async () => {
    const h = renderApp({ path: '/heute' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    const field = screen.getByRole('searchbox', { name: 'Suchen' });
    expect(field.getAttribute('placeholder')).toContain('Rufnummer');
    expect(screen.queryByText(/Rufnummer nicht durchsucht/)).toBeNull();

    fireEvent.change(field, { target: { value: '23125' } });

    await waitFor(() => expect(h.sent).toEqual(['search:5']));
  });

  it('sagt ohne diese Befugnis am Feld, dass die Rufnummer nicht durchsucht wird, und fragt nichts', async () => {
    const h = renderApp({ path: '/heute', permissions: ['receipt'] });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    const field = screen.getByRole('searchbox', { name: 'Suchen' });

    expect(describedText(field)).toContain(`Rufnummer nicht durchsucht. ${REASON}`);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(field, { target: { value: '23125' } });
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });

    expect(h.sent).toEqual([]);
  });
});

describe('Betreiber-Zugriff: Handeln weckt keinen Takt', () => {
  it('fragt nach einer Handlung 20 Minuten lang nichts von selbst', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const h = renderApp();
    await findRow();
    press(await openDetail(), 'Geliefert');
    press(await screen.findByRole('alertdialog'), 'Ja, geliefert');
    await waitFor(() => expect(h.sent).toEqual(['advance:delivered']));
    await settle();
    const before = { ...h.reads, callbacks: h.callbacks.calls() };

    await act(async () => {
      vi.advanceTimersByTime(20 * 60_000);
      await Promise.resolve();
    });

    expect({ ...h.reads, callbacks: h.callbacks.calls() }).toEqual(before);
    expect(localStorage.length).toBe(0);
  });
});

describe('Betreiber-Zugriff: ohne Netz', () => {
  it.each(['/', '/heute'])('nennt auf %s nirgends den Weg auf Papier', async (path) => {
    const health = fakeHealth('reachable');
    renderApp({
      path,
      extra: {
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await findRow();
    health.set('unreachable');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await screen.findAllByText('Keine Verbindung.');
    expect(document.body.textContent).not.toMatch(/Papier/);
  });

  it('sperrt die Befehle mit dem Ausfall als Grund, ohne Papier', async () => {
    const health = fakeHealth('reachable');
    const h = renderApp({
      extra: {
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await findRow();
    health.set('unreachable');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await screen.findByRole('group', { name: 'Keine Verbindung.' });

    const advance = screen.getByRole('button', { name: /^Geliefert/ });
    expect(advance.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(advance)).toContain('Statuswechsel gehen gerade nicht');
    const sheet = await openDetail();
    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(describedText(cancel)).toMatch(/^Offline: /);
    expect(describedText(cancel)).not.toMatch(/Papier/);
    fireEvent.click(cancel);

    await settle();
    expect(h.sent).toEqual([]);
  });
});
