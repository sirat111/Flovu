import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DayOrderListItem, PersonForDevice, SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { HealthCheckResult } from './api/health';
import type { NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListDayOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { recordLiveTexts } from '../test/live-regions';
import { fakeHealth, heldHealth } from '../test/health-doubles';
import { App } from './App';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Seite „Heute“ bei Ausfall (ADR 0013, ADR 0045): offline oder bei gestörtem Server steht derselbe
// Hinweis „auf Papier aufnehmen“ wie in der Übersicht und auf „Neue Bestellung“ — ein benannter Bereich
// mit Titel „Keine Verbindung.“ bzw. „Server gestört.“, keine Live-Region: den Wechsel sagt nur die
// Hülle an. Zurück online verschwindet er. Eine geladene Tagesliste bleibt beim gescheiterten Neuladen
// stehen; „+ Neue Bestellung“ im Kopf bleibt nutzbar (ADR 0044). Erfundene Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-1111111111f1',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};

const SESSION: SessionInfo = {
  user: ALEX,
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
// Der Papier-Satz in einer der vorhandenen Fassungen (Übersicht oder Anmeldeseite).
const PAPER = /Neue Bestellungen (solange )?auf Papier aufnehmen\./;

function dayOrder(orderNumber: string): DayOrderListItem {
  return {
    id: `0f0f0f0f-0f0f-4f0f-8f0f-00000000${orderNumber}`,
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T09:50:00.000Z',
    due_at: null,
    contact_name: 'Tagesliste Probe (erfunden)',
    total_cents: 1150,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

function authApi(): AuthApi {
  return {
    async getSession() {
      return { status: 'ok', session: SESSION };
    },
    async listPeople() {
      return { status: 'ok', people: [ALEX] };
    },
    async login() {
      return { status: 'ok' };
    },
    async logout() {
      return { status: 'ok' };
    },
  };
}

const emptyOrdersApi: OrdersApi = {
  async listOrders(view) {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        }
      : { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } };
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

const idleNewOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'ok', menu: { categories: [], incomplete: [] } };
  },
  async getDeliveryPlaces() {
    return { status: 'ok', places: [], incompleteCount: 0 };
  },
  async searchMenu() {
    return { status: 'ok', suggestions: [] };
  },
  async searchStreets() {
    return { status: 'ok', suggestions: [] };
  },
  async previewOrder() {
    return { status: 'network' };
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail(): Promise<GetOrderDetailResult> {
    return { status: 'not_found' };
  },
};

// `rejected`: der Server antwortet, lehnt die Liste aber ab (400); die Verbindung gilt als da.
// `expired`: die Sitzung ist abgelaufen (401).
type Wire = 'up' | 'down' | 'server_error' | 'rejected' | 'expired';

// Tagesliste, die wie die echte API über das Transport-Signal meldet.
interface FakeDay {
  readonly api: DayOrdersApi;
  readonly calls: () => number;
  setWire(next: Wire): void;
  setOrders(numbers: readonly string[]): void;
  // Der nächste Abruf wartet, bis `release` ihn freigibt; er antwortet dann nach der Leitung zu diesem
  // Zeitpunkt.
  hold(): void;
  release(): Promise<void>;
}

function fakeDay(transport: TransportSignal, initial: Wire = 'up'): FakeDay {
  let wire: Wire = initial;
  let numbers: readonly string[] = ['5201'];
  let calls = 0;
  let holding = false;
  let releaseHeld: (() => void) | null = null;
  const api: DayOrdersApi = {
    async listDayOrders(): Promise<ListDayOrdersResult> {
      calls += 1;
      if (holding) {
        holding = false;
        await new Promise<void>((resolve) => {
          releaseHeld = resolve;
        });
      }
      if (wire === 'down') {
        transport.report('unreachable');
        return { status: 'network' };
      }
      if (wire === 'server_error') {
        transport.report('server_error');
        return { status: 'error' };
      }
      transport.report('answered');
      if (wire === 'rejected') return { status: 'bad_request' };
      if (wire === 'expired') return { status: 'session_expired' };
      return {
        status: 'ok',
        list: {
          orders: numbers.map(dayOrder),
          incomplete: [],
          truncated: false,
          business_date: '2026-10-06',
        },
      };
    },
  };
  return {
    api,
    calls: () => calls,
    setWire: (next) => {
      wire = next;
    },
    setOrders: (next) => {
      numbers = [...next];
    },
    hold: () => {
      holding = true;
    },
    release: async () => {
      await act(async () => {
        releaseHeld?.();
        releaseHeld = null;
        await Promise.resolve();
      });
    },
  };
}

interface Setup {
  readonly day: FakeDay;
  readonly transport: TransportSignal;
  readonly health: ReturnType<typeof fakeHealth>;
  readonly tick: () => void;
}

function renderToday(
  opts: { readonly wire?: Wire; readonly health?: HealthCheckResult['status'] } = {},
): Setup {
  window.history.replaceState(null, '', '/heute');
  const transport = createTransportSignal();
  const day = fakeDay(transport, opts.wire);
  const health = fakeHealth(opts.health);
  let onTick: () => void = () => undefined;
  render(
    <App
      api={authApi()}
      ordersApi={emptyOrdersApi}
      dayOrdersApi={day.api}
      newOrderApi={idleNewOrderApi}
      sessionTicker={() => () => undefined}
      transport={transport}
      healthApi={health.api}
      connectivityTicker={(handler) => {
        onTick = handler;
        return () => undefined;
      }}
      outageSayDelayMs={0}
    />,
  );
  return { day, transport, health, tick: () => act(() => onTick()) };
}

function dayPage(): HTMLElement {
  const main = document.querySelector('main.day');
  if (!(main instanceof HTMLElement)) throw new Error('Seite „Heute“ nicht zu sehen');
  return main;
}

function paperNote(title: string): HTMLElement | null {
  return within(dayPage()).queryByRole('group', { name: title });
}

function tableText(): string {
  return within(dayPage()).queryByRole('table')?.textContent ?? '';
}

function fireWindow(type: 'offline' | 'online'): void {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function shellSaid(): string {
  return document.querySelector('.shell__sr')?.textContent ?? '';
}

// Text, den ein Element samt Beschreibung (aria-describedby) dem Vorleser gibt.
function readOut(element: HTMLElement): string {
  const described = (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '');
  return [element.textContent ?? '', ...described].join(' ');
}

async function loadedToday(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
  await waitFor(() => expect(tableText()).toContain('5201'));
}

async function serverError(transport: TransportSignal): Promise<void> {
  await act(async () => {
    transport.report('server_error');
    await Promise.resolve();
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('App: „Heute“ ohne Verbindung zeigt den Weg auf Papier', () => {
  it('zeigt offline „Keine Verbindung.“ mit dem Papier-Satz als benannten Bereich', async () => {
    renderToday();
    await loadedToday();
    expect(paperNote('Keine Verbindung.')).toBeNull();

    fireWindow('offline');

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    const note = paperNote('Keine Verbindung.') ?? document.body;
    expect(readOut(note)).toMatch(PAPER);
    expect(note.classList.contains('note')).toBe(true);
    expect(note.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    expect(tableText()).toContain('5201');
  });

  it('zeigt bei gestörtem Server „Server gestört.“ mit dem Papier-Satz', async () => {
    const { health, transport } = renderToday();
    await loadedToday();
    health.set('server_error');

    await serverError(transport);

    await waitFor(() => expect(paperNote('Server gestört.')).not.toBeNull());
    expect(readOut(paperNote('Server gestört.') ?? document.body)).toMatch(PAPER);
    expect(paperNote('Keine Verbindung.')).toBeNull();
  });

  it('nimmt den Hinweis nach der Rückkehr wieder weg', async () => {
    const { health, tick } = renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());

    health.set('reachable');
    tick();

    await waitFor(() => expect(paperNote('Keine Verbindung.')).toBeNull());
  });

  it('lässt „+ Neue Bestellung“ im Kopf nutzbar', async () => {
    renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());

    const pickupButton = headButton('Abholung');
    expect(pickupButton.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(pickupButton);

    expect(await screen.findByRole('complementary', { name: 'Bestellzettel' })).toBeDefined();
  });

  it('sagt den Wechsel nur in der Hülle an, nicht zusätzlich auf der Seite', async () => {
    renderToday();
    await loadedToday();
    const stop = recordLiveTexts();

    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));

    const said = stop();
    expect(said.filter((text) => /Keine Verbindung|Papier/.test(text))).toEqual([]);
  });

  it('sagt auch bei gestörtem Server nur die Hülle an', async () => {
    const { health, transport } = renderToday();
    await loadedToday();
    health.set('server_error');
    const stop = recordLiveTexts();

    await serverError(transport);
    await waitFor(() => expect(paperNote('Server gestört.')).not.toBeNull());
    await waitFor(() => expect(shellSaid()).toBe(DEGRADED_SAID));

    const said = stop();
    expect(said.filter((text) => /Server gestört|Papier/.test(text))).toEqual([]);
  });
});

describe('App: „Heute“ behält die Tagesliste, wenn das Neuladen am Ausfall scheitert', () => {
  it('zeigt ohne Netz nach „Neu laden“ weiter die geladene Liste und den Papier-Hinweis', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('down');

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));

    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(tableText()).toContain('5201');
    expect(within(dayPage()).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('lässt die Tagesliste ohne Netz stehen (ohne Blick auf den Papier-Hinweis)', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('down');

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));

    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() =>
      expect(within(dayPage()).getByRole('button', { name: 'Neu laden' })).toBeDefined(),
    );
    expect(tableText()).toContain('5201');
    expect(within(dayPage()).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});

describe('App: „Heute“ — gescheitertes Neuladen per Hand', () => {
  it('sagt ohne Netz nur die Hülle an, nicht zusätzlich den Stand auf der Seite', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('down');
    const stop = recordLiveTexts();

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    // Das Ergebnis des Neuladens ist da, sobald der Knopf wieder „Neu laden“ heißt.
    await waitFor(() =>
      expect(within(dayPage()).getByRole('button', { name: 'Neu laden' })).toBeDefined(),
    );

    const said = stop();
    expect(said.filter((text) => /Keine Verbindung|Stand von|fehlgeschlagen/.test(text))).toEqual(
      [],
    );
    expect(paperNote('Keine Verbindung.')).not.toBeNull();
  });

  it('sagt bei gestörtem Server nur die Hülle an', async () => {
    const { day, health } = renderToday();
    await loadedToday();
    health.set('server_error');
    day.setWire('server_error');
    const stop = recordLiveTexts();

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() => expect(shellSaid()).toBe(DEGRADED_SAID));
    await waitFor(() =>
      expect(within(dayPage()).getByRole('button', { name: 'Neu laden' })).toBeDefined(),
    );

    const said = stop();
    expect(
      said.filter((text) => /Server gestört|Stand von|fehlgeschlagen|Papier/.test(text)),
    ).toEqual([]);
    expect(paperNote('Server gestört.')).not.toBeNull();
  });

  it('sagt bei schon bestehendem Ausfall je Tipp den Stand an; die Hülle bleibt dabei still', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('down');
    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    const shellNode = document.querySelector('.shell__sr span');
    const record = recordLiveTexts();
    const stand = (): string[] =>
      record().filter((text) => /^Keine Verbindung — Stand von \d{2}:\d{2}$/.test(text.trim()));

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(stand()).toHaveLength(1));
    await waitFor(() =>
      expect(within(dayPage()).getByRole('button', { name: 'Neu laden' })).toBeDefined(),
    );
    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(stand()).toHaveLength(2));

    expect(document.querySelector('.shell__sr span')).toBe(shellNode);
    expect(day.calls()).toBe(3);
  });

  it('sagt online wie bisher den Stand an, wenn der Server das Neuladen ablehnt', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('rejected');
    const stop = recordLiveTexts();

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() =>
      expect(
        stop().filter((text) =>
          /^Neu laden fehlgeschlagen — Stand von \d{2}:\d{2}$/.test(text.trim()),
        ),
      ).toHaveLength(1),
    );
    expect(shellSaid()).toBe('');
  });
});

