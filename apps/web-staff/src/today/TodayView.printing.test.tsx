import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DayOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  type DayOrderListItem,
  type OrderDetail,
  type PrintingStatusResponse,
} from '@fluvo/schemas';
import type { DayOrdersApi, GetOrderDetailResult, TodaySheetApi } from '../api/orders';
import type {
  GetOrderPrintCopiesResult,
  GetPrintingStatusResult,
  PrintingApi,
} from '../api/printing';
import { historySettled } from '../../test/history-settle';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { TodayView } from './TodayView';

// Druckzustand auf der Seite „Heute“: derselbe Hinweis oben wie in der Übersicht (den Stand fragt die Hülle ab und
// reicht ihn herein); „Ansehen“ öffnet das Detailblatt dieser Seite, dort lädt der Abschnitt „Ausdrucken“ den Zustand
// der Exemplare. Nach dem Schließen steht der Fokus wieder auf dem Knopf, der es geöffnet hat. Erfundene Testdaten.

const TODAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const DONE_ID = '0b0b0b0b-0b0b-4b0b-8b0b-000000000891';
const OPEN_ID = '0b0b0b0b-0b0b-4b0b-8b0b-000000000892';

function row(id: string, orderNumber: string, extra: Partial<DayOrderListItem> = {}) {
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
  } satisfies DayOrderListItem;
}

const ROWS: DayOrderListItem[] = [
  row(DONE_ID, '0891', { status: 'handed_over', ended_at: '2026-10-06T15:50:00.000Z' }),
  row(OPEN_ID, '0892'),
];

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
      contact_phone: '+49 30 23125 891',
      note: null,
      address: null,
    },
    delivery: null,
    ended_at: item.ended_at,
    reason_code: item.reason_code,
  });
}

const dayApi: DayOrdersApi = {
  async listDayOrders() {
    return {
      status: 'ok',
      list: DayOrdersResponseSchema.parse({
        orders: ROWS,
        incomplete: [],
        truncated: false,
        business_date: TODAY,
      }),
    };
  },
};

const sheetApi: TodaySheetApi = {
  async getOrderDetail(id): Promise<GetOrderDetailResult> {
    const found = ROWS.find((r) => r.id === id);
    return found === undefined ? { status: 'not_found' } : { status: 'ok', order: detailOf(found) };
  },
  async getOrderHistory() {
    return {
      status: 'ok',
      history: OrderHistoryResponseSchema.parse({ entries: [], omitted: 0 }),
    };
  },
};

function printing(value: PrintingStatusResponse) {
  const copyIds: string[] = [];
  const api: PrintingApi = {
    getPrintingStatus(): Promise<GetPrintingStatusResult> {
      return Promise.resolve({ status: 'ok', printing: value });
    },
    getOrderPrintCopies(orderId): Promise<GetOrderPrintCopiesResult> {
      copyIds.push(orderId);
      return Promise.resolve({
        status: 'ok',
        copies: [{ copy_label: 'single', state: { state: 'not_printed', reason: 'paper_out' } }],
      });
    },
  };
  return { api, copyIds, value };
}

const PAPER_OUT_WAITING: PrintingStatusResponse = {
  printer: { state: 'fault', cause: 'paper_out', since: '2026-10-06T15:45:00.000Z' },
  waiting: [
    {
      order_id: DONE_ID,
      order_number: '0891',
      copy_label: 'single',
      cause: 'paper_out',
      waiting_since: '2026-10-06T15:46:00.000Z',
    },
  ],
  waiting_more: 0,
  checked_at: '2026-10-06T15:55:00.000Z',
};

function renderToday({ api, value }: ReturnType<typeof printing>) {
  const ui = (status: PrintingStatusResponse, unknownSince: string | null = null) => (
    <TodayView
      api={dayApi}
      sheetApi={sheetApi}
      reprintApi={{ requestReprint: () => Promise.resolve({ status: 'requested' }) }}
      printingApi={api}
      printStatus={{ status, unknownSince }}
      timezone={TIMEZONE}
      onSessionExpired={() => undefined}
    />
  );
  const view = render(ui(value));
  return {
    setStatus: (status: PrintingStatusResponse, unknownSince: string | null = null) =>
      view.rerender(ui(status, unknownSince)),
  };
}

const OTHER_ID = '0b0b0b0b-0b0b-4b0b-8b0b-000000000893';

function waitingFor(...orders: (readonly [string, string])[]): PrintingStatusResponse {
  return {
    ...PAPER_OUT_WAITING,
    waiting: orders.map(([id, number]) => ({
      order_id: id,
      order_number: number,
      copy_label: 'single',
      cause: 'paper_out',
      waiting_since: '2026-10-06T15:46:00.000Z',
    })),
  };
}

function ansehen(number: string): HTMLElement {
  return screen.getByRole('button', { name: `Ansehen: Bestellung ${number}, Bon` });
}

