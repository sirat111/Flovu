import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, PersonForDevice, SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { HealthApi, HealthCheckResult } from './api/health';
import type { NewOrderApi } from './api/new-order';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { recordLiveEntries, recordLiveTexts } from '../test/live-regions';
import { fakeHealth, heldHealth } from '../test/health-doubles';
import { App } from './App';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Übersicht bei Ausfall in der ganzen App (ADR 0013, ADR 0045): scheitert das Neuladen, weil das Netz
// weg oder der Server gestört ist, bleibt die zuletzt geladene Liste stehen — die Papier-Meldung sagt
// „Angezeigt ist der letzte geladene Stand.“, und das muss stimmen. „+ Neue Bestellung“ bleibt nutzbar
// (ADR 0044). Den Wechsel sagt nur die Hülle an; die Seite sagt nichts zusätzlich. Nach der Rückkehr und
// einem erfolgreichen Neuladen ist der Hinweis „Liste nicht aktuell.“ weg. Erfundene Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-1111111111e1',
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
const PAPER_STEP = 'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.';
const STALE_TITLE = 'Liste nicht aktuell.';

function pickup(orderNumber: string): OpenOrderListItem {
  return {
    id: `0e0e0e0e-0e0e-4e0e-8e0e-00000000${orderNumber}`,
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T09:50:00.000Z',
    due_at: null,
    contact_name: 'Abholung Probe (erfunden)',
    total_cents: 1150,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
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

// `rejected`: der Server antwortet, lehnt die Liste aber ab (400); die Verbindung gilt als da.
// `expired`: die Sitzung ist abgelaufen (401).
type Wire = 'up' | 'down' | 'server_error' | 'rejected' | 'expired';

// Übersicht-API, die wie die echte über das Transport-Signal meldet: ohne Netz `unreachable`, bei 5xx
// `server_error`, sonst (auch bei Ablehnung) `answered`. Die offene Liste nennt die Nummern aus `open`.
interface FakeOrders {
  readonly api: OrdersApi;
  readonly openCalls: () => number;
  setWire(next: Wire): void;
  setOpen(numbers: readonly string[]): void;
  // Der nächste Abruf der offenen Liste wartet, bis `release` ihn freigibt; er antwortet dann nach der
  // Leitung zu diesem Zeitpunkt.
  hold(): void;
  release(): Promise<void>;
}

function fakeOrders(
  transport: TransportSignal,
  initial: readonly string[],
  initialWire: Wire = 'up',
): FakeOrders {
  let wire: Wire = initialWire;
  let holding = false;
  let releaseHeld: (() => void) | null = null;
  let open = [...initial];
  let openCalls = 0;
  const answer = (ok: () => ListOrdersResult): ListOrdersResult => {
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
    return ok();
  };
  const api: OrdersApi = {
    async listOrders(view) {
      if (view === 'open') {
        openCalls += 1;
        if (holding) {
          holding = false;
          await new Promise<void>((resolve) => {
            releaseHeld = resolve;
          });
        }
      }
      return answer(() =>
        view === 'open'
          ? {
              status: 'ok',
              view,
              list: {
                orders: open.map(pickup),
                incomplete: [],
                server_time: '2026-10-06T10:05:00.000Z',
                preorder_highlight_minutes: 30,
                truncated: false,
              },
            }
          : { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } },
      );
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
  return {
    api,
    openCalls: () => openCalls,
    setWire: (next) => {
      wire = next;
    },
    setOpen: (numbers) => {
      open = [...numbers];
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

// Die Seite „Neue Bestellung“ wird hier nur geöffnet, nicht ausgefüllt.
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

interface Setup {
  readonly orders: FakeOrders;
  readonly health: ReturnType<typeof fakeHealth>;
  readonly tick: () => void;
}

function renderApp(
  initial: readonly string[] = ['4101'],
  opts: {
    readonly wire?: Wire;
    readonly health?: HealthCheckResult['status'];
    // Statt der sofort antwortenden Prüfung (z. B. eine, die hängt).
    readonly healthApi?: HealthApi;
  } = {},
): Setup {
  const transport = createTransportSignal();
  const orders = fakeOrders(transport, initial, opts.wire);
  const health = fakeHealth(opts.health);
  let onTick: () => void = () => undefined;
  render(
    <App
      api={authApi()}
      ordersApi={orders.api}
      newOrderApi={idleNewOrderApi}
      sessionTicker={() => () => undefined}
      transport={transport}
      healthApi={opts.healthApi ?? health.api}
      connectivityTicker={(handler) => {
        onTick = handler;
        return () => undefined;
      }}
      outageSayDelayMs={0}
    />,
  );
  return { orders, health, tick: () => act(() => onTick()) };
}

function overview(): HTMLElement {
  const main = document.querySelector('main.overview');
  if (!(main instanceof HTMLElement)) throw new Error('Übersicht nicht zu sehen');
  return main;
}

function counterLaneText(): string {
  return (
    within(overview()).queryByRole('region', { name: /^Abholung und Mitnehmen/ })?.textContent ?? ''
  );
}

function paperNote(title: string): HTMLElement | null {
  const bold = within(overview()).queryByText(title, { selector: 'b' });
  const card = bold?.closest('.note');
  return card instanceof HTMLElement ? card : null;
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function shellSaid(): string {
  return document.querySelector('.shell__sr')?.textContent ?? '';
}

async function loadedOverview(): Promise<void> {
  await screen.findByRole('group', { name: 'Neue Bestellung' });
  await waitFor(() => expect(counterLaneText()).toContain('4101'));
}

async function reloadFails(orders: FakeOrders): Promise<void> {
  const before = orders.openCalls();
  fireEvent.click(within(overview()).getByRole('button', { name: 'Neu laden' }));
  await waitFor(() => expect(orders.openCalls()).toBe(before + 1));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('App: Übersicht behält die Liste, wenn das Neuladen am Ausfall scheitert', () => {
  it('zeigt ohne Netz weiter die geladene Liste unter der Papier-Meldung; „+ Neue Bestellung“ bleibt nutzbar', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('down');

    await reloadFails(orders);

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(counterLaneText()).toContain('4101');
    expect(within(overview()).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    const steps = within(paperNote('Keine Verbindung.') ?? document.body)
      .getAllByRole('listitem')
      .map((step) => step.textContent);
    expect(steps).toContain(PAPER_STEP);
    // Solange die Papier-Meldung steht, entfällt der Hinweis „Liste nicht aktuell.“.
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();

    const pickupButton = headButton('Abholung');
    expect(pickupButton.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(pickupButton);
    expect(await screen.findByRole('complementary', { name: 'Bestellzettel' })).toBeDefined();
  });

  it('zeigt bei gestörtem Server weiter die geladene Liste unter „Server gestört.“', async () => {
    const { orders, health } = renderApp();
    await loadedOverview();
    health.set('server_error');
    orders.setWire('server_error');

    await reloadFails(orders);

    await waitFor(() => expect(paperNote('Server gestört.')).not.toBeNull());
    expect(counterLaneText()).toContain('4101');
    expect(within(overview()).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();
  });

  it('sagt den Ausfall nur in der Hülle an, nicht zusätzlich auf der Seite', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    const stop = recordLiveTexts();

    await reloadFails(orders);
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));

    const said = stop();
    expect(
      said.filter((text) =>
        /Keine Verbindung|nicht aktuell|letzte geladene Stand|nicht geklappt/.test(text),
      ),
    ).toEqual([]);
  });

  it('sagt auch bei gestörtem Server nur die Hülle an', async () => {
    const { orders, health } = renderApp();
    await loadedOverview();
    health.set('server_error');
    orders.setWire('server_error');
    const stop = recordLiveTexts();

    await reloadFails(orders);
    await waitFor(() => expect(paperNote('Server gestört.')).not.toBeNull());
    await waitFor(() => expect(shellSaid()).toBe(DEGRADED_SAID));

    const said = stop();
    expect(
      said.filter((text) =>
        /Server gestört|schiefgelaufen|nicht aktuell|letzte geladene Stand|nicht geklappt/.test(
          text,
        ),
      ),
    ).toEqual([]);
  });

  it('nimmt nach der Rückkehr und einem erfolgreichen Neuladen den Hinweis weg und zeigt den neuen Stand', async () => {
    const { orders, health, tick } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    await reloadFails(orders);
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(counterLaneText()).toContain('4101');

    orders.setWire('up');
    orders.setOpen(['4101', '4102']);
    health.set('reachable');
    tick();
    await waitFor(() => expect(paperNote('Keine Verbindung.')).toBeNull());

    fireEvent.click(within(overview()).getByRole('button', { name: 'Neu laden' }));

    await waitFor(() => expect(counterLaneText()).toContain('4102'));
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();
  });
});

describe('App: Übersicht — Hinweis „Liste nicht aktuell.“ und Papier-Meldung', () => {
  it('zeigt den Hinweis nach der Rückkehr wieder, bis ein Neuladen gelingt', async () => {
    const { orders, health, tick } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    await reloadFails(orders);
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();

    health.set('reachable');
    tick();
    await waitFor(() => expect(paperNote('Keine Verbindung.')).toBeNull());

    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).not.toBeNull();
    expect(counterLaneText()).toContain('4101');

    orders.setWire('up');
    fireEvent.click(within(overview()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() =>
      expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull(),
    );
  });

  it('blendet den Hinweis aus, sobald die Papier-Meldung erscheint; die Liste bleibt', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('rejected');
    await reloadFails(orders);
    await waitFor(() =>
      expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).not.toBeNull(),
    );

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();
    expect(counterLaneText()).toContain('4101');
  });
});

describe('App: Übersicht — Neuladen per Hand scheitert ohne Verbindungswechsel', () => {
  const FAILED_SAID = /Neu laden hat nicht geklappt/;

  // Was gerade in den Live-Regionen der Seite steht (ohne die der Hülle); der sichtbare Hinweis zählt nicht.
  function pageLiveText(): string {
    return [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')]
      .filter((el) => !el.classList.contains('shell__sr'))
      .map((el) => el.textContent ?? '')
      .join(' ');
  }

  it('sagt einmal höflich „Neu laden hat nicht geklappt“ an, ohne den Hinweistext zu wiederholen', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('rejected');
    const stop = recordLiveEntries();

    await reloadFails(orders);
    await waitFor(() =>
      expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).not.toBeNull(),
    );
    await waitFor(() => expect(pageLiveText()).toMatch(FAILED_SAID));

    const said = stop().filter((entry) => FAILED_SAID.test(entry.text));
    expect(said).toHaveLength(1);
    expect(said[0]?.alert).toBe(false);
    expect(said[0]?.text ?? '').not.toMatch(/letzte geladene Stand|nicht aktuell/);
    expect(shellSaid()).toBe('');
  });

  it('sagt es nicht erneut, wenn die Seite nur neu gezeichnet wird, wohl aber beim nächsten gescheiterten Versuch', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('rejected');
    const stop = recordLiveEntries();
    await reloadFails(orders);
    await waitFor(() => expect(pageLiveText()).toMatch(FAILED_SAID));

    // Neu zeichnen ohne neues Laden: Detail-Blatt öffnen und schließen.
    fireEvent.click(within(overview()).getByRole('button', { name: 'Bestellung 4101 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: /Bestellung 4101/ });
    fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Bestellung 4101/ })).toBeNull(),
    );
    expect(stop().filter((entry) => FAILED_SAID.test(entry.text))).toHaveLength(1);

    const again = recordLiveEntries();
    await reloadFails(orders);
    await waitFor(() =>
      expect(again().filter((entry) => FAILED_SAID.test(entry.text))).toHaveLength(1),
    );
  });

  it('sagt bei schon bestehendem Ausfall je Tipp einmal an; die Hülle bleibt dabei still', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    const shellNode = document.querySelector('.shell__sr span');
    const record = recordLiveEntries();

    await reloadFails(orders);
    await waitFor(() =>
      expect(record().filter((entry) => FAILED_SAID.test(entry.text))).toHaveLength(1),
    );
    await reloadFails(orders);
    await waitFor(() =>
      expect(record().filter((entry) => FAILED_SAID.test(entry.text))).toHaveLength(2),
    );

    expect(record().every((entry) => !entry.alert)).toBe(true);
    // Die Hülle hat nichts Neues gesagt: ihr Ansage-Knoten ist derselbe.
    expect(document.querySelector('.shell__sr span')).toBe(shellNode);
  });

  it('sagt nichts an, wenn ein Neuladen ohne Zutun (Rückkehr in den Tab) scheitert', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('rejected');
    const stop = recordLiveEntries();
    const before = orders.openCalls();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(orders.openCalls()).toBe(before + 1));
    await waitFor(() =>
      expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).not.toBeNull(),
    );

    expect(stop().filter((entry) => FAILED_SAID.test(entry.text))).toEqual([]);
  });
});