// Ein Weg, die Liste nach der Rückkehr zu laden: von selbst oder per Knopf auf der Seite. Welcher, legt
// dieser Test nicht fest.
async function tableAfterReturn(): Promise<void> {
  await waitFor(() => {
    if (tableText().includes('5201')) return;
    const button = within(dayPage()).queryByRole('button', { name: /Erneut versuchen|Neu laden/ });
    if (button !== null && button.getAttribute('aria-disabled') !== 'true') fireEvent.click(button);
    expect(tableText()).toContain('5201');
  });
}

describe('App: „Heute“ im Ausfall geöffnet, erstes Laden scheitert', () => {
  it('zeigt beim Start ohne Netz nur den Papier-Hinweis, keine zweite Fehlerfläche', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { day } = renderToday({ wire: 'down' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBeGreaterThanOrEqual(1));

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(dayPage()).queryByRole('heading', { name: 'Keine Verbindung.' })).toBeNull();
    expect(within(dayPage()).queryAllByText('Keine Verbindung.')).toHaveLength(1);
  });

  it('zeigt nur den Papier-Hinweis, wenn das erste Laden die Störung erst aufdeckt', async () => {
    const { day } = renderToday({ wire: 'down' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBeGreaterThanOrEqual(1));

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(within(dayPage()).queryByRole('heading', { name: 'Keine Verbindung.' })).toBeNull();
    expect(within(dayPage()).queryAllByText('Keine Verbindung.')).toHaveLength(1);
  });

  it('zeigt bei gestörtem Server nur „Server gestört.“, nicht „Etwas ist schiefgelaufen.“', async () => {
    const { day } = renderToday({ wire: 'server_error', health: 'server_error' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBeGreaterThanOrEqual(1));

    await waitFor(() => expect(paperNote('Server gestört.')).not.toBeNull());
    expect(within(dayPage()).queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
  });

  it('lädt die Liste nach der Rückkehr (von selbst oder per Knopf)', async () => {
    const { day, health, tick } = renderToday({ wire: 'down' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());

    day.setWire('up');
    health.set('reachable');
    tick();
    await waitFor(() => expect(paperNote('Keine Verbindung.')).toBeNull());

    await tableAfterReturn();
  });
});

// Sammelt jede Fehlerfläche, die in die Seite „Heute“ kommt — auch eine, die gleich wieder geht.
function recordFailureHeadings(): () => string[] {
  const seen: string[] = [];
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const headings = node.matches('h2') ? [node] : [...node.querySelectorAll('h2')];
        for (const heading of headings) {
          if (heading.closest('main.day') !== null) seen.push(heading.textContent ?? '');
        }
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true });
  return () => {
    collect(observer.takeRecords());
    return [...seen];
  };
}

function renderTodayWithHeldHealth(wire: Wire): {
  readonly day: FakeDay;
  readonly health: ReturnType<typeof heldHealth>;
} {
  window.history.replaceState(null, '', '/heute');
  const transport = createTransportSignal();
  const day = fakeDay(transport, wire);
  const health = heldHealth();
  render(
    <App
      api={authApi()}
      ordersApi={emptyOrdersApi}
      dayOrdersApi={day.api}
      newOrderApi={idleNewOrderApi}
      sessionTicker={() => () => undefined}
      transport={transport}
      healthApi={health.api}
      connectivityTicker={() => () => undefined}
      outageSayDelayMs={0}
    />,
  );
  return { day, health };
}

const LOADING = 'Bestellungen werden geladen…';

describe('App: „Heute“ — erstes Laden scheitert, während die Verbindung geprüft wird', () => {
  it('zeigt während der Prüfung weiter den Ladehinweis, keine leere Fläche', async () => {
    const { day } = renderTodayWithHeldHealth('down');
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBe(1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(within(dayPage()).getByText(LOADING)).toBeDefined();
    expect(within(dayPage()).queryByRole('heading', { level: 2 })).toBeNull();
    expect(paperNote('Keine Verbindung.')).toBeNull();
  });

  it('zeigt nach der Prüfung offline nur den Papier-Hinweis', async () => {
    const { day, health } = renderTodayWithHeldHealth('down');
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBe(1));
    await waitFor(() => expect(within(dayPage()).getByText(LOADING)).toBeDefined());

    await health.answer('unreachable');

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(within(dayPage()).queryByText(LOADING)).toBeNull();
    expect(within(dayPage()).queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('zeigt nach der Prüfung online die Fehlerfläche', async () => {
    const { day, health } = renderTodayWithHeldHealth('down');
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(day.calls()).toBe(1));
    await waitFor(() => expect(within(dayPage()).getByText(LOADING)).toBeDefined());

    await health.answer('reachable');

    expect(
      await within(dayPage()).findByRole('heading', { level: 2, name: 'Keine Verbindung.' }),
    ).toBeDefined();
    expect(within(dayPage()).getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(within(dayPage()).queryByText(LOADING)).toBeNull();
  });
});

describe('App: „Heute“ — offline ein Kasten mit dem Stand', () => {
  it('zeigt nach gescheitertem Neuladen nur den Papier-Hinweis, der den Stand nennt', async () => {
    const { day } = renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    day.setWire('down');

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));
    await waitFor(() =>
      expect(readOut(paperNote('Keine Verbindung.') ?? document.body)).toMatch(
        /Angezeigt ist der Stand von \d{2}:\d{2}\./,
      ),
    );

    expect(dayPage().querySelectorAll('.note')).toHaveLength(1);
    // Sichtbar kein zweiter Kasten; die Ansage in der Live-Region der Seite bleibt (je Tipp eine).
    expect(
      [...dayPage().querySelectorAll('.note')].filter((note) =>
        /Keine Verbindung — Stand von/.test(note.textContent ?? ''),
      ),
    ).toEqual([]);
    expect(tableText()).toContain('5201');
  });

  it('nennt im Papier-Hinweis den Stand der angezeigten Liste, auch ohne gescheitertes Neuladen', async () => {
    renderToday();
    await loadedToday();

    fireWindow('offline');

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(readOut(paperNote('Keine Verbindung.') ?? document.body)).toMatch(
      /Angezeigt ist der Stand von \d{2}:\d{2}\./,
    );
  });

  it('nennt im Papier-Hinweis keinen Stand, solange keine Liste angezeigt wird', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderToday({ wire: 'down' });

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(tableText()).toBe('');
    expect(readOut(paperNote('Keine Verbindung.') ?? document.body)).not.toMatch(/Stand von/);
  });
});

describe('App: „Heute“ — Zählerstand beim Auslösen des Neuladens', () => {
  it('sagt nichts auf der Seite an, wenn der Browser während des Abrufs offline meldet (die Hülle spricht)', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('down');
    day.hold();
    const record = recordLiveTexts();

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));
    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    await day.release();
    await waitFor(() =>
      expect(within(dayPage()).getByRole('button', { name: 'Neu laden' })).toBeDefined(),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(record().filter((text) => /Stand von|fehlgeschlagen/.test(text))).toEqual([]);
  });
});

