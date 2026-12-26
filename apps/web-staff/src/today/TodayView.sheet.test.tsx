import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DayOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  type DayOrderListItem,
  type OrderDetail,
  type OrderHistoryResponse,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  GetOrderHistoryResult,
  TodaySheetApi,
} from '../api/orders';
import { TodayView } from './TodayView';
import { isNewOrderSheetEntry } from '../new-order/use-sheet-history';
import { fingerTap } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Seite „Heute“ mit Detailblatt (Prototyp annahme-heute): die Nummer jeder Zeile ist ein Knopf
// („Bestellung <Nr> öffnen“), die ganze Zeile ist antippbar. Das Blatt ist modal: Fokus auf seine
// Überschrift, der Rest der Seite inert, Escape, Schleier, „Schließen“ und die Zurück-Taste schließen,
// danach steht der Fokus wieder auf dem Knopf der Zeile. Die Adresse trägt nur die Bestell-ID
// (`/heute?order=<uuid>`, Regel 8); ein Neuladen mit ihr öffnet das Blatt wieder. Das Blatt lässt die
// Suche stehen. Erfundene Testdaten.

const TODAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const OPEN_ID = '0b0b0b0b-0b0b-4b0b-8b0b-00000000000a';
const CANCELLED_ID = '0b0b0b0b-0b0b-4b0b-8b0b-00000000000b';
const DELIVERED_ID = '0b0b0b0b-0b0b-4b0b-8b0b-00000000000c';

function row(
  id: string,
  orderNumber: string,
  extra: Partial<DayOrderListItem> = {},
): DayOrderListItem {
  return {
    id,
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
    ...extra,
  };
}

const ROW_OPEN = row(OPEN_ID, '4106', { contact_name: 'Erika Beispiel (erfunden)' });
const ROW_CANCELLED = row(CANCELLED_ID, '4105', {
  status: 'cancelled',
  ended_at: '2026-10-06T15:55:00.000Z',
  reason_code: 'kunde_abgesagt',
});
const ROW_DELIVERED = row(DELIVERED_ID, '4104', {
  contact_name: 'Lena Probe (erfunden)',
  status: 'handed_over',
  ended_at: '2026-10-06T15:50:00.000Z',
});
const ROWS = [ROW_OPEN, ROW_CANCELLED, ROW_DELIVERED];

function detailOf(item: DayOrderListItem): OrderDetail {
  return OrderDetailSchema.parse({
    id: item.id,
    order_number: item.order_number,
    order_type: item.order_type,
    status: item.status,
    channel: item.channel,
    acknowledged: item.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: TODAY,
    received_at: item.received_at,
    due_at: null,
    subtotal_cents: item.total_cents,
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
        unit_price_cents: item.total_cents,
        line_total_cents: item.total_cents,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: item.contact_name,
      contact_phone: '+49 30 23125 106',
      note: null,
      address: null,
    },
    delivery: null,
    ended_at: item.ended_at,
    reason_code: item.reason_code,
  });
}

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

function dayApi(orders: readonly DayOrderListItem[] = ROWS): DayOrdersApi {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [],
    truncated: false,
    business_date: TODAY,
  });
  return {
    async listDayOrders() {
      return { status: 'ok', list };
    },
  };
}

function sheetApi(
  opts: {
    readonly history?: GetOrderHistoryResult;
    readonly detail?: GetOrderDetailResult;
  } = {},
) {
  const detailIds: string[] = [];
  const historyIds: string[] = [];
  const api: TodaySheetApi = {
    async getOrderDetail(id: string): Promise<GetOrderDetailResult> {
      detailIds.push(id);
      if (opts.detail !== undefined) return opts.detail;
      const item = ROWS.find((r) => r.id === id);
      return item === undefined ? { status: 'not_found' } : { status: 'ok', order: detailOf(item) };
    },
    async getOrderHistory(id: string): Promise<GetOrderHistoryResult> {
      historyIds.push(id);
      return opts.history ?? { status: 'ok', history: HISTORY };
    },
  };
  return { api, detailIds, historyIds };
}

interface RenderOpts {
  readonly sheet?: ReturnType<typeof sheetApi>;
  readonly onCoverChange?: (covered: boolean) => void;
  readonly onEditInOverview?: (id: string) => void;
  readonly onSessionExpired?: () => void;
}

