import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AcknowledgeOrderBody,
  AdvanceOrderBody,
  CancelOrderBody,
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
import type { ConnectionStatus } from '../connectivity/connectivity';
import { COMMANDS_BLOCKED_ID } from '../connectivity/outage-notice';
import { historySettled } from '../../test/history-settle';
import { BUSY_TEXT, COMMAND_FAILURE_TEXT } from './end-actions';
import { OrdersView } from './OrdersView';

// Befehle der Übersicht bei Ausfall (ADR 0013, ADR 0045): offline und bei gestörtem Server sind
// Statuswechsel, Quittieren, Stornieren und das Ende ohne Übergabe gesperrt, als `aria-disabled` mit
// Grund. Ein Tipp sagt den Grund an und sendet nichts. Lesen bleibt erlaubt. Eine offene Rückfrage bleibt
// offen; nach der Rückkehr ist sie wieder bedienbar, ohne dass etwas von selbst abgeschickt wird. Die
// Verbindung wird als Eingabe gesetzt, die API hereingereicht. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

const ACK_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000411';
const DELIVERY_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000412';
const PICKUP_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000413';
const TAKEAWAY_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000414';

const REASON: Readonly<Record<'offline' | 'degraded', string>> = {
  offline: 'Offline: auf Papier festhalten und nach der Rückkehr hier nachtragen.',
  degraded: 'Server gestört: auf Papier festhalten und nach der Rückkehr hier nachtragen.',
};
const OUTAGES = ['offline', 'degraded'] as const;

function item(overrides: Partial<OpenOrderListItem>): OpenOrderListItem {
  return {
    id: DELIVERY_ID,
    order_number: '0412',
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

const ORDERS: readonly OpenOrderListItem[] = [
  item({ id: ACK_ID, order_number: '0411', channel: 'voice', acknowledged: false }),
  item({}),
  item({
    id: PICKUP_ID,
    order_number: '0413',
    order_type: 'pickup',
    total_cents: 895,
    delivery_address: null,
  }),
  item({
    id: TAKEAWAY_ID,
    order_number: '0414',
    order_type: 'takeaway',
    contact_name: null,
    total_cents: 1250,
    delivery_address: null,
  }),
];

function detailOf(order: OpenOrderListItem): OrderDetail {
  const isDelivery = order.order_type === 'delivery';
  return {
    id: order.id,
    order_number: order.order_number,
    order_type: order.order_type,
    status: 'received',
    channel: order.channel,
    acknowledged: order.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: order.business_date,
    received_at: order.received_at,
    due_at: null,
    subtotal_cents: order.total_cents,
    total_cents: order.total_cents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: order.total_cents,
        line_total_cents: order.total_cents,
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
          contact_name: order.contact_name,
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
    delivery: isDelivery ? { zone_name: 'Zone Mitte (erfunden)', fee_cents: 0 } : null,
    ended_at: null,
    reason_code: null,
  };
}

function openList(): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [...ORDERS],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };
}

interface Routes {
  // Antworten der Reihe nach, danach Erfolg.
  readonly advance?: (OrderCommandResult | Promise<OrderCommandResult>)[];
  readonly acknowledge?: (OrderCommandResult | Promise<OrderCommandResult>)[];
  // Antworten auf das Detail der Reihe nach, danach aus der Liste.
  readonly detail?: (GetOrderDetailResult | Promise<GetOrderDetailResult>)[];
}

interface Recorded {
  readonly api: OrdersApi;
  readonly advanceKeys: (string | undefined)[];
  readonly acknowledges: AcknowledgeOrderBody[];
  readonly cancels: CancelOrderBody[];
  readonly openCalls: () => number;
  commands(): number;
}

