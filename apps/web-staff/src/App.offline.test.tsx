import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type PersonForDevice,
  type SessionInfo,
} from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { HealthApi, HealthCheckResult } from './api/health';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from './api/new-order';
import type { GetOrderDetailResult, OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Verbindungszustand auf App-Ebene (ADR 0013: ohne Netz auf Papier). Die App hört auf `offline`/`online`
// des Fensters und auf die Meldungen der Anfragen (Transport-Signal, hereingereicht wie die APIs). Eine
// Anfrage mit Netzfehler löst genau eine Prüfung über die hereingereichte Health-Prüfung aus; scheitert
// sie, ist die App offline; bekommt sie 5xx, ist der Server gestört (wie offline, Kopf „Störung“, Titel
// „Server gestört.“). Offline steht ein kleiner Status „Offline“ im Kopf, in der Übersicht wie auf
// „Neue Bestellung“; die Übersicht zeigt die Papier-Meldung, „+ Neue Bestellung“ bleibt nutzbar. Den
// Wechsel sagt die Hülle einmal in ihrer immer eingehängten Region an. Zurück online kommt die App nur
// über eine erfolgreiche Prüfung (Takt, `online`, Fokus). Danach:
// - eine beim Netzabbruch gesperrte Anlage wird nicht von selbst gesendet; sie sagt „Verbindung wieder
//   da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen.“;
// - eine Eingabe mit Inhalt (mindestens eine Position oder eine Kundenangabe), die während der Störung
//   offen war, sagt „Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht
//   zusätzlich anlegen.“, ohne Sperre; eine leere nicht.
// Erfundene Testdaten.

const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-1111111111d1',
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

const NAME = 'Testkundin Störung (erfunden)';
const PHONE = '+49 30 23125 611';

// Der Papier-Satz ist eindeutig; „Keine Verbindung.“ allein steht auch in anderen Fehlermeldungen.
const OFFLINE_NOTE =
  /Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen\./;
const BACK_ONLINE_LOCKED =
  /Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen\./;
const OPEN_DURING_OUTAGE =
  /Während der Störung offen — schon auf Papier aufgenommen\? Dann verwerfen, nicht zusätzlich anlegen\./;

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000000d1',
      name: 'Pizza',
      items: [
        {
          id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000000d3',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000023d2', name: 'groß', price_cents: 1150 },
          ],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const PREVIEW = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: {
      ok: true,
      lines: [
        {
          item_name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          variant_name: 'groß',
          quantity: 1,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 1150,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        },
      ],
      item_totals: [{ item_id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000000d3', total_cents: 1150 }],
      subtotal_cents: 1150,
      tax_cents: 0,
    },
    charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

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
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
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
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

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

// Das Double meldet wie die echte API über das Transport-Signal: ohne Netz `unreachable`, mit Antwort
// `answered`.
interface FakeNewOrder {
  readonly api: NewOrderApi;
  readonly previewCalls: () => number;
  readonly createCalls: CreateOrderBody[];
  // Ab jetzt scheitern Vorschauen ohne Netz (bis `restoreNetwork`).
  dropNetwork(): void;
  restoreNetwork(): void;
}

function fakeNewOrder(
  transport: TransportSignal,
  create: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome> = () => ({
    status: 'unclear',
  }),
): FakeNewOrder {
  let previews = 0;
  let networkDown = false;
  const createCalls: CreateOrderBody[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      transport.report('answered');
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      transport.report('answered');
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu() {
      transport.report('answered');
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      transport.report('answered');
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(): Promise<PreviewOrderResult> {
      previews += 1;
      if (networkDown) {
        transport.report('unreachable');
        return { status: 'network' };
      }
      transport.report('answered');
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder(body) {
      createCalls.push(body);
      return create(createCalls.length);
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  return {
    api,
    previewCalls: () => previews,
    createCalls,
    dropNetwork: () => {
      networkDown = true;
    },
    restoreNetwork: () => {
      networkDown = false;
    },
  };
}

// Health-Prüfung mit festem Ergebnis, umschaltbar; zählt die Aufrufe.
function fakeHealth(initial: HealthCheckResult['status'] = 'unreachable'): {
  readonly api: HealthApi;
  readonly calls: () => number;
  set(next: HealthCheckResult['status']): void;
} {
  let status = initial;
  let calls = 0;
  return {
    api: {
      async check() {
        calls += 1;
        return { status };
      },
    },
    calls: () => calls,
    set: (next) => {
      status = next;
    },
  };
}

interface Ticker {
  readonly ticker: (onTick: () => void) => () => void;
  tick(): void;
}

function manualTicker(): Ticker {
  let handler: () => void = () => undefined;
  return {
    ticker: (onTick) => {
      handler = onTick;
      return () => undefined;
    },
    tick: () => {
      act(() => handler());
    },
  };
}

interface Setup {
  readonly transport: TransportSignal;
  readonly health: ReturnType<typeof fakeHealth>;
  readonly newOrder: FakeNewOrder;
  readonly clock: Ticker;
}

function renderApp(
  opts: {
    readonly create?: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    // Verzögerung der Kurzansage beim Einhängen im Ausfall; ohne Angabe sofort (keine echte Wartezeit).
    readonly outageSayDelayMs?: number;
  } = {},
): Setup {
  const transport = createTransportSignal();
  const health = fakeHealth();
  const newOrder = fakeNewOrder(transport, opts.create);
  const clock = manualTicker();
  render(
    <App
      api={authApi()}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrder.api}
      sessionTicker={() => () => undefined}
      transport={transport}
      healthApi={health.api}
      connectivityTicker={clock.ticker}
      outageSayDelayMs={opts.outageSayDelayMs ?? 0}
    />,
  );
  return { transport, health, newOrder, clock };
}

function fireWindow(type: 'offline' | 'online' | 'focus'): void {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
}

function banner(): HTMLElement {
  return screen.getByRole('banner');
}

function headButton(label: string): HTMLElement {
  const group = within(banner()).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function nameBox(): HTMLElement {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null && next !== null) {
    fireEvent.click(next);
  }
  return screen.getByRole('textbox', { name: /^Name/ });
}

// Abholung mit Funghi, Name und Rufnummer; wartet auf die Summe der Vorschau.
async function readyPickup(): Promise<void> {
  await screen.findByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(headButton('Abholung'));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  fireEvent.change(nameBox(), { target: { value: NAME } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
    target: { value: PHONE },
  });
  await waitFor(() => expect(ticket().textContent ?? '').toMatch(/\d+,\d{2}\s*€/));
}

// Noch eine Funghi auf den Zettel (zurück im Schritt „Artikel“): ändert den Zettel, fragt eine Vorschau.
function addAnotherFunghi(): void {
  fireEvent.click(screen.getByRole('tab', { name: /Artikel$/ }));
  fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }));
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

describe('App: Status „Offline“ im Kopf', () => {
  it('zeigt „Offline“ sofort, wenn der Browser offline meldet — ohne Prüfung', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(within(banner()).queryByText(/^Offline$/)).toBeNull();

    fireWindow('offline');

    await waitFor(() => expect(within(banner()).getByText(/^Offline$/)).toBeDefined());
    expect(health.calls()).toBe(0);
  });

  it('bleibt nach dem `online`-Ereignis offline, bis eine Prüfung gelingt', async () => {
    const { health, clock } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireWindow('offline');
    await waitFor(() => expect(within(banner()).getByText(/^Offline$/)).toBeDefined());

    fireWindow('online');
    await waitFor(() => expect(health.calls()).toBe(1));
    expect(within(banner()).getByText(/^Offline$/)).toBeDefined();

    health.set('reachable');
    clock.tick();

    await waitFor(() => expect(within(banner()).queryByText(/^Offline$/)).toBeNull());
    expect(health.calls()).toBe(2);
  });

  it('steht auch auf „Neue Bestellung“ im Kopf', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    fireWindow('offline');

    await waitFor(() => expect(within(banner()).getByText(/^Offline$/)).toBeDefined());
  });
});

describe('App: Netzfehler einer Anfrage', () => {
  it('prüft genau einmal und zeigt auf „Neue Bestellung“ den Papier-Hinweis, wenn die Prüfung scheitert', async () => {
    const { health, newOrder } = renderApp();
    await readyPickup();

    newOrder.dropNetwork();
    addAnotherFunghi();

    expect(await screen.findByText(OFFLINE_NOTE, {}, { timeout: 3_000 })).toBeDefined();
    expect(within(banner()).getByText(/^Offline$/)).toBeDefined();
    expect(health.calls()).toBe(1);
  });

  it('bleibt online, wenn die Prüfung den Server erreicht', async () => {
    const { health, newOrder } = renderApp();
    health.set('reachable');
    await readyPickup();

    newOrder.dropNetwork();
    addAnotherFunghi();

    await waitFor(() => expect(health.calls()).toBe(1));
    expect(screen.queryByText(OFFLINE_NOTE)).toBeNull();
    expect(within(banner()).queryByText(/^Offline$/)).toBeNull();
  });

  it('fragt nach der Rückkehr genau eine neue Vorschau', async () => {
    const { health, newOrder, clock } = renderApp();
    await readyPickup();
    newOrder.dropNetwork();
    addAnotherFunghi();
    await screen.findByText(OFFLINE_NOTE, {}, { timeout: 3_000 });
    const before = newOrder.previewCalls();

    newOrder.restoreNetwork();
    health.set('reachable');
    clock.tick();

    await waitFor(() => expect(screen.queryByText(OFFLINE_NOTE)).toBeNull());
    await waitFor(() => expect(newOrder.previewCalls()).toBe(before + 1), { timeout: 3_000 });
    await waitFor(() => expect(ticket().textContent ?? '').toMatch(/\d+,\d{2}\s*€/));
    expect(newOrder.previewCalls()).toBe(before + 1);
  });
});

describe('App: Anlage, die beim Netzabbruch unterwegs war', () => {
  it('ist offline mit „Erneut versuchen“ gesperrt und wird nach der Rückkehr nicht von selbst gesendet', async () => {
    let finish: (outcome: CreateOrderOutcome) => void = () => undefined;
    const { health, transport, newOrder } = renderApp({
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          finish = resolve;
        }),
    });
    await readyPickup();

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await waitFor(() => expect(newOrder.createCalls).toHaveLength(1));
    fireWindow('offline');
    act(() => {
      transport.report('unreachable');
      finish({ status: 'unclear' });
    });

    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(retry);
    expect(newOrder.createCalls).toHaveLength(1);

    health.set('reachable');
    fireWindow('online');

    expect(await screen.findByText(BACK_ONLINE_LOCKED, {}, { timeout: 3_000 })).toBeDefined();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erneut versuchen' }).getAttribute('aria-disabled'),
      ).not.toBe('true'),
    );
    expect(newOrder.createCalls).toHaveLength(1);
  });

  it('zeigt den Rückkehr-Hinweis nicht bei einer Sperre ohne Störung, erst nach einer Störung', async () => {
    const { health } = renderApp({ create: () => ({ status: 'unclear' }) });
    await readyPickup();

    // Serverfehler, online geblieben: gesperrt, aber kein Hinweis zur Rückkehr.
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(screen.queryByText(BACK_ONLINE_LOCKED)).toBeNull();

    fireWindow('offline');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erneut versuchen' }).getAttribute('aria-disabled'),
      ).toBe('true'),
    );
    health.set('reachable');
    fireWindow('online');

    expect(await screen.findByText(BACK_ONLINE_LOCKED, {}, { timeout: 3_000 })).toBeDefined();
  });
});

