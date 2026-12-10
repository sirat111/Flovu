import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DoneOrderListItem,
  DoneOrdersResponse,
  IncompleteOrderListItem,
  OpenOrderListItem,
  OpenOrdersResponse,
  OrderDetail,
  OrderListView,
} from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrdersApi,
  OrderCommandResult,
} from '../api/orders';
import { OrdersView } from './OrdersView';

// Übersicht der offenen Bestellungen (Prototyp annahme-uebersicht, ohne Jetzt-Leiste): drei Spalten —
// „Quittieren" für alles, was noch nicht quittiert ist, danach nach Bestellart —, Zeile mit Nummer, Eingang (Zeitzone des Restaurants), Name, Summe und
// Adresszeile; die Art nur, wo die Spalte sie nicht sagt. Alle Werte kommen vom Server; die Ansicht formatiert nur. Zeitzone und heutiger
// Geschäftstag kommen aus der Sitzung, nie aus der Uhr des Geräts. Die API wird hereingereicht.
// Erfundene, erkennbar unechte Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0b0b0b0b-0b0b-4b0b-8b0b-${String(idCounter).padStart(12, '0')}`;
}

function delivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: '1042',
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: {
      street: 'Musterweg',
      house_number: '12',
      city_district: 'Beispielstadt-Mitte',
    },
    ...overrides,
  };
}

function counter(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: '1043',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:10:00.000Z', // 18:10 Europe/Berlin
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

function openList(
  orders: readonly OpenOrderListItem[],
  extra: Partial<OpenOrdersResponse> = {},
): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [...orders],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
      ...extra,
    },
  };
}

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

// Antworten der offenen Liste der Reihe nach; die letzte gilt für alle weiteren Abrufe. Die erledigte
// Liste (nur für die Zahl im Fuß) antwortet leer und zählt nicht in `views`.
function makeApi(...answers: (ListOrdersResult | Promise<ListOrdersResult>)[]): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
} {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') return doneList([]);
      views.push(view);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  return { api, views };
}

interface RenderOpts {
  readonly timezone?: string;
  readonly businessDay?: string;
  readonly onSessionExpired?: () => void;
}