function mainHeading(): HTMLElement {
  return screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' });
}

afterEach(async () => {
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Heute: Hinweis zum Druck oben auf der Seite', () => {
  it('nennt einen gestörten Drucker', async () => {
    renderToday(printing({ ...PAPER_OUT_WAITING, waiting: [] }));
    await screen.findByRole('table');

    expect(await screen.findByText('Drucker: Papier leer.', { selector: 'b' })).toBeDefined();
  });

  it('öffnet mit „Ansehen“ das Detailblatt der Seite, das den Zustand der Exemplare lädt', async () => {
    const setup = printing(PAPER_OUT_WAITING);
    const { copyIds } = setup;
    renderToday(setup);
    await screen.findByRole('table');

    const title = await screen.findByText('Bestellung 0891: Bon nicht gedruckt', { selector: 'b' });
    const note = title.closest<HTMLElement>('.note');
    if (note === null) throw new Error('Hinweis fehlt');
    fireEvent.click(within(note).getByRole('button', { name: /^Ansehen/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 0891' });
    await waitFor(() => expect(copyIds).toEqual([DONE_ID]));
    const region = await within(dialog).findByRole('region', { name: 'Ausdrucken' });
    expect(await within(region).findByText('Bon nicht gedruckt', { selector: 'b' })).toBeDefined();
  });
});

describe('Heute: Fokus nach dem Schließen eines Blatts aus „Ansehen“', () => {
  it('geht zurück auf „Ansehen“, nicht auf die Zeile der Bestellung', async () => {
    renderToday(printing(PAPER_OUT_WAITING));
    await screen.findByRole('table');
    const open = await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' });

    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 0891' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('geht auf das nächste „Ansehen“, wenn das eigene inzwischen weg ist', async () => {
    const { setStatus } = renderToday(printing(waitingFor([DONE_ID, '0891'], [OPEN_ID, '0892'])));
    await screen.findByRole('table');
    fireEvent.click(await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 0891' });

    setStatus(waitingFor([OPEN_ID, '0892']));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(document.activeElement).toBe(ansehen('0892')));
  });

  it('geht auf die Zeile, wenn kein „Ansehen“ mehr dasteht', async () => {
    const { setStatus } = renderToday(printing(PAPER_OUT_WAITING));
    await screen.findByRole('table');
    fireEvent.click(await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 0891' });

    setStatus({ ...PAPER_OUT_WAITING, waiting: [] });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(document.activeElement?.getAttribute('data-open-id')).toBe(DONE_ID));
  });

  it('geht auf die Überschrift, wenn weder „Ansehen“ noch die Zeile dasteht', async () => {
    const { setStatus } = renderToday(printing(waitingFor([OTHER_ID, '0893'])));
    await screen.findByRole('table');
    fireEvent.click(await screen.findByRole('button', { name: 'Ansehen: Bestellung 0893, Bon' }));
    await screen.findByRole('dialog', { name: 'Bestellung 0893' });

    setStatus({ ...PAPER_OUT_WAITING, waiting: [] });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(document.activeElement).toBe(mainHeading()));
  });
});

describe('Heute: Fokus, wenn ein fokussiertes „Ansehen“ verschwindet', () => {
  it('geht auf das nächste „Ansehen“', async () => {
    const { setStatus } = renderToday(printing(waitingFor([DONE_ID, '0891'], [OPEN_ID, '0892'])));
    await screen.findByRole('table');
    (await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' })).focus();

    setStatus(waitingFor([OPEN_ID, '0892']));

    await waitFor(() => expect(document.activeElement).toBe(ansehen('0892')));
  });

  it('geht auf die Hauptüberschrift, wenn der Stand unbekannt wird', async () => {
    const { setStatus } = renderToday(printing(PAPER_OUT_WAITING));
    await screen.findByRole('table');
    (await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' })).focus();

    setStatus(PAPER_OUT_WAITING, '2026-10-06T15:56:00.000Z');

    await waitFor(() => expect(document.activeElement).toBe(mainHeading()));
  });

  it('verspricht im Blatt nicht „Kommt gleich“, solange der Druckzustand unbekannt ist', async () => {
    const value = {
      ...PAPER_OUT_WAITING,
      printer: { state: 'ok' },
    } satisfies PrintingStatusResponse;
    const { setStatus } = renderToday(printing(value));
    await screen.findByRole('table');
    fireEvent.click(await screen.findByRole('button', { name: 'Ansehen: Bestellung 0891, Bon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 0891' });
    const region = await within(dialog).findByRole('region', { name: 'Ausdrucken' });

    setStatus(value, '2026-10-06T15:56:00.000Z');
    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    const title = await within(region).findByText('Bon angefordert', { selector: 'b' });
    expect(title.closest('.note')?.textContent ?? '').not.toContain('Kommt gleich');
  });
});