describe('App: Eingaben, die während der Störung offen waren', () => {
  it('fragen nach der Rückkehr „schon auf Papier?“, ohne das Anlegen zu sperren — auch nach einem Seitenwechsel', async () => {
    const { health } = renderApp();
    await readyPickup();
    expect(screen.queryByText(OPEN_DURING_OUTAGE)).toBeNull();

    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(screen.queryByText(OFFLINE_NOTE)).toBeNull());

    expect(screen.getByText(OPEN_DURING_OUTAGE)).toBeDefined();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Bestellung anlegen' }).getAttribute('aria-disabled'),
      ).not.toBe('true'),
    );
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();

    // Weg zur Übersicht und zurück zur offenen Eingabe: der Hinweis bleibt.
    fireEvent.click(within(banner()).getByRole('button', { name: /Übersicht/ }));
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(within(banner()).getByRole('button', { name: /Offene Eingabe/ }));
    expect(await screen.findByText(OPEN_DURING_OUTAGE)).toBeDefined();
  });

  it('fragen das nicht bei einer Eingabe, die erst nach der Rückkehr begonnen wurde', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    fireWindow('offline');
    await waitFor(() => expect(within(banner()).getByText(/^Offline$/)).toBeDefined());
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(within(banner()).queryByText(/^Offline$/)).toBeNull());

    await readyPickup();
    expect(screen.queryByText(OPEN_DURING_OUTAGE)).toBeNull();
  });
  it('fragen das nicht bei einer leeren Eingabe', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(screen.queryByText(OFFLINE_NOTE)).toBeNull());

    expect(screen.queryByText(OPEN_DURING_OUTAGE)).toBeNull();
  });

  it('fragen das auch bei einer Eingabe nur mit Kundenangabe, ohne Position', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    fireEvent.change(await screen.findByRole('textbox', { name: /^Rufnummer/ }), {
      target: { value: PHONE },
    });

    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(screen.queryByText(OFFLINE_NOTE)).toBeNull());

    expect(screen.getByText(OPEN_DURING_OUTAGE)).toBeDefined();
  });
});
// --- Ansage des Wechsels, Störung des Servers, Übersicht ohne Verbindung ----------------------------