function renderToday(opts: RenderOpts = {}) {
  const sheet = opts.sheet ?? sheetApi();
  render(
    <TodayView
      api={dayApi()}
      sheetApi={sheet.api}
      timezone={TIMEZONE}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
      {...(opts.onCoverChange !== undefined ? { onCoverChange: opts.onCoverChange } : {})}
      {...(opts.onEditInOverview !== undefined ? { onEditInOverview: opts.onEditInOverview } : {})}
    />,
  );
  return sheet;
}

async function table(): Promise<HTMLElement> {
  return screen.findByRole('table');
}

async function openButton(orderNumber: string): Promise<HTMLElement> {
  return within(await table()).findByRole('button', { name: `Bestellung ${orderNumber} öffnen` });
}

function rowOf(tbl: HTMLElement, orderNumber: string): HTMLElement {
  const found = within(tbl)
    .getAllByRole('row')
    .find((r) => (within(r).queryByRole('rowheader')?.textContent ?? '').includes(orderNumber));
  if (found === undefined) throw new Error(`no row for ${orderNumber}`);
  return found;
}

async function openSheet(orderNumber: string): Promise<HTMLElement> {
  fireEvent.click(await openButton(orderNumber));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${orderNumber}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

function lastCall(fn: ReturnType<typeof vi.fn>): unknown {
  const calls = fn.mock.calls;
  return calls[calls.length - 1]?.[0];
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('TodayView: Zeile öffnet das Blatt', () => {
  it('macht die Nummer jeder Zeile zu einem Knopf mit sprechendem Namen', async () => {
    renderToday();
    const tbl = await table();

    for (const n of ['4106', '4105', '4104']) {
      const button = within(rowOf(tbl, n)).getByRole('button', { name: `Bestellung ${n} öffnen` });
      expect(button.closest('th')?.getAttribute('scope')).toBe('row');
      expect(button.getAttribute('aria-haspopup')).toBe('dialog');
      expect(button.textContent ?? '').toContain(n);
    }
  });

  it('öffnet mit dem Knopf ein modales Blatt dieser Bestellung', async () => {
    const sheet = renderToday();

    const dialog = await openSheet('4105');

    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(sheet.detailIds).toEqual([CANCELLED_ID]);
    expect(sheet.historyIds).toEqual([CANCELLED_ID]);
  });

  it('öffnet auch mit einem Tipp irgendwo in die Zeile', async () => {
    renderToday();
    const tbl = await table();

    const cells = within(rowOf(tbl, '4104')).getAllByRole('cell');
    const customer = cells[2];
    if (customer === undefined) throw new Error('Kundenzelle fehlt');
    fireEvent.click(customer);

    expect(await screen.findByRole('dialog', { name: 'Bestellung 4104' })).toBeDefined();
  });

  it('öffnet bei einem Tipp auf den Knopf genau ein Blatt und lädt nur einmal', async () => {
    const sheet = renderToday();

    await openSheet('4106');

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(sheet.detailIds).toEqual([OPEN_ID]);
  });

  it('setzt den Fokus beim Öffnen auf die Überschrift des Blatts', async () => {
    renderToday();

    const dialog = await openSheet('4105');
    const heading = within(dialog).getByRole('heading', { name: 'Bestellung 4105' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('macht die Seite hinter dem Blatt inert und meldet „verdeckt“ nach oben', async () => {
    const onCoverChange = vi.fn();
    renderToday({ onCoverChange });

    const dialog = await openSheet('4105');

    expect(screen.getByRole('table', { hidden: true }).closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('searchbox', { hidden: true }).closest('[inert]')).not.toBeNull();
    expect(dialog.closest('[inert]')).toBeNull();
    expect(lastCall(onCoverChange)).toBe(true);
  });
});

describe('TodayView: Blatt schließen', () => {
  it('schließt mit „Schließen“ und gibt den Fokus an den Knopf der Zeile zurück', async () => {
    const onCoverChange = vi.fn();
    renderToday({ onCoverChange });

    const dialog = await openSheet('4105');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const trigger = await openButton('4105');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.closest('[inert]')).toBeNull();
    expect(lastCall(onCoverChange)).toBe(false);
  });

  it('schließt mit Escape, Fokus zurück auf den Knopf der Zeile', async () => {
    renderToday();

    const dialog = await openSheet('4104');
    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const trigger = await openButton('4104');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('gibt den Fokus auch nach einem Tipp in die Zeile an deren Knopf zurück', async () => {
    renderToday();
    const tbl = await table();
    const cells = within(rowOf(tbl, '4104')).getAllByRole('cell');
    const state = cells[3];
    if (state === undefined) throw new Error('Stand-Zelle fehlt');
    fireEvent.click(state);
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 4104' });

    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const trigger = await openButton('4104');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('schließt mit einem Tipp auf den Schleier', async () => {
    renderToday();

    await openSheet('4105');
    const scrim = document.querySelector('.scrim:not([hidden])');
    if (!(scrim instanceof HTMLElement)) throw new Error('Schleier fehlt');
    fireEvent.click(scrim);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('schließt nicht mit dem zweiten Tipp des Doppeltipps, der es geöffnet hat', async () => {
    renderToday();
    const first = { detail: 1, x: 700, y: 400, atMs: 1000 };
    fingerTap(await openButton('4106'), first);
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Schließen' });
    fingerTap(close, { ...first, detail: 2, atMs: 1200 });
    expect(screen.queryByRole('dialog')).toBe(dialog);

    // Ein Tipp an anderer Stelle zählt sofort.
    fingerTap(close, { ...first, x: 1200, atMs: 1300 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('schließt, wenn die Zurück-Taste die Adresse ohne Bestellung herstellt, Fokus zurück', async () => {
    const onCoverChange = vi.fn();
    renderToday({ onCoverChange });

    await openSheet('4105');
    window.history.replaceState(null, '', '/heute');
    fireEvent(window, new PopStateEvent('popstate', { state: null }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const trigger = await openButton('4105');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(lastCall(onCoverChange)).toBe(false);
  });
});

describe('TodayView: Blatt und Adresse', () => {
  it('schreibt beim Öffnen nur die Bestell-ID in die Adresse (/heute?order=<uuid>)', async () => {
    window.history.replaceState(null, '', '/heute');
    renderToday();

    await openSheet('4106');

    expect(window.location.pathname).toBe('/heute');
    expect(window.location.search).toBe(`?order=${OPEN_ID}`);
    const url = decodeURIComponent(window.location.href);
    expect(url).not.toContain('4106');
    expect(url).not.toContain('Erika');
    expect(url).not.toContain('23125');
  });

  it('legt beim Öffnen einen eigenen Eintrag an, damit die Zurück-Taste das Blatt schließt', async () => {
    window.history.replaceState(null, '', '/heute');
    const before = window.history.length;
    renderToday();

    await openSheet('4106');

    expect(window.history.length).toBe(before + 1);
  });

  it('nimmt die Bestell-ID beim Schließen wieder aus der Adresse', async () => {
    window.history.replaceState(null, '', '/heute');
    renderToday();

    const dialog = await openSheet('4105');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(window.location.search).toBe(''));
    expect(window.location.pathname).toBe('/heute');
  });

  it('öffnet das Blatt direkt, wenn die Adresse beim Start eine Bestell-ID trägt', async () => {
    window.history.replaceState(null, '', `/heute?order=${CANCELLED_ID}`);
    const sheet = renderToday();

    expect(await screen.findByRole('dialog', { name: 'Bestellung 4105' })).toBeDefined();
    expect(sheet.detailIds).toEqual([CANCELLED_ID]);
  });

  it('ignoriert eine Bestell-Angabe in der Adresse, die keine UUID ist', async () => {
    window.history.replaceState(null, '', '/heute?order=Erika%20Beispiel');
    const sheet = renderToday();
    await table();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sheet.detailIds).toEqual([]);
  });

  it('schließt ein beim Start geöffnetes Blatt auf /heute ohne Bestell-ID', async () => {
    window.history.replaceState(null, '', `/heute?order=${CANCELLED_ID}`);
    renderToday();

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 4105' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/heute');
    expect(window.location.search).toBe('');
  });
});

describe('TodayView: Blatt und Suche', () => {
  it('lässt Suchbegriff und Treffer stehen, wenn ein Blatt geöffnet und geschlossen wird', async () => {
    renderToday();
    await table();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'erika' } });
    const dialog = await openSheet('4106');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const field = screen.getByRole('searchbox');
    if (!(field instanceof HTMLInputElement)) throw new Error('Suchfeld ist kein <input>');
    expect(field.value).toBe('erika');
    const numbers = within(await table())
      .getAllByRole('rowheader')
      .map((th) => (th.textContent ?? '').trim().slice(0, 4));
    expect(numbers).toEqual(['4106']);
  });

  it('schreibt den Suchbegriff nie in die Adresse, auch nicht mit offenem Blatt', async () => {
    window.history.replaceState(null, '', '/heute');
    renderToday();
    await table();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'erika' } });
    await openSheet('4106');

    expect(decodeURIComponent(window.location.href).toLowerCase()).not.toContain('erika');
    expect(JSON.stringify(window.history.state ?? null).toLowerCase()).not.toContain('erika');
  });
});

describe('TodayView: Blatt bearbeiten und Sitzung', () => {
  it('reicht „In der Übersicht bearbeiten“ mit der ID nach oben', async () => {
    const onEditInOverview = vi.fn();
    renderToday({ onEditInOverview });

    const dialog = await openSheet('4106');
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));

    expect(onEditInOverview).toHaveBeenCalledTimes(1);
    expect(onEditInOverview).toHaveBeenCalledWith(OPEN_ID);
  });

  it('meldet 401 im Verlauf genau einmal nach oben', async () => {
    const onSessionExpired = vi.fn();
    renderToday({
      onSessionExpired,
      sheet: sheetApi({ history: { status: 'session_expired' } }),
    });

    fireEvent.click(await openButton('4105'));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });
});

describe('TodayView: Fokus nach dem Schließen ohne Zeile', () => {
  it('setzt den Fokus auf die Hauptüberschrift, wenn die Bestellung keine Zeile hat', async () => {
    const unknown = '0b0b0b0b-0b0b-4b0b-8b0b-0000000000ff';
    window.history.replaceState(null, '', `/heute?order=${unknown}`);
    renderToday();

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/nicht mehr vorhanden/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const heading = screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('meldet beim Abbau mit offenem Blatt „nicht mehr verdeckt“', async () => {
    const onCoverChange = vi.fn();
    window.history.replaceState(null, '', `/heute?order=${CANCELLED_ID}`);
    const { unmount } = render(
      <TodayView
        api={dayApi()}
        sheetApi={sheetApi().api}
        timezone={TIMEZONE}
        onSessionExpired={() => undefined}
        onCoverChange={onCoverChange}
      />,
    );
    await screen.findByRole('dialog');
    expect(lastCall(onCoverChange)).toBe(true);

    unmount();

    expect(lastCall(onCoverChange)).toBe(false);
  });
});

describe('TodayView: Blatt bei Ausfall', () => {
  it.each(['offline', 'degraded'] as const)(
    'reicht die Verbindung ans Blatt: bei %s kein „Erneut versuchen“',
    async (connection) => {
      const sheet = sheetApi({ detail: { status: 'network' }, history: { status: 'network' } });
      render(
        <TodayView
          api={dayApi()}
          sheetApi={sheet.api}
          timezone={TIMEZONE}
          onSessionExpired={() => undefined}
          connection={connection}
        />,
      );
      fireEvent.click(await openButton('4104'));

      const dialog = await screen.findByRole('dialog', { name: 'Bestellung 4104' });
      await within(dialog).findByRole('heading', { name: 'Keine Verbindung.' });
      expect(within(dialog).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    },
  );
});

describe('TodayView: Neuladen unter dem Pflicht-Hinweis', () => {
  it('nach Wahl und „Schließen“ öffnet die Zurück-Taste das Blatt nicht wieder', async () => {
    // Vor dem Neuladen: das Blatt der Bestellung und darüber der Eintrag des Pflicht-Hinweises.
    window.history.replaceState(null, '', '/heute');
    window.history.pushState({ order: OPEN_ID }, '', `/heute?order=${OPEN_ID}`);
    window.history.pushState({ fluvoSheet: 'before-reload' }, '');
    const withNotice: OrderDetail = {
      ...detailOf(ROW_OPEN),
      reprint_notice: {
        reason: 'amount',
        copies: 'both',
        from_total_cents: 1000,
        to_total_cents: 1250,
        notice_seq: 3,
      },
    };
    const details: GetOrderDetailResult[] = [
      { status: 'ok', order: withNotice },
      { status: 'ok', order: detailOf(ROW_OPEN) },
    ];
    const api: TodaySheetApi = {
      getOrderDetail: async () =>
        (details.length > 1 ? details.shift() : details[0]) ?? { status: 'not_found' },
      getOrderHistory: async () => ({ status: 'ok', history: HISTORY }),
    };
    render(
      <TodayView
        api={dayApi()}
        sheetApi={api}
        timezone={TIMEZONE}
        onSessionExpired={() => undefined}
        changedBonApi={{
          requestChangedBon: async () => ({ status: 'requested' }),
          recordReprintDecision: async () => ({ status: 'recorded' }),
        }}
      />,
    );
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await historySettled();
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 4106' });

    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await historySettled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.queryByRole('dialog', { name: 'Bestellung 4106', hidden: true })).toBeNull();
  });
});

describe('TodayView: Schließen gleich nach der Wahl', () => {
  it('der Rücksprung des Hinweises ist noch unterwegs: das Blatt bleibt zu, die Zurück-Taste öffnet nichts', async () => {
    window.history.replaceState({ below: 1 }, '', '/heute');
    window.history.pushState({ page: 1 }, '', '/heute');
    const details: GetOrderDetailResult[] = [
      {
        status: 'ok',
        order: {
          ...detailOf(ROW_OPEN),
          reprint_notice: {
            reason: 'amount',
            copies: 'both',
            from_total_cents: 1000,
            to_total_cents: 1250,
            notice_seq: 3,
          },
        },
      },
      { status: 'ok', order: detailOf(ROW_OPEN) },
    ];
    const api: TodaySheetApi = {
      getOrderDetail: async () =>
        (details.length > 1 ? details.shift() : details[0]) ?? { status: 'not_found' },
      getOrderHistory: async () => ({ status: 'ok', history: HISTORY }),
    };
    render(
      <TodayView
        api={dayApi()}
        sheetApi={api}
        timezone={TIMEZONE}
        onSessionExpired={() => undefined}
        changedBonApi={{
          requestChangedBon: async () => ({ status: 'requested' }),
          recordReprintDecision: async () => ({ status: 'recorded' }),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Bestellung 4106 öffnen/ }));
    const notice = await screen.findByRole('alertdialog');
    await historySettled();

    // Der Rücksprung des Hinweises wird festgehalten, bis „Schließen“ getippt ist: So ist er sicher noch unterwegs.
    const realBack = History.prototype.back;
    const held: (() => void)[] = [];
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {
      held.push(() => realBack.call(window.history));
    });
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(held).toHaveLength(1);
    expect(isNewOrderSheetEntry(window.history.state)).toBe(true);
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 4106', hidden: true });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    back.mockRestore();
    act(() => held.splice(0).forEach((step) => step()));
    await historySettled();

    expect(screen.queryByRole('dialog', { name: 'Bestellung 4106', hidden: true })).toBeNull();
    expect(window.location.search).not.toContain('order=');
    await act(async () => {
      window.history.back();
      await historySettled();
    });
    expect(screen.queryByRole('dialog', { name: 'Bestellung 4106', hidden: true })).toBeNull();
  });
});

describe('TodayView: nach der Wahl zum Pflicht-Hinweis', () => {
  const NOTICE = {
    reason: 'amount',
    copies: 'both',
    from_total_cents: 1000,
    to_total_cents: 1250,
    notice_seq: 3,
  } as const;

  function flaggedDay() {
    const lists = [[{ ...ROW_OPEN, reprint_notice_open: true }], [ROW_OPEN]];
    const calls = { count: 0 };
    const api: DayOrdersApi = {
      async listDayOrders() {
        calls.count += 1;
        const orders = lists.length > 1 ? lists.shift() : lists[0];
        const list = DayOrdersResponseSchema.parse({
          orders: orders ?? [],
          incomplete: [],
          truncated: false,
          business_date: TODAY,
        });
        return { status: 'ok', list };
      },
    };
    return { api, calls };
  }

  it.each([
    ['recorded', { status: 'recorded' }, false],
    ['settled elsewhere', { status: 'refused', error: 'nothing_to_decide' }, true],
  ] as const)(
    '%s: the day list is read again quietly and the mark goes',
    async (_name, outcome, onward) => {
      const day = flaggedDay();
      const sheet: TodaySheetApi = {
        getOrderDetail: async () => ({
          status: 'ok',
          order: { ...detailOf(ROW_OPEN), reprint_notice: NOTICE },
        }),
        getOrderHistory: async () => ({ status: 'ok', history: HISTORY }),
      };
      render(
        <TodayView
          api={day.api}
          sheetApi={sheet}
          timezone={TIMEZONE}
          onSessionExpired={() => undefined}
          changedBonApi={{
            requestChangedBon: async () => ({ status: 'requested' }),
            recordReprintDecision: async () => outcome,
          }}
        />,
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Bestellung 4106 öffnen, Fahrer-Bon prüfen' }),
      );
      const notice = await screen.findByRole('alertdialog');

      fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
      if (onward) fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

      await waitFor(() => expect(day.calls.count).toBe(2));
      await waitFor(() => expect(screen.queryByText('Fahrer-Bon prüfen')).toBeNull());
      await historySettled();
    },
  );
});