function makeApi(routes: Routes = {}): Recorded {
  const advanceKeys: (string | undefined)[] = [];
  const acknowledges: AcknowledgeOrderBody[] = [];
  const cancels: CancelOrderBody[] = [];
  let openCalls = 0;
  const api: OrdersApi = {
    async listOrders(view: OrderListView): Promise<ListOrdersResult> {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      openCalls += 1;
      return openList();
    },
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      const answer = routes.detail?.shift();
      if (answer !== undefined) return answer;
      const order = ORDERS.find((o) => o.id === id);
      return order === undefined
        ? { status: 'not_found' }
        : { status: 'ok', order: detailOf(order) };
    },
    async advanceOrder(_id: string, body: AdvanceOrderBody) {
      advanceKeys.push(body.idempotency_key);
      return routes.advance?.shift() ?? { status: 'ok', changed: true };
    },
    async cancelOrder(_id: string, body: CancelOrderBody) {
      cancels.push(body);
      return { status: 'ok', changed: true };
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(_id: string, body: AcknowledgeOrderBody) {
      acknowledges.push(body);
      return routes.acknowledge?.shift() ?? { status: 'ok', changed: true };
    },
  };
  return {
    api,
    advanceKeys,
    acknowledges,
    cancels,
    openCalls: () => openCalls,
    commands: () => advanceKeys.length + acknowledges.length + cancels.length,
  };
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderView(api: OrdersApi, connection: ConnectionStatus = 'online') {
  const element = (next: ConnectionStatus) => (
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={() => undefined}
      connection={next}
    />
  );
  const view = render(element(connection));
  return { setConnection: (next: ConnectionStatus) => view.rerender(element(next)) };
}

async function loaded(): Promise<void> {
  await screen.findByRole('region', { name: 'Lieferungen' });
}

function lane(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function rowOf(laneName: string, orderNumber: string): HTMLElement {
  const row = within(lane(laneName))
    .getAllByRole('listitem')
    .find((li) => (li.textContent ?? '').includes(orderNumber));
  if (row === undefined) throw new Error(`no row for ${orderNumber}`);
  return row;
}

function nowBar(): HTMLElement {
  return screen.getByRole('region', { name: 'Jetzt' });
}

async function openSheet(laneName: string, orderNumber: string): Promise<HTMLElement> {
  fireEvent.click(
    within(rowOf(laneName, orderNumber)).getByRole('button', {
      name: `Bestellung ${orderNumber} öffnen`,
    }),
  );
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${orderNumber}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

// Text, den ein Vorleser als Beschreibung des Knopfs hört; `aria-describedby` zeigt auf bestehende Knoten.
function describedText(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function expectLocked(button: HTMLElement): void {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  // Fokussierbar bleiben: kein `disabled`, das den Fokus verlöre und den Tipp verschluckte.
  expect(button.hasAttribute('disabled')).toBe(false);
}

function expectUsable(button: HTMLElement): void {
  expect(button.getAttribute('aria-disabled')).not.toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
}

function toastText(): string {
  return document.querySelector('.toast-region')?.textContent ?? '';
}

// Die Ansage-Region des Dialogs. Der sichtbare Grund (`.blocked`) ist keine Live-Region.
function saidRegion(dialog: HTMLElement): HTMLElement {
  const region = dialog.querySelector('.visually-hidden[role="status"]');
  if (!(region instanceof HTMLElement)) throw new Error('keine Ansage-Region im Dialog');
  return region;
}

function saidIn(dialog: HTMLElement): string {
  return saidRegion(dialog).textContent ?? '';
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe.each(OUTAGES)('OrdersView bei Ausfall (%s)', (outage) => {
  const reason = REASON[outage];

  describe('Liste', () => {
    it.each([
      ['Lieferungen', '0412', 'Geliefert'],
      ['Abholung und Mitnehmen', '0413', 'Abgeholt'],
      ['Abholung und Mitnehmen', '0414', 'Übergeben'],
    ])(
      'sperrt in %s die Haupt-Aktion von %s (%s): der Tipp sagt nur den Grund',
      async (...args) => {
        const [laneName, orderNumber, action] = args;
        const recorded = makeApi();
        renderView(recorded.api, outage);
        await loaded();

        const button = within(rowOf(laneName, orderNumber)).getByRole('button', {
          name: new RegExp(`^${action}`),
        });
        expectLocked(button);
        expect(button.getAttribute('aria-describedby')).toBe(COMMANDS_BLOCKED_ID);

        fireEvent.click(button);

        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(recorded.commands()).toBe(0);
        expect(toastText()).toBe(reason);
      },
    );

    it('sperrt „Quittieren“ in Zeile und Jetzt-Leiste und sendet nichts', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();

      for (const scope of [rowOf('Quittieren', '0411'), nowBar()]) {
        const button = within(scope).getByRole('button', { name: /^Quittieren/ });
        expectLocked(button);
        expect(button.getAttribute('aria-describedby')).toBe(COMMANDS_BLOCKED_ID);
        fireEvent.click(button);
      }

      expect(recorded.acknowledges).toHaveLength(0);
      expect(toastText()).toBe(reason);
    });

    it('kündigt an gesperrten Knöpfen kein Blatt an; „Ansehen“ und das Öffnen der Zeile bleiben', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();

      const locked = [...document.querySelectorAll('[aria-disabled="true"]')];
      expect(locked.length).toBeGreaterThan(3);
      expect(locked.filter((element) => element.hasAttribute('aria-haspopup'))).toEqual([]);
      const open = within(rowOf('Lieferungen', '0412')).getByRole('button', {
        name: 'Bestellung 0412 öffnen',
      });
      expect(open.getAttribute('aria-haspopup')).toBe('dialog');
    });

    it('sagt einen zweiten Tipp erneut an: der Toast wird neu aufgebaut', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();
      const button = within(nowBar()).getByRole('button', { name: /^Quittieren/ });

      fireEvent.click(button);
      const first = document.querySelector('.toast');
      fireEvent.click(button);

      expect(toastText()).toBe(reason);
      expect(document.querySelector('.toast')).not.toBe(first);
    });

    it('nennt im Toast weder Betrag noch Personendaten', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();

      fireEvent.click(
        within(rowOf('Lieferungen', '0412')).getByRole('button', { name: /^Geliefert/ }),
      );

      const said = toastText();
      expect(said).not.toMatch(/\d/);
      expect(said).not.toContain('Erika');
      expect(said).not.toContain('Musterweg');
    });

    it('lässt einen Hinweis zum letzten Befehl stehen, wenn ein gesperrter Knopf getippt wird', async () => {
      const recorded = makeApi({ acknowledge: [{ status: 'forbidden' }] });
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
      await screen.findByText('Bestellung 0411 ist nicht quittiert.');

      setConnection(outage);
      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

      expect(screen.queryByText('Bestellung 0411 ist nicht quittiert.')).not.toBeNull();
    });

    it('lässt den Fokus auf dem Knopf, wenn die Verbindung wegfällt', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      const button = within(rowOf('Lieferungen', '0412')).getByRole('button', {
        name: /^Geliefert/,
      });
      button.focus();

      setConnection(outage);

      expect(document.activeElement).toBe(button);
      expectLocked(button);
    });
  });

  describe('Blatt', () => {
    it('sperrt „Quittieren“, „Nicht zugestellt“ und „Stornieren“ mit sichtbarem Grund', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();
      const dialog = await openSheet('Quittieren', '0411');

      expect(within(dialog).getByText(reason, { selector: '.blocked' }).className).toContain(
        'blocked',
      );
      for (const name of ['Quittieren', 'Nicht zugestellt', 'Stornieren']) {
        const button = within(dialog).getByRole('button', { name });
        expectLocked(button);
        expect(describedText(button)).toBe(reason);
        fireEvent.click(button);
      }

      expect(recorded.commands()).toBe(0);
      expect(toastText()).toBe('');
      expect(saidIn(dialog)).toBe(reason);
      // Keine Ebene darüber: das Blatt bleibt oben, kein Grund-Blatt.
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
    });

    it('kündigt an gesperrten Knöpfen kein weiteres Blatt an', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();
      const dialog = await openSheet('Lieferungen', '0412');

      const locked = [...dialog.querySelectorAll('[aria-disabled="true"]')];
      expect(locked.map((element) => element.textContent)).toEqual(
        expect.arrayContaining(['Geliefert', 'Nicht zugestellt', 'Stornieren']),
      );
      expect(locked.filter((element) => element.hasAttribute('aria-haspopup'))).toEqual([]);
    });

    it('sperrt „Abgeholt“ und „Nie abgeholt“; der Kasse-Hinweis bleibt an der Haupt-Aktion', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();
      const dialog = await openSheet('Abholung und Mitnehmen', '0413');

      const main = within(dialog).getByRole('button', { name: 'Abgeholt' });
      expectLocked(main);
      expect(describedText(main)).toContain(reason);
      expect(describedText(main)).toContain('flovu kassiert nicht');

      const unpaid = within(dialog).getByRole('button', { name: 'Nie abgeholt' });
      expectLocked(unpaid);
      expect(describedText(unpaid)).toBe(reason);

      fireEvent.click(main);
      fireEvent.click(unpaid);

      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(recorded.commands()).toBe(0);
    });

    it('zeigt im schon offenen Blatt die Sperre, sobald die Verbindung wegfällt', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      const dialog = await openSheet('Lieferungen', '0412');
      expect(within(dialog).queryByText(reason, { selector: '.blocked' })).toBeNull();

      setConnection(outage);

      expect(within(dialog).queryByText(reason, { selector: '.blocked' })).not.toBeNull();
      expectLocked(within(dialog).getByRole('button', { name: 'Geliefert' }));
    });
  });

  describe('Lesen bleibt erlaubt', () => {
    it('Zeile öffnen, „Ansehen“, „Schließen“ und „Neu laden“ sind nicht gesperrt', async () => {
      const recorded = makeApi();
      renderView(recorded.api, outage);
      await loaded();

      const reload = screen.getByRole('button', { name: 'Neu laden' });
      expectUsable(reload);
      const before = recorded.openCalls();
      fireEvent.click(reload);
      await waitFor(() => expect(recorded.openCalls()).toBe(before + 1));
      await waitFor(() => expectUsable(screen.getByRole('button', { name: 'Neu laden' })));

      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Ansehen/ }));
      const fromBar = await screen.findByRole('dialog', { name: 'Bestellung 0411' });
      await within(fromBar).findByRole('list', { name: 'Positionen' });
      const close = within(fromBar).getByRole('button', { name: 'Schließen' });
      expectUsable(close);
      fireEvent.click(close);
      expect(screen.queryByRole('dialog')).toBeNull();
      await historySettled();

      const dialog = await openSheet('Lieferungen', '0412');
      expect(within(dialog).queryByRole('list', { name: 'Positionen' })).not.toBeNull();
    });
  });

  describe('offene Rückfrage', () => {
    it('„Ja, geliefert“ wird gesperrt, die Rückfrage bleibt; nach der Rückkehr sendet erst der Tipp', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(
        within(rowOf('Lieferungen', '0412')).getByRole('button', { name: /^Geliefert/ }),
      );
      const dialog = await screen.findByRole('alertdialog');
      const yes = within(dialog).getByRole('button', { name: 'Ja, geliefert' });

      setConnection(outage);

      expect(screen.getByRole('alertdialog')).toBe(dialog);
      expect(within(dialog).getByText(reason, { selector: '.blocked' }).className).toContain(
        'blocked',
      );
      expectLocked(yes);
      expect(describedText(yes)).toBe(reason);
      fireEvent.click(yes);
      expect(recorded.advanceKeys).toHaveLength(0);
      expect(toastText()).toBe('');
      expect(saidIn(dialog)).toBe(reason);

      setConnection('online');

      expect(screen.getByRole('alertdialog')).toBe(dialog);
      expect(within(dialog).queryByText(reason, { selector: '.blocked' })).toBeNull();
      expectUsable(yes);
      expect(yes.hasAttribute('aria-describedby')).toBe(false);
      await waitFor(() => expect(recorded.openCalls()).toBeGreaterThan(1));
      expect(recorded.advanceKeys).toHaveLength(0);

      fireEvent.click(yes);

      await waitFor(() => expect(recorded.advanceKeys).toHaveLength(1));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('„Abbrechen“ bleibt bedienbar und schließt die Rückfrage', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(
        within(rowOf('Lieferungen', '0412')).getByRole('button', { name: /^Geliefert/ }),
      );
      const dialog = await screen.findByRole('alertdialog');

      setConnection(outage);
      const cancel = within(dialog).getByRole('button', { name: 'Abbrechen' });
      expectUsable(cancel);
      fireEvent.click(cancel);

      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(recorded.commands()).toBe(0);
    });

    it('sperrt auch „Erneut versuchen“; nach der Rückkehr gilt derselbe Schlüssel', async () => {
      const recorded = makeApi({ advance: [{ status: 'network' }] });
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(
        within(rowOf('Lieferungen', '0412')).getByRole('button', { name: /^Geliefert/ }),
      );
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
      const retry = await within(dialog).findByRole('button', { name: 'Erneut versuchen' });
      await waitFor(() => expect(recorded.openCalls()).toBeGreaterThan(1));

      setConnection(outage);

      expectLocked(retry);
      expect(describedText(retry)).toBe(reason);
      fireEvent.click(retry);
      expect(recorded.advanceKeys).toHaveLength(1);

      setConnection('online');
      await waitFor(() => expectUsable(retry));
      fireEvent.click(retry);

      await waitFor(() => expect(recorded.advanceKeys).toHaveLength(2));
      expect(recorded.advanceKeys[1]).toBe(recorded.advanceKeys[0]);
    });
  });

  describe('offenes Grund-Blatt', () => {
    async function openEnd(
      recorded: Recorded,
      action: 'Stornieren' | 'Nie abgeholt',
    ): Promise<{
      readonly sheet: HTMLElement;
      readonly confirm: HTMLElement;
      readonly setConnection: (next: ConnectionStatus) => void;
    }> {
      const { setConnection } = renderView(recorded.api);
      await loaded();
      const dialog = await openSheet('Abholung und Mitnehmen', '0413');
      fireEvent.click(within(dialog).getByRole('button', { name: action }));
      const title =
        action === 'Stornieren' ? 'Bestellung 0413 stornieren' : 'Bestellung 0413 nie abgeholt';
      const sheet = await screen.findByRole('dialog', { name: title });
      const confirmName = action === 'Stornieren' ? 'Stornieren' : 'Als nie abgeholt beenden';
      return {
        sheet,
        confirm: within(sheet).getByRole('button', { name: confirmName }),
        setConnection,
      };
    }

    it.each(['Stornieren', 'Nie abgeholt'] as const)(
      '%s: mit gewähltem Grund gesperrt, die Wahl bleibt; nach der Rückkehr sendet erst der Tipp',
      async (action) => {
        const recorded = makeApi();
        const { sheet, confirm, setConnection } = await openEnd(recorded, action);
        const chip = within(within(sheet).getByRole('group', { name: 'Grund' })).getAllByRole(
          'button',
        )[0];
        if (chip === undefined) throw new Error('kein Grund zur Wahl');
        fireEvent.click(chip);

        setConnection(outage);

        expect(within(sheet).getByText(reason, { selector: '.blocked' }).className).toContain(
          'blocked',
        );
        expectLocked(confirm);
        expect(describedText(confirm)).toBe(reason);
        fireEvent.click(confirm);
        expect(recorded.commands()).toBe(0);
        expect(toastText()).toBe('');
        expect(saidIn(sheet)).toBe(reason);
        expect(chip.getAttribute('aria-pressed')).toBe('true');

        setConnection('online');

        expectUsable(confirm);
        expect(within(sheet).queryByText(reason, { selector: '.blocked' })).toBeNull();
        await waitFor(() => expect(recorded.openCalls()).toBeGreaterThan(1));
        expect(recorded.commands()).toBe(0);

        fireEvent.click(confirm);

        await waitFor(() => expect(recorded.commands()).toBe(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await historySettled();
      },
    );

    it('ohne Grund nennt die Sperre den Ausfall statt „Erst einen Grund wählen.“, der Tipp sagt ihn an', async () => {
      const recorded = makeApi();
      const { sheet, confirm, setConnection } = await openEnd(recorded, 'Stornieren');
      expect(within(sheet).queryByText('Erst einen Grund wählen.')).not.toBeNull();

      setConnection(outage);

      expect(within(sheet).queryByText('Erst einen Grund wählen.')).toBeNull();
      expect(describedText(confirm)).toBe(reason);
      fireEvent.click(confirm);
      expect(toastText()).toBe('');
      expect(saidIn(sheet)).toBe(reason);

      setConnection('online');

      expect(within(sheet).queryByText('Erst einen Grund wählen.')).not.toBeNull();
      expectLocked(confirm);
    });

    it('die Grund-Knöpfe und „Zurück“ bleiben bedienbar', async () => {
      const recorded = makeApi();
      const { sheet, setConnection } = await openEnd(recorded, 'Stornieren');

      setConnection(outage);

      const chips = within(within(sheet).getByRole('group', { name: 'Grund' })).getAllByRole(
        'button',
      );
      for (const chip of chips) expectUsable(chip);
      const back = within(sheet).getByRole('button', { name: 'Zurück' });
      expectUsable(back);
      fireEvent.click(back);

      expect(screen.queryByRole('dialog', { name: 'Bestellung 0413 stornieren' })).toBeNull();
      expect(recorded.commands()).toBe(0);
      await historySettled();
    });
  });

  describe('Befehl schon unterwegs', () => {
    it('Rückfrage: die bestehende Fehlermeldung bleibt, daneben der Grund', async () => {
      const held = deferred<OrderCommandResult>();
      const recorded = makeApi({ advance: [held.promise] });
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(
        within(rowOf('Lieferungen', '0412')).getByRole('button', { name: /^Geliefert/ }),
      );
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
      await waitFor(() => expect(recorded.advanceKeys).toHaveLength(1));

      setConnection(outage);
      await act(async () => {
        held.resolve({ status: 'network' });
        await held.promise;
      });

      expect(within(dialog).getByRole('alert').textContent).toContain(COMMAND_FAILURE_TEXT.network);
      expect(within(dialog).queryByText(reason, { selector: '.blocked' })).not.toBeNull();
    });

    it('Quittieren: der unklare Ausgang wird wie gewohnt gemeldet', async () => {
      const held = deferred<OrderCommandResult>();
      const recorded = makeApi({ acknowledge: [held.promise] });
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
      await waitFor(() => expect(recorded.acknowledges).toHaveLength(1));

      setConnection(outage);
      await act(async () => {
        held.resolve({ status: 'network' });
        await held.promise;
      });

      await screen.findByText('Bestellung 0411: Quittieren unklar.');
      expect(screen.queryByText(COMMAND_FAILURE_TEXT.network)).not.toBeNull();
    });
  });

  describe('nach der Rückkehr', () => {
    it('sind alle Knöpfe wieder bedienbar, und nichts wurde von selbst gesendet', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api, outage);
      await loaded();
      const sheet = await openSheet('Lieferungen', '0412');

      setConnection('online');

      for (const name of ['Geliefert', 'Nicht zugestellt', 'Stornieren']) {
        const button = within(sheet).getByRole('button', { name });
        expectUsable(button);
        expect(button.hasAttribute('aria-describedby')).toBe(false);
      }
      expect(within(sheet).queryByText(reason, { selector: '.blocked' })).toBeNull();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
      await historySettled();

      await waitFor(() => expect(recorded.openCalls()).toBeGreaterThan(1));
      for (const scope of [rowOf('Quittieren', '0411'), nowBar()]) {
        const button = within(scope).getByRole('button', { name: /^Quittieren/ });
        expectUsable(button);
        expect(button.hasAttribute('aria-describedby')).toBe(false);
      }
      expect(recorded.commands()).toBe(0);
    });
  });
});