function renderView(api: OrdersApi, opts: RenderOpts = {}) {
  return render(
    <OrdersView
      api={api}
      timezone={opts.timezone ?? TIMEZONE}
      businessDay={opts.businessDay ?? BUSINESS_DAY}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
}

function lane(name: RegExp): HTMLElement {
  return screen.getByRole('region', { name });
}

const DELIVERIES = /^Lieferungen/;
const COUNTER = /^Abholung und Mitnehmen/;
const ACK = /^Quittieren/;

// Die Zeile einer Bestellung innerhalb einer Spalte, gefunden über ihre Bestellnummer.
function rowOf(laneName: RegExp, orderNumber: string): HTMLElement {
  const rows = within(lane(laneName)).getAllByRole('listitem');
  const row = rows.find((li) => (li.textContent ?? '').includes(orderNumber));
  if (row === undefined) throw new Error(`no row for ${orderNumber}`);
  return row;
}

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('OrdersView: laden', () => {
  it('lädt beim Öffnen die offene Liste', async () => {
    const { api, views } = makeApi(openList([delivery()]));
    renderView(api);

    await screen.findByRole('heading', { level: 2, name: DELIVERIES });
    expect(views).toEqual(['open']);
  });

  it('zeigt während des Ladens einen Status mit Text', async () => {
    const pending = deferred<ListOrdersResult>();
    const { api } = makeApi(pending.promise);
    renderView(api);

    const texts = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(texts.some((text) => /lade|lädt|Einen Moment/i.test(text))).toBe(true);

    await act(async () => {
      pending.resolve(openList([delivery()]));
      await pending.promise;
    });
    expect(await screen.findByRole('heading', { level: 2, name: DELIVERIES })).toBeDefined();
  });
});

describe('OrdersView: Spalten nach Bestellart', () => {
  it('zeigt drei Spalten, „Quittieren" als erste, dann „Abholung und Mitnehmen" und „Lieferungen"', async () => {
    const { api } = makeApi(openList([delivery(), counter()]));
    renderView(api);

    expect(await screen.findByRole('heading', { level: 2, name: DELIVERIES })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: COUNTER })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: ACK })).toBeDefined();

    const lanes = [lane(ACK), lane(COUNTER), lane(DELIVERIES)];
    const [ackLane, ...rest] = lanes;
    if (ackLane === undefined) throw new Error('test setup: no lanes');
    for (const other of rest) {
      expect(
        ackLane.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
        'Quittieren steht vor den Art-Spalten',
      ).toBeTruthy();
    }
  });

  it('zeigt in einer leeren Quittieren-Spalte einen Hinweis ohne Versprechen eines Tons', async () => {
    const { api } = makeApi(openList([delivery(), counter()]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: ACK });

    expect(within(lane(ACK)).queryAllByRole('listitem')).toHaveLength(0);
    const text = lane(ACK).textContent ?? '';
    expect(text).toMatch(/Alles quittiert/);
    expect(text).not.toMatch(/Ton/);
  });

  it('ordnet Lieferung in „Lieferungen", Abholung und Mitnehmen in die zweite Spalte', async () => {
    const { api } = makeApi(
      openList([
        delivery({ order_number: '2001' }),
        counter({ order_number: '2002', order_type: 'pickup' }),
        counter({ order_number: '2003', order_type: 'takeaway' }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    const deliveries = lane(DELIVERIES).textContent ?? '';
    const counterLane = lane(COUNTER).textContent ?? '';
    expect(deliveries).toContain('2001');
    expect(deliveries).not.toContain('2002');
    expect(deliveries).not.toContain('2003');
    expect(counterLane).toContain('2002');
    expect(counterLane).toContain('2003');
    expect(counterLane).not.toContain('2001');
  });

  it('zeigt in einer leeren Spalte einen Hinweis statt nichts', async () => {
    const { api } = makeApi(openList([counter()]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(within(lane(DELIVERIES)).queryAllByRole('listitem')).toHaveLength(0);
    expect(lane(DELIVERIES).textContent ?? '').toMatch(/Keine Lieferung offen/i);
  });

  it('zeigt in einer leeren Abhol-Spalte einen Hinweis', async () => {
    const { api } = makeApi(openList([delivery()]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(within(lane(COUNTER)).queryAllByRole('listitem')).toHaveLength(0);
    expect(lane(COUNTER).textContent ?? '').toMatch(/Niemand wartet am Tresen/i);
  });
});

describe('OrdersView: Zeile', () => {
  it('zeigt Nummer, Eingang, Name, Summe und Adresszeile einer Lieferung, ohne Art und Kanal', async () => {
    const { api } = makeApi(openList([delivery({ order_number: '1042', channel: 'voice' })]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    const text = rowOf(DELIVERIES, '1042').textContent ?? '';
    expect(text).toContain('1042');
    expect(text).not.toContain('Lieferung');
    expect(text).not.toMatch(/\bKI\b/);
    expect(text).toContain('18:05');
    expect(text).toContain('Erika Beispiel (erfunden)');
    expect(text).toMatch(/23,40\s€/);
    expect(text).toContain('Musterweg 12');
    expect(text).toContain('Beispielstadt-Mitte');
  });

  it('nennt bei einer Bestellung von Hand keinen Kanal', async () => {
    const { api } = makeApi(openList([counter({ order_number: '1043', channel: 'manual' })]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    const text = rowOf(COUNTER, '1043').textContent ?? '';
    expect(text).not.toMatch(/von Hand/i);
    expect(text).not.toMatch(/\bKI\b/);
  });

  it('nennt die Art „Abholung" bzw. „Mitnehmen" als Wort', async () => {
    const { api } = makeApi(
      openList([
        counter({ order_number: '3001', order_type: 'pickup' }),
        counter({ order_number: '3002', order_type: 'takeaway' }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(rowOf(COUNTER, '3001').textContent ?? '').toContain('Abholung');
    expect(rowOf(COUNTER, '3002').textContent ?? '').toContain('Mitnehmen');
  });

  it('zeigt bei Abholung keine Adresszeile', async () => {
    const { api } = makeApi(openList([counter({ order_number: '1043' })]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(rowOf(COUNTER, '1043').textContent ?? '').not.toContain('Musterweg');
  });

  it('zeigt einen verständlichen Platzhalter, wenn kein Name angegeben ist', async () => {
    const { api } = makeApi(
      openList([counter({ order_number: '1044', order_type: 'takeaway', contact_name: null })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(rowOf(COUNTER, '1044').textContent ?? '').toMatch(/ohne Namen/i);
  });

  it('formatiert die Summe nur (Cent → Euro), auch bei 0 und großen Beträgen', async () => {
    const { api } = makeApi(
      openList([
        counter({ order_number: '4001', total_cents: 0 }),
        counter({ order_number: '4002', total_cents: 123456 }),
        counter({ order_number: '4003', total_cents: 5 }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(rowOf(COUNTER, '4001').textContent ?? '').toMatch(/0,00\s€/);
    expect(rowOf(COUNTER, '4002').textContent ?? '').toMatch(/1\.234,56\s€/);
    expect(rowOf(COUNTER, '4003').textContent ?? '').toMatch(/0,05\s€/);
  });

  it('zeigt die Eingangszeit in der Zeitzone des Restaurants, nicht der des Geräts', async () => {
    // 16:05 UTC ist in New York (Sommerzeit) 12:05.
    const { api } = makeApi(openList([delivery({ order_number: '1042' })]));
    renderView(api, { timezone: 'America/New_York' });
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    const text = rowOf(DELIVERIES, '1042').textContent ?? '';
    expect(text).toContain('12:05');
    expect(text).not.toContain('18:05');
  });
});

describe('OrdersView: Marken', () => {
  it('markiert eine Bestellung vom Vortag mit Text', async () => {
    const { api } = makeApi(
      openList([
        delivery({ order_number: '5001', business_date: '2026-10-05' }),
        delivery({ order_number: '5002', business_date: BUSINESS_DAY }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(rowOf(DELIVERIES, '5001').textContent ?? '').toMatch(/Vortag/);
    expect(rowOf(DELIVERIES, '5002').textContent ?? '').not.toMatch(/Vortag/);
  });

  it('nimmt den heutigen Geschäftstag aus der Sitzung, nicht aus der Uhr des Geräts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-01-15T12:00:00.000Z'));
    const { api } = makeApi(
      openList([
        delivery({ order_number: '5101', business_date: '2026-10-05' }),
        delivery({ order_number: '5102', business_date: BUSINESS_DAY }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(rowOf(DELIVERIES, '5101').textContent ?? '').toMatch(/Vortag/);
    expect(rowOf(DELIVERIES, '5102').textContent ?? '').not.toMatch(/Vortag/);
  });

  it('stellt eine unquittierte KI-Bestellung nur in die Spalte „Quittieren", nicht in ihre Art-Spalte', async () => {
    const { api } = makeApi(
      openList([
        delivery({ order_number: '6001', channel: 'voice', acknowledged: false }),
        counter({ order_number: '6011', channel: 'voice', acknowledged: false }),
      ]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: ACK });

    expect(lane(ACK).textContent ?? '').toContain('6001');
    expect(lane(ACK).textContent ?? '').toContain('6011');
    expect(lane(DELIVERIES).textContent ?? '').not.toContain('6001');
    expect(lane(COUNTER).textContent ?? '').not.toContain('6011');
  });

  it('markiert die Zeile in „Quittieren" mit Text und bietet dort genau einen Knopf „Quittieren"', async () => {
    const { api } = makeApi(
      openList([delivery({ order_number: '6001', channel: 'voice', acknowledged: false })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: ACK });

    const row = rowOf(ACK, '6001');
    // Zustand als Wort, nicht nur als Farbe: „KI“ in der Zeile, „Quittieren“ an Spalte und Knopf.
    expect(row.textContent ?? '').toMatch(/\bKI\b/);
    // Die Art steht für Vorleser in der Zeile, weil die Spalte sie hier nicht sagt.
    expect(row.textContent ?? '').toContain('Lieferung');
    const ack = within(row).getByRole('button', { name: /^Quittieren\b.*6001/ });
    expect(ack.classList.contains('btn--attention')).toBe(true);
    expect(ack.textContent ?? '').not.toContain('Bald');
    // Je Zeile höchstens ein Aktionsknopf: kein „Geliefert" neben „Quittieren".
    expect(within(row).queryByRole('button', { name: /^Geliefert/ })).toBeNull();
  });

  it('nennt im Knopf „Quittieren" keine Personendaten', async () => {
    const { api } = makeApi(
      openList([delivery({ order_number: '6001', channel: 'voice', acknowledged: false })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: ACK });

    const ack = within(rowOf(ACK, '6001')).getByRole('button', { name: /^Quittieren/ });
    expect(ack.textContent ?? '').not.toContain('Erika Beispiel (erfunden)');
    expect(ack.textContent ?? '').not.toContain('Musterweg');
  });

  it('stellt eine quittierte KI-Bestellung in ihre Art-Spalte und markiert sie nicht', async () => {
    const { api } = makeApi(
      openList([delivery({ order_number: '6002', channel: 'voice', acknowledged: true })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(rowOf(DELIVERIES, '6002').textContent ?? '').not.toMatch(/nicht quittiert|unquittiert/i);
    expect(lane(ACK).textContent ?? '').not.toContain('6002');
  });

  it('richtet sich nur nach dem Merkmal: eine unquittierte Bestellung von Hand steht in „Quittieren"', async () => {
    // Kommt im Betrieb nicht vor (der Eingang legt Bestellungen von Hand quittiert an); die App folgt
    // aber dem Merkmal des Servers, nicht dem Kanal.
    const { api } = makeApi(
      openList([counter({ order_number: '6003', channel: 'manual', acknowledged: false })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: ACK });

    expect(lane(ACK).textContent ?? '').toContain('6003');
    expect(lane(COUNTER).textContent ?? '').not.toContain('6003');
  });

  it('stellt eine quittierte Bestellung von Hand in ihre Art-Spalte', async () => {
    const { api } = makeApi(
      openList([counter({ order_number: '6004', channel: 'manual', acknowledged: true })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: COUNTER });

    expect(rowOf(COUNTER, '6004').textContent ?? '').not.toMatch(/nicht quittiert|unquittiert/i);
    expect(lane(ACK).textContent ?? '').not.toContain('6004');
  });
});

describe('OrdersView: unvollständig und gekürzt', () => {
  it('nennt eine unvollständige Bestellung ohne Nummer und sagt, wer sich kümmert', async () => {
    const { api } = makeApi(
      openList([delivery({ order_number: '7001' })], {
        incomplete: [
          {
            id: nextId(),
            order_number: '7050',
            business_date: BUSINESS_DAY,
            problem: 'delivery_without_address',
          },
        ],
      }),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(
      screen.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toContain('7050');
    expect(lane(DELIVERIES).textContent ?? '').toContain('7001');
  });

  it('nennt mehrere unvollständige Bestellungen mit ihrer Anzahl', async () => {
    const broken = (orderNumber: string) => ({
      id: nextId(),
      order_number: orderNumber,
      business_date: BUSINESS_DAY,
      problem: 'invalid_list_row' as const,
    });
    const { api } = makeApi(
      openList([delivery()], { incomplete: [broken('7051'), broken('7052')] }),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(
      screen.getByText('2 Bestellungen können nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toMatch(/7051|7052/);
  });

  it('zeigt bei gekürzter Liste einen Hinweis', async () => {
    const { api } = makeApi(openList([delivery()], { truncated: true }));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(screen.getByText(/gekürzt/i)).toBeDefined();
  });

  it('zeigt keinen Kürzungs-Hinweis bei vollständiger Liste', async () => {
    const { api } = makeApi(openList([delivery()], { truncated: false }));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(screen.queryByText(/gekürzt/i)).toBeNull();
  });
});

// Nach „Neu laden" ändern sich die Hinweise, ohne dass der Fokus dorthin wandert; eine höfliche
// Live-Region sagt sie deshalb an. Beim ersten Laden nicht — da liest man die Seite ohnehin.
describe('OrdersView: Hinweise nach dem Neuladen ansagen', () => {
  function statusTexts(): string[] {
    return screen.queryAllByRole('status').map((el) => el.textContent ?? '');
  }

  const INCOMPLETE: IncompleteOrderListItem = {
    id: '0b0b0b0b-0b0b-4b0b-8b0b-00000000a050',
    order_number: '7150',
    business_date: BUSINESS_DAY,
    problem: 'delivery_without_address',
  };

  it('sagt beim ersten Laden nichts zusätzlich an', async () => {
    const { api } = makeApi(openList([delivery()], { truncated: true, incomplete: [INCOMPLETE] }));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(statusTexts().some((t) => /gekürzt|angezeigt/i.test(t))).toBe(false);
  });

  it('sagt „gekürzt" nach „Neu laden" an', async () => {
    const { api } = makeApi(openList([delivery()]), openList([delivery()], { truncated: true }));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/i }));

    await waitFor(() => expect(statusTexts().some((t) => /gekürzt/i.test(t))).toBe(true));
    const region = screen
      .getAllByRole('status')
      .find((el) => /gekürzt/i.test(el.textContent ?? ''));
    expect(region?.getAttribute('aria-live')).not.toBe('assertive');
  });

  it('sagt eine neu unvollständige Bestellung nach „Neu laden" einmal an, ohne Nummer', async () => {
    const { api, views } = makeApi(
      openList([delivery()]),
      openList([delivery()], { incomplete: [INCOMPLETE] }),
      openList([delivery(), delivery({ order_number: '7151' })], { incomplete: [INCOMPLETE] }),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/i }));
    await waitFor(() =>
      expect(
        statusTexts().some((t) =>
          t.includes('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
        ),
      ).toBe(true),
    );
    expect(statusTexts().some((t) => t.includes('7150'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/i }));
    await waitFor(() => expect(views).toHaveLength(3));
    await waitFor(() => expect(lane(DELIVERIES).textContent ?? '').toContain('7151'));
    expect(statusTexts().some((t) => /angezeigt/.test(t))).toBe(false);
  });

  it('sagt nach „Neu laden" nichts an, wenn es keine Hinweise gibt', async () => {
    const { api, views } = makeApi(
      openList([delivery()], { truncated: true }),
      openList([delivery()]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/i }));
    await waitFor(() => expect(views).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(/gekürzt/i)).toBeNull());

    expect(statusTexts().some((t) => /gekürzt|angezeigt/i.test(t))).toBe(false);
  });
});

describe('OrdersView: Fehler', () => {
  const cases: readonly [ListOrdersResult, RegExp][] = [
    [{ status: 'network' }, /Keine Verbindung/i],
    [{ status: 'timeout' }, /zu lange gedauert/i],
    [{ status: 'error' }, /schiefgelaufen/i],
    [{ status: 'bad_request' }, /schiefgelaufen/i],
  ];

  for (const [result, heading] of cases) {
    it(`zeigt bei ${result.status} eine Fehlerfläche mit Überschrift und „Erneut versuchen"`, async () => {
      const { api } = makeApi(result);
      renderView(api);

      expect(await screen.findByRole('heading', { name: heading })).toBeDefined();
      expect(screen.getByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
      const loading = screen
        .queryAllByRole('status')
        .filter((el) => /lade|lädt|Einen Moment/i.test(el.textContent ?? ''));
      expect(loading).toHaveLength(0);
    });
  }

  it('lädt nach „Erneut versuchen" neu und zeigt dann die Spalten', async () => {
    const { api, views } = makeApi({ status: 'network' }, openList([delivery()]));
    renderView(api);

    fireEvent.click(await screen.findByRole('button', { name: /Erneut versuchen/i }));

    expect(await screen.findByRole('heading', { level: 2, name: DELIVERIES })).toBeDefined();
    expect(views).toEqual(['open', 'open']);
    expect(screen.queryByRole('heading', { name: /Keine Verbindung/i })).toBeNull();
  });

  it('meldet eine abgelaufene Sitzung nach oben statt eine Fehlerfläche zu zeigen', async () => {
    const onSessionExpired = vi.fn();
    const { api } = makeApi({ status: 'session_expired' });
    renderView(api, { onSessionExpired });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
  });
});

describe('OrdersView: neu laden', () => {
  it('lädt auf Knopfdruck „Neu laden" neu und zeigt die neue Liste', async () => {
    const { api, views } = makeApi(
      openList([delivery({ order_number: '8001' })]),
      openList([delivery({ order_number: '8002' })]),
    );
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });
    expect(lane(DELIVERIES).textContent ?? '').toContain('8001');

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/i }));

    await waitFor(() => expect(lane(DELIVERIES).textContent ?? '').toContain('8002'));
    expect(views).toEqual(['open', 'open']);
  });

  it('lädt neu, wenn die Seite wieder sichtbar wird', async () => {
    const { api, views } = makeApi(openList([delivery()]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(views).toHaveLength(2));
  });

  it('lädt nicht neu, wenn die Seite unsichtbar wird', async () => {
    const { api, views } = makeApi(openList([delivery()]));
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    setVisibility('hidden');
    fireEvent(document, new Event('visibilitychange'));
    // Einen Mikrotask-Durchlauf abwarten, damit ein fälschlich gestarteter Abruf sichtbar würde.
    await act(async () => {
      await Promise.resolve();
    });

    expect(views).toHaveLength(1);
  });

  it('startet keinen zweiten Abruf, solange einer läuft', async () => {
    const pending = deferred<ListOrdersResult>();
    const { api, views } = makeApi(pending.promise, openList([delivery()]));
    renderView(api);
    expect(views).toHaveLength(1);

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(views).toHaveLength(1);

    await act(async () => {
      pending.resolve(openList([delivery()]));
      await pending.promise;
    });
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });
    expect(views).toHaveLength(1);
  });

  it('hört nach dem Abbau nicht mehr auf Sichtbarkeitswechsel', async () => {
    const { api, views } = makeApi(openList([delivery()]));
    const { unmount } = renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    unmount();
    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(views).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------
// Erledigte Bestellungen und Detail-Blatt. Die API antwortet je Ansicht und je Detail-Abruf getrennt;
// jede Folge gibt ihre Antworten der Reihe nach, die letzte gilt für alle weiteren Abrufe. Die
// erledigte Liste ist in der Übersicht nur noch eine Zahl im Fuß; die Liste selbst ist die Seite
// „Heute“.

const DETAIL_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0001';

function done(overrides: Partial<DoneOrderListItem> = {}): DoneOrderListItem {
  return {
    id: nextId(),
    order_number: '1031',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T15:00:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'handed_over',
    ended_at: '2026-10-06T15:20:00.000Z', // 17:20 Europe/Berlin
    reason_code: null,
    ...overrides,
  };
}

function doneList(
  orders: readonly DoneOrderListItem[],
  extra: Partial<DoneOrdersResponse> = {},
): ListOrdersResult {
  return {
    status: 'ok',
    view: 'done',
    list: { orders: [...orders], incomplete: [], truncated: false, ...extra },
  };
}

function detail(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: DETAIL_ID,
    order_number: '1042',
    order_type: 'delivery',
    status: 'received',
    channel: 'voice',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
    due_at: null,
    subtotal_cents: 1990,
    total_cents: 2340,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 2,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: 'groß',
        unit_price_cents: 995,
        line_total_cents: 1990,
        choices: [],
        options: [{ name: 'extra Testkäse', surcharge_cents: 0 }],
        removals: [],
        credit_cents: 0,
        note: 'gut durchgebacken',
        offer: null,
      },
    ],
    customer: {
      contact_name: 'Erika Beispiel (erfunden)',
      contact_phone: '+49 30 23125 001',
      note: 'Bitte zweimal klingeln',
      address: {
        street: 'Musterweg',
        house_number: '12',
        postal_code: '99901',
        city_district: 'Beispielstadt-Mitte',
        floor: '2. OG',
      },
    },
    delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
    ended_at: null,
    reason_code: null,
    ...overrides,
  };
}

type Answer<T> = T | Promise<T>;

interface Routes {
  readonly open?: Answer<ListOrdersResult>[];
  readonly done?: Answer<ListOrdersResult>[];
  readonly detail?: Answer<GetOrderDetailResult>[];
}

function take<T>(answers: Answer<T>[] | undefined, fallback: T): Answer<T> {
  if (answers === undefined || answers.length === 0) return fallback;
  if (answers.length > 1) {
    const first = answers.shift();
    if (first !== undefined) return first;
  }
  return answers[0] ?? fallback;
}

function makeRoutedApi(routes: Routes): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
  readonly detailIds: string[];
} {
  const views: OrderListView[] = [];
  const detailIds: string[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      views.push(view);
      return view === 'open' ? take(routes.open, openList([])) : take(routes.done, doneList([]));
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async getOrderDetail(id: string) {
      detailIds.push(id);
      return take(routes.detail, { status: 'ok', order: detail() });
    },
  };
  return { api, views, detailIds };
}

function resetUrl(): void {
  window.history.replaceState(null, '', '/');
}

afterEach(() => {
  resetUrl();
});

describe('OrdersView: erledigte Bestellungen nur als Zahl', () => {
  it('bietet keinen Umschalter „Offen" / „Erledigt heute" an', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery()])],
      done: [doneList([done()])],
    });
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(screen.queryByRole('button', { name: 'Offen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erledigt heute' })).toBeNull();
  });

  it('ruft die erledigte Liste ab, zeigt sie aber nicht als Liste', async () => {
    const { api, views } = makeRoutedApi({
      open: [openList([delivery({ order_number: '1042' })])],
      done: [doneList([done({ order_number: '1031', contact_name: 'Erledigt Erna (erfunden)' })])],
    });
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    await waitFor(() => expect(views).toContain('done'));
    expect(views).toContain('open');
    expect(screen.queryByRole('heading', { name: /Erledigt heute/ })).toBeNull();
    expect(document.body.textContent ?? '').not.toContain('1031');
    expect(document.body.textContent ?? '').not.toContain('Erledigt Erna (erfunden)');
    expect(screen.queryByRole('button', { name: 'Bestellung 1031 öffnen' })).toBeNull();
  });

  const failures: readonly ListOrdersResult[] = [
    { status: 'network' },
    { status: 'timeout' },
    { status: 'error' },
    { status: 'bad_request' },
  ];
  for (const failure of failures) {
    it(`lässt die Übersicht intakt, wenn die erledigte Liste mit ${failure.status} scheitert`, async () => {
      const { api, views } = makeRoutedApi({
        open: [openList([delivery({ order_number: '1042' }), counter({ order_number: '1043' })])],
        done: [failure],
      });
      renderView(api);
      await screen.findByRole('heading', { level: 2, name: DELIVERIES });
      await waitFor(() => expect(views).toContain('done'));
      await act(async () => {
        await Promise.resolve();
      });

      expect(lane(DELIVERIES).textContent ?? '').toContain('1042');
      expect(lane(COUNTER).textContent ?? '').toContain('1043');
      expect(screen.queryByRole('button', { name: /Erneut versuchen/i })).toBeNull();
      expect(
        screen.queryByRole('heading', { name: /Keine Verbindung|zu lange|schiefgelaufen/i }),
      ).toBeNull();
      expect(document.body.textContent ?? '').not.toMatch(/Erledigt heute/);
    });
  }
});

describe('OrdersView: Detail-Blatt öffnen und schließen', () => {
  async function openDetail(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' }));
    return screen.findByRole('dialog', { name: 'Bestellung 1042' });
  }

  it('macht jede Zeile zu einem Knopf mit sprechendem Namen', async () => {
    const { api } = makeRoutedApi({
      open: [
        openList([
          delivery({ id: DETAIL_ID, order_number: '1042' }),
          counter({ order_number: '1043' }),
        ]),
      ],
    });
    renderView(api);

    expect(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Bestellung 1043 öffnen' })).toBeDefined();
  });

  it('öffnet ein modales Blatt und lädt das Detail der Bestellung', async () => {
    const { api, detailIds } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    const dialog = await openDetail();

    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(detailIds).toEqual([DETAIL_ID]);
  });

  it('setzt den Fokus beim Öffnen auf die Überschrift des Blatts', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    const dialog = await openDetail();
    const heading = within(dialog).getByRole('heading', { name: 'Bestellung 1042' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('macht den Hintergrund inert, solange das Blatt offen ist', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    const dialog = await openDetail();

    expect(lane(DELIVERIES).closest('[inert]')).not.toBeNull();
    expect(dialog.closest('[inert]')).toBeNull();
  });

  it('schließt mit „Schließen" und gibt den Fokus an die Zeile zurück', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    const dialog = await openDetail();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const trigger = screen.getByRole('button', { name: 'Bestellung 1042 öffnen' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(lane(DELIVERIES).closest('[inert]')).toBeNull();
  });

  it('schließt mit Escape', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    const dialog = await openDetail();
    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('OrdersView: Detail-Blatt Inhalt', () => {
  async function openLoaded(order: OrderDetail): Promise<HTMLElement> {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: order.id, order_number: order.order_number })])],
      detail: [{ status: 'ok', order }],
    });
    renderView(api);
    fireEvent.click(
      await screen.findByRole('button', { name: `Bestellung ${order.order_number} öffnen` }),
    );
    const dialog = await screen.findByRole('dialog', { name: `Bestellung ${order.order_number}` });
    await within(dialog).findByRole('list', { name: 'Positionen' });
    return dialog;
  }

  it('zeigt die Positionen mit Menge, Name, Variante, Extras, Artikelnummer und Notiz', async () => {
    const dialog = await openLoaded(detail());

    const positions = within(dialog).getByRole('list', { name: 'Positionen' });
    const items = within(positions).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    const text = items[0]?.textContent ?? '';
    expect(text).toMatch(/2\s?×/);
    expect(text).toContain('Pizza Beispiel');
    expect(text).toContain('groß');
    expect(text).toContain('extra Testkäse');
    expect(text).toContain('17');
    expect(text).toContain('gut durchgebacken');
    expect(text).toMatch(/19,90\s€/);
  });

  it('zeigt Kunde mit Name, Telefon, Adresse mit Ort statt PLZ und Etage sowie die Bestellnotiz', async () => {
    const dialog = await openLoaded(detail());

    const text = dialog.textContent ?? '';
    expect(text).toContain('Erika Beispiel (erfunden)');
    expect(text).toContain('+49 30 23125 001');
    expect(text).toContain('Musterweg 12');
    expect(text).not.toContain('99901');
    expect(text).toContain('Beispielstadt-Mitte');
    expect(text).toContain('2. OG');
    expect(text).toContain('Bitte zweimal klingeln');
  });

  it('zeigt Liefergebühr mit Zone, Zwischensumme und Summe nur formatiert', async () => {
    const dialog = await openLoaded(detail());

    const text = dialog.textContent ?? '';
    expect(text).toMatch(/Liefergebühr/);
    expect(text).toContain('Zone Mitte (erfunden)');
    expect(text).toMatch(/3,50\s€/);
    expect(text).toMatch(/Zwischensumme/);
    expect(text).toMatch(/19,90\s€/);
    expect(text).toMatch(/23,40\s€/);
  });

  it('zeigt Art, Kanal, Eingang in der Zeitzone und den Stand als Wort', async () => {
    const dialog = await openLoaded(detail());

    const text = dialog.textContent ?? '';
    expect(text).toContain('Lieferung');
    expect(text).toMatch(/\bKI\b/);
    expect(text).toContain('18:05');
    expect(text).toMatch(/Offen/i);
    expect(text).not.toContain('received');
  });

  it('zeigt bei einer stornierten Bestellung Stand und Grund als Text', async () => {
    const dialog = await openLoaded(
      detail({
        status: 'cancelled',
        ended_at: '2026-10-06T16:30:00.000Z',
        reason_code: 'kunde_abgesagt',
      }),
    );

    const text = dialog.textContent ?? '';
    expect(text).toMatch(/Storniert/i);
    expect(text).toContain('Kunde hat abgesagt');
    expect(text).not.toContain('kunde_abgesagt');
  });

  it('zeigt bei Mitnehmen ohne Kundendaten keine Liefergebühr und keinen Kundenblock', async () => {
    const dialog = await openLoaded(
      detail({
        order_type: 'takeaway',
        channel: 'manual',
        customer: null,
        delivery: null,
        subtotal_cents: 1990,
        total_cents: 1990,
        manual_total: null,
      }),
    );

    const text = dialog.textContent ?? '';
    expect(text).toContain('Mitnehmen');
    expect(text).not.toMatch(/Liefergebühr/);
    expect(text).not.toContain('Musterweg');
  });
});

describe('OrdersView: Detail-Blatt Zustände', () => {
  async function openWith(
    ...answers: Answer<GetOrderDetailResult>[]
  ): Promise<{ dialog: HTMLElement; detailIds: string[]; onSessionExpired: () => void }> {
    const onSessionExpired = vi.fn();
    const { api, detailIds } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
      detail: answers,
    });
    renderView(api, { onSessionExpired });
    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 1042' });
    return { dialog, detailIds, onSessionExpired };
  }

  it('zeigt im Blatt während des Ladens einen Status mit Text', async () => {
    const pending = deferred<GetOrderDetailResult>();
    const { dialog } = await openWith(pending.promise);

    const said = within(dialog)
      .getAllByRole('status')
      .map((status) => status.textContent ?? '')
      .join(' ');
    expect(said).toMatch(/lade|lädt|Einen Moment/i);

    await act(async () => {
      pending.resolve({ status: 'ok', order: detail() });
      await pending.promise;
    });
    expect(await within(dialog).findByRole('list', { name: 'Positionen' })).toBeDefined();
  });

  it('meldet eine nicht mehr vorhandene Bestellung', async () => {
    const { dialog } = await openWith({ status: 'not_found' });

    expect(await within(dialog).findByText(/nicht mehr vorhanden/i)).toBeDefined();
  });

  const failures: readonly [GetOrderDetailResult, RegExp][] = [
    [{ status: 'network' }, /Keine Verbindung/i],
    [{ status: 'timeout' }, /zu lange gedauert/i],
    [{ status: 'error' }, /schiefgelaufen/i],
    [{ status: 'bad_request' }, /schiefgelaufen/i],
  ];
  for (const [result, heading] of failures) {
    it(`zeigt im Blatt bei ${result.status} eine Überschrift und „Erneut versuchen"`, async () => {
      const { dialog } = await openWith(result);

      expect(await within(dialog).findByRole('heading', { name: heading })).toBeDefined();
      expect(within(dialog).getByRole('button', { name: /Erneut versuchen/i })).toBeDefined();
    });
  }

  it('lädt das Detail nach „Erneut versuchen" neu', async () => {
    const { dialog, detailIds } = await openWith(
      { status: 'timeout' },
      { status: 'ok', order: detail() },
    );

    fireEvent.click(await within(dialog).findByRole('button', { name: /Erneut versuchen/i }));

    expect(await within(dialog).findByRole('list', { name: 'Positionen' })).toBeDefined();
    expect(detailIds).toEqual([DETAIL_ID, DETAIL_ID]);
  });

  it('setzt den Fokus nach „Erneut versuchen" auf die Blatt-Überschrift, solange geladen wird', async () => {
    const pending = deferred<GetOrderDetailResult>();
    const { dialog } = await openWith({ status: 'network' }, pending.promise);

    const retry = await within(dialog).findByRole('button', { name: /Erneut versuchen/i });
    retry.focus();
    fireEvent.click(retry);

    const heading = within(dialog).getByRole('heading', { level: 2, name: 'Bestellung 1042' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await act(async () => {
      pending.resolve({ status: 'ok', order: detail() });
      await pending.promise;
    });
    await within(dialog).findByRole('list', { name: 'Positionen' });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('setzt den Fokus auf die Fehler-Überschrift, wenn auch der neue Versuch scheitert', async () => {
    const { dialog } = await openWith({ status: 'network' }, { status: 'timeout' });

    const retry = await within(dialog).findByRole('button', { name: /Erneut versuchen/i });
    retry.focus();
    fireEvent.click(retry);

    const errorHeading = await within(dialog).findByRole('heading', { name: /zu lange gedauert/i });
    await waitFor(() => expect(document.activeElement).toBe(errorHeading));
  });

  it('meldet eine abgelaufene Sitzung aus dem Blatt nach oben', async () => {
    const { onSessionExpired } = await openWith({ status: 'session_expired' });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OrdersView: Detail-Blatt und Adresse', () => {
  it('schreibt beim Öffnen nur die Bestell-ID in die Adresse', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 1042' });
    await within(dialog).findByRole('list', { name: 'Positionen' });

    expect(window.location.search).toBe(`?order=${DETAIL_ID}`);
    const url = decodeURIComponent(window.location.href);
    expect(url).not.toContain('Erika');
    expect(url).not.toContain('23125');
    expect(url).not.toContain('Musterweg');
  });

  it('nimmt die Bestell-ID beim Schließen wieder aus der Adresse', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 1042' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('schließt das Blatt, wenn die Zurück-Taste die Adresse ohne Bestellung herstellt', async () => {
    const { api } = makeRoutedApi({
      open: [openList([delivery({ id: DETAIL_ID, order_number: '1042' })])],
    });
    renderView(api);

    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 1042 öffnen' }));
    await screen.findByRole('dialog', { name: 'Bestellung 1042' });

    window.history.replaceState(null, '', '/');
    fireEvent(window, new PopStateEvent('popstate', { state: null }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('öffnet das Blatt direkt, wenn die Adresse beim Start eine Bestell-ID trägt', async () => {
    window.history.replaceState(null, '', `/?order=${DETAIL_ID}`);
    const { api, detailIds } = makeRoutedApi({ open: [openList([])] });
    renderView(api);

    expect(await screen.findByRole('dialog', { name: 'Bestellung 1042' })).toBeDefined();
    expect(detailIds).toEqual([DETAIL_ID]);
  });

  it('ignoriert eine Bestell-Angabe in der Adresse, die keine UUID ist', async () => {
    window.history.replaceState(null, '', '/?order=Erika%20Beispiel');
    const { api, detailIds } = makeRoutedApi({ open: [openList([delivery()])] });
    renderView(api);
    await screen.findByRole('heading', { level: 2, name: DELIVERIES });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(detailIds).toEqual([]);
  });
});