const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
const BACK_SAID = 'Verbindung wieder da.';
const BACK_OVERVIEW_SAID = 'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen.';
const RECOVERED_SAID = 'Nachtragen beendet.';
const BACK_MARKED_SAID = 'Verbindung wieder da — erst prüfen, ob schon auf Papier.';
const BACK_OVERVIEW_MARKED_SAID =
  'Verbindung wieder da — Abgeholtes und Geliefertes nachtragen, offene Eingabe prüfen.';
const DEGRADED_REASON = 'Server gestört: diese Bestellung auf Papier aufnehmen.';
const PAPER_STEP = 'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.';
const LATE_STEP =
  'Statuswechsel gehen gerade nicht: auf Papier festhalten und nach der Rückkehr hier nachtragen.';
const SHOWN_STATE = 'Angezeigt ist der letzte geladene Stand.';
const RECONNECTED_TITLE = 'Verbindung wieder da.';
const CREATED_DURING_OUTAGE =
  'Während der Störung angelegt — Papierzettel nicht zusätzlich weitergeben.';
const RECONNECTED_TEXT =
  'Was während des Ausfalls abgeholt oder geliefert wurde, jetzt nachtragen. Papier-Bestellungen bleiben auf Papier.';

// Die immer eingehängte Ansage-Region der Hülle.
function shellSaid(): string {
  return document.querySelector('.shell__sr')?.textContent ?? '';
}

