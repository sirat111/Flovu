import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DoneOrderListItem,
  DoneOrdersResponse,
  OpenOrderListItem,
  OpenOrdersResponse,
} from '@fluvo/schemas';
import { recordLiveTexts } from '../../test/live-regions';
import type { ListOrdersResult, OrdersApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OrdersView } from './OrdersView';

// Leerzustand der Übersicht (Prototyp annahme-uebersicht): Steht fest, dass heute noch keine Bestellung
// da ist, steht statt der drei leeren Spalten „Alles im Fluss. Noch keine Bestellung heute.“ mit dem
// Hinweis, wo eine Bestellung beginnt. Der Satz behauptet etwas über den ganzen Tag; er steht deshalb nur,
// wenn beide Listen frisch und vollständig „nichts“ sagen. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const EMPTY_TITLE = 'Alles im Fluss. Noch keine Bestellung heute.';

const OPEN_ORDER: OpenOrderListItem = {
  id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  order_number: '7001',
  order_type: 'pickup',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: BUSINESS_DAY,
  received_at: '2026-10-06T15:30:00.000Z',
  due_at: null,
  contact_name: 'Max Muster (erfunden)',
  total_cents: 1250,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: null,
};

const DONE_ORDER: DoneOrderListItem = {
  ...OPEN_ORDER,
  delivery_address_pending: false,
  id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
  order_number: '7002',
  status: 'handed_over',
  ended_at: '2026-10-06T15:50:00.000Z',
  reason_code: null,
};

const INCOMPLETE: OpenOrdersResponse['incomplete'][number] = {
  id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
  order_number: '7003',
  business_date: BUSINESS_DAY,
  problem: 'delivery_without_address',
};

function open(extra: Partial<OpenOrdersResponse> = {}): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: {
      orders: [],
      incomplete: [],
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
      ...extra,
    },
  };
}

function done(extra: Partial<DoneOrdersResponse> = {}): ListOrdersResult {
  return {
    status: 'ok',
    view: 'done',
    list: { orders: [], incomplete: [], truncated: false, ...extra },
  };
}

type Answer = ListOrdersResult | Promise<ListOrdersResult>;

// Der Reihe nach; die letzte Antwort gilt für alle weiteren Abrufe.
function makeApi(opens: readonly Answer[], dones: readonly Answer[] = [done()]): OrdersApi {
  const openAnswers = [...opens];
  const doneAnswers = [...dones];
  const next = (answers: Answer[]) => {
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer === undefined) throw new Error('test setup: no answer');
    return answer;
  };
  return {
    listOrders: async (view) => next(view === 'open' ? openAnswers : doneAnswers),
    advanceOrder: async () => ({ status: 'error' }),
    cancelOrder: async () => ({ status: 'error' }),
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: async () => ({ status: 'error' }),
    getOrderDetail: async () => ({ status: 'not_found' }),
  };
}

function renderView(api: OrdersApi, connection: ConnectionStatus = 'online') {
  const view = (status: ConnectionStatus) => (
    <OrdersView
      api={api}
      timezone="Europe/Berlin"
      businessDay={BUSINESS_DAY}
      onSessionExpired={() => undefined}
      connection={status}
    />
  );
  const utils = render(view(connection));
  return { ...utils, setConnection: (status: ConnectionStatus) => utils.rerender(view(status)) };
}

