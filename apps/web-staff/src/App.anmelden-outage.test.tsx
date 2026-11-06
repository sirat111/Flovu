import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonForDevice, SessionInfo } from '@fluvo/schemas';
import { createAuthApi, type AuthApi } from './api/auth';
import type { HealthApi, HealthCheckResult } from './api/health';
import type { OrderCommandResult, OrdersApi } from './api/orders';
import { App } from './App';
import { createTransportSignal, type TransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { chooseAnnahme } from './area/area.test-support';

// Störung vor der Anmeldung (ADR 0013, ADR 0045): Anmeldeseite, Start, „Anmeldung läuft“ und Einrichten
// nutzen denselben Verbindungszustand wie die Hülle. Die echte API-Schicht läuft gegen ein hereingereichtes
// fetch und meldet ihren Ausgang an das Transport-Signal; Health-Prüfung und Takt sind hereingereicht.
// Bei offline/gestört steht statt „Etwas ist schiefgelaufen“ der Hinweis mit dem Weg auf Papier; nach der
// Rückkehr (offline/gestört → online) lädt die App selbst neu — nie nach „wird geprüft → online“, sonst
// liefe eine Route mit 500 bei gesundem Server in eine Schleife. Wechsel werden einmal angesagt.
// Erfundene Testdaten.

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

const DEGRADED_DETAIL =
  'Anmelden geht erst wieder, wenn der Server antwortet. Neue Bestellungen solange auf Papier aufnehmen.';
const OFFLINE_DETAIL =
  'Anmelden geht erst wieder mit Internet. Neue Bestellungen solange auf Papier aufnehmen.';
const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
const BACK_SAID = 'Verbindung wieder da.';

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

// Antwort einer Route: HTTP-Status, kein Netz, oder keine Antwort bis zum Zeitlimit (`hang`). Bei
// `hang` hat der Server die Anfrage trotzdem verarbeitet (die Antwort ging verloren).
type Reply = number | 'network' | 'hang';

interface FakeServer {
  session: Reply;
  people: Reply;
  login: Reply;
  readonly calls: { session: number; people: number; login: number };
  readonly fetchImpl: typeof fetch;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Server hinter dem hereingereichten fetch: `/api/session`, `/api/auth/people`, `/api/auth/login`.
// Nach einem gelungenen Login liefert `/api/session` die Sitzung, solange `session` 200 ist.
function fakeServer(initial: Partial<Pick<FakeServer, 'session' | 'people' | 'login'>> = {}) {
  const calls = { session: 0, people: 0, login: 0 };
  let signedIn = false;
  const server: FakeServer = {
    session: initial.session ?? 401,
    people: initial.people ?? 200,
    login: initial.login ?? 200,
    calls,
    // `typeof fetch` hat je nach Typbibliothek mehrere Überladungen; das Double bedient nur die eine.
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const path = new URL(String(input), 'http://tablet.invalid').pathname;
      let reply: Reply;
      if (path === '/api/session') {
        calls.session += 1;
        // Ohne Anmeldung kein Sitzungs-Cookie: 401; nach dem Login gilt die Sitzung.
        reply = signedIn && server.session === 401 ? 200 : server.session;
        if (reply === 200) return json(200, SESSION);
      } else if (path === '/api/auth/people') {
        calls.people += 1;
        reply = server.people;
        if (reply === 200) return json(200, { people: [ALEX] });
      } else if (path === '/api/auth/login') {
        calls.login += 1;
        reply = server.login;
        if (reply === 200 || reply === 'hang') signedIn = true;
        if (reply === 200) {
          signedIn = true;
          return json(200, { user_id: ALEX.user_id, role: ALEX.role });
        }
      } else {
        throw new Error(`unerwartete Route im Test: ${path}`);
      }
      if (reply === 'network') throw new TypeError('Failed to fetch');
      if (reply === 'hang') {
        const signal = init?.signal;
        return new Promise<Response>((_, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        });
      }
      return json(reply, { error: 'x' });
    }) as typeof fetch,
  };
  return server;
}

// Health-Prüfung mit umschaltbarem Ergebnis; zählt die Aufrufe.
function fakeHealth(initial: HealthCheckResult['status'] = 'reachable') {
  let status = initial;
  let calls = 0;
  const api: HealthApi = {
    async check() {
      calls += 1;
      return { status };
    },
  };
  return {
    api,
    calls: () => calls,
    set: (next: HealthCheckResult['status']) => {
      status = next;
    },
  };
}

// Health-Prüfung, deren Ergebnisse der Test einzeln freigibt.
function heldHealth() {
  const waiting: ((result: HealthCheckResult) => void)[] = [];
  const api: HealthApi = {
    check: () => new Promise<HealthCheckResult>((resolve) => waiting.push(resolve)),
  };
  return {
    api,
    pending: () => waiting.length,
    release: async (status: HealthCheckResult['status']) => {
      await act(async () => {
        for (const resolve of waiting.splice(0)) resolve({ status });
        await Promise.resolve();
      });
    },
  };
}