function liveTexts(): string[] {
  return [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')].map(
    (el) => el.textContent ?? '',
  );
}

// Zeichnet jede neue Live-Ansage außerhalb der Hülle auf (auch eine Wiederholung desselben Textes):
// hinzugefügte Knoten und geänderter Text in Live-Regionen. Liefert beim Beenden die Texte.
function recordPageAnnouncements(): () => string[] {
  const said: string[] = [];
  const liveOf = (node: Node): Element | null => {
    const element = node instanceof Element ? node : node.parentElement;
    const live = element?.closest('[aria-live], [role="status"], [role="alert"]') ?? null;
    return live === null || live.classList.contains('shell__sr') ? null : live;
  };
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      for (const node of nodes) {
        const text = node.textContent ?? '';
        if (text.trim() !== '' && liveOf(record.target) !== null) said.push(text);
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => {
    collect(observer.takeRecords());
    observer.disconnect();
    return said;
  };
}

function overview(): HTMLElement {
  const main = document.querySelector('main.overview');
  if (!(main instanceof HTMLElement)) throw new Error('Übersicht nicht zu sehen');
  return main;
}

// Hinweis in der Übersicht, gefunden über seinen Titel.
function overviewNote(title: string): HTMLElement | null {
  const bold = within(overview()).queryByText(title, { selector: 'b' });
  const card = bold?.closest('.note');
  return card instanceof HTMLElement ? card : null;
}

async function reportServerError(transport: TransportSignal): Promise<void> {
  await act(async () => {
    transport.report('server_error');
    await Promise.resolve();
  });
}

describe('App: Ansage des Verbindungswechsels in der Hülle', () => {
  it('sagt in der Übersicht den Wechsel nach offline und zurück an', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));

    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(shellSaid()).toBe(BACK_OVERVIEW_SAID));
  });

  it('sagt auf „Neue Bestellung“ den Wechsel genau einmal an', async () => {
    renderApp();
    await readyPickup();

    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);

    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    expect(liveTexts().filter((text) => /Keine Verbindung/.test(text))).toHaveLength(1);
  });

  it('sagt bei der Rückkehr die Kurzform zum Papier, wenn Eingaben während der Störung offen waren', async () => {
    const { health } = renderApp();
    await readyPickup();
    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);

    health.set('reachable');
    fireWindow('online');

    await waitFor(() => expect(shellSaid()).toBe(BACK_MARKED_SAID));
    expect(liveTexts().filter((text) => /Verbindung wieder da/.test(text))).toHaveLength(1);
  });

  it('sagt in der Übersicht bei einer Eingabe aus der Störung beides in einem Satz', async () => {
    const { health } = renderApp();
    await readyPickup();
    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);
    fireEvent.click(within(banner()).getByRole('button', { name: /Übersicht/ }));
    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());

    health.set('reachable');
    fireWindow('online');

    await waitFor(() => expect(shellSaid()).toBe(BACK_OVERVIEW_MARKED_SAID));
    expect(liveTexts().filter((text) => /Verbindung wieder da/.test(text))).toHaveLength(1);
  });

  it('sagt beim Wechsel mit stehendem Suchbegriff nur in der Hülle an — hin und zurück', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    fireEvent.change(
      await screen.findByRole('searchbox', {
        name: /^Artikel · Nummer oder Name/,
      }),
      { target: { value: 'Funghi' } },
    );
    await waitFor(() => expect(liveTexts().some((text) => /Treffer/.test(text))).toBe(true));

    const offlineSaid = recordPageAnnouncements();
    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    await screen.findByText(OFFLINE_NOTE);
    expect(offlineSaid()).toEqual([]);

    const backSaid = recordPageAnnouncements();
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(shellSaid()).toBe(BACK_SAID));
    await waitFor(() => expect(screen.queryByText(OFFLINE_NOTE)).toBeNull());
    expect(await screen.findByText(/Kein Artikel zu „Funghi“/)).toBeDefined();
    expect(backSaid()).toEqual([]);
  });

  it('sagt beim Tippen während der Störung einmal, warum die Suche nichts findet', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    const box = await screen.findByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));

    fireEvent.change(box, { target: { value: 'Funghi' } });

    await waitFor(() =>
      expect(liveTexts().some((text) => /Artikelsuche ohne Verbindung/.test(text))).toBe(true),
    );
    expect(shellSaid()).toBe(OFFLINE_SAID);
  });
});