describe('App: Übersicht — Zählerstand beim Auslösen des Neuladens', () => {
  it('sagt nichts auf der Seite an, wenn der Browser während des Abrufs offline meldet (die Hülle spricht)', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    orders.hold();
    const record = recordLiveTexts();

    fireEvent.click(within(overview()).getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(orders.openCalls()).toBe(2));
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    await orders.release();
    await waitFor(() =>
      expect(
        within(overview()).getByRole('button', { name: 'Neu laden' }).getAttribute('aria-busy'),
      ).toBe('false'),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(record().filter((text) => /nicht geklappt|nicht aktuell/.test(text))).toEqual([]);
    expect(counterLaneText()).toContain('4101');
  });
});

describe('App: Übersicht — Rückkehr nach dem Ausfall', () => {
  it('lädt die Liste nach der Rückkehr einmal still neu', async () => {
    const { orders, health, tick } = renderApp();
    await loadedOverview();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    const before = orders.openCalls();
    orders.setOpen(['4101', '4102']);
    const record = recordLiveTexts();

    health.set('reachable');
    tick();

    await waitFor(() => expect(counterLaneText()).toContain('4102'));
    expect(orders.openCalls()).toBe(before + 1);
    expect(record().filter((text) => /4102|gekürzt|nicht geklappt/.test(text))).toEqual([]);
  });

  it('lädt nach der Rückkehr auch eine zuvor gescheiterte Liste neu und nimmt den Hinweis weg', async () => {
    const { orders, health, tick } = renderApp();
    await loadedOverview();
    orders.setWire('down');
    await reloadFails(orders);
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());

    orders.setWire('up');
    orders.setOpen(['4101', '4103']);
    health.set('reachable');
    tick();

    await waitFor(() => expect(counterLaneText()).toContain('4103'));
    expect(within(overview()).queryByRole('group', { name: STALE_TITLE })).toBeNull();
  });
});

