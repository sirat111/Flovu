import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OrderListView } from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import { LIVE_REGION, recordLiveTexts } from '../../test/live-regions';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OrdersView } from './OrdersView';

// Übersicht: eine geladene Liste bleibt stehen, wenn ein späteres Neuladen scheitert (Netz, Zeitlimit,
// gestörter Server; ADR 0013: bei Ausfall auf Papier, dazu der letzte Stand zum Nachsehen). Statt der
// Fehlerfläche steht über den Spalten ein ruhiger Hinweis, dass die Liste nicht aktuell ist — ein
// benannter Bereich, keine Live-Region: den Ausfall sagt die Hülle an, die Seite nicht noch einmal. Der
// Fokus bleibt, wo er war; ein erfolgreiches Neuladen nimmt den Hinweis wieder weg. Nur das erste Laden
// ohne Liste zeigt weiterhin die Fehlerfläche mit „Erneut versuchen“. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';

// Vorgeschlagener Wortlaut; die Beschreibung nimmt den Satz der Papier-Meldung („Angezeigt ist der
// letzte geladene Stand.“) auf.
const STALE_TITLE = 'Liste nicht aktuell.';
const STALE_DETAIL = /Angezeigt ist der letzte geladene Stand\./;

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0c0c0c0c-0c0c-4c0c-8c0c-${String(idCounter).padStart(12, '0')}`;
}

function pickup(orderNumber: string): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:10:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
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

// Antworten der offenen Liste der Reihe nach; die letzte gilt für alle weiteren Abrufe. Die erledigte
// Liste antwortet leer und zählt nicht in `views`.
function makeApi(...answers: (ListOrdersResult | Promise<ListOrdersResult>)[]): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
} {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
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

function renderView(
  api: OrdersApi,
  connection: ConnectionStatus = 'online',
  onSessionExpired: () => void = () => undefined,
) {
  return render(
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={onSessionExpired}
      connection={connection}
    />,
  );
}

const COUNTER = /^Abholung und Mitnehmen/;

function counterLane(): HTMLElement {
  return screen.getByRole('region', { name: COUNTER });
}

function reloadButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Neu laden' });
}

function staleNote(): HTMLElement | null {
  return screen.queryByRole('group', { name: STALE_TITLE });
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

describe('OrdersView: gescheitertes Neuladen behält die Liste', () => {
  const failures: readonly ListOrdersResult[] = [
    { status: 'network' },
    { status: 'timeout' },
    { status: 'error' },
  ];

  for (const failure of failures) {
    it(`lässt bei ${failure.status} nach „Neu laden“ die geladene Liste stehen und zeigt den Hinweis`, async () => {
      const { api, views } = makeApi(openList([pickup('8101')]), failure);
      renderView(api);
      await waitFor(() => expect(counterLane().textContent ?? '').toContain('8101'));

      fireEvent.click(reloadButton());

      await waitFor(() => expect(views).toHaveLength(2));
      // Die Antwort ist verarbeitet, sobald „Neu laden“ nicht mehr beschäftigt ist oder die Liste fehlt.
      await waitFor(() =>
        expect(
          screen.queryByRole('region', { name: COUNTER }) === null ||
            screen.queryByRole('button', { name: 'Neu laden' }) !== null,
        ).toBe(true),
      );
      expect(screen.queryByRole('region', { name: COUNTER })?.textContent ?? '').toContain('8101');
      expect(staleNote()).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(reloadButton()).toBeDefined();
    });
  }

  it('beschreibt den Hinweis mit dem letzten geladenen Stand und hält ihn ruhig', async () => {
    const { api } = makeApi(openList([pickup('8102')]), { status: 'network' });
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8102'));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(staleNote()).not.toBeNull());
    const note = staleNote() ?? document.body;
    const describedBy = note.getAttribute('aria-describedby') ?? '';
    expect(describedBy).not.toBe('');
    const description = describedBy
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(description).toMatch(STALE_DETAIL);
    // Nicht alarmierend: kein Fehler-Hinweis, kein Alarm.
    expect(note.classList.contains('note')).toBe(true);
    expect(note.classList.contains('note--error')).toBe(false);
    expect(note.getAttribute('role')).toBe('group');
  });

  it('sagt den Hinweis in keiner Live-Region an', async () => {
    const { api } = makeApi(openList([pickup('8103')]), { status: 'network' });
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8103'));
    const stop = recordLiveTexts();

    fireEvent.click(reloadButton());
    await waitFor(() => expect(staleNote()).not.toBeNull());

    const said = stop();
    expect(said.filter((text) => /nicht aktuell|letzte geladene Stand/.test(text))).toEqual([]);
    expect(staleNote()?.closest(LIVE_REGION) ?? null).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  it('lässt den Fokus auf „Neu laden“', async () => {
    const { api } = makeApi(openList([pickup('8104')]), { status: 'network' });
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8104'));
    reloadButton().focus();

    fireEvent.click(reloadButton());
    await waitFor(() => expect(staleNote()).not.toBeNull());

    expect(document.activeElement).toBe(reloadButton());
  });

  it('lässt beim Neuladen nach Rückkehr in den Tab Liste und Fokus stehen', async () => {
    const { api, views } = makeApi(openList([pickup('8105')]), { status: 'timeout' });
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8105'));
    const row = within(counterLane()).getByRole('button', { name: /^Bestellung 8105 öffnen/ });
    row.focus();

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(views).toHaveLength(2));
    await waitFor(() => expect(staleNote()).not.toBeNull());
    expect(counterLane().textContent ?? '').toContain('8105');
    expect(document.activeElement).toBe(row);
  });

  it('nimmt den Hinweis nach einem erfolgreichen Neuladen wieder weg und zeigt die neue Liste', async () => {
    const { api } = makeApi(
      openList([pickup('8106')]),
      { status: 'network' },
      openList([pickup('8107')]),
    );
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8106'));
    fireEvent.click(reloadButton());
    await waitFor(() => expect(staleNote()).not.toBeNull());

    fireEvent.click(reloadButton());

    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8107'));
    expect(staleNote()).toBeNull();
  });

  it('behält bei wiederholtem Scheitern den letzten erfolgreichen Stand und genau einen Hinweis', async () => {
    const { api, views } = makeApi(
      openList([pickup('8108')]),
      { status: 'network' },
      { status: 'error' },
    );
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8108'));
    fireEvent.click(reloadButton());
    await waitFor(() => expect(staleNote()).not.toBeNull());

    fireEvent.click(reloadButton());

    await waitFor(() => expect(views).toHaveLength(3));
    await act(async () => {
      await Promise.resolve();
    });
    expect(counterLane().textContent ?? '').toContain('8108');
    expect(screen.queryAllByRole('group', { name: STALE_TITLE })).toHaveLength(1);
  });

  it('zeigt den Hinweis nicht nach einem erfolgreichen ersten Laden', async () => {
    const { api } = makeApi(openList([pickup('8109')]));
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8109'));

    expect(staleNote()).toBeNull();
  });
});

describe('OrdersView: erstes Laden scheitert wie bisher', () => {
  it('zeigt ohne geladene Liste die Fehlerfläche mit „Erneut versuchen“ und keinen Hinweis', async () => {
    const { api } = makeApi({ status: 'network' });
    renderView(api);

    const heading = await screen.findByRole('heading', { level: 2, name: 'Keine Verbindung.' });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(staleNote()).toBeNull();
  });

  it('zeigt nach „Erneut versuchen“ ohne Erfolg weiter die Fehlerfläche, nicht den Hinweis', async () => {
    const { api, views } = makeApi({ status: 'network' }, { status: 'timeout' });
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));

    await waitFor(() => expect(views).toHaveLength(2));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Das hat zu lange gedauert.' }),
    ).toBeDefined();
    expect(staleNote()).toBeNull();
  });
});

describe('OrdersView: Hinweis „Liste nicht aktuell.“ je Verbindungszustand', () => {
  it('zeigt den Hinweis auch, während die Verbindung geprüft wird', async () => {
    const { api } = makeApi(openList([pickup('8201')]), { status: 'network' });
    renderView(api, 'checking');
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8201'));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(staleNote()).not.toBeNull());
    expect(counterLane().textContent ?? '').toContain('8201');
  });

  for (const connection of ['offline', 'degraded'] as const) {
    it(`zeigt den Hinweis ${connection} nicht (dort steht die Papier-Meldung der Hülle)`, async () => {
      const { api, views } = makeApi(openList([pickup('8202')]), { status: 'network' });
      renderView(api, connection);
      await waitFor(() => expect(counterLane().textContent ?? '').toContain('8202'));

      fireEvent.click(reloadButton());

      await waitFor(() => expect(views).toHaveLength(2));
      await waitFor(() => expect(reloadButton().getAttribute('aria-busy')).toBe('false'));
      expect(staleNote()).toBeNull();
      expect(counterLane().textContent ?? '').toContain('8202');
    });
  }
});

// Der häufigste Ausfall: Alles ist quittiert, niemand tippt, also ist auch kein Neuladen gescheitert. Trotzdem kann die
// Liste eine neue Bestellung nicht kennen, bis sie nach der Rückkehr wieder geladen ist.
describe('OrdersView: bei einem Ausfall behauptet die Übersicht nicht, alles sei quittiert', () => {
  const NOW_CALM = /Alles im Fluss/;
  const ALL_ACKNOWLEDGED = /Alles quittiert/;
  const NOW_OUTDATED = 'Liste nicht aktuell. Hier kann eine neue Bestellung fehlen.';
  const LANE_OUTDATED = 'Liste nicht aktuell. Neue KI-Bestellungen können hier fehlen.';

  function view(
    api: OrdersApi,
    connection: ConnectionStatus,
    ordersRevision?: string,
    liveUnknown = false,
  ) {
    return (
      <OrdersView
        api={api}
        timezone={TIMEZONE}
        businessDay={BUSINESS_DAY}
        onSessionExpired={() => undefined}
        connection={connection}
        ordersRevision={ordersRevision}
        liveUnknown={liveUnknown}
      />
    );
  }

  function expectOutdated(): void {
    expect(screen.queryByText(NOW_OUTDATED)).not.toBeNull();
    expect(screen.queryByText(LANE_OUTDATED)).not.toBeNull();
    expect(screen.queryByText(NOW_CALM)).toBeNull();
    expect(screen.queryByText(ALL_ACKNOWLEDGED)).toBeNull();
  }

  function expectCalm(): void {
    expect(screen.queryByText(NOW_CALM)).not.toBeNull();
    expect(screen.queryByText(ALL_ACKNOWLEDGED)).not.toBeNull();
    expect(screen.queryByText(NOW_OUTDATED)).toBeNull();
    expect(screen.queryByText(LANE_OUTDATED)).toBeNull();
  }

  for (const connection of ['offline', 'degraded'] as const) {
    it(`${connection}: sagt ohne einen Tipp in Leiste und Spalte, dass eine Bestellung fehlen kann`, async () => {
      const { api, views } = makeApi(openList([pickup('8211')]));
      const { rerender } = render(view(api, 'online'));
      await waitFor(() => expect(counterLane().textContent ?? '').toContain('8211'));
      expectCalm();

      rerender(view(api, connection));

      expectOutdated();
      expect(views).toHaveLength(1);
      // Den Ausfall nennt die Papier-Meldung der Hülle; der Hinweis über der Liste kommt nicht dazu.
      expect(staleNote()).toBeNull();
    });
  }

  it('bleibt nach der Rückkehr dabei, bis die Liste neu geladen ist', async () => {
    let finish: (value: ListOrdersResult) => void = () => undefined;
    const pending = new Promise<ListOrdersResult>((resolve) => {
      finish = resolve;
    });
    const { api, views } = makeApi(openList([pickup('8221')]), pending);
    const { rerender } = render(view(api, 'online'));
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8221'));
    rerender(view(api, 'offline'));

    rerender(view(api, 'online'));

    await waitFor(() => expect(views).toHaveLength(2));
    expectOutdated();
    expect(staleNote()).toBeNull();

    await act(async () => {
      finish(openList([pickup('8222')]));
      await pending;
    });
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8222'));
    expectCalm();
  });

  it('nimmt den Satz zurück, wenn erst die stille Wiederholung nach der Rückkehr lädt', async () => {
    vi.useFakeTimers();
    const pass = (ms = 20) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    const { api, views } = makeApi(
      openList([pickup('8241')]),
      { status: 'network' },
      openList([pickup('8242')]),
    );
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await pass();
    expectCalm();
    rerender(view(api, 'offline', 'orders-1'));

    rerender(view(api, 'online', 'orders-2'));
    await pass();
    expect(views).toHaveLength(2);
    expectOutdated();

    await pass(2_000);
    expect(views).toHaveLength(3);
    expect(counterLane().textContent ?? '').toContain('8242');
    expectCalm();
  });

  it('ohne Live-Meldung: nimmt den Satz sofort zurück, wenn sie ohne Änderung zurückkommt', async () => {
    const { api, views } = makeApi(openList([pickup('8251')]));
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8251'));
    const loads = views.length;

    rerender(view(api, 'online', 'orders-1', true));
    expectOutdated();

    rerender(view(api, 'online', 'orders-1'));
    expectCalm();
    expect(views).toHaveLength(loads);
  });

  it('ohne Live-Meldung: kommt sie mit einer Änderung zurück, bleibt der Satz, bis die Liste geladen ist', async () => {
    let finish: (value: ListOrdersResult) => void = () => undefined;
    const pending = new Promise<ListOrdersResult>((resolve) => {
      finish = resolve;
    });
    const { api, views } = makeApi(openList([pickup('8261')]), pending);
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8261'));
    rerender(view(api, 'online', 'orders-1', true));

    rerender(view(api, 'online', 'orders-2'));

    await waitFor(() => expect(views).toHaveLength(2));
    expectOutdated();

    await act(async () => {
      finish(openList([pickup('8262')]));
      await pending;
    });
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8262'));
    expectCalm();
  });

  it('nach einer überstandenen Störung der Live-Meldung lässt eine gewöhnliche Änderung den Satz nicht aufblitzen', async () => {
    const pending = new Promise<ListOrdersResult>(() => undefined);
    const { api, views } = makeApi(openList([pickup('8256')]), pending);
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8256'));
    rerender(view(api, 'online', 'orders-1', true));
    rerender(view(api, 'online', 'orders-1'));

    rerender(view(api, 'online', 'orders-2'));

    await waitFor(() => expect(views).toHaveLength(2));
    expectCalm();
  });

  it('eine gewöhnliche Änderung lässt den Satz nicht aufblitzen', async () => {
    const pending = new Promise<ListOrdersResult>(() => undefined);
    const { api, views } = makeApi(openList([pickup('8271')]), pending);
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8271'));

    rerender(view(api, 'online', 'orders-2'));

    await waitFor(() => expect(views).toHaveLength(2));
    expectCalm();
  });

  it('ohne Live-Meldung an einem leeren Tag: sagt bei der Rückkehr nichts Falsches an', async () => {
    const pending = new Promise<ListOrdersResult>(() => undefined);
    const { api, views } = makeApi(openList([]), pending);
    const { rerender } = render(view(api, 'online', 'orders-1'));
    await screen.findByText(/Noch keine Bestellung heute/, { selector: 'h2' });
    rerender(view(api, 'online', 'orders-1', true));
    const record = recordLiveTexts();

    rerender(view(api, 'online', 'orders-2'));

    await waitFor(() => expect(views).toHaveLength(2));
    expect(screen.queryByText(/Noch keine Bestellung heute/, { selector: 'h2' })).toBeNull();
    expect(record().filter((text) => /Noch keine Bestellung heute/.test(text))).toEqual([]);
  });

  it('sagt nach der Rückkehr nicht „Noch keine Bestellung heute“, bevor die Liste neu geladen ist', async () => {
    let finish: (value: ListOrdersResult) => void = () => undefined;
    const pending = new Promise<ListOrdersResult>((resolve) => {
      finish = resolve;
    });
    const { api, views } = makeApi(openList([]), pending);
    const { rerender } = render(view(api, 'online'));
    await screen.findByText(/Noch keine Bestellung heute/, { selector: 'h2' });
    rerender(view(api, 'offline'));
    expect(screen.queryByText(/Noch keine Bestellung heute/, { selector: 'h2' })).toBeNull();
    expect(screen.queryByText(LANE_OUTDATED)).not.toBeNull();
    const record = recordLiveTexts();

    rerender(view(api, 'online'));

    await waitFor(() => expect(views).toHaveLength(2));
    expect(screen.queryByText(/Noch keine Bestellung heute/, { selector: 'h2' })).toBeNull();
    expect(record().filter((text) => /Noch keine Bestellung heute/.test(text))).toEqual([]);

    await act(async () => {
      finish(openList([pickup('8231')]));
      await pending;
    });
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8231'));
  });
});

describe('OrdersView: Neuladen bei Rückkehr in den Tab ist still', () => {
  it('sagt die Hinweise der neuen Liste nicht an, wenn das Neuladen gelingt', async () => {
    const truncated: ListOrdersResult = {
      status: 'ok',
      view: 'open',
      list: {
        orders: [pickup('8301')],
        incomplete: [],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: true,
      },
    };
    const { api, views } = makeApi(openList([pickup('8301')]), truncated);
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8301'));
    const record = recordLiveTexts();

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(views).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('Liste gekürzt.')).not.toBeNull());
    expect(record().filter((text) => /gekürzt/.test(text))).toEqual([]);
  });
});

describe('OrdersView: abgelaufene Sitzung beim Neuladen', () => {
  it('meldet sie nach oben und beendet das Laden (kein dauerhaftes aria-busy)', async () => {
    const expired = vi.fn();
    const { api, views } = makeApi(openList([pickup('8401')]), { status: 'session_expired' });
    renderView(api, 'online', expired);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8401'));

    fireEvent.click(reloadButton());

    await waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(views).toHaveLength(2);
    await waitFor(() => expect(reloadButton().getAttribute('aria-busy')).toBe('false'));
  });
});

describe('OrdersView: „Neu laden“ während des Ladens', () => {
  it('heißt „Lädt …“, ist aria-disabled und fokussierbar, und ein zweiter Tipp lädt nicht noch einmal', async () => {
    let finish: (value: ListOrdersResult) => void = () => undefined;
    const pending = new Promise<ListOrdersResult>((resolve) => {
      finish = resolve;
    });
    const { api, views } = makeApi(openList([pickup('8501')]), pending, openList([pickup('8502')]));
    renderView(api);
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8501'));
    reloadButton().focus();

    fireEvent.click(reloadButton());

    const busy = await screen.findByRole('button', { name: 'Lädt …' });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(views).toHaveLength(2);

    await act(async () => {
      finish(openList([pickup('8502')]));
      await pending;
    });
    await waitFor(() => expect(counterLane().textContent ?? '').toContain('8502'));
    expect(reloadButton().getAttribute('aria-disabled')).not.toBe('true');
    expect(views).toHaveLength(2);
  });
});

describe('OrdersView: abgelaufene Sitzung beim ersten Laden', () => {
  it('meldet sie nach oben und lässt keinen Ladehinweis stehen', async () => {
    const expired = vi.fn();
    const { api } = makeApi({ status: 'session_expired' });
    renderView(api, 'online', expired);

    await waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Bestellungen werden geladen…')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