describe('App: Server gestört (5xx)', () => {
  it('gilt wie offline mit eigenem Text: Kopf „Störung“, Hinweis „Server gestört.“, Anlegen gesperrt', async () => {
    const { health, transport, newOrder } = renderApp();
    await readyPickup();
    health.set('server_error');

    await reportServerError(transport);

    await waitFor(() => expect(within(banner()).getByText(/^Störung$/)).toBeDefined());
    expect(within(banner()).queryByText(/^Offline$/)).toBeNull();
    expect(screen.getByText('Server gestört.', { selector: 'b' })).toBeDefined();
    expect(screen.getByText(OFFLINE_NOTE)).toBeDefined();
    await waitFor(() => expect(shellSaid()).toBe(DEGRADED_SAID));
    const create = screen.getByRole('button', { name: 'Bestellung anlegen' });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(DEGRADED_REASON)).toBeDefined();
    fireEvent.click(create);
    expect(newOrder.createCalls).toHaveLength(0);
  });

  it('wird nach einer gelungenen Prüfung im Takt wieder online', async () => {
    const { health, transport, clock } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    health.set('server_error');
    await reportServerError(transport);
    await waitFor(() => expect(within(banner()).getByText(/^Störung$/)).toBeDefined());

    health.set('reachable');
    clock.tick();

    await waitFor(() => expect(within(banner()).queryByText(/^Störung$/)).toBeNull());
    await waitFor(() => expect(shellSaid()).toBe(BACK_OVERVIEW_SAID));
  });

  it('bleibt online, wenn nach einer Anfrage mit 5xx die Prüfung gelingt', async () => {
    const { health, transport } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    health.set('reachable');

    await reportServerError(transport);

    await waitFor(() => expect(health.calls()).toBe(1));
    expect(within(banner()).queryByText(/^Störung$/)).toBeNull();
    expect(within(banner()).queryByText(/^Offline$/)).toBeNull();
  });
});