function deferred(): { promise: Promise<ListOrdersResult>; resolve(v: ListOrdersResult): void } {
  let resolve: (value: ListOrdersResult) => void = () => undefined;
  const promise = new Promise<ListOrdersResult>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function emptyHeading() {
  return screen.queryByRole('heading', { name: EMPTY_TITLE });
}

async function settled() {
  await act(async () => {
    await Promise.resolve();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OrdersView: Leerzustand', () => {
  it('steht statt der drei Spalten, wenn offene und erledigte Liste leer sind', async () => {
    renderView(makeApi([open()]));

    expect(await screen.findByRole('heading', { name: EMPTY_TITLE })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Lieferungen' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Quittieren' })).toBeNull();
  });

  it('nennt, wo eine Bestellung von Hand beginnt', async () => {
    renderView(makeApi([open()]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    expect(screen.getByText('Eine Bestellung von Hand beginnt oben.')).toBeDefined();
  });

  it('verspricht weder Ton noch Restzeit, die es nicht gibt', async () => {
    const { container } = renderView(makeApi([open()]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    expect(container.textContent).not.toMatch(/\bTon\b|Restzeit/);
  });

  it('lässt „Neu laden“ stehen', async () => {
    renderView(makeApi([open()]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    expect(screen.getByRole('button', { name: 'Neu laden' })).toBeDefined();
  });

  it('zeigt beim ersten Laden nichts davon', async () => {
    const pending = deferred();
    renderView(makeApi([pending.promise]));
    await settled();

    expect(screen.getByText('Bestellungen werden geladen…')).toBeDefined();
    expect(emptyHeading()).toBeNull();
  });

  it('zeigt nach gescheitertem ersten Laden die Fehlerfläche, nicht den Leerzustand', async () => {
    renderView(makeApi([{ status: 'error' }]));

    expect(await screen.findByRole('heading', { name: 'Etwas ist schiefgelaufen.' })).toBeDefined();
    expect(emptyHeading()).toBeNull();
  });

  it('behauptet nichts, solange die erledigte Liste noch nicht geantwortet hat', async () => {
    const pendingDone = deferred();
    renderView(makeApi([open()], [pendingDone.promise]));

    expect(await screen.findByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    expect(emptyHeading()).toBeNull();

    pendingDone.resolve(done());
    expect(await screen.findByRole('heading', { name: EMPTY_TITLE })).toBeDefined();
  });

  it('behauptet nichts, wenn die erledigte Liste nicht geladen werden konnte', async () => {
    renderView(makeApi([open()], [{ status: 'error' }]));

    expect(await screen.findByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    await settled();
    expect(emptyHeading()).toBeNull();
  });

  it('zeigt die Spalten und den Fuß, wenn heute schon etwas erledigt wurde', async () => {
    renderView(makeApi([open()], [done({ orders: [DONE_ORDER] })]));

    expect(await screen.findByRole('link', { name: /Erledigt heute: 1/ })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    expect(emptyHeading()).toBeNull();
  });

  it('behauptet nichts bei gekürzter Liste', async () => {
    renderView(makeApi([open({ truncated: true })]));

    expect(await screen.findByText('Liste gekürzt.')).toBeDefined();
    await settled();
    expect(emptyHeading()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lieferungen' })).toBeDefined();
  });

  it('behauptet nichts und nennt ohne Nummer, was nicht angezeigt werden kann, wenn nur eine unvollständige offene Bestellung da ist', async () => {
    renderView(makeApi([open({ incomplete: [INCOMPLETE] })]));

    expect(
      await screen.findByText(
        'Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.',
      ),
    ).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    await settled();
    expect(emptyHeading()).toBeNull();
    expect(document.body.textContent ?? '').not.toContain('7003');
  });

  it('behauptet nichts und nennt ohne Nummer, was nicht angezeigt werden kann, wenn die erledigte Liste nur Unvollständiges enthält', async () => {
    renderView(makeApi([open()], [done({ incomplete: [INCOMPLETE] })]));

    expect(
      await screen.findByText(
        'Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.',
      ),
    ).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    await settled();
    expect(emptyHeading()).toBeNull();
    expect(document.body.textContent ?? '').not.toContain('7003');
  });

  it('zählt eine Bestellung, die offen und erledigt aussortiert ist, nur einmal', async () => {
    renderView(makeApi([open({ incomplete: [INCOMPLETE] })], [done({ incomplete: [INCOMPLETE] })]));

    expect(
      await screen.findByText(
        'Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.',
      ),
    ).toBeDefined();
  });

  it('zeigt die Spalten, sobald eine Bestellung offen ist', async () => {
    renderView(makeApi([open({ orders: [OPEN_ORDER] })]));

    expect(await screen.findByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    await settled();
    expect(emptyHeading()).toBeNull();
  });

  it('nimmt den Satz zurück, wenn ein Neuladen scheitert: die Liste ist dann nicht aktuell', async () => {
    renderView(makeApi([open(), { status: 'error' }]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));

    expect(await screen.findByText('Liste nicht aktuell.')).toBeDefined();
    expect(emptyHeading()).toBeNull();
  });

  it.each(['offline', 'degraded', 'checking'] as const)(
    'behauptet nichts bei Verbindung „%s“: der Stand ist nicht gesichert',
    async (connection) => {
      const { setConnection } = renderView(makeApi([open()]));
      await screen.findByRole('heading', { name: EMPTY_TITLE });

      setConnection(connection);

      await waitFor(() => expect(emptyHeading()).toBeNull());
      expect(screen.getByRole('heading', { name: 'Lieferungen' })).toBeDefined();
    },
  );
});

describe('OrdersView: Leerzustand wird angesagt', () => {
  function saidTitle(said: () => string[]): number {
    return said().filter((text) => text === EMPTY_TITLE).length;
  }

  it('sagt den Satz genau einmal in einer schon vorher eingehängten Region, auch wenn die Listen spät antworten', async () => {
    const pendingOpen = deferred();
    const pendingDone = deferred();
    renderView(makeApi([pendingOpen.promise], [pendingDone.promise]));
    const regionsBefore = screen.getAllByRole('status');
    const said = recordLiveTexts();

    pendingOpen.resolve(open());
    pendingDone.resolve(done());
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    await waitFor(() => expect(saidTitle(said)).toBe(1));
    const region = screen.getAllByRole('status').find((el) => el.textContent === EMPTY_TITLE);
    expect(region).toBeDefined();
    expect(regionsBefore).toContain(region);
  });

  it('schweigt, bis auch die erledigte Liste leer geantwortet hat', async () => {
    const pendingDone = deferred();
    renderView(makeApi([open()], [pendingDone.promise]));
    const said = recordLiveTexts();
    await screen.findByRole('heading', { name: 'Lieferungen' });
    expect(saidTitle(said)).toBe(0);

    pendingDone.resolve(done());

    await waitFor(() => expect(saidTitle(said)).toBe(1));
  });

  it.each([
    ['es schon Erledigtes gibt', [open()], [done({ orders: [DONE_ORDER] })]],
    ['die erledigte Liste scheitert', [open()], [{ status: 'error' } as const]],
    ['die Liste gekürzt ist', [open({ truncated: true })], [done()]],
    ['eine offene Bestellung unvollständig ist', [open({ incomplete: [INCOMPLETE] })], [done()]],
    ['eine erledigte Bestellung unvollständig ist', [open()], [done({ incomplete: [INCOMPLETE] })]],
    ['eine Bestellung offen ist', [open({ orders: [OPEN_ORDER] })], [done()]],
    ['das Laden scheitert', [{ status: 'error' } as const], [done()]],
  ] satisfies readonly (readonly [string, readonly Answer[], readonly Answer[]])[])(
    'sagt nichts, wenn %s',
    async (_case, opens, dones) => {
      const said = recordLiveTexts();
      renderView(makeApi(opens, dones));
      await screen.findAllByRole('heading', { level: 2 });
      await settled();
      await settled();

      expect(saidTitle(said)).toBe(0);
      expect(screen.queryByText(EMPTY_TITLE, { selector: '[role="status"]' })).toBeNull();
    },
  );

  it('wiederholt den Satz nicht, wenn ein Neuladen weiter nichts findet', async () => {
    renderView(makeApi([open()]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });
    const said = recordLiveTexts();

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await screen.findByRole('button', { name: 'Neu laden' });
    await settled();

    expect(saidTitle(said)).toBe(0);
  });

  it('nimmt den Satz bei Ausfall aus der Region und sagt ihn nach der Rückkehr einmal', async () => {
    const { setConnection } = renderView(makeApi([open()]));
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    setConnection('offline');
    await waitFor(() => expect(emptyHeading()).toBeNull());
    expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
    const said = recordLiveTexts();

    setConnection('online');

    await waitFor(() => expect(saidTitle(said)).toBe(1));
  });

  it('nimmt den Fokus nicht', async () => {
    const pendingOpen = deferred();
    render(
      <>
        <button type="button">Anderswo</button>
        <OrdersView
          api={makeApi([pendingOpen.promise])}
          timezone="Europe/Berlin"
          businessDay={BUSINESS_DAY}
          onSessionExpired={() => undefined}
        />
      </>,
    );
    const elsewhere = screen.getByRole('button', { name: 'Anderswo' });
    elsewhere.focus();

    pendingOpen.resolve(open());
    await screen.findByRole('heading', { name: EMPTY_TITLE });

    expect(document.activeElement).toBe(elsewhere);
  });
});