function manualTicker() {
  let handler: () => void = () => undefined;
  return {
    ticker: (onTick: () => void) => {
      handler = onTick;
      return () => undefined;
    },
    tick: () => {
      act(() => handler());
    },
  };
}

interface Setup {
  readonly server: FakeServer;
  readonly health: ReturnType<typeof fakeHealth>;
  readonly clock: ReturnType<typeof manualTicker>;
  readonly transport: TransportSignal;
}

function renderApp(
  server: FakeServer,
  opts: {
    readonly health?: HealthCheckResult['status'];
    // Eigene Prüfung statt des umschaltbaren Doubles (etwa eine, die nie antwortet).
    readonly healthApi?: HealthApi;
    readonly sayDelayMs?: number;
    readonly timeoutMs?: number;
    // Ersetzt einzelne Aufrufe der echten API-Schicht (etwa ein Login mit Zeitlimit ohne Wartezeit).
    readonly wrapApi?: (api: AuthApi) => AuthApi;
  } = {},
): Setup {
  const transport = createTransportSignal();
  const health = fakeHealth(opts.health ?? 'reachable');
  const clock = manualTicker();
  render(
    <App
      api={(opts.wrapApi ?? ((api) => api))(
        createAuthApi(server.fetchImpl, opts.timeoutMs ?? 5_000, transport),
      )}
      ordersApi={emptyOrdersApi}
      sessionTicker={() => () => undefined}
      transport={transport}
      healthApi={opts.healthApi ?? health.api}
      connectivityTicker={clock.ticker}
      outageSayDelayMs={opts.sayDelayMs ?? 0}
    />,
  );
  return { server, health, clock, transport };
}

function fireWindow(type: 'offline' | 'online'): void {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
}

function personTile(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^Aushilfe Alex \(erfunden\)$/ });
}

async function pickAndEnterPin(): Promise<void> {
  fireEvent.click(await personTile());
  for (const digit of ['1', '3', '5', '7']) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
}

// Texte, auf die `aria-describedby` des Elements verweist; leer ohne Verweis.
function descriptionOf(element: Element): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function liveTexts(): string[] {
  return [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')].map(
    (el) => el.textContent ?? '',
  );
}

function focusInOutageNote(): boolean {
  return document.activeElement?.closest('[data-outage-note]') != null;
}

function signInButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Anmelden' });
}

const OUTAGE_SAYING = /auf Papier aufnehmen|Verbindung wieder da/;

const observers: MutationObserver[] = [];