describe('App: Übersicht ohne Verbindung', () => {
  it('zeigt die Papier-Meldung des Prototyps; „+ Neue Bestellung“ bleibt nutzbar', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    expect(overviewNote('Keine Verbindung.')).toBeNull();

    fireWindow('offline');

    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());
    const note = overviewNote('Keine Verbindung.');
    expect(note?.classList.contains('note--error')).toBe(true);
    expect(note?.textContent ?? '').toContain('Jetzt auf Papier weiterarbeiten:');
    const steps = within(note ?? document.body).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toContain(PAPER_STEP);

    const pickup = headButton('Abholung');
    expect(pickup.getAttribute('aria-disabled')).not.toBe('true');
    expect(pickup.hasAttribute('disabled')).toBe(false);
    fireEvent.click(pickup);
    expect(await screen.findByRole('complementary', { name: 'Bestellzettel' })).toBeDefined();
  });

  it('nennt bei gestörtem Server „Server gestört.“', async () => {
    const { health, transport } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    health.set('server_error');

    await reportServerError(transport);

    await waitFor(() => expect(overviewNote('Server gestört.')).not.toBeNull());
    expect(overviewNote('Keine Verbindung.')).toBeNull();
  });

  it('zeigt nach der Rückkehr „Verbindung wieder da.“, bis „Übergaben nachgetragen“ getippt ist', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireWindow('offline');
    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());

    health.set('reachable');
    fireWindow('online');

    await waitFor(() => expect(overviewNote(RECONNECTED_TITLE)).not.toBeNull());
    expect(overviewNote('Keine Verbindung.')).toBeNull();
    const back = overviewNote(RECONNECTED_TITLE);
    expect(back?.classList.contains('note--info')).toBe(true);
    expect(back?.textContent ?? '').toContain(RECONNECTED_TEXT);

    fireEvent.click(
      within(back ?? document.body).getByRole('button', {
        name: 'Übergaben nachgetragen',
      }),
    );
    expect(overviewNote(RECONNECTED_TITLE)).toBeNull();
  });

  it('zeigt „Verbindung wieder da.“ nicht ohne vorherige Störung', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    expect(overviewNote(RECONNECTED_TITLE)).toBeNull();
  });
});