describe('OrdersView ohne Ausfall', () => {
  it.each(['online', 'checking'] as const)(
    'sperrt bei „%s“ nichts: Rückfrage und Quittieren gehen',
    async (connection) => {
      const recorded = makeApi();
      renderView(recorded.api, connection);
      await loaded();

      const geliefert = within(rowOf('Lieferungen', '0412')).getByRole('button', {
        name: /^Geliefert/,
      });
      expectUsable(geliefert);
      expect(geliefert.hasAttribute('aria-describedby')).toBe(false);
      fireEvent.click(geliefert);
      const dialog = await screen.findByRole('alertdialog');
      expectUsable(within(dialog).getByRole('button', { name: 'Ja, geliefert' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));

      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

      await waitFor(() => expect(recorded.acknowledges).toHaveLength(1));
    },
  );
});

describe('OrdersView: Wechsel des Ausfalls', () => {
  it('nennt nach dem Wechsel von offline zu gestört im Blatt den neuen Grund', async () => {
    const recorded = makeApi();
    const { setConnection } = renderView(recorded.api, 'offline');
    await loaded();
    const dialog = await openSheet('Lieferungen', '0412');
    expect(within(dialog).queryByText(REASON.offline, { selector: '.blocked' })).not.toBeNull();

    setConnection('degraded');

    expect(within(dialog).queryByText(REASON.offline, { selector: '.blocked' })).toBeNull();
    expect(within(dialog).queryByText(REASON.degraded, { selector: '.blocked' })).not.toBeNull();
    expectLocked(within(dialog).getByRole('button', { name: 'Geliefert' }));
  });
});

async function openConfirmOf(orderNumber: string, action: string): Promise<HTMLElement> {
  fireEvent.click(
    within(rowOf('Abholung und Mitnehmen', orderNumber)).getByRole('button', {
      name: new RegExp(`^${action}`),
    }),
  );
  return screen.findByRole('alertdialog');
}

async function openCancelOf(orderNumber: string): Promise<HTMLElement> {
  const dialog = await openSheet('Abholung und Mitnehmen', orderNumber);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }));
  return screen.findByRole('dialog', { name: `Bestellung ${orderNumber} stornieren` });
}