// Zeichnet jede neue Ansage zur Verbindung in einer Live-Region auf (auch eine Wiederholung desselben
// Satzes): hinzugefügte Knoten und geänderter Text. Liefert bei jedem Abruf die bisherigen Texte.
function recordOutageSayings(): () => string[] {
  const said: string[] = [];
  const inLive = (node: Node): boolean => {
    const element = node instanceof Element ? node : node.parentElement;
    return (element?.closest('[aria-live], [role="status"], [role="alert"]') ?? null) !== null;
  };
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      for (const node of nodes) {
        const text = node.textContent ?? '';
        if (OUTAGE_SAYING.test(text) && inLive(record.target)) said.push(text);
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  observers.push(observer);
  return () => {
    collect(observer.takeRecords());
    return [...said];
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
  for (const observer of observers.splice(0)) observer.disconnect();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Anmeldeseite: Personen laden bei Störung', () => {
  it('zeigt bei 500 und gestörtem Server „Server gestört.“ mit dem Weg auf Papier statt „Etwas ist schiefgelaufen“', async () => {
    renderApp(fakeServer({ people: 500 }), { health: 'server_error' });
    await chooseAnnahme();

    const note = await screen.findByRole('group', { name: 'Server gestört.' });
    expect(note.textContent ?? '').toContain(DEGRADED_DETAIL);
    expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('setzt den Fokus auf den Hinweis, der den Ladefehler ersetzt', async () => {
    renderApp(fakeServer({ people: 500 }), { health: 'server_error' });
    await chooseAnnahme();

    const note = await screen.findByRole('group', { name: 'Server gestört.' });
    await waitFor(() => expect(document.activeElement).toBe(note));
  });

  it('zeigt bei Netzfehler und unerreichbarem Server „Keine Verbindung.“ mit dem Weg auf Papier', async () => {
    renderApp(fakeServer({ people: 'network' }), { health: 'unreachable' });
    await chooseAnnahme();

    const note = await screen.findByRole('group', { name: 'Keine Verbindung.' });
    expect(note.textContent ?? '').toContain(OFFLINE_DETAIL);
    expect(screen.queryByText(/Die Personen ließen sich nicht laden/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('lädt die Personen nach der Rückkehr ohne Tipp', async () => {
    const { server, health, clock } = renderApp(fakeServer({ people: 500 }), {
      health: 'server_error',
    });
    await chooseAnnahme();
    await screen.findByRole('group', { name: 'Server gestört.' });

    server.people = 200;
    health.set('reachable');
    clock.tick();

    expect(await personTile()).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Server gestört.' })).toBeNull();
    expect(server.calls.people).toBe(2);
  });

  it('fragt bei 500 der Route und gesundem Server genau einmal — keine Schleife', async () => {
    const { server, health } = renderApp(fakeServer({ people: 500 }), { health: 'reachable' });
    await chooseAnnahme();

    expect(await screen.findByText(/Etwas ist schiefgelaufen/)).toBeDefined();
    await waitFor(() => expect(health.calls()).toBe(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(server.calls.people).toBe(1);
  });
});

describe('Anmeldeseite: Anmelden bei Störung', () => {
  it('sperrt „Anmelden“ ohne Verbindung mit Grund und schickt keine Anfrage', async () => {
    const { server } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();

    fireWindow('offline');

    const button = signInButton();
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
    const reasonId = button.getAttribute('aria-describedby') ?? '';
    const reason = reasonId === '' ? null : document.getElementById(reasonId);
    expect(reason?.textContent ?? '').toMatch(/Keine Verbindung/);
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(server.calls.login).toBe(0);
  });

  it('sperrt „Anmelden“ bei gestörtem Server mit Grund', async () => {
    const { server, health, transport } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();

    health.set('server_error');
    await act(async () => {
      transport.report('server_error');
      await Promise.resolve();
    });

    const button = signInButton();
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
    const reasonId = button.getAttribute('aria-describedby') ?? '';
    const reason = reasonId === '' ? null : document.getElementById(reasonId);
    expect(reason?.textContent ?? '').toMatch(/Server gestört/);
    fireEvent.click(button);
    await act(async () => {
      await Promise.resolve();
    });
    expect(server.calls.login).toBe(0);
  });

  it('schickt beim Personenwechsel im Ausfall keine Anmeldung', async () => {
    const { server } = renderApp(fakeServer({ session: 200 }), { health: 'unreachable' });
    const nav = await screen.findByRole('navigation', { name: 'Ansichten' });
    fireWindow('offline');
    fireEvent.click(within(nav).getByRole('button', { name: /Person wechseln/i }));
    // Auf dem Personenwechsel trägt die Kachel der angemeldeten Person den Zusatz „angemeldet“.
    fireEvent.click(
      await within(await screen.findByRole('main')).findByRole('button', {
        name: /^Aushilfe Alex/,
      }),
    );
    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }

    const button = signInButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    await act(async () => {
      await Promise.resolve();
    });
    expect(server.calls.login).toBe(0);
    expect(screen.queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
  });

  it('lässt „Anmelden“ zu, solange nur geprüft wird', async () => {
    // Die Prüfung antwortet nie: der Zustand bleibt „wird geprüft“.
    const hanging: HealthApi = { check: () => new Promise<HealthCheckResult>(() => undefined) };
    const { server, transport } = renderApp(fakeServer(), { healthApi: hanging });
    await chooseAnnahme();
    await pickAndEnterPin();

    act(() => transport.report('unreachable'));

    expect(signInButton().getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(signInButton());
    await waitFor(() => expect(server.calls.login).toBe(1));
  });

  it('ersetzt den Fehler eines Logins mit 500 bei gestörtem Server durch den Hinweis', async () => {
    const { health } = renderApp(fakeServer({ login: 500 }), { health: 'server_error' });
    await chooseAnnahme();
    await pickAndEnterPin();

    fireEvent.click(signInButton());

    expect(await screen.findByRole('group', { name: 'Server gestört.' })).toBeDefined();
    await waitFor(() => expect(health.calls()).toBe(1));
    expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
  });
});

describe('Anmeldeseite: Fehler ohne Störung bleiben, wie sie sind', () => {
  it('zeigt bei 401 auf die Personenliste „nicht eingerichtet“', async () => {
    const { health } = renderApp(fakeServer({ people: 401 }));
    await chooseAnnahme();

    expect(
      await screen.findByRole('heading', { name: /nicht als Annahme-Gerät eingerichtet/ }),
    ).toBeDefined();
    expect(health.calls()).toBe(0);
  });

  it('zeigt bei 429 auf den Login „Zu viele Versuche.“', async () => {
    const { health } = renderApp(fakeServer({ login: 429 }));
    await chooseAnnahme();
    await pickAndEnterPin();

    fireEvent.click(signInButton());

    expect(await screen.findByText('Zu viele Versuche.')).toBeDefined();
    expect(screen.queryByRole('group', { name: /Server gestört|Keine Verbindung/ })).toBeNull();
    expect(health.calls()).toBe(0);
  });

  it('zeigt bei 423 auf den Login die Sperre', async () => {
    const { health } = renderApp(fakeServer({ login: 423 }));
    await chooseAnnahme();
    await pickAndEnterPin();

    fireEvent.click(signInButton());

    expect(await screen.findByText('Zu viele falsche Versuche.')).toBeDefined();
    expect(screen.queryByRole('group', { name: /Server gestört|Keine Verbindung/ })).toBeNull();
    expect(health.calls()).toBe(0);
  });
});

describe('Start und „Anmeldung läuft“ bei Störung', () => {
  it('zeigt beim Start mit 500 und gestörtem Server den Hinweis und kommt nach der Rückkehr ohne Tipp zur Wahl', async () => {
    const { server, health, clock } = renderApp(fakeServer({ session: 500 }), {
      health: 'server_error',
    });

    expect(await screen.findByRole('heading', { name: 'Server gestört.' })).toBeDefined();
    expect(screen.getByText(DEGRADED_DETAIL)).toBeDefined();
    expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();

    server.session = 401;
    health.set('reachable');
    clock.tick();

    expect(await screen.findByRole('heading', { name: 'Wähle deinen Bereich' })).toBeDefined();
  });

  it('fragt beim Start mit 500 der Route und gesundem Server genau einmal', async () => {
    const { server, health } = renderApp(fakeServer({ session: 500 }), { health: 'reachable' });

    expect(await screen.findByRole('heading', { name: /Etwas ist schiefgelaufen/ })).toBeDefined();
    await waitFor(() => expect(health.calls()).toBe(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(server.calls.session).toBe(1);
  });

  it('zeigt nach gelungenem Login bei gestörtem Server den Hinweis und öffnet nach der Rückkehr die Hülle', async () => {
    const { server, health, clock } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    health.set('server_error');

    fireEvent.click(signInButton());

    expect(await screen.findByRole('heading', { name: 'Server gestört.' })).toBeDefined();
    expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();

    server.session = 200;
    health.set('reachable');
    clock.tick();

    expect(await screen.findByRole('group', { name: 'Neue Bestellung' })).toBeDefined();
  });
});

describe('Tablet einrichten bei Störung', () => {
  it('zeigt ohne Verbindung den Hinweis; Einrichten führt trotzdem weiter', async () => {
    localStorage.clear();
    renderApp(fakeServer());
    await screen.findByRole('heading', { name: /Tablet einrichten/ });

    fireWindow('offline');

    const note = await screen.findByRole('group', { name: 'Keine Verbindung.' });
    expect(note.textContent ?? '').toContain(OFFLINE_DETAIL);
    fireEvent.change(screen.getByRole('textbox', { name: 'Geräte-Code' }), {
      target: { value: 'geraet-erfunden-zwei' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Einrichten' }));

    expect(await screen.findByRole('heading', { name: 'Wähle deinen Bereich' })).toBeDefined();
  });
});

describe('Ansage der Verbindung vor der Anmeldung', () => {
  it('sagt jeden Wechsel genau einmal an und beim Neuzeichnen nichts', async () => {
    const { health, clock } = renderApp(fakeServer());
    await chooseAnnahme();
    fireEvent.click(await personTile());

    const said = recordOutageSayings();
    fireWindow('offline');
    await waitFor(() => expect(said()).toEqual([OFFLINE_SAID]));

    const redraw = recordOutageSayings();
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(redraw()).toEqual([]);

    const degraded = recordOutageSayings();
    health.set('server_error');
    clock.tick();
    await waitFor(() => expect(degraded()).toEqual([DEGRADED_SAID]));

    const back = recordOutageSayings();
    health.set('reachable');
    clock.tick();
    await waitFor(() => expect(back()).toEqual([BACK_SAID]));
  });

  it('sagt eine schon beim Einhängen bestehende Störung einmal an', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const said = recordOutageSayings();
    renderApp(fakeServer(), { health: 'unreachable' });

    expect(await screen.findByRole('heading', { name: 'Wähle deinen Bereich' })).toBeDefined();
    await waitFor(() => expect(said()).toEqual([OFFLINE_SAID]));
  });

  it('sagt eine beim Einhängen bestehende Störung nicht an, wenn der Fokus schon auf dem Hinweis liegt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const said = recordOutageSayings();
      renderApp(fakeServer({ session: 'network' }), { health: 'unreachable', sayDelayMs: 600 });
      for (let i = 0; i < 10; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
      }
      const heading = screen.getByRole('heading', { name: 'Keine Verbindung.' });
      expect(document.activeElement).toBe(heading);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(said()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sagt auf dem Personenwechsel und zurück in der Hülle je einmal an — nie doppelt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const settle = async (ms = 0) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      const nav = () => screen.getByRole('navigation', { name: 'Ansichten' });
      const switchPerson = () =>
        fireEvent.click(within(nav()).getByRole('button', { name: /Person wechseln/i }));
      const backToOrders = () =>
        fireEvent.click(within(nav()).getByRole('link', { name: 'Bestellungen' }));
      renderApp(fakeServer({ session: 200 }), { sayDelayMs: 600, health: 'unreachable' });
      for (let i = 0; i < 10; i += 1) await settle();
      fireWindow('offline');
      await settle(600);

      const onSwitch = recordOutageSayings();
      switchPerson();
      await settle(600);
      expect(onSwitch()).toEqual([OFFLINE_SAID]);

      const inShell = recordOutageSayings();
      backToOrders();
      await settle(600);
      expect(inShell()).toEqual([OFFLINE_SAID]);

      // Zurück in die Hülle, bevor die Ansage des Personenwechsels fällig ist: nur die Hülle sagt an.
      const quick = recordOutageSayings();
      switchPerson();
      await settle(100);
      backToOrders();
      await settle(600);
      expect(quick()).toEqual([OFFLINE_SAID]);
    } finally {
      vi.useRealTimers();
    }
  });
});
describe('Anmelden nach einer Zeitüberschreitung über eine Störung hinweg', () => {
  it('prüft nach der Rückkehr beim nächsten Versuch zuerst die Sitzung, statt erneut anzumelden', async () => {
    const { server, health, clock } = renderApp(fakeServer({ login: 'hang' }), {
      health: 'unreachable',
      timeoutMs: 50,
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await screen.findByRole('group', { name: 'Keine Verbindung.' });
    expect(server.calls.login).toBe(1);
    const sessionsBefore = server.calls.session;

    server.login = 200;
    health.set('reachable');
    clock.tick();
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Keine Verbindung.' })).toBeNull(),
    );
    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(signInButton());

    expect(await screen.findByRole('group', { name: 'Neue Bestellung' })).toBeDefined();
    expect(server.calls.session).toBeGreaterThan(sessionsBefore);
    expect(server.calls.login).toBe(1);
  });
});

describe('Störungshinweis für Vorleser', () => {
  it('beschreibt den Hinweis der Anmeldeseite mit dem Weg auf Papier', async () => {
    renderApp(fakeServer({ people: 500 }), { health: 'server_error' });
    await chooseAnnahme();

    const note = await screen.findByRole('group', { name: 'Server gestört.' });
    expect(descriptionOf(note)).toBe(DEGRADED_DETAIL);
  });

  it('beschreibt die Überschrift des Start-Fehlers mit dem Weg auf Papier', async () => {
    renderApp(fakeServer({ session: 500 }), { health: 'server_error' });

    const heading = await screen.findByRole('heading', {
      name: 'Server gestört.',
    });
    expect(descriptionOf(heading)).toBe(DEGRADED_DETAIL);
  });

  it('beschreibt die Überschrift von „Anmeldung läuft“ mit dem Weg auf Papier', async () => {
    const { server, health } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    health.set('server_error');
    fireEvent.click(signInButton());

    const heading = await screen.findByRole('heading', {
      name: 'Server gestört.',
    });
    expect(descriptionOf(heading)).toMatch(/Neue Bestellungen solange auf Papier aufnehmen\./);
  });
});

describe('„Anmeldung läuft“ bei Störung', () => {
  it('sagt bei gestörtem Server, dass der Start lädt, sobald der Server antwortet', async () => {
    const { server, health } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    health.set('server_error');
    fireEvent.click(signInButton());

    await screen.findByRole('heading', { name: 'Server gestört.' });
    expect(
      screen.getByText(
        'Der Start lädt, sobald der Server wieder antwortet. Neue Bestellungen solange auf Papier aufnehmen.',
      ),
    ).toBeDefined();
    expect(screen.queryByText(/Anmelden geht erst wieder/)).toBeNull();
  });

  it('sagt ohne Verbindung, dass der Start lädt, sobald wieder Internet da ist', async () => {
    const { server, health } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 'network';
    health.set('unreachable');
    fireEvent.click(signInButton());

    await screen.findByRole('heading', { name: 'Keine Verbindung.' });
    expect(
      screen.getByText(
        'Der Start lädt, sobald wieder Internet da ist. Neue Bestellungen solange auf Papier aufnehmen.',
      ),
    ).toBeDefined();
    expect(screen.queryByText(/Anmelden geht erst wieder/)).toBeNull();
  });
});

describe('Fokus beim Feststehen der Störung', () => {
  it('setzt den Fokus auf dem Start-Fehler neu, wenn aus „wird geprüft“ „Etwas ist schiefgelaufen“ wird', async () => {
    const health = heldHealth();
    renderApp(fakeServer({ session: 500 }), { healthApi: health.api });
    const checking = await screen.findByRole('heading', {
      name: 'Verbindung wird geprüft — einen Moment.',
    });
    await waitFor(() => expect(document.activeElement).toBe(checking));

    await waitFor(() => expect(health.pending()).toBe(1));
    await health.release('reachable');

    const failed = await screen.findByRole('heading', {
      name: 'Etwas ist schiefgelaufen.',
    });
    expect(checking.isConnected).toBe(false);
    expect(document.activeElement).toBe(failed);
  });

  it('setzt den Fokus nach „Anmeldung läuft“ neu, wenn aus „wird geprüft“ „Etwas ist schiefgelaufen“ wird', async () => {
    const health = heldHealth();
    const { server } = renderApp(fakeServer(), { healthApi: health.api });
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    fireEvent.click(signInButton());
    const checking = await screen.findByRole('heading', {
      name: 'Verbindung wird geprüft — einen Moment.',
    });

    await waitFor(() => expect(health.pending()).toBe(1));
    await health.release('reachable');

    const failed = await screen.findByRole('heading', {
      name: 'Etwas ist schiefgelaufen.',
    });
    expect(checking.isConnected).toBe(false);
    expect(document.activeElement).toBe(failed);
  });

  it('lässt den Fokus auf der Anmeldeseite während der Prüfung stehen und setzt ihn erst bei gestörtem Server auf den Hinweis, ohne zusätzliche Ansage', async () => {
    const health = heldHealth();
    renderApp(fakeServer({ people: 500 }), { healthApi: health.api });
    await chooseAnnahme();
    await screen.findByRole('group', {
      name: 'Verbindung wird geprüft — einen Moment.',
    });
    await waitFor(() => expect(health.pending()).toBe(1));
    // Der Fokus bleibt, wo er beim Öffnen der Anmeldeseite hinkam — nicht auf dem Hinweis, nicht verloren.
    const heading = screen.getByRole('heading', { name: 'Wer arbeitet jetzt?' });
    expect(document.activeElement).toBe(heading);
    expect(focusInOutageNote()).toBe(false);

    const said = recordOutageSayings();
    await health.release('server_error');

    const note = await screen.findByRole('group', { name: 'Server gestört.' });
    await waitFor(() => expect(document.activeElement).toBe(note));
    await act(async () => {
      await Promise.resolve();
    });
    expect(said()).toEqual([]);
  });
});

describe('App-Start ohne Verbindung', () => {
  it('zeigt den Hinweis schon, während die Sitzung noch lädt', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderApp(fakeServer({ session: 'hang' }), { health: 'unreachable' });

    const note = await screen.findByRole('group', {
      name: 'Keine Verbindung.',
    });
    expect(descriptionOf(note)).toBe(OFFLINE_DETAIL);
  });
});

describe('Gesperrtes „Anmelden“', () => {
  const REASON = 'Keine Verbindung. Anmelden geht erst wieder mit Internet.';

  function politeOnPinPad(): string[] {
    return [...document.querySelectorAll('.panel--pin [aria-live="polite"]')].map(
      (el) => el.textContent ?? '',
    );
  }

  it('sagt bei Tipp und bei Enter den Grund in der höflichen Region an', async () => {
    renderApp(fakeServer(), { health: 'unreachable' });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireWindow('offline');
    await waitFor(() => expect(signInButton().getAttribute('aria-disabled')).toBe('true'));

    fireEvent.click(signInButton());
    await waitFor(() => expect(politeOnPinPad()).toContain(REASON));

    const said = recordSentence(REASON);
    fireEvent.keyDown(document, { key: 'Enter' });
    await waitFor(() => expect(said()).toEqual([REASON]));
  });

  it('verweist nur dann auf einen Grund, wenn er zu sehen ist', async () => {
    const { server } = renderApp(fakeServer({ login: 'hang' }), {
      health: 'unreachable',
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await waitFor(() => expect(server.calls.login).toBe(1));

    fireWindow('offline');

    const ids = (signInButton().getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id !== '');
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
  });
});

describe('Login-Fehler aus der Störung nach der Rückkehr', () => {
  it('zeigt nach gestört → online keinen alten Fehler mehr', async () => {
    const { health, clock } = renderApp(fakeServer({ login: 500 }), {
      health: 'server_error',
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await screen.findByRole('group', { name: 'Server gestört.' });

    health.set('reachable');
    clock.tick();

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Server gestört.' })).toBeNull(),
    );
    expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
    expect(liveTexts().some((text) => /Etwas ist schiefgelaufen/.test(text))).toBe(false);
  });
});

// Zeichnet jedes neue Vorkommen eines festen Satzes in einer Live-Region auf.
function recordSentence(sentence: string): () => string[] {
  const said: string[] = [];
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const live = target?.closest('[aria-live], [role="status"], [role="alert"]') ?? null;
      for (const node of nodes) {
        if (live !== null && (node.textContent ?? '') === sentence) said.push(sentence);
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  observers.push(observer);
  return () => {
    collect(observer.takeRecords());
    return [...said];
  };
}
describe('Angesagter Sperrgrund', () => {
  // Die höfliche Region des Ziffernfelds (Ziffernzahl, Sperrgrund).
  function pinPadPolite(): string {
    const region = document.querySelector('.panel--pin [aria-live="polite"]');
    return region?.textContent ?? '';
  }

  async function typeDigits(digits: string): Promise<void> {
    for (const digit of digits.split('')) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
  }

  it('sagt den Grund „mindestens 4 Ziffern“ nach einem falschen PIN nicht von selbst erneut an', async () => {
    renderApp(fakeServer({ login: 401 }));
    await chooseAnnahme();
    fireEvent.click(await personTile());
    fireEvent.click(signInButton());
    await waitFor(() => expect(pinPadPolite()).toMatch(/mindestens 4 Ziffern/));

    await typeDigits('1357');
    fireEvent.click(signInButton());
    await screen.findByText('PIN stimmt nicht.');

    expect(pinPadPolite()).not.toMatch(/mindestens/);
  });

  it('sagt nach Tipp, neuer Ziffer und Löschen die Ziffernzahl statt erneut den Grund', async () => {
    renderApp(fakeServer(), { health: 'unreachable' });
    await chooseAnnahme();
    fireEvent.click(await personTile());
    await typeDigits('13');
    fireWindow('offline');
    fireEvent.click(signInButton());
    await waitFor(() => expect(pinPadPolite()).toMatch(/Keine Verbindung/));

    await typeDigits('5');
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));

    expect(pinPadPolite()).toBe('2 Ziffern eingegeben');
  });

  it('lässt die Region leer, wenn der Grund nur durch die Rückkehr der Verbindung wegfällt', async () => {
    const { health, clock } = renderApp(fakeServer(), {
      health: 'unreachable',
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireWindow('offline');
    fireEvent.click(signInButton());
    await waitFor(() => expect(pinPadPolite()).toMatch(/Keine Verbindung/));

    health.set('reachable');
    clock.tick();
    await waitFor(() => expect(signInButton().getAttribute('aria-disabled')).toBe('false'));

    expect(pinPadPolite()).toBe('');
  });
});

describe('Zeitüberschreitung und Folgefehler', () => {
  it('meldet nach einem Zeitlimit nie ohne vorherige Sitzungsprüfung an, auch wenn die Prüfung selbst scheitert', async () => {
    const health = heldHealth();
    const { server } = renderApp(fakeServer({ login: 'hang' }), {
      healthApi: health.api,
      timeoutMs: 50,
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await waitFor(() => expect(screen.queryByText('Anmeldung läuft…')).toBeNull());
    expect(server.calls.login).toBe(1);

    // Zweiter Versuch, während noch geprüft wird: die Sitzungsprüfung bekommt kein Netz.
    server.session = 'network';
    server.login = 'network';
    await typeDigits('1357');
    fireEvent.click(signInButton());
    await waitFor(() => expect(server.calls.session).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByText('Anmeldung läuft…')).toBeNull());
    expect(server.calls.login).toBe(1);

    // Dritter Versuch: wieder zuerst die Sitzung, die der verlorene Login angelegt hat.
    server.session = 401;
    server.login = 200;
    await typeDigits('1357');
    fireEvent.click(signInButton());

    expect(await screen.findByRole('group', { name: 'Neue Bestellung' })).toBeDefined();
    expect(server.calls.login).toBe(1);

    async function typeDigits(digits: string): Promise<void> {
      for (const digit of digits.split('')) {
        fireEvent.click(screen.getByRole('button', { name: digit }));
      }
    }
  });

  it('vergisst das Zeitlimit, wenn die Person neu gewählt wird', async () => {
    const { server } = renderApp(fakeServer({ login: 'hang' }), {
      health: 'reachable',
      timeoutMs: 50,
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await screen.findByText('Das hat zu lange gedauert.');
    const sessionsBefore = server.calls.session;

    server.login = 401;
    fireEvent.click(screen.getByRole('button', { name: 'Andere Person' }));
    await pickAndEnterPin();
    fireEvent.click(signInButton());

    await screen.findByText('PIN stimmt nicht.');
    expect(server.calls.session).toBe(sessionsBefore);
    expect(server.calls.login).toBe(2);
  });
});

describe('„Anmeldung läuft“: Beschreibung der Überschrift', () => {
  it('beschreibt die Fehler-Überschrift mit dem Satz, dass die Anmeldung geklappt hat', async () => {
    const { server } = renderApp(fakeServer(), { health: 'reachable' });
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    fireEvent.click(signInButton());

    const heading = await screen.findByRole('heading', {
      name: 'Etwas ist schiefgelaufen.',
    });
    expect(descriptionOf(heading)).toMatch(
      /Die Anmeldung hat geklappt, aber der Start lädt gerade nicht\./,
    );
  });

  it('beschreibt den Hinweis mit dem Satz, dass die Anmeldung geklappt hat, und dem Weg auf Papier', async () => {
    const { server, health } = renderApp(fakeServer());
    await chooseAnnahme();
    await pickAndEnterPin();
    server.session = 500;
    health.set('server_error');
    fireEvent.click(signInButton());

    const heading = await screen.findByRole('heading', {
      name: 'Server gestört.',
    });
    const description = descriptionOf(heading);
    expect(description).toMatch(/Die Anmeldung hat geklappt, aber der Start lädt gerade nicht\./);
    expect(description).toMatch(/Neue Bestellungen solange auf Papier aufnehmen\./);
  });
});

describe('Fokus beim Neustart', () => {
  it('liegt nach „Erneut versuchen“ auf dem Ladehinweis, nicht im Leeren', async () => {
    const { server } = renderApp(fakeServer({ session: 500 }), {
      health: 'reachable',
    });
    const retry = await screen.findByRole('button', {
      name: 'Erneut versuchen',
    });
    server.session = 'hang';

    fireEvent.click(retry);

    const loading = await screen.findByText('Einen Moment…');
    await waitFor(() => expect(document.activeElement).toBe(loading));
  });

  it('liegt nach der Rückkehr der Verbindung auf dem Ladehinweis, nicht im Leeren', async () => {
    const { server, health, clock } = renderApp(fakeServer({ session: 500 }), {
      health: 'server_error',
    });
    await screen.findByRole('heading', { name: 'Server gestört.' });
    server.session = 'hang';

    health.set('reachable');
    clock.tick();

    const loading = await screen.findByText('Einen Moment…');
    await waitFor(() => expect(document.activeElement).toBe(loading));
  });

  it('nimmt beim Kaltstart niemandem den Fokus', async () => {
    renderApp(fakeServer({ session: 'hang' }));

    await screen.findByText('Einen Moment…');
    expect(document.activeElement).toBe(document.body);
  });
});
describe('Sperrgrund nach Verbindungswechseln', () => {
  const OFFLINE_REASON = 'Keine Verbindung. Anmelden geht erst wieder mit Internet.';
  const SHORT_REASON = 'Die PIN hat mindestens 4 Ziffern.';

  it('sagt den Grund nicht von selbst erneut an, wenn dieselbe Störung nach einer Prüfung zurückkommt', async () => {
    const { health, clock, transport } = renderApp(fakeServer(), {
      health: 'unreachable',
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireWindow('offline');
    fireEvent.click(signInButton());
    const said = recordSentence(OFFLINE_REASON);
    await waitFor(() =>
      expect(document.querySelector('.panel--pin [aria-live="polite"]')?.textContent).toBe(
        OFFLINE_REASON,
      ),
    );
    const before = said().length;

    health.set('reachable');
    clock.tick();
    await waitFor(() => expect(signInButton().getAttribute('aria-disabled')).toBe('false'));
    health.set('unreachable');
    await act(async () => {
      transport.report('unreachable');
      await Promise.resolve();
    });
    await waitFor(() => expect(signInButton().getAttribute('aria-disabled')).toBe('true'));

    expect(said().length).toBe(before);
  });

  it('sagt „mindestens 4 Ziffern“ nach offline → online nicht von selbst erneut an', async () => {
    const { health, clock } = renderApp(fakeServer(), {
      health: 'unreachable',
    });
    await chooseAnnahme();
    fireEvent.click(await personTile());
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(signInButton());
    const said = recordSentence(SHORT_REASON);
    await waitFor(() =>
      expect(document.querySelector('.panel--pin [aria-live="polite"]')?.textContent).toBe(
        SHORT_REASON,
      ),
    );
    const before = said().length;

    fireWindow('offline');
    health.set('reachable');
    clock.tick();
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Keine Verbindung.' })).toBeNull(),
    );

    expect(said().length).toBe(before);
  });
});

describe('Sitzungsprüfung nach einem Zeitlimit und Personenwechsel', () => {
  it('öffnet keine Hülle der vorher gewählten Person, wenn während der Prüfung die Person gewechselt wird', async () => {
    let releaseSession: () => void = () => undefined;
    let holdSession = false;
    let firstLogin = true;
    const { server } = renderApp(fakeServer(), {
      wrapApi: (api) => ({
        ...api,
        async login(code, userId, pin) {
          if (firstLogin) {
            firstLogin = false;
            return { status: 'timeout' };
          }
          return api.login(code, userId, pin);
        },
        async getSession() {
          if (holdSession) {
            await new Promise<void>((resolve) => {
              releaseSession = resolve;
            });
          }
          return api.getSession();
        },
      }),
    });
    await chooseAnnahme();
    await pickAndEnterPin();
    fireEvent.click(signInButton());
    await screen.findByText('Das hat zu lange gedauert.');

    // Die Sitzung besteht (der verlorene Login kam an), die Antwort kommt aber erst später.
    server.session = 200;
    holdSession = true;
    for (const digit of ['1', '3', '5', '7']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    fireEvent.click(signInButton());
    await waitFor(() => expect(screen.getByText('Anmeldung läuft…')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: 'Andere Person' }));
    await act(async () => {
      releaseSession();
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    });
    expect(screen.queryByRole('group', { name: 'Neue Bestellung' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Wer arbeitet jetzt?' })).toBeDefined();
  });
});