// --- Übersicht: Stand der Liste, Nachtragen ---------------------------------------------------------

describe('App: Übersicht ohne Verbindung — Anleitung', () => {
  it('nennt den angezeigten Stand und den Schritt zum Nachtragen', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    fireWindow('offline');

    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());
    const note = overviewNote('Keine Verbindung.') ?? document.body;
    expect(note.textContent ?? '').toContain(SHOWN_STATE);
    const steps = within(note)
      .getAllByRole('listitem')
      .map((step) => step.textContent);
    expect(steps).toEqual([PAPER_STEP, LATE_STEP]);
  });
});

describe('App: „Übergaben nachgetragen“', () => {
  async function backInOverview(health: Setup['health']): Promise<HTMLElement> {
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireWindow('offline');
    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(overviewNote(RECONNECTED_TITLE)).not.toBeNull());
    return within(overviewNote(RECONNECTED_TITLE) ?? document.body).getByRole('button', {
      name: 'Übergaben nachgetragen',
    });
  }

  function focusIsVisibleInOverview(): void {
    const active = document.activeElement;
    expect(active).not.toBe(document.body);
    expect(active instanceof HTMLElement && overview().contains(active)).toBe(true);
    expect(active?.closest('.visually-hidden')).toBeNull();
  }

  it('sagt „Nachtragen beendet.“ und setzt den Fokus auf ein sichtbares Ziel der Übersicht', async () => {
    const { health } = renderApp();
    const done = await backInOverview(health);
    done.focus();

    fireEvent.click(done);

    await waitFor(() => expect(shellSaid()).toBe(RECOVERED_SAID));
    expect(overviewNote(RECONNECTED_TITLE)).toBeNull();
    focusIsVisibleInOverview();
  });

  it('lässt den Fokus nicht ins Leere fallen, wenn der Knopf durch einen erneuten Ausfall verschwindet', async () => {
    const { health } = renderApp();
    const done = await backInOverview(health);
    done.focus();
    expect(document.activeElement).toBe(done);

    fireWindow('offline');

    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());
    expect(screen.queryByRole('button', { name: 'Übergaben nachgetragen' })).toBeNull();
    focusIsVisibleInOverview();
  });
});

// --- Neu-Einhängen der Hülle im Ausfall ------------------------------------------------------------

// Personenwechsel öffnen und ohne Anmeldung über „Bestellungen“ zurück: die Hülle hängt neu ein.
async function switchPersonAndBack(): Promise<void> {
  const nav = screen.getByRole('navigation', { name: 'Ansichten' });
  fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
  await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
      name: 'Bestellungen',
    }),
  );
  await screen.findByRole('group', { name: 'Neue Bestellung' });
}

async function switchPersonAndSignIn(): Promise<void> {
  const nav = screen.getByRole('navigation', { name: 'Ansichten' });
  fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
  await screen.findByRole('heading', { name: /Wer arbeitet jetzt/i });
  fireEvent.click(
    await within(screen.getByRole('main')).findByRole('button', { name: /Aushilfe Alex/ }),
  );
  for (const digit of ['1', '3', '5', '7']) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  await screen.findByRole('group', { name: 'Neue Bestellung' });
}