const OPENERS: readonly (readonly [string, () => Promise<HTMLElement>])[] = [
  ['Detail-Blatt', () => openSheet('Abholung und Mitnehmen', '0413')],
  ['Rückfrage', () => openConfirmOf('0413', 'Abgeholt')],
  ['Grund-Blatt', () => openCancelOf('0413')],
];

describe.each(OUTAGES)('Ansage in offenen Dialogen (%s)', (outage) => {
  const reason = REASON[outage];

  it('die Region steht im Detail-Blatt schon, während es lädt', async () => {
    const held = deferred<GetOrderDetailResult>();
    const recorded = makeApi({ detail: [held.promise] });
    renderView(recorded.api);
    await loaded();

    fireEvent.click(
      within(rowOf('Lieferungen', '0412')).getByRole('button', {
        name: 'Bestellung 0412 öffnen',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Bestellung 0412' });

    expect(saidIn(dialog)).toBe('');
    await act(async () => {
      held.resolve({ status: 'not_found' });
      await held.promise;
    });
  });

  it.each(OPENERS)(
    '%s: sagt den Grund beim Sperrwerden, ohne den Fokus zu bewegen',
    async (...args) => {
      const [, open] = args;
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      const dialog = await open();
      // Region ist schon da und leer, bevor etwas anzusagen ist.
      expect(saidIn(dialog)).toBe('');
      const focused = document.activeElement;

      setConnection(outage);

      expect(saidIn(dialog)).toBe(reason);
      expect(document.activeElement).toBe(focused);
      // Der sichtbare Grund spricht nicht selbst: sonst hörte der Vorleser ihn doppelt.
      const visible = within(dialog).getByText(reason, { selector: '.blocked' });
      expect(visible.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
      expect(toastText()).toBe('');
    },
  );

  it('ein im Ausfall geöffnetes Blatt sagt nichts, der Grund steht nur da', async () => {
    const recorded = makeApi();
    renderView(recorded.api, outage);
    await loaded();

    const dialog = await openSheet('Abholung und Mitnehmen', '0413');

    expect(saidIn(dialog)).toBe('');
    expect(within(dialog).queryByText(reason, { selector: '.blocked' })).not.toBeNull();
  });

  it('ein zweiter Tipp sagt den Grund erneut an; ein Toast erscheint nicht', async () => {
    const recorded = makeApi();
    renderView(recorded.api, outage);
    await loaded();
    const dialog = await openSheet('Abholung und Mitnehmen', '0413');
    const button = within(dialog).getByRole('button', { name: 'Abgeholt' });

    fireEvent.click(button);
    const first = saidRegion(dialog).firstElementChild;
    expect(first?.textContent).toBe(reason);
    fireEvent.click(button);

    expect(saidRegion(dialog).firstElementChild).not.toBe(first);
    expect(saidIn(dialog)).toBe(reason);
    expect(toastText()).toBe('');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('nach der Rückkehr ist die Region leer; ein neuer Ausfall sagt wieder an', async () => {
    const recorded = makeApi();
    const { setConnection } = renderView(recorded.api);
    await loaded();
    const dialog = await openSheet('Abholung und Mitnehmen', '0413');

    setConnection(outage);
    expect(saidIn(dialog)).toBe(reason);
    setConnection('online');
    expect(saidIn(dialog)).toBe('');
    setConnection(outage);
    expect(saidIn(dialog)).toBe(reason);
  });

  it.each(['Rückfrage', 'Grund-Blatt'])(
    '%s über dem Blatt: nur die oberste Ebene spricht, auch nicht nachträglich das Blatt',
    async (layer) => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      const sheet = await openSheet('Abholung und Mitnehmen', '0413');
      fireEvent.click(
        within(sheet).getByRole('button', {
          name: layer === 'Rückfrage' ? 'Abgeholt' : 'Stornieren',
        }),
      );
      const top =
        layer === 'Rückfrage'
          ? await screen.findByRole('alertdialog')
          : await screen.findByRole('dialog', { name: 'Bestellung 0413 stornieren' });

      setConnection(outage);

      expect(saidIn(top)).toBe(reason);
      expect(saidIn(sheet)).toBe('');

      fireEvent.click(
        within(top).getByRole('button', { name: layer === 'Rückfrage' ? 'Abbrechen' : 'Zurück' }),
      );

      expect(saidIn(sheet)).toBe('');
      await historySettled();
      expect(saidIn(sheet)).toBe('');
    },
  );

  it('ein wieder geöffnetes Blatt wiederholt die alte Ansage nicht', async () => {
    const recorded = makeApi();
    const { setConnection } = renderView(recorded.api);
    await loaded();
    const dialog = await openSheet('Abholung und Mitnehmen', '0413');
    setConnection(outage);
    expect(saidIn(dialog)).toBe(reason);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
    await historySettled();
    const again = await openSheet('Abholung und Mitnehmen', '0413');

    expect(saidIn(again)).toBe('');
  });

  describe('Sperr-Toast der Liste', () => {
    it.each(['online', 'checking'] as const)(
      'verschwindet sofort, sobald die Sperre fällt (%s)',
      async (next) => {
        const recorded = makeApi();
        const { setConnection } = renderView(recorded.api, outage);
        await loaded();
        fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
        expect(toastText()).toBe(reason);

        setConnection(next);

        expect(toastText()).toBe('');
      },
    );

    it('taucht bei einem neuen Ausfall nicht wieder auf', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api, outage);
      await loaded();
      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));

      setConnection('online');
      setConnection(outage);

      expect(toastText()).toBe('');
    });

    it('lässt einen anderen Toast stehen', async () => {
      const recorded = makeApi();
      const { setConnection } = renderView(recorded.api);
      await loaded();
      fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
      await waitFor(() => expect(toastText()).toBe('Bestellung 0411 quittiert.'));

      setConnection(outage);
      setConnection('online');

      expect(toastText()).toBe('Bestellung 0411 quittiert.');
    });
  });
});

describe('OrdersView: Wechsel zwischen offline und gestört', () => {
  it('der Toast mit dem alten Grund weicht', async () => {
    const recorded = makeApi();
    const { setConnection } = renderView(recorded.api, 'offline');
    await loaded();
    fireEvent.click(within(nowBar()).getByRole('button', { name: /^Quittieren/ }));
    expect(toastText()).toBe(REASON.offline);

    setConnection('degraded');

    expect(toastText()).toBe('');
  });

  it('das offene Blatt sagt den neuen Grund an', async () => {
    const recorded = makeApi();
    const { setConnection } = renderView(recorded.api);
    await loaded();
    const dialog = await openSheet('Lieferungen', '0412');
    setConnection('offline');

    setConnection('degraded');

    expect(saidIn(dialog)).toBe(REASON.degraded);
  });
});

describe('Noch nicht geladenes Blatt: „Erneut versuchen“ bei Ausfall', () => {
  function openFailing(): HTMLElement {
    fireEvent.click(
      within(rowOf('Lieferungen', '0412')).getByRole('button', {
        name: 'Bestellung 0412 öffnen',
      }),
    );
    return screen.getByRole('dialog', { name: 'Bestellung 0412' });
  }

  it('offline ohne Knopf; der Text sagt, wann es wieder geht', async () => {
    const recorded = makeApi({ detail: [{ status: 'network' }] });
    renderView(recorded.api, 'offline');
    await loaded();

    const dialog = openFailing();

    await within(dialog).findByRole('heading', { name: 'Keine Verbindung.' });
    expect(within(dialog).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(dialog.textContent).toContain('Sobald wieder Internet da ist, erneut versuchen.');
  });

  it('gestört ohne Knopf; der Text verspricht keinen Tipp, den es nicht gibt', async () => {
    const recorded = makeApi({ detail: [{ status: 'error' }] });
    renderView(recorded.api, 'degraded');
    await loaded();

    const dialog = openFailing();

    await within(dialog).findByRole('heading', { name: 'Etwas ist schiefgelaufen.' });
    expect(within(dialog).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(dialog.textContent).not.toContain('Bitte erneut versuchen.');
    expect(dialog.textContent).toContain('Sobald der Server wieder antwortet, erneut versuchen.');
  });

  it.each(['online', 'checking'] as const)('bei „%s“ bleibt der Knopf', async (connection) => {
    const recorded = makeApi({ detail: [{ status: 'timeout' }] });
    renderView(recorded.api, connection);
    await loaded();

    const dialog = openFailing();

    await within(dialog).findByRole('button', { name: 'Erneut versuchen' });
    expect(dialog.textContent).toContain('Bitte erneut versuchen.');
  });

  it('nach der Rückkehr ist der Knopf wieder da und lädt das Blatt', async () => {
    const recorded = makeApi({ detail: [{ status: 'network' }] });
    const { setConnection } = renderView(recorded.api, 'offline');
    await loaded();
    const dialog = openFailing();
    await within(dialog).findByRole('heading', { name: 'Keine Verbindung.' });

    setConnection('online');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Erneut versuchen' }));
    await within(dialog).findByRole('list', { name: 'Positionen' });
  });

  it('verschwindet der Knopf mit dem Fokus, bleibt der Fokus im Blatt', async () => {
    const recorded = makeApi({ detail: [{ status: 'timeout' }] });
    const { setConnection } = renderView(recorded.api);
    await loaded();
    const dialog = openFailing();
    const retry = await within(dialog).findByRole('button', { name: 'Erneut versuchen' });
    retry.focus();

    setConnection('offline');

    expect(within(dialog).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(document.activeElement).toBe(
      within(dialog).getByRole('heading', { name: 'Das hat zu lange gedauert.' }),
    );
  });

  it('ein Fokus auf „Schließen“ bleibt dort', async () => {
    const recorded = makeApi({ detail: [{ status: 'timeout' }] });
    const { setConnection } = renderView(recorded.api);
    await loaded();
    const dialog = openFailing();
    await within(dialog).findByRole('button', { name: 'Erneut versuchen' });
    const close = within(dialog).getByRole('button', { name: 'Schließen' });
    close.focus();

    setConnection('offline');

    expect(document.activeElement).toBe(close);
  });
});

describe('„Abbrechen“ und „Zurück“ während eines laufenden Befehls', () => {
  it('„Abbrechen“ sagt „Bitte warten“ und lässt die Rückfrage offen', async () => {
    const held = deferred<OrderCommandResult>();
    const recorded = makeApi({ advance: [held.promise] });
    renderView(recorded.api);
    await loaded();
    const dialog = await openConfirmOf('0413', 'Abgeholt');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ja, abgeholt' }));
    await waitFor(() => expect(recorded.advanceKeys).toHaveLength(1));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));

    expect(toastText()).toBe(BUSY_TEXT);
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    await act(async () => {
      held.resolve({ status: 'bad_request' });
      await held.promise;
    });
    expect(toastText()).toBe('');
  });

  it('„Zurück“ sagt „Bitte warten“ und lässt das Grund-Blatt offen', async () => {
    const held = deferred<OrderCommandResult>();
    const recorded = makeApi();
    recorded.api.cancelOrder = () => held.promise;
    renderView(recorded.api);
    await loaded();
    const sheet = await openCancelOf('0413');
    const chip = within(within(sheet).getByRole('group', { name: 'Grund' })).getAllByRole(
      'button',
    )[0];
    if (chip === undefined) throw new Error('kein Grund zur Wahl');
    fireEvent.click(chip);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    expect(toastText()).toBe(BUSY_TEXT);
    expect(screen.getByRole('dialog', { name: 'Bestellung 0413 stornieren' })).toBe(sheet);
    await act(async () => {
      held.resolve({ status: 'bad_request' });
      await held.promise;
    });
  });

  it('ohne laufenden Befehl schließt „Abbrechen“ ohne Meldung', async () => {
    const recorded = makeApi();
    renderView(recorded.api);
    await loaded();
    const dialog = await openConfirmOf('0413', 'Abgeholt');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(toastText()).toBe('');
  });
});
