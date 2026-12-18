import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  type NotPrintedReason,
  type OrderDetail,
  type OrderPrintCopiesResponse,
  type PrintingStatusResponse,
} from '@fluvo/schemas';
import type { GetOrderDetailResult, TodaySheetApi } from '../api/orders';
import type { OrderReprintApi, ReprintOutcome } from '../api/order-reprint';
import type { GetOrderPrintCopiesResult, OrderPrintCopiesApi } from '../api/printing';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { PRINT_UNCLEAR_TEXT } from './print-texts';
import { TodaySheet } from './TodaySheet';

// Druckstand im Abschnitt „Ausdrucken“ des Detailblatts „Heute“: je Exemplar ein fester Satz nach seinem Zustand —
// wartet („wird gedruckt“), gedruckt mit Uhrzeit und Bestätigung des Druckers, nicht gedruckt mit Ursache und
// Handgriff; ein nicht angefordertes Exemplar nennt nichts. Geladen beim Öffnen, neu bei einem neuen Stand der Seite
// und nach einem Nachdruck. Der Hinweis nach dem Anfordern richtet sich nach dem Drucker. Erfundene Testdaten.

const TIMEZONE = 'Europe/Berlin';
const PICKUP_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000871';
const DELIVERY_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000872';

function detail(overrides: Partial<OrderDetail>): OrderDetail {
  return OrderDetailSchema.parse({
    id: PICKUP_ID,
    order_number: '8701',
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
      contact_phone: '+49 30 23125 871',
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
const DELIVERY = detail({
  id: DELIVERY_ID,
  order_number: '8702',
  order_type: 'delivery',
  total_cents: 1600,
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  customer: {
    contact_name: 'Büro Probe (erfunden)',
    contact_phone: '+49 30 23125 872',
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

type Copies = OrderPrintCopiesResponse['copies'];

function sheetApi(order: OrderDetail): TodaySheetApi {
  return {
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'ok', order };
    },
    async getOrderHistory() {
      return {
        status: 'ok',
        history: OrderHistoryResponseSchema.parse({ entries: [], omitted: 0 }),
      };
    },
  };
}

function copiesApi(answers: Copies[]) {
  const ids: string[] = [];
  const queue = [...answers];
  const api: OrderPrintCopiesApi = {
    getOrderPrintCopies(orderId): Promise<GetOrderPrintCopiesResult> {
      ids.push(orderId);
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return Promise.resolve({ status: 'ok', copies: next ?? [] });
    },
  };
  return { api, ids };
}

function printStatus(
  printer: PrintingStatusResponse['printer'],
  checkedAt = '2026-10-06T15:50:00.000Z',
): PrintingStatusResponse {
  return { printer, waiting: [], waiting_more: 0, checked_at: checkedAt };
}

const reprintApi: OrderReprintApi = {
  requestReprint: () => Promise.resolve({ status: 'requested' }),
};

interface RenderOpts {
  readonly order?: OrderDetail;
  readonly copies?: Copies[];
  readonly status?: PrintingStatusResponse | null;
}

function renderSheet(opts: RenderOpts = {}) {
  const order = opts.order ?? PICKUP;
  const copies = copiesApi(
    opts.copies ?? [[{ copy_label: 'single', state: { state: 'not_requested' } }]],
  );
  const props = {
    api: sheetApi(order),
    orderId: order.id,
    orderNumber: order.order_number,
    timezone: TIMEZONE,
    onClose: () => undefined,
    onSessionExpired: () => undefined,
    onEditInOverview: () => undefined,
    reprintApi,
    printingApi: copies.api,
  };
  const view = render(<TodaySheet {...props} printStatus={opts.status ?? null} />);
  return {
    ids: copies.ids,
    rerender: (status: PrintingStatusResponse | null) =>
      view.rerender(<TodaySheet {...props} printStatus={status} />),
  };
}

async function printRegion(order: OrderDetail = PICKUP): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${order.order_number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return within(dialog).getByRole('region', { name: 'Ausdrucken' });
}

function noteText(region: HTMLElement, title: string): string {
  const note = within(region).getByText(title, { selector: 'b' }).closest('.note');
  return (note?.textContent ?? '').replace(/\s+/g, ' ');
}

describe('TodaySheet „Ausdrucken“: Zustand je Exemplar', () => {
  it('nennt ein wartendes Exemplar „wird gedruckt“', async () => {
    renderSheet({
      order: DELIVERY,
      copies: [
        [
          { copy_label: 'station', state: { state: 'waiting' } },
          { copy_label: 'fahrer_kunde', state: { state: 'not_requested' } },
        ],
      ],
    });
    const region = await printRegion(DELIVERY);

    expect(await within(region).findByText('Station wird gedruckt')).toBeDefined();
    expect(within(region).queryByText(/Fahrer\/Kunde (wird )?gedruckt/)).toBeNull();
  });

  it('nennt ein gedrucktes Exemplar mit Uhrzeit und Bestätigung des Druckers', async () => {
    renderSheet({
      copies: [
        [{ copy_label: 'single', state: { state: 'printed', at: '2026-10-06T15:47:00.000Z' } }],
      ],
    });
    const region = await printRegion();

    await within(region).findByText('Bon gedruckt', { selector: 'b' });
    expect(noteText(region, 'Bon gedruckt')).toContain('17:47, vom Drucker bestätigt.');
  });

  it.each([
    ['paper_out', 'Papier leer. Papier einlegen, der Bon druckt dann von selbst.'],
    ['cover_open', 'Deckel offen. Deckel schließen, der Bon druckt dann von selbst.'],
    [
      'printer_silent',
      'Drucker antwortet nicht. Strom und Netzkabel prüfen, der Bon druckt dann von selbst.',
    ],
    [
      'printer_fault',
      'Drucker meldet eine Störung. Aus- und wieder einschalten, der Bon druckt dann von selbst.',
    ],
    [
      'still_waiting',
      'Drucker holt den Bon nicht ab. Drucker prüfen, der Bon druckt dann von selbst.',
    ],
    ['failed', 'Drucken hat nicht geklappt. Bitte noch einmal drucken.'],
  ] satisfies [NotPrintedReason, string][])(
    'nennt ein nicht gedrucktes Exemplar (%s) mit Ursache und Handgriff',
    async (reason, text) => {
      renderSheet({
        order: DELIVERY,
        copies: [
          [
            { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T15:47:00.000Z' } },
            { copy_label: 'fahrer_kunde', state: { state: 'not_printed', reason } },
          ],
        ],
      });
      const region = await printRegion(DELIVERY);

      await within(region).findByText('Fahrer/Kunde nicht gedruckt', { selector: 'b' });
      expect(noteText(region, 'Fahrer/Kunde nicht gedruckt')).toContain(text);
      const note = within(region)
        .getByText('Fahrer/Kunde nicht gedruckt', { selector: 'b' })
        .closest('.note');
      expect(note?.classList.contains('note--error')).toBe(true);
    },
  );

  it('nennt zu einem nicht angeforderten Exemplar nichts', async () => {
    const { ids } = renderSheet({
      copies: [[{ copy_label: 'single', state: { state: 'not_requested' } }]],
    });
    const region = await printRegion();

    await waitFor(() => expect(ids).toEqual([PICKUP_ID]));
    expect(region.textContent ?? '').not.toMatch(/gedruckt/);
  });
});

describe('TodaySheet „Ausdrucken“: wann der Zustand geladen wird', () => {
  it('lädt die Exemplare beim Öffnen genau einmal', async () => {
    const { ids } = renderSheet();
    await printRegion();

    await waitFor(() => expect(ids).toEqual([PICKUP_ID]));
  });

  it('lädt neu, wenn die Seite einen neuen Stand hat, nicht beim selben', async () => {
    const first = printStatus({ state: 'ok' });
    const { ids, rerender } = renderSheet({ status: first });
    await printRegion();
    await waitFor(() => expect(ids).toHaveLength(1));

    rerender({ ...first });
    rerender(printStatus({ state: 'ok' }, '2026-10-06T15:50:30.000Z'));

    await waitFor(() => expect(ids).toHaveLength(2));
  });

  it('nennt bei einer nicht quittierten Bestellung zuerst das Quittieren', async () => {
    const order = { ...PICKUP, acknowledged: false };
    renderSheet({
      order,
      copies: [[{ copy_label: 'single', state: { state: 'not_printed', reason: 'failed' } }]],
    });
    const region = await printRegion(order);

    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });
    expect(noteText(region, 'Bon nicht gedruckt')).toContain(
      'Erst quittieren, dann hier noch einmal drucken.',
    );
  });

  it('lädt nach einem angeforderten Nachdruck neu und zeigt den neuen Stand', async () => {
    const { ids } = renderSheet({
      copies: [
        [{ copy_label: 'single', state: { state: 'not_printed', reason: 'failed' } }],
        [{ copy_label: 'single', state: { state: 'waiting' } }],
      ],
    });
    const region = await printRegion();
    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await waitFor(() => expect(ids).toHaveLength(2));
    expect(await within(region).findByText('Bon wird gedruckt')).toBeDefined();
  });

  it('zeigt nach dem Nachdruck nur noch den Stand vom Server, sobald er da ist, keinen zweiten Hinweis', async () => {
    renderSheet({
      status: printStatus({
        state: 'fault',
        cause: 'paper_out',
        since: '2026-10-06T15:45:00.000Z',
      }),
      copies: [
        [{ copy_label: 'single', state: { state: 'not_printed', reason: 'paper_out' } }],
        [{ copy_label: 'single', state: { state: 'waiting' } }],
      ],
    });
    const region = await printRegion();
    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText('Bon wird gedruckt');
    expect(region.querySelectorAll('.note')).toHaveLength(1);
    expect(within(region).queryByText('Bon angefordert', { selector: 'b' })).toBeNull();
  });
});

describe('TodaySheet „Ausdrucken“: kein Widerspruch nach dem Nachdruck', () => {
  const NOT_PRINTED: Copies = [
    { copy_label: 'single', state: { state: 'not_printed', reason: 'paper_out' } },
  ];

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it('blendet den alten Stand aus, solange nach dem Anfordern kein neuer da ist', async () => {
    const answers: Promise<GetOrderPrintCopiesResult>[] = [
      Promise.resolve({ status: 'ok', copies: NOT_PRINTED }),
    ];
    const api: OrderPrintCopiesApi = {
      getOrderPrintCopies: () => answers.shift() ?? new Promise(() => undefined),
    };
    render(
      <TodaySheet
        api={sheetApi(PICKUP)}
        orderId={PICKUP.id}
        orderNumber={PICKUP.order_number}
        timezone={TIMEZONE}
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        reprintApi={reprintApi}
        printingApi={api}
        printStatus={null}
      />,
    );
    const region = await printRegion();
    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText('Bon angefordert', { selector: 'b' });
    expect(within(region).queryByText('Bon nicht gedruckt', { selector: 'b' })).toBeNull();
  });

  it('nimmt eine Antwort, die vor dem Anfordern losging, nicht als neuen Stand', async () => {
    const before = deferred<GetOrderPrintCopiesResult>();
    const answers: Promise<GetOrderPrintCopiesResult>[] = [
      Promise.resolve({ status: 'ok', copies: NOT_PRINTED }),
      before.promise,
    ];
    const api: OrderPrintCopiesApi = {
      getOrderPrintCopies: () => answers.shift() ?? new Promise(() => undefined),
    };
    const reprint = deferred<ReprintOutcome>();
    const slowReprint: OrderReprintApi = { requestReprint: () => reprint.promise };
    const props = {
      api: sheetApi(PICKUP),
      orderId: PICKUP.id,
      orderNumber: PICKUP.order_number,
      timezone: TIMEZONE,
      onClose: () => undefined,
      onSessionExpired: () => undefined,
      onEditInOverview: () => undefined,
      reprintApi: slowReprint,
      printingApi: api,
    };
    const view = render(<TodaySheet {...props} printStatus={null} />);
    const region = await printRegion();
    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });
    // Ein neuer Stand der Seite lädt die Exemplare; die Abfrage läuft noch.
    view.rerender(<TodaySheet {...props} printStatus={printStatus({ state: 'ok' })} />);
    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await act(async () => {
      reprint.resolve({ status: 'requested' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Die alte Abfrage antwortet erst nach dem Anfordern, mit dem Stand von davor.
      before.resolve({ status: 'ok', copies: NOT_PRINTED });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(within(region).getByText('Bon angefordert', { selector: 'b' })).toBeDefined();
    expect(within(region).queryByText('Bon nicht gedruckt', { selector: 'b' })).toBeNull();
  });
});

describe('TodaySheet „Ausdrucken“: gescheiterter Nachdruck', () => {
  it('zeigt je Exemplar nur den Fehlerhinweis, nicht dazu den alten Stand vom Server', async () => {
    const failing: OrderReprintApi = {
      requestReprint: () => Promise.resolve({ status: 'unclear', cause: 'server' }),
    };
    render(
      <TodaySheet
        api={sheetApi(PICKUP)}
        orderId={PICKUP.id}
        orderNumber={PICKUP.order_number}
        timezone={TIMEZONE}
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        reprintApi={failing}
        printingApi={
          copiesApi([[{ copy_label: 'single', state: { state: 'not_printed', reason: 'failed' } }]])
            .api
        }
        printStatus={null}
      />,
    );
    const region = await printRegion();
    await within(region).findByText('Bon nicht gedruckt', { selector: 'b' });

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText(PRINT_UNCLEAR_TEXT, { selector: 'b' });
    expect(region.querySelectorAll('.note')).toHaveLength(1);
    expect(within(region).queryByText('Bon nicht gedruckt', { selector: 'b' })).toBeNull();
  });
});

describe('TodaySheet „Ausdrucken“: Hinweis nach dem Anfordern', () => {
  it.each([
    [
      'hat kein Papier',
      { state: 'fault', cause: 'paper_out', since: '2026-10-06T15:45:00.000Z' },
      'Papier leer',
    ],
    [
      'hat den Deckel offen',
      { state: 'fault', cause: 'cover_open', since: '2026-10-06T15:45:00.000Z' },
      'Deckel offen',
    ],
    [
      'meldet eine andere Störung',
      { state: 'fault', cause: 'other', since: '2026-10-06T15:45:00.000Z' },
      'Drucker meldet eine Störung',
    ],
  ] satisfies [string, PrintingStatusResponse['printer'], string][])(
    'nennt die Meldung des Druckers, wenn er %s',
    async (_name, printer, cause) => {
      renderSheet({ status: printStatus(printer) });
      const region = await printRegion();

      fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

      await within(region).findByText('Bon angefordert', { selector: 'b' });
      const text = noteText(region, 'Bon angefordert');
      expect(text).toContain(
        `Angefordert. Der Drucker meldet gerade: ${cause}. Der Bon druckt, sobald das behoben ist.`,
      );
      expect(text).not.toContain('Kommt gleich aus dem Drucker.');
    },
  );

  // Ein schweigender Drucker meldet nichts; das sagt der Hinweis so.
  it('sagt bei einem schweigenden Drucker, dass er nicht antwortet, nicht dass er etwas meldet', async () => {
    renderSheet({ status: printStatus({ state: 'silent', last_seen_at: null }) });
    const region = await printRegion();

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText('Bon angefordert', { selector: 'b' });
    const text = noteText(region, 'Bon angefordert');
    expect(text).toContain(
      'Angefordert. Der Drucker antwortet gerade nicht. Der Bon druckt, sobald er wieder läuft.',
    );
    expect(text).not.toMatch(/meldet gerade|Kommt gleich/);
  });

  it('verspricht „Kommt gleich aus dem Drucker“ nur bei einem laufenden Drucker', async () => {
    renderSheet({ status: printStatus({ state: 'ok' }) });
    const region = await printRegion();

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText('Bon angefordert', { selector: 'b' });
    expect(noteText(region, 'Bon angefordert')).toContain('Kommt gleich aus dem Drucker.');
  });

  it('verspricht ohne bekannten Druckerzustand nicht, dass der Bon gleich kommt', async () => {
    renderSheet({ status: null });
    const region = await printRegion();

    fireEvent.click(within(region).getByRole('button', { name: 'Bon drucken' }), { detail: 1 });

    await within(region).findByText('Bon angefordert', { selector: 'b' });
    const text = noteText(region, 'Bon angefordert');
    expect(text).toContain('Der Bon druckt, sobald der Drucker ihn abholt.');
    expect(text).not.toContain('Kommt gleich');
  });
});