describe('App: Hülle erscheint schon im Ausfall', () => {
  it('sagt beim Start ohne Netz die Kurzansage erst nach der hereingereichten Verzögerung (Fake-Timer)', async () => {
    // Nur Timeouts sind gefälscht; `findBy`/`waitFor` warten selbst über Timeouts und werden hier
    // deshalb nicht benutzt — stattdessen wird die Uhr vorgestellt.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      renderApp({ outageSayDelayMs: 5_000 });
      for (let i = 0; i < 10; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
      }
      expect(screen.getByRole('group', { name: 'Neue Bestellung' })).toBeDefined();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_999);
      });
      expect(shellSaid()).toBe('');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(shellSaid()).toBe(OFFLINE_SAID);
      expect(liveTexts().filter((text) => text.includes(OFFLINE_SAID))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sagt beim Start ohne Netz einmal die Kurzansage', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });

    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
    expect(liveTexts().filter((text) => text.includes(OFFLINE_SAID))).toHaveLength(1);
  });

  it('sagt die Kurzansage erneut, wenn die Hülle nach dem Personenwechsel im Ausfall wieder erscheint', async () => {
    renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireWindow('offline');
    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));

    await switchPersonAndBack();

    await waitFor(() => expect(shellSaid()).toBe(OFFLINE_SAID));
  });

  it('nennt die Störung, wenn die Hülle nach dem Personenwechsel bei gestörtem Server wieder erscheint', async () => {
    const { health, transport } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    health.set('server_error');
    await reportServerError(transport);
    await waitFor(() => expect(within(banner()).getByText(/^Störung$/)).toBeDefined());

    await switchPersonAndBack();

    await waitFor(() => expect(shellSaid()).toBe(DEGRADED_SAID));
  });

  it('behält „Verbindung wieder da.“ über einen Personenwechsel, bis „Übergaben nachgetragen“', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireWindow('offline');
    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());
    health.set('reachable');
    fireWindow('online');
    await waitFor(() => expect(overviewNote(RECONNECTED_TITLE)).not.toBeNull());

    await switchPersonAndSignIn();

    expect(overviewNote(RECONNECTED_TITLE)).not.toBeNull();
  });
});

// --- Kurzform nur bei sichtbarem Hinweis ------------------------------------------------------------

describe('App: Rückkehr-Ansage und geleerte Eingaben', () => {
  it('sagt die Kurzform zum Papier nicht, wenn die Eingabe während der Störung geleert wurde', async () => {
    const { health } = renderApp();
    await screen.findByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(headButton('Abholung'));
    const phone = await screen.findByRole('textbox', { name: /^Rufnummer/ });
    fireEvent.change(phone, { target: { value: PHONE } });
    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);

    fireEvent.change(phone, { target: { value: '' } });
    health.set('reachable');
    fireWindow('online');

    await waitFor(() => expect(shellSaid()).toBe(BACK_SAID));
    expect(screen.queryByText(OPEN_DURING_OUTAGE)).toBeNull();
  });
});

// --- Angelegt während der Störung, in einer anderen Ansicht ------------------------------------------

describe('App: Ausgang einer während der Störung gesendeten Anlage in einer anderen Ansicht', () => {
  it('nimmt „Während der Störung angelegt …“ in die Meldung der Hülle auf', async () => {
    let finish: (outcome: CreateOrderOutcome) => void = () => undefined;
    const { newOrder } = renderApp({
      create: () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          finish = resolve;
        }),
    });
    await readyPickup();
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await waitFor(() => expect(newOrder.createCalls).toHaveLength(1));
    fireWindow('offline');
    await screen.findByText(OFFLINE_NOTE);
    fireEvent.click(within(banner()).getByRole('button', { name: /Übersicht/ }));
    await waitFor(() => expect(overviewNote('Keine Verbindung.')).not.toBeNull());

    act(() => {
      finish({
        status: 'created',
        orderId: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000e1',
        orderNumber: '0081',
      });
    });

    await waitFor(() =>
      expect(document.querySelector('.shell__said')?.textContent ?? '').toContain(
        'Bestellung 0081 angelegt',
      ),
    );
    expect(document.querySelector('.shell__said')?.textContent ?? '').toContain(
      CREATED_DURING_OUTAGE,
    );
  });
});