describe('App: „Heute“ — Rückkehr nach gescheitertem ersten Laden', () => {
  it('zeigt beim Selbst-Neuladen nach der Rückkehr keine Fehlerfläche, auch nicht kurz', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { day, health, tick } = renderToday({ wire: 'down' });
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    const headings = recordFailureHeadings();

    day.setWire('up');
    health.set('reachable');
    tick();

    await waitFor(() => expect(tableText()).toContain('5201'));
    expect(headings()).toEqual([]);
  });
});

describe('App: „Heute“ — abgelaufene Sitzung beim Neuladen', () => {
  it('führt nach „Neu laden“ mit 401 zur Anmeldeseite und hängt die Seite ab', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('expired');

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
    expect(document.querySelector('main.day')).toBeNull();
    expect(
      document.querySelector('[aria-busy="true"], [aria-disabled="true"].day__reload'),
    ).toBeNull();
  });
});

describe('App: „Heute“ — bei jeder Rückkehr einmal still neu laden', () => {
  it('lädt eine geladene Liste nach der Rückkehr neu und sagt dabei nichts an', async () => {
    const { day, health, tick } = renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    day.setOrders(['5201', '5202']);
    const before = day.calls();
    const record = recordLiveTexts();

    health.set('reachable');
    tick();

    await waitFor(() => expect(tableText()).toContain('5202'));
    expect(day.calls()).toBe(before + 1);
    expect(record()).toEqual([]);
  });

  it('lädt nach gescheitertem Neuladen im Ausfall bei der Rückkehr neu; der Stand-Hinweis ist dann weg', async () => {
    const { day, health, tick } = renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    day.setWire('down');
    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(day.calls()).toBe(2));

    day.setWire('up');
    day.setOrders(['5201', '5203']);
    health.set('reachable');
    tick();

    await waitFor(() => expect(tableText()).toContain('5203'));
    expect(dayPage().querySelectorAll('.note')).toHaveLength(0);
  });

  it('kennzeichnet den Stand, wenn das Neuladen bei der Rückkehr scheitert', async () => {
    const { day, health, tick } = renderToday();
    await loadedToday();
    fireWindow('offline');
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    day.setWire('rejected');

    health.set('reachable');
    tick();

    await waitFor(() =>
      expect(
        within(dayPage()).queryByRole('group', {
          name: /^Neu laden fehlgeschlagen — Stand von \d{2}:\d{2}$/,
        }),
      ).not.toBeNull(),
    );
    expect(day.calls()).toBe(2);
    expect(tableText()).toContain('5201');
  });
});

describe('App: „Heute“ — Hinweis zum gescheiterten Neuladen online', () => {
  it('ist ein ruhiger benannter Bereich mit der Uhrzeit des Stands und einer Beschreibung', async () => {
    const { day } = renderToday();
    await loadedToday();
    day.setWire('rejected');

    fireEvent.click(within(dayPage()).getByRole('button', { name: 'Neu laden' }));

    const note = await within(dayPage()).findByRole('group', {
      name: /^Neu laden fehlgeschlagen — Stand von \d{2}:\d{2}$/,
    });
    expect(note.classList.contains('note--warning')).toBe(true);
    expect(note.classList.contains('note--error')).toBe(false);
    // Derselbe Wortlaut wie „Liste nicht aktuell.“ in der Übersicht.
    expect(readOut(note)).toMatch(
      /Neu laden hat nicht geklappt\. Angezeigt ist der letzte geladene Stand\./,
    );
    expect(note.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });
});