describe('App: Übersicht — Fokus nach „Erneut versuchen“', () => {
  it('setzt den Fokus auf die Hauptüberschrift, wenn das erneute Laden gelingt', async () => {
    const { orders } = renderApp(['4101'], { wire: 'rejected', health: 'reachable' });
    const heading = await screen.findByRole('heading', {
      level: 2,
      name: 'Etwas ist schiefgelaufen.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    orders.setWire('up');
    fireEvent.click(within(overview()).getByRole('button', { name: 'Erneut versuchen' }));

    await waitFor(() => expect(counterLaneText()).toContain('4101'));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Offene Bestellungen' }),
      ),
    );
  });
});

describe('App: Übersicht — abgelaufene Sitzung beim Neuladen', () => {
  it('führt nach „Neu laden“ mit 401 zur Anmeldeseite und hängt die Übersicht ab', async () => {
    const { orders } = renderApp();
    await loadedOverview();
    orders.setWire('expired');

    fireEvent.click(within(overview()).getByRole('button', { name: 'Neu laden' }));

    expect(await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeDefined();
    expect(screen.getByText(/Bitte neu anmelden/i)).toBeDefined();
    expect(document.querySelector('main.overview')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe('App: Übersicht — erstes Laden scheitert im Ausfall', () => {
  it('zeigt offline nur die Papier-Meldung, keine Fehlerfläche', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { orders } = renderApp(['4101'], { wire: 'down' });
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await waitFor(() => expect(orders.openCalls()).toBeGreaterThanOrEqual(1));

    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      within(overview()).queryByRole('heading', { level: 2, name: 'Keine Verbindung.' }),
    ).toBeNull();
    expect(within(overview()).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('zeigt während der Prüfung den Ladehinweis', async () => {
    const held = heldHealth();
    const { orders } = renderApp(['4101'], { wire: 'down', healthApi: held.api });
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    await waitFor(() => expect(orders.openCalls()).toBe(1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(within(overview()).getByText('Bestellungen werden geladen…')).toBeDefined();
    expect(within(overview()).queryByRole('heading', { level: 2 })).toBeNull();

    await held.answer('reachable');
    expect(
      await within(overview()).findByRole('heading', { level: 2, name: 'Keine Verbindung.' }),
    ).toBeDefined();
  });

  it('lädt die Liste nach der Rückkehr selbst', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { orders, health, tick } = renderApp(['4101'], { wire: 'down' });
    await waitFor(() => expect(paperNote('Keine Verbindung.')).not.toBeNull());

    orders.setWire('up');
    health.set('reachable');
    tick();

    await waitFor(() => expect(counterLaneText()).toContain('4101'));
  });
});

describe('App: Übersicht — Papier-Meldung als benannter Bereich', () => {
  function readOut(element: HTMLElement): string {
    const described = (element.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent ?? '');
    return described.join(' ');
  }

  it('nennt offline Titel und Weg auf Papier als Name und Beschreibung, ohne Live-Region', async () => {
    renderApp();
    await loadedOverview();

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    const note = await within(overview()).findByRole('group', { name: 'Keine Verbindung.' });
    expect(note.classList.contains('note--error')).toBe(true);
    const description = readOut(note);
    expect(description).toContain('Angezeigt ist der letzte geladene Stand.');
    expect(description).toContain('Jetzt auf Papier weiterarbeiten:');
    expect(description).toContain(PAPER_STEP);
    expect(note.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    expect(within(note).getAllByRole('listitem')).toHaveLength(2);
  });

  it('heißt bei gestörtem Server „Server gestört.“', async () => {
    const { orders, health } = renderApp();
    await loadedOverview();
    health.set('server_error');
    orders.setWire('server_error');

    await reloadFails(orders);

    expect(await within(overview()).findByRole('group', { name: 'Server gestört.' })).toBeDefined();
  });
});
