import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OpenOrderListItem,
  OperatorSessionInfo,
  OrderDetail,
  SessionInfo,
  SessionResponse,
} from '@fluvo/schemas';
import { STAFF_ACCESS_MARK_COOKIE_NAME } from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import type { OrderChangedBonApi } from './api/order-changed-bon';
import type { OwnerCustomerDataApi } from './api/owner-customer-data';
import type { OwnerRetentionApi, ReadRetentionOutcome } from './api/owner-retention';
import type { DayOrdersApi, OrderCommandResult, OrdersApi } from './api/orders';
import type { PrintingApi } from './api/printing';
import type { EndAccessResult, StaffAccessApi } from './api/staff-access';
import { App, type AppProps } from './App';
import { newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf, ticket } from './callbacks/callback.test-support';
import { createTransportSignal } from './connectivity/transport-signal';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import {
  installClientErrorReporter,
  reportClientError,
  type ClientErrorReporter,
} from './error-report/client-error-report';
import { hasStaffAccessMark } from './operator/access-mark';
import type { AccessEndTimer } from './operator/use-operator-access';
import type { SnapshotStorage } from './outage/snapshot-store';
import type { LoadOwnerShell } from './owner/OwnerArea';
import { OwnerPages, type OwnerPagesProps } from './owner/OwnerPages';
import { createWorkHolds } from './pwa/work-holds';
import {
  expectLockedAtPlace,
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  visibleReasonCount,
} from './owner/operator-access.test-support';
import { TOAST_MS } from './orders/Toast';
import { fakeHealth } from '../test/health-doubles';

// Der Betreiber im Betrieb eines Restaurants (ADR 0075): Er kommt per Einmal-Ticket in die App. Über Annahme und
// Inhaber-Bereich steht durchgehend ein Hinweisbalken mit „Zugriff beenden“. Hier nennt die Sitzung keine Befugnisse (so
// antwortet ein älterer Server): Jede ändernde Handlung ist sichtbar gesperrt, fokussierbar und nennt den Grund am Ort,
// ein Tipp schickt nichts. Was Befugnisse öffnen, prüft `App.operator-access.actions.test.tsx`. Liegt der Merker des Zugriffs vor,
// legt die App auf dem Rechner nichts an und liest nichts. Endet der Zugriff, steht eine eigene Seite da, nie die
// Anmeldung eines Restaurants. Scheitert das Einlösen, leitet der Server auf eine Seite unter `/zugriff/`, die ohne
// Sitzungsabfrage erscheint. APIs hereingereicht, erfundene Testdaten.

const RESTAURANT = 'Pizzeria Vorführung (erfunden)';
const REASON = 'Im Betreiber-Zugriff gesperrt.';
const BANNER = { name: 'Betreiber-Zugriff' } as const;
const END = { name: 'Zugriff beenden' } as const;

const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  role: 'owner',
  restaurant: { name: RESTAURANT },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  // 13:00 in Berlin (Sommerzeit).
  access_ends_at: '2026-10-06T11:00:00.000Z',
};

const VOICE_ORDER: OpenOrderListItem = {
  id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000512',
  order_number: '0512',
  order_type: 'delivery',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  business_date: '2026-10-06',
  received_at: '2026-10-06T09:55:00.000Z',
  due_at: null,
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
};

const VOICE_DETAIL: OrderDetail = {
  id: VOICE_ORDER.id,
  order_number: VOICE_ORDER.order_number,
  order_type: 'delivery',
  status: 'received',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: VOICE_ORDER.received_at,
  due_at: null,
  subtotal_cents: 1990,
  total_cents: 2340,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 1,
      item_number: '17',
      item_name: 'Pizza Beispiel (erfunden)',
      variant_name: null,
      unit_price_cents: 1990,
      line_total_cents: 1990,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
    },
  ],
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 012',
    note: null,
    address: {
      street: 'Musterweg',
      house_number: '12',
      postal_code: '99901',
      city_district: null,
      floor: null,
    },
  },
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  ended_at: null,
  reason_code: null,
};

// Ablage für den Ausfall, die jeden Zugriff zählt; sie hält den Stand eines anderen Restaurants.
interface CountingStorage extends SnapshotStorage {
  readonly counts: { read: number; write: number; remove: number };
}

function countingStorage(): CountingStorage {
  const counts = { read: 0, write: 0, remove: 0 };
  return {
    counts,
    async read() {
      counts.read += 1;
      return { version: 1, tenant_id: '0e0e0e0e-0000-4000-8000-00000000b001' };
    },
    async write() {
      counts.write += 1;
    },
    async remove() {
      counts.remove += 1;
    },
  };
}

interface Harness {
  readonly calls: {
    getSession: number;
    listPeople: number;
    login: number;
    logout: number;
    listOrders: number;
  };
  readonly commands: string[];
  readonly ends: { count: number };
  readonly storage: CountingStorage;
  // Nächste Antwort auf die Sitzungsabfrage.
  reply: GetSessionResult;
  endReply: EndAccessResult | Promise<EndAccessResult>;
  readonly tick: () => Promise<void>;
}

function testOwnerPages(props: OwnerPagesProps) {
  if (props.view === 'profile' || props.view === 'customers') return <OwnerPages {...props} />;
  return (
    <main>
      <h1 tabIndex={-1}>Inhaber-Ansicht (Test)</h1>
    </main>
  );
}

const loadOwnerShell: LoadOwnerShell = () => Promise.resolve({ default: testOwnerPages });

function renderApp(
  options: {
    readonly session?: SessionResponse | null;
    readonly mark?: boolean;
    readonly path?: string;
    readonly orders?: readonly OpenOrderListItem[];
    // Antwort auf die Sitzungsabfrage, abweichend von `session`.
    readonly reply?: GetSessionResult;
    // Detail der Bestellung 0512, abweichend vom gewöhnlichen.
    readonly detail?: OrderDetail;
    // Ohne hereingereichten Takt der Sitzungsprüfung: Es gilt der Takt der App (für Tests mit gefälschter Uhr).
    readonly appTicker?: boolean;
    readonly extra?: Partial<AppProps>;
  } = {},
): Harness {
  window.history.replaceState(null, '', options.path ?? '/');
  const session = options.session === undefined ? OPERATOR : options.session;
  let onTick: () => void = () => undefined;
  const h: Harness = {
    calls: { getSession: 0, listPeople: 0, login: 0, logout: 0, listOrders: 0 },
    commands: [],
    ends: { count: 0 },
    storage: countingStorage(),
    reply:
      options.reply ??
      (session === null ? { status: 'unauthenticated' } : { status: 'ok', session }),
    endReply: { status: 'ended' },
    tick: () => act(async () => onTick()),
  };
  const api: AuthApi = {
    async getSession() {
      h.calls.getSession += 1;
      return h.reply;
    },
    async listPeople() {
      h.calls.listPeople += 1;
      return { status: 'ok', people: [] };
    },
    async login() {
      h.calls.login += 1;
      return { status: 'invalid' };
    },
    async logout() {
      h.calls.logout += 1;
      return { status: 'ok' };
    },
  };
  const orders = options.orders ?? [VOICE_ORDER];
  const command = (name: string) => async (): Promise<OrderCommandResult> => {
    h.commands.push(name);
    return { status: 'error' };
  };
  const ordersApi: OrdersApi = {
    async listOrders(view) {
      h.calls.listOrders += 1;
      return view === 'open'
        ? {
            status: 'ok',
            view,
            list: {
              orders: [...orders],
              incomplete: [],
              truncated: false,
              server_time: '2026-10-06T10:05:00.000Z',
              preorder_highlight_minutes: 30,
            },
          }
        : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
    },
    advanceOrder: command('advance'),
    cancelOrder: command('cancel'),
    acknowledgeOrder: command('acknowledge'),
    completeDeliveryAddress: async () => {
      h.commands.push('address');
      return { status: 'error' };
    },
    async getOrderDetail(id) {
      return id === VOICE_DETAIL.id
        ? { status: 'ok', order: options.detail ?? VOICE_DETAIL }
        : { status: 'not_found' };
    },
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      return {
        status: 'ok',
        list: { orders: [], incomplete: [], truncated: false, business_date: '2026-10-06' },
      };
    },
  };
  const staffAccessApi: StaffAccessApi = {
    async endAccess() {
      h.ends.count += 1;
      return h.endReply;
    },
  };
  render(
    <App
      api={api}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={{
        ...newOrderApi,
        getMenu: async () => {
          h.commands.push('menu');
          return newOrderApi.getMenu();
        },
      }}
      callbackTicketsApi={fakeCallbacksApi([listOf([])]).api}
      staffAccessApi={staffAccessApi}
      loadOwnerShell={loadOwnerShell}
      snapshotStorage={h.storage}
      snapshotBinding={async () => 'b'.repeat(64)}
      staffAccessMark={options.mark ?? true}
      healthApi={fakeHealth('reachable').api}
      {...(options.appTicker === true
        ? {}
        : {
            sessionTicker: (tick: () => void) => {
              onTick = tick;
              return () => undefined;
            },
          })}
      {...options.extra}
    />,
  );
  return h;
}

function banner(): HTMLElement {
  return screen.getByRole('region', BANNER);
}

// Rückkehr in den Tab: ein Anlass des Menschen, die Sitzung zu prüfen.
async function returnToTab(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

async function findOverview(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: 'Offene Bestellungen' });
}

// Der Grund, den ein gesperrter Knopf über `aria-describedby` nennt.
function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('Betreiber-Zugriff: Hinweisbalken', () => {
  it('nennt über der Übersicht Restaurant, die Spur im Verlauf und das späteste Ende', async () => {
    renderApp();

    await findOverview();
    const bar = banner();
    expect(bar.textContent).toContain(
      `Betreiber-Zugriff auf ${RESTAURANT}. Was du änderst, steht dort als „Betreiber“ im Verlauf. Der Zugriff endet spätestens 13:00.`,
    );
    expect(within(bar).getByRole('button', END)).toBeDefined();
    // Ein dauernder Hinweis, keine Alarmmeldung.
    expect(bar.getAttribute('role')).toBeNull();
    expect(within(bar).queryByRole('alert')).toBeNull();
  });

  it('nennt im Balken keine Sperre: Die steht am Ort', async () => {
    renderApp();
    await findOverview();

    expect(banner().textContent).not.toContain(REASON);
    expect(banner().textContent).not.toContain('nur ansehen');
  });

  it('sagt nach dem spätesten Ende, dass der Zugriff mit der Anmeldung des Betreibers früher endet', async () => {
    renderApp();
    await findOverview();

    expect(banner().textContent).toContain(
      'Der Zugriff endet spätestens 13:00. Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.',
    );
  });

  it('bleibt beim Wechsel nach „Heute“ und zurück stehen', async () => {
    renderApp();
    await findOverview();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }));
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    expect(banner()).toBeDefined();

    fireEvent.click(within(nav).getByRole('link', { name: 'Bestellungen' }));
    await findOverview();
    expect(banner()).toBeDefined();
  });

  it('steht nach dem Neuladen auf „Heute“ wieder da', async () => {
    renderApp({ path: '/heute' });

    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    expect(banner().textContent).toContain('endet spätestens 13:00');
  });

  it('zeigt in der Leiste „Betreiber“ statt einer Person und keinen Personenwechsel', async () => {
    renderApp();
    await findOverview();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(within(nav).getByText('Betreiber')).toBeDefined();
    expect(within(nav).queryByRole('button', { name: /Person wechseln/ })).toBeNull();
  });

  it('führt ohne PIN in den Inhaber-Bereich und zurück, der Balken bleibt', async () => {
    const h = renderApp();
    await findOverview();

    fireEvent.click(screen.getByRole('button', { name: /Zum Inhaber-Bereich/ }));

    await screen.findByRole('heading', { name: 'Inhaber-Ansicht (Test)' });
    expect(banner()).toBeDefined();
    expect(window.location.pathname).toBe('/inhaber');
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/ })).toBeNull();
    expect(h.calls.login).toBe(0);
    expect(h.calls.listPeople).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /Zur Annahme/ }));
    await findOverview();
    expect(banner()).toBeDefined();
    expect(window.location.pathname).toBe('/');
    expect(h.calls.logout).toBe(0);
  });

  it('steht nach dem Neuladen im Inhaber-Bereich, der Name heißt „Betreiber-Zugriff“', async () => {
    renderApp({ path: '/inhaber/profil' });

    await screen.findByRole('heading', { level: 1, name: 'Profil' });
    expect(banner().textContent).toContain(`Betreiber-Zugriff auf ${RESTAURANT}`);
    expect(screen.getByRole('banner').textContent).toContain('Betreiber-Zugriff');
  });
});

describe('Betreiber-Zugriff: nichts auf dem Rechner', () => {
  it('liest, schreibt und löscht keinen Stand und legt nichts im Browser-Speicher ab', async () => {
    const h = renderApp();
    await findOverview();
    await h.tick();
    await screen.findByText(/endet spätestens/);

    expect(h.storage.counts).toEqual({ read: 0, write: 0, remove: 0 });
    expect(localStorage.length).toBe(0);
    expect(h.calls.listPeople).toBe(0);
  });

  it('übernimmt keinen Geräte-Code aus der Adresse', async () => {
    renderApp({ path: '/#token=geraet-aus-link-erfunden' });
    await findOverview();

    expect(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('zeigt auch ohne Netz beim Start keinen gespeicherten Stand', async () => {
    const h = renderApp({ reply: { status: 'network' } });

    await screen.findByRole('heading', { level: 1, name: 'Keine Verbindung.' });
    expect(h.storage.counts.read).toBe(0);
  });

  // Der Weg auf Papier ist eine Anweisung an das Personal, und angemeldet wird hier niemand.
  it.each([
    ['ohne Netz', 'unreachable', 'Keine Verbindung.', /sobald wieder Internet da ist/],
    ['bei gestörtem Server', 'server_error', 'Server gestört.', /sobald der Server wieder/],
  ] as const)(
    'nennt %s beim Start weder Papier noch Anmelden, sichtbar wie angesagt',
    async (_label, status, title, waitsFor) => {
      let answer: (result: GetSessionResult) => void = () => undefined;
      renderApp({
        extra: {
          api: {
            getSession: () => new Promise<GetSessionResult>((resolve) => (answer = resolve)),
            listPeople: async () => ({ status: 'ok', people: [] }),
            login: async () => ({ status: 'invalid' }),
            logout: async () => ({ status: 'ok' }),
          },
          transport: createTransportSignal(),
          healthApi: fakeHealth(status).api,
          connectivityTicker: () => () => undefined,
          outageSayDelayMs: 0,
        },
      });
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      // Das Netz ist zurück, der Server antwortet aber mit einem Fehler: gestört statt offline.
      if (status === 'server_error') {
        act(() => {
          window.dispatchEvent(new Event('online'));
        });
      }

      // Noch beim Laden: der Hinweis und die Ansage der Region.
      const note = await screen.findByRole('group', { name: title });
      expect(note.textContent).toMatch(waitsFor);
      await waitFor(() =>
        expect(document.querySelector('p[aria-live="polite"]')?.textContent).toBe(title),
      );
      expect(document.body.textContent).not.toMatch(/Papier|Anmelden/);

      // Und auf dem Start-Fehler.
      await act(async () => answer({ status: 'network' }));
      const heading = await screen.findByRole('heading', { level: 1, name: title });
      expect(heading.closest('main')?.textContent).toMatch(waitsFor);
      expect(document.body.textContent).not.toMatch(/Papier|Anmelden/);
    },
  );

  it('schreibt im Profil keine Themenwahl', async () => {
    renderApp({ path: '/inhaber/profil' });
    await screen.findByRole('heading', { level: 1, name: 'Profil' });

    fireEvent.click(screen.getByRole('button', { name: /Dunkel/ }));

    expect(localStorage.length).toBe(0);
    expect(document.documentElement.dataset['theme']).toBe('dark');
    delete document.documentElement.dataset['theme'];
  });

  it('frischt bei der Rückkehr in den Tab die Sitzung auf, ohne einen Stand zu schreiben', async () => {
    const h = renderApp({ mark: false });
    await findOverview();
    const before = h.calls.getSession;
    h.reply = {
      status: 'ok',
      session: { ...OPERATOR, access_ends_at: '2026-10-06T11:30:00.000Z' },
    };

    await returnToTab();

    await waitFor(() => expect(banner().textContent).toContain('endet spätestens 13:30'));
    expect(h.calls.getSession).toBe(before + 1);
    expect(h.storage.counts.write).toBe(0);
    expect(h.storage.counts.remove).toBe(0);
  });
});

describe('Betreiber-Zugriff: Ende durch den Server', () => {
  it('führt bei 401 nach der Rückkehr in den Tab zur Seite „Zugriff beendet“, ohne eine Ablage zu löschen', async () => {
    const h = renderApp({ mark: false });
    await findOverview();
    h.reply = { status: 'unauthenticated' };

    await returnToTab();

    const heading = await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(screen.getByText(/abgelaufen/)).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(h.storage.counts.remove).toBe(0);
    expect(h.calls.listPeople).toBe(0);
    expect(screen.queryByRole('heading', { name: /Wer arbeitet jetzt/ })).toBeNull();
  });

  it('zeigt mit dem Merker bei 401 schon beim Start „Zugriff beendet“ statt der Einrichtung', async () => {
    const h = renderApp({ session: null });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(h.calls.listPeople).toBe(0);
    expect(h.storage.counts).toEqual({ read: 0, write: 0, remove: 0 });
    expect(localStorage.length).toBe(0);
  });
});

describe('Betreiber-Zugriff: Zugriff beenden', () => {
  it('beendet den Zugriff und zeigt die Seite ohne Weg zurück', async () => {
    const h = renderApp();
    await findOverview();

    fireEvent.click(within(banner()).getByRole('button', END));

    const heading = await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(h.ends.count).toBe(1);
    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(document.title).toBe('Zugriff beendet · flovu');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByRole('region', BANNER)).toBeNull();
  });

  it('zeigt ein Scheitern mit Text, der Knopf bleibt', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = { status: 'network' };

    fireEvent.click(within(banner()).getByRole('button', END));

    expect(await within(banner()).findByText(/Zugriff beenden hat nicht geklappt/)).toBeDefined();
    const button = within(banner()).getByRole('button', END);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();

    h.endReply = { status: 'ended' };
    fireEvent.click(button);
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(h.ends.count).toBe(2);
  });

  it('nimmt einen schon beendeten Zugriff (401) als beendet', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = { status: 'not_active' };

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
  });

  it('steht nach dem Neuladen der Seite ohne Sitzungsabfrage wieder da', async () => {
    const h = renderApp({ path: '/zugriff/beendet' });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(h.calls.getSession).toBe(0);
  });
});

// Gesperrt, fokussierbar; der Verweis führt auf genau eine sichtbare Zeile mit dem Grund, in der Farbe eines Hinweises.
function expectReasonLine(button: HTMLElement): void {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  const ids = (button.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  const lines = ids.map((id) => {
    const found = document.querySelectorAll(`[id="${id}"]`);
    expect(found).toHaveLength(1);
    return found[0];
  });
  const line = lines.find((found) => found?.textContent === REASON);
  expect(line?.classList.contains('blocked--info')).toBe(true);
  expect(line?.closest('.visually-hidden')).toBeNull();
}

describe('Betreiber-Zugriff ohne Befugnisse: Annahme gesperrt', () => {
  it('zeigt die Bestellungen der Übersicht', async () => {
    renderApp();

    await findOverview();
    expect(await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' })).toBeDefined();
  });

  it('sperrt „Neue Bestellung“ sichtbar mit Grund, ein Tipp öffnet nichts', async () => {
    const h = renderApp();
    await findOverview();

    const group = screen.getByRole('group', { name: 'Neue Bestellung' });
    const delivery = within(group).getByRole('button', { name: /Lieferung/ });
    expectLockedAtPlace(delivery);

    fireEvent.click(delivery);

    expect(await screen.findAllByText(REASON)).not.toHaveLength(0);
    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();
    expect(h.commands).toEqual([]);
  });

  it('sperrt Quittieren in der Zeile mit Grund, ein Tipp schickt nichts', async () => {
    const h = renderApp();
    await findOverview();
    const lane = await screen.findByRole('region', { name: /^Quittieren/ });
    const acknowledge = within(lane).getByRole('button', { name: /^Quittieren/ });

    expectReasonLine(acknowledge);
    fireEvent.click(acknowledge);

    expect(await screen.findAllByText(REASON)).not.toHaveLength(0);
    expect(h.commands).toEqual([]);
  });

  it('sperrt im Detailblatt Stornieren und Quittieren mit Grund, ein Tipp öffnet nichts', async () => {
    const h = renderApp();
    await findOverview();
    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0512' });
    await within(sheet).findByRole('list', { name: 'Positionen' });

    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expectReasonLine(cancel);
    expectReasonLine(within(sheet).getByRole('button', { name: /^Quittieren/ }));
    expect(visibleReasonCount(sheet)).toBe(1);

    fireEvent.click(cancel);

    expect(screen.queryByRole('dialog', { name: /Stornieren/ })).toBeNull();
    expect(h.commands).toEqual([]);
  });

  it('sperrt „Erledigt“ am Rückruf-Zettel mit Grund', async () => {
    const callbacks = fakeCallbacksApi([listOf([ticket(7)])]);
    renderApp({ extra: { callbackTicketsApi: callbacks.api } });
    await findOverview();

    const calls = await screen.findByRole('region', { name: /^Zurückrufen/ });
    fireEvent.click(within(calls).getByRole('button', { name: /^Ansehen/ }));
    const sheet = await screen.findByRole('dialog');
    const done = within(sheet).getByRole('button', { name: /Erledigt/ });

    expectLockedAtPlace(done);
    fireEvent.click(done);

    expect(callbacks.resolved).toEqual([]);
  });

  it('führt von `/neu` zur Übersicht', async () => {
    const h = renderApp({ path: '/neu' });

    await findOverview();
    expect(window.location.pathname).toBe('/');
    expect(h.commands).toEqual([]);
  });
});

// In der Annahme steht der Grund am Ort: einmal über der Liste für alle ihre Knöpfe, einmal bei „Neue Bestellung“. Er ist
// ein gewollter Zustand, kein Fehler — keine rote Zeile. Im Inhaber-Bereich steht er unter dem Seitentitel.
describe('Betreiber-Zugriff ohne Befugnisse: Ort des Grundes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('steht in der Übersicht einmal über der Liste und einmal bei „Neue Bestellung“, nie rot', async () => {
    renderApp();
    await findOverview();
    await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' });

    expect(visibleReasonCount()).toBe(2);
    expect(visibleReasonCount(screen.getByRole('main'))).toBe(1);
    expect(document.querySelectorAll('.blocked:not(.blocked--info)')).toHaveLength(0);
  });

  it('steht im Inhaber-Bereich nur unter dem Seitentitel, ohne rote Zeile', async () => {
    const retentionApi: OwnerRetentionApi = {
      read: () =>
        Promise.resolve({
          status: 'ok',
          settings: { customer_entry_months: 24, order_customer_data_months: 18 },
        }),
      save: () => Promise.resolve({ status: 'unclear' }),
    };
    const customerDataApi: OwnerCustomerDataApi = {
      search: () => Promise.resolve({ status: 'failed' }),
      erase: () => Promise.resolve({ status: 'unclear' }),
    };
    renderApp({
      path: '/inhaber/kundendaten',
      extra: { ownerRetentionApi: retentionApi, ownerCustomerDataApi: customerDataApi },
    });
    await screen.findByRole('heading', { level: 1, name: 'Kundendaten' });
    const retention = await screen.findByRole('region', { name: 'Löschfristen' });
    await within(retention).findByText(/^18 Monate/);

    expectReasonOnlyUnderTitle();
    expectLockedWithReason(screen.getByRole('button', { name: /^Suchen/ }));
  });

  it('verbindet jeden gesperrten Knopf der Übersicht mit der Zeile, die den Grund nennt', async () => {
    renderApp();
    await findOverview();
    await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' });

    const locked = [...document.querySelectorAll<HTMLElement>('main [aria-disabled="true"]')];
    expect(locked.length).toBeGreaterThan(0);
    for (const button of locked) expectReasonLine(button);
  });

  it('sagt den Grund beim Tipp auf „Neue Bestellung“ in einer Status-Region an, kurz und nicht rot', async () => {
    renderApp();
    await findOverview();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const said = () =>
      screen.getAllByRole('status').filter((region) => region.textContent.includes(REASON));

    const group = screen.getByRole('group', { name: 'Neue Bestellung' });
    fireEvent.click(within(group).getByRole('button', { name: /Lieferung/ }));

    expect(said()).toHaveLength(1);
    // Der Grund steht schon sichtbar am Knopf: keine zweite Meldung, nichts schiebt sich zwischen Kopf und Inhalt.
    expect(document.querySelector('.toast')).toBeNull();
    const notes = screen.getByRole('region', { name: 'Hinweise zur Annahme' });
    expect(notes.querySelector('.note')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(said()).toHaveLength(0);
    expect(visibleReasonCount()).toBe(2);
  });

  it('sagt den Grund beim Tipp auf „Quittieren“ in einer Status-Region an, nicht rot', async () => {
    renderApp();
    await findOverview();
    const lane = await screen.findByRole('region', { name: /^Quittieren/ });

    fireEvent.click(within(lane).getByRole('button', { name: /^Quittieren/ }));

    const said = screen
      .getAllByRole('status')
      .filter((region) => region.textContent.includes(REASON));
    expect(said).toHaveLength(1);
    // Die Zeile über der Liste kann aus dem Bild gerollt sein: Der Grund steht dazu kurz als Meldung da.
    expect(document.querySelector('.toast')?.textContent).toBe(REASON);
  });
});

// Hinter einem offenen Blatt ist alles `inert` und auf dem Handy verdeckt. Das Blatt trägt den Grund deshalb einmal selbst
// über seinen Knöpfen; gesperrte Knöpfe im Blatt verweisen dorthin.
describe('Betreiber-Zugriff: Grund im offenen Blatt', () => {
  const PERSON: SessionInfo = {
    user: {
      user_id: '11111111-1111-4111-8111-111111111111',
      display_name: 'Aushilfe Alex (erfunden)',
      role: 'annahme',
    },
    signed_in_at: '2026-10-06T10:00:00.000Z',
    tenant_id: OPERATOR.tenant_id,
    restaurant: { name: RESTAURANT },
    timezone: 'Europe/Berlin',
    business_day: '2026-10-06',
    server_time: '2026-10-06T10:05:00.000Z',
  };

  async function openDetail(): Promise<HTMLElement> {
    await findOverview();
    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0512' });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    return sheet;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('verbindet die gesperrten Knöpfe im Detailblatt mit dem Grund im Blatt', async () => {
    renderApp();
    const sheet = await openDetail();

    expect(banner().closest('[inert]')).not.toBeNull();
    const locked = [...sheet.querySelectorAll<HTMLElement>('[aria-disabled="true"]')];
    expect(locked.length).toBeGreaterThan(2);
    for (const button of locked) expectReasonLine(button);
    expect(visibleReasonCount(sheet)).toBe(1);
  });

  it('verbindet nach dem Schließen die gesperrten Knöpfe der Übersicht wieder mit der Zeile über der Liste', async () => {
    renderApp();
    const sheet = await openDetail();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(banner().closest('[inert]')).toBeNull();
    const locked = [...document.querySelectorAll<HTMLElement>('main [aria-disabled="true"]')];
    expect(locked.length).toBeGreaterThan(0);
    for (const button of locked) expectReasonLine(button);
  });

  it('nennt ohne Betreiber-Zugriff im Blatt keinen Grund einer Sperre', async () => {
    renderApp({ session: PERSON, mark: false });
    const sheet = await openDetail();

    expect(document.body.textContent).not.toContain(REASON);
  });

  it('sagt beim Tipp auf einen gesperrten Knopf im Blatt den Grund im Blatt an, ohne zweite sichtbare Meldung', async () => {
    renderApp();
    const sheet = await openDetail();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

    expect(document.querySelector('.toast')).toBeNull();
    const said = within(sheet)
      .getAllByRole('status')
      .filter((region) => region.textContent.includes(REASON));
    expect(said).toHaveLength(1);
  });
});

describe('Seiten nach gescheitertem Einlösen', () => {
  const PAGES = [
    ['/zugriff/abgewiesen', 'Zugriff nicht möglich'],
    ['/zugriff/zu-viele-versuche', 'Zu viele Versuche'],
    ['/zugriff/stoerung', 'Zugriff gerade gestört'],
  ] as const;

  for (const [path, title] of PAGES) {
    it(`zeigt auf ${path} „${title}“ ohne Sitzungsabfrage und ohne Weg zurück`, async () => {
      const h = renderApp({ path, mark: false });

      const heading = await screen.findByRole('heading', { level: 1, name: title });
      await waitFor(() => expect(document.activeElement).toBe(heading));
      expect(document.title).toBe(`${title} · flovu`);
      expect(h.calls.getSession).toBe(0);
      expect(h.storage.counts).toEqual({ read: 0, write: 0, remove: 0 });
      expect(screen.queryAllByRole('link')).toHaveLength(0);
      expect(screen.queryByRole('region', BANNER)).toBeNull();
    });
  }

  it('sagt beim Abweisen nicht, ob es das Ticket gab', async () => {
    renderApp({ path: '/zugriff/abgewiesen', mark: false });

    const main = await screen.findByRole('main');
    expect(main.textContent ?? '').not.toMatch(/abgelaufen|unbekannt|verbraucht|existiert/i);
  });
});

describe('Betreiber-Zugriff: Suche auf „Heute“', () => {
  // Die Suche nach dem Ende der Rufnummer ist ein POST, den der Server ohne Befugnis ablehnt. Nummer, Name und Straße sucht die Seite in der geladenen Liste weiter.
  it('behält das Feld; dass die Rufnummer nicht durchsucht wird, steht mit dem Grund sichtbar da', async () => {
    renderApp({ path: '/heute' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });

    const field = screen.getByRole('searchbox', { name: 'Suchen' });
    expect(field.getAttribute('aria-disabled')).toBeNull();
    expect(field.hasAttribute('readonly')).toBe(false);
    const search = screen.getByRole('search', { name: 'Bestellungen durchsuchen' });
    const note = within(search).getByText(`Rufnummer nicht durchsucht. ${REASON}`);
    expect(note.closest('.visually-hidden')).toBeNull();
    expect(describedText(field)).toContain(note.textContent);
    expect(search.querySelectorAll('.blocked')).toHaveLength(0);
    expect(field.getAttribute('placeholder') ?? '').not.toContain('Rufnummer');
  });
});

describe('Betreiber-Zugriff: Leiste im Inhaber-Bereich', () => {
  it('nennt das Profil ohne Abmelden, denn beendet wird im Balken', async () => {
    renderApp({ path: '/inhaber/profil' });
    await screen.findByRole('heading', { level: 1, name: 'Profil' });

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const profile = within(nav).getByRole('link', { name: /^Profil/ });
    expect(profile.textContent).not.toMatch(/abmelden/i);
    expect(profile.textContent).toContain('Thema wählen');
  });
});

describe('Betreiber-Zugriff: Fehler-Meldeweg', () => {
  afterEach(() => {
    installClientErrorReporter(null);
  });

  it('meldet bei einer Sitzung des Betreibers nichts, auch ohne Merker beim Start', async () => {
    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });
    renderApp({ mark: false });
    await findOverview();

    reportClientError('client.unexpected');

    expect(report).not.toHaveBeenCalled();
  });
});

describe('Betreiber-Zugriff: Pflicht-Hinweis „Bon geändert“', () => {
  it('öffnet in der Übersicht keinen Dialog; das Blatt sagt still, dass der Bon nicht stimmt, mit dem Grund', async () => {
    const recordReprintDecision = vi.fn<OrderChangedBonApi['recordReprintDecision']>(() =>
      Promise.resolve({ status: 'recorded' }),
    );
    renderApp({
      detail: {
        ...VOICE_DETAIL,
        acknowledged: true,
        reprint_notice: {
          reason: 'amount',
          copies: 'both',
          from_total_cents: 2340,
          to_total_cents: 2590,
          notice_seq: 2,
        },
      },
      extra: {
        orderChangedBonApi: {
          requestChangedBon: () => Promise.resolve({ status: 'requested' }),
          recordReprintDecision,
        },
      },
    });
    await findOverview();

    fireEvent.click(await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0512' });
    await within(sheet).findByRole('list', { name: 'Positionen' });

    const line = await within(sheet).findByText(/Bon stimmt nicht mehr/, {
      selector: '.warn-note',
    });
    expect(line.textContent).toContain(REASON);
    expect(line.textContent).not.toMatch(/Fahrer bitte selbst informieren/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(recordReprintDecision).not.toHaveBeenCalled();
  });
});

describe('Betreiber-Zugriff: Leerlauf', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fragt in 20 Minuten ohne Handlung nichts beim Server an', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let printingCalls = 0;
    const printingApi: PrintingApi = {
      getPrintingStatus() {
        printingCalls += 1;
        return Promise.resolve({ status: 'timeout' });
      },
      getOrderPrintCopies: () => Promise.resolve({ status: 'ok', copies: [] }),
    };
    const callbacks = fakeCallbacksApi([listOf([])]);
    const h = renderApp({
      appTicker: true,
      extra: { printingApi, callbackTicketsApi: callbacks.api },
    });
    await findOverview();
    // Beim Einhängen fragt die Hülle einmal; das ist ein Anlass des Menschen (er hat die Seite geöffnet).
    expect(callbacks.calls()).toBe(1);
    expect(printingCalls).toBe(1);
    const before = {
      session: h.calls.getSession,
      orders: h.calls.listOrders,
      printing: printingCalls,
      callbacks: callbacks.calls(),
    };

    await act(async () => {
      vi.advanceTimersByTime(20 * 60_000);
      await Promise.resolve();
    });

    expect({
      session: h.calls.getSession,
      orders: h.calls.listOrders,
      printing: printingCalls,
      callbacks: callbacks.calls(),
    }).toEqual(before);
    expect(banner()).toBeDefined();
  });

  it('rechnet das Ende nach einer aufgefrischten Sitzung neu', async () => {
    const delays: number[] = [];
    const h = renderApp({
      extra: {
        accessEndTimer: (delayMs) => {
          delays.push(delayMs);
          return () => undefined;
        },
      },
    });
    await findOverview();
    h.reply = {
      status: 'ok',
      session: {
        ...OPERATOR,
        server_time: '2026-10-06T10:30:00.000Z',
        access_ends_at: '2026-10-06T11:30:00.000Z',
      },
    };

    await returnToTab();

    await waitFor(() => expect(delays.at(-1)).toBe(60 * 60_000));
  });
});

// Ein Zeitgeber zum spätesten Ende, den der Test selbst auslöst; ein abgebrochener zählt nicht mehr.
function manualEndTimer() {
  const timers: { readonly delayMs: number; readonly onEnd: () => void; cancelled: boolean }[] = [];
  const accessEndTimer: AccessEndTimer = (delayMs, onEnd) => {
    const timer = { delayMs, onEnd, cancelled: false };
    timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  };
  const running = () => timers.filter((timer) => !timer.cancelled);
  return {
    accessEndTimer,
    running,
    async fire(): Promise<void> {
      const timer = running().at(-1);
      if (timer === undefined) throw new Error('Kein Zeitgeber für das Ende');
      await act(async () => timer.onEnd());
    },
  };
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Cookies gelten für den ganzen Browser: Ein Tab, der liegen blieb, erreicht das späteste Ende seines Zugriffs,
// während in einem anderen Tab längst ein neuer läuft. Er fragt deshalb erst die Sitzung, bevor er aufräumt.
describe('Betreiber-Zugriff: spätestes Ende', () => {
  const OTHER_TENANT: OperatorSessionInfo = {
    ...OPERATOR,
    tenant_id: '0d0d0d0d-0000-4000-8000-00000000b094',
    restaurant: { name: 'Imbiss Probe (erfunden)' },
    access_started_at: '2026-10-06T10:50:00.000Z',
    server_time: '2026-10-06T11:00:00.000Z',
    access_ends_at: '2026-10-06T11:50:00.000Z',
  };
  const NEWER_ACCESS: OperatorSessionInfo = {
    ...OPERATOR,
    access_started_at: '2026-10-06T10:50:00.000Z',
    server_time: '2026-10-06T11:00:00.000Z',
    access_ends_at: '2026-10-06T11:50:00.000Z',
  };

  it('stellt den Zeitgeber vom Stand des Servers bis zum spätesten Ende', async () => {
    const timer = manualEndTimer();
    renderApp({ extra: { accessEndTimer: timer.accessEndTimer } });
    await findOverview();

    // Vom Stand des Servers (10:05 UTC) bis zum spätesten Ende (11:00 UTC).
    expect(timer.running().at(-1)?.delayMs).toBe(55 * 60_000);
  });

  it('fragt zum Ende zuerst die Sitzung; kennt der Server keinen Zugriff mehr, steht „Zugriff beendet“ da', async () => {
    const timer = manualEndTimer();
    const h = renderApp({ extra: { accessEndTimer: timer.accessEndTimer } });
    await findOverview();
    const sessionsBefore = h.calls.getSession;
    h.reply = { status: 'unauthenticated' };

    await timer.fire();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(window.location.pathname).toBe('/zugriff/abgelaufen');
    expect(h.calls.getSession).toBe(sessionsBefore + 1);
    await waitFor(() => expect(h.ends.count).toBe(1));
  });

  it.each([
    ['einem anderen Restaurant', OTHER_TENANT],
    ['demselben Restaurant', NEWER_ACCESS],
  ])(
    'beendet einen neueren Zugriff auf %s nicht, sondern beginnt mit ihm neu',
    async (_label, newer) => {
      const timer = manualEndTimer();
      const h = renderApp({ extra: { accessEndTimer: timer.accessEndTimer } });
      await findOverview();
      const ordersBefore = h.calls.listOrders;
      h.reply = { status: 'ok', session: newer };

      await timer.fire();

      await waitFor(() => expect(h.calls.listOrders).toBeGreaterThan(ordersBefore));
      expect(banner().textContent).toContain(`Betreiber-Zugriff auf ${newer.restaurant.name}`);
      expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
      expect(h.ends.count).toBe(0);
      // Der neue Zugriff bekommt seinen eigenen Zeitgeber: bis 11:50 UTC vom Stand 11:00 UTC.
      expect(timer.running().at(-1)?.delayMs).toBe(50 * 60_000);
    },
  );

  // Nur Absicherung: Der Server setzt das späteste Ende fest auf Beginn + 60 Minuten und kennt den Zugriff danach nicht
  // mehr; der Zeitgeber feuert also regulär erst, wenn die Antwort 401 ist. Feuert er dennoch, solange der Server den
  // Zugriff kennt, steht er neu, statt zu verstummen. Die Antwort ist hier die unveränderte Sitzung; die Restzeit ist
  // damit dieselbe wie beim Start, und der Zeitgeber muss trotzdem neu stehen.
  it('stellt den Zeitgeber zur Absicherung neu, wenn er feuert, solange der Server denselben Zugriff kennt', async () => {
    const timer = manualEndTimer();
    const h = renderApp({ extra: { accessEndTimer: timer.accessEndTimer } });
    await findOverview();
    h.reply = { status: 'ok', session: OPERATOR };
    const before = timer.running().at(-1);

    await timer.fire();

    await waitFor(() => expect(timer.running().at(-1)).not.toBe(before));
    expect(timer.running().at(-1)?.delayMs).toBe(55 * 60_000);
    expect(banner().textContent).toContain('endet spätestens 13:00');
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
    expect(h.ends.count).toBe(0);
  });

  it('lässt ohne Antwort alles stehen und räumt nichts auf, was einem neueren Zugriff gehören könnte', async () => {
    const timer = manualEndTimer();
    const written: string[] = [];
    const h = renderApp({
      extra: { accessEndTimer: timer.accessEndTimer, writeCookie: (c) => written.push(c) },
    });
    await findOverview();
    const sessionsBefore = h.calls.getSession;
    h.reply = { status: 'network' };

    await timer.fire();

    await waitFor(() => expect(h.calls.getSession).toBe(sessionsBefore + 1));
    expect(banner()).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
    expect(h.ends.count).toBe(0);
    expect(written).toEqual([]);
  });
});

// Der Server löscht Zugriffs-Cookie und Merker beim Beenden. Erreicht ihn das Aufräumen nicht (Netz, abgeschaltet),
// löscht die App den Merker selbst; sonst führte `/` wieder auf „Zugriff beendet“ statt zur Anmeldung.
describe('Betreiber-Zugriff: Merker nach dem Ende', () => {
  const CLEAR_MARK = `${STAFF_ACCESS_MARK_COOKIE_NAME}=; Max-Age=0; Path=/; Secure; SameSite=Strict`;

  it.each([
    ['abgewiesen', { status: 'error' }],
    ['ohne Netz', { status: 'network' }],
    ['beendet', { status: 'ended' }],
    ['schon vorbei', { status: 'not_active' }],
  ] as const)(
    'löscht den Merker nach dem Aufräum-Versuch selbst (%s)',
    async (_label, outcome: EndAccessResult) => {
      const written: string[] = [];
      const end = deferred<EndAccessResult>();
      const h = renderApp({ extra: { writeCookie: (c) => written.push(c) } });
      await findOverview();
      h.reply = { status: 'unauthenticated' };
      h.endReply = end.promise;

      await returnToTab();
      await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
      await waitFor(() => expect(h.ends.count).toBe(1));
      expect(written).toEqual([]);

      await act(async () => end.resolve(outcome));

      expect(written).toEqual([CLEAR_MARK]);
    },
  );

  it('löscht den Merker auch, wenn der Aufräum-Versuch unerwartet scheitert', async () => {
    const written: string[] = [];
    const h = renderApp({
      extra: {
        writeCookie: (c) => written.push(c),
        staffAccessApi: { endAccess: () => Promise.reject(new Error('unerwartet')) },
      },
    });
    await findOverview();
    h.reply = { status: 'unauthenticated' };

    await returnToTab();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(written).toEqual([CLEAR_MARK]));
  });

  it('führt danach auf `/` zur Einrichtung des Restaurants statt wieder auf „Zugriff beendet“', async () => {
    // Ein Browser, der nur den Merker kennt: Max-Age=0 löscht ein Cookie.
    const jar = new Map([[STAFF_ACCESS_MARK_COOKIE_NAME, '1']]);
    const writeCookie = (cookie: string) => {
      const [pair = '', ...attributes] = cookie.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const name = pair.slice(0, at);
      if (attributes.includes('Max-Age=0')) jar.delete(name);
      else jar.set(name, pair.slice(at + 1));
    };
    const cookieText = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const h = renderApp({
      session: null,
      mark: hasStaffAccessMark(cookieText()),
      extra: { writeCookie },
    });
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(h.ends.count).toBe(1));
    await waitFor(() => expect(hasStaffAccessMark(cookieText())).toBe(false));
    cleanup();

    const again = renderApp({ session: null, mark: hasStaffAccessMark(cookieText()) });

    await screen.findByRole('heading', { level: 1, name: 'Tablet einrichten' });
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
    expect(again.ends.count).toBe(0);
  });
});

describe('Betreiber-Zugriff: Wechsel in einem anderen Tab', () => {
  const OTHER: OperatorSessionInfo = {
    ...OPERATOR,
    tenant_id: '0d0d0d0d-0000-4000-8000-00000000b093',
    restaurant: { name: 'Imbiss Probe (erfunden)' },
    access_started_at: '2026-10-06T10:20:00.000Z',
    access_ends_at: '2026-10-06T11:20:00.000Z',
  };

  it('beginnt bei einem anderen Restaurant neu und lädt dessen Daten', async () => {
    const h = renderApp();
    await findOverview();
    const ordersBefore = h.calls.listOrders;
    h.reply = { status: 'ok', session: OTHER };

    await returnToTab();

    await waitFor(() =>
      expect(banner().textContent).toContain('Betreiber-Zugriff auf Imbiss Probe (erfunden).'),
    );
    await waitFor(() => expect(h.calls.listOrders).toBeGreaterThan(ordersBefore));
  });

  it('beginnt bei einem neuen Zugriff auf dasselbe Restaurant neu', async () => {
    const h = renderApp();
    await findOverview();
    const ordersBefore = h.calls.listOrders;
    h.reply = {
      status: 'ok',
      session: { ...OPERATOR, access_started_at: '2026-10-06T10:20:00.000Z' },
    };

    await returnToTab();

    await waitFor(() => expect(h.calls.listOrders).toBeGreaterThan(ordersBefore));
    expect(banner()).toBeDefined();
  });

  // „Zugriff beenden“ läuft noch, da bringt die Rückkehr in den Tab einen neueren Zugriff aus einem anderen Tab. Die
  // verspätete Antwort gehört zum alten Zugriff und sagt über den neuen nichts.
  it.each([
    ['beendet', { status: 'ended' }],
    ['schon vorbei', { status: 'not_active' }],
    ['gescheitert', { status: 'network' }],
  ] as const)(
    'lässt eine verspätete Antwort auf „Zugriff beenden“ (%s) den neueren Zugriff stehen',
    async (_label, outcome: EndAccessResult) => {
      const end = deferred<EndAccessResult>();
      const h = renderApp();
      await findOverview();
      h.endReply = end.promise;
      fireEvent.click(within(banner()).getByRole('button', END));
      await within(banner()).findByRole('button', { name: 'Wird beendet …' });
      const ordersBefore = h.calls.listOrders;
      h.reply = { status: 'ok', session: OTHER };
      await returnToTab();
      await waitFor(() => expect(h.calls.listOrders).toBeGreaterThan(ordersBefore));
      await waitFor(() =>
        expect(banner().textContent).toContain('Betreiber-Zugriff auf Imbiss Probe (erfunden).'),
      );

      await act(async () => end.resolve(outcome));

      expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
      expect(window.location.pathname.startsWith('/zugriff/')).toBe(false);
      expect(banner().textContent).toContain('Betreiber-Zugriff auf Imbiss Probe (erfunden).');
      expect(banner().textContent).not.toMatch(/hat nicht geklappt/);
      // Der neuere Zugriff lässt sich danach selbst beenden.
      h.endReply = { status: 'ended' };
      fireEvent.click(within(banner()).getByRole('button', END));
      await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
      expect(h.ends.count).toBe(2);
    },
  );
});

describe('Betreiber-Sitzung in einem Tab, der als Restaurant lief', () => {
  const PERSON: SessionInfo = {
    user: {
      user_id: '11111111-1111-4111-8111-111111111111',
      display_name: 'Aushilfe Alex (erfunden)',
      role: 'annahme',
    },
    signed_in_at: '2026-10-06T10:00:00.000Z',
    tenant_id: OPERATOR.tenant_id,
    restaurant: { name: RESTAURANT },
    timezone: 'Europe/Berlin',
    business_day: '2026-10-06',
    server_time: '2026-10-06T10:05:00.000Z',
  };

  it('lädt die Seite neu, statt mit Entwürfen und Stand in den Zugriff zu wechseln', async () => {
    const reloadPage = vi.fn<() => void>();
    const h = renderApp({ session: PERSON, mark: false, extra: { reloadPage } });
    await findOverview();
    expect(screen.queryByRole('region', BANNER)).toBeNull();
    h.reply = { status: 'ok', session: OPERATOR };

    await returnToTab();

    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', BANNER)).toBeNull();
  });

  it('lädt beim ersten Start ohne Merker nicht neu', async () => {
    const reloadPage = vi.fn<() => void>();
    renderApp({ mark: false, extra: { reloadPage } });

    await findOverview();
    expect(banner()).toBeDefined();
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

// Umgekehrt: Der Tab startete im Zugriff (mit Merker, also ohne Ablage, Service Worker und Meldeweg). Meldet sich in
// einem anderen Tab eine Person an, löscht der Server Merker und Zugriffs-Cookie. Erst ein neuer Start richtet für
// das Restaurant wieder ein, was der Zugriff weggelassen hat.
describe('Personen-Sitzung in einem Tab, der im Betreiber-Zugriff lief', () => {
  const PERSON: SessionInfo = {
    user: {
      user_id: '22222222-2222-4222-8222-222222222222',
      display_name: 'Aushilfe Kim (erfunden)',
      role: 'annahme',
    },
    signed_in_at: '2026-10-06T10:10:00.000Z',
    tenant_id: OPERATOR.tenant_id,
    restaurant: { name: RESTAURANT },
    timezone: 'Europe/Berlin',
    business_day: '2026-10-06',
    server_time: '2026-10-06T10:15:00.000Z',
  };

  it('lädt die Seite genau einmal neu, wenn der Merker inzwischen fehlt', async () => {
    const reloadPage = vi.fn<() => void>();
    let markSet = true;
    const h = renderApp({ extra: { reloadPage, readStaffAccessMark: () => markSet } });
    await findOverview();
    expect(banner()).toBeDefined();
    markSet = false;
    h.reply = { status: 'ok', session: PERSON };

    await returnToTab();

    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
    await returnToTab();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  // Der Server weist „Zugriff beenden“ mit 403 ab, wenn der Browser nur noch das Cookie einer Person trägt: Dieser
  // Browser ist nicht mehr im Zugriff, ein erneuter Versuch scheiterte gleich. Das Fenster wechselt nicht still in die
  // App dieser Person (ADR 0075, Nachtrag 2026-12-25).
  it('sagt, dass das Fenster nicht mehr gilt, wenn beim Beenden im Browser eine Person angemeldet ist', async () => {
    const reloadPage = vi.fn<() => void>();
    const h = renderApp({ extra: { reloadPage } });
    await findOverview();
    const sessionsBefore = h.calls.getSession;
    h.endReply = { status: 'person_session' };
    h.reply = { status: 'ok', session: PERSON };

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Dieses Fenster gilt nicht mehr' });
    expect(screen.getByRole('link', { name: 'Neu laden und weiter' }).getAttribute('href')).toBe(
      '/',
    );
    expect(h.calls.getSession).toBe(sessionsBefore);
    expect(reloadPage).not.toHaveBeenCalled();
    expect(h.ends.count).toBe(1);
    expect(screen.queryByText(/hat nicht geklappt/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
  });

  it('lädt nicht neu, solange der Merker noch gesetzt ist, und läuft als Restaurant weiter', async () => {
    const reloadPage = vi.fn<() => void>();
    const h = renderApp({ extra: { reloadPage, readStaffAccessMark: () => true } });
    await findOverview();
    h.reply = { status: 'ok', session: PERSON };

    await returnToTab();

    await waitFor(() => expect(screen.queryByRole('region', BANNER)).toBeNull());
    await findOverview();
    await returnToTab();
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

describe('Betreiber-Zugriff: Aufräumen nach dem Ende', () => {
  it('räumt nach 401 einmal auf und wiederholt es nicht', async () => {
    const h = renderApp();
    await findOverview();
    h.reply = { status: 'unauthenticated' };
    h.endReply = { status: 'network' };

    await returnToTab();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(h.ends.count).toBe(1));
    await returnToTab();
    expect(h.ends.count).toBe(1);
  });

  it('räumt mit dem Merker auch auf, wenn schon der Start keine Sitzung findet', async () => {
    const h = renderApp({ session: null });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await waitFor(() => expect(h.ends.count).toBe(1));
  });

  it('räumt nach erfolgreichem oder schon erledigtem Beenden nicht noch einmal auf', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = { status: 'not_active' };

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await returnToTab();
    expect(h.ends.count).toBe(1);
  });

  it('räumt beim Neuladen der Seite nicht auf', async () => {
    const h = renderApp({ path: '/zugriff/abgelaufen' });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(h.ends.count).toBe(0);
  });

  it('verspricht auf der Seite nichts, was nach dem Aufräumen nicht stimmt', async () => {
    renderApp({ path: '/zugriff/abgelaufen' });

    const main = await screen.findByRole('main');
    expect(main.textContent).toContain('Zugriff beendet');
    expect(main.textContent).not.toMatch(/ist davon nichts gespeichert/);
  });
});

describe('Betreiber-Zugriff: Code in der Adresse', () => {
  it('nimmt einen Geräte-Code aus der Adresse, ohne ihn abzulegen', async () => {
    renderApp({ path: '/#token=geraet-aus-link-erfunden' });
    await findOverview();

    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain('geraet-aus-link-erfunden');
    expect(localStorage.length).toBe(0);
  });

  it('nimmt ein Einladungs-Token aus der Adresse, ohne es abzulegen', async () => {
    renderApp({ path: '/einladung#t=einladung-erfunden' });
    await screen.findByText(/endet spätestens/);

    expect(window.location.href).not.toContain('einladung-erfunden');
    expect(localStorage.length).toBe(0);
  });
});

describe('Betreiber-Zugriff: Verbindung wieder da', () => {
  function renderWithConnection() {
    const transport = createTransportSignal();
    const health = fakeHealth('reachable');
    const h = renderApp({
      extra: {
        transport,
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    return { h, health };
  }

  function fireWindow(type: 'offline' | 'online'): void {
    act(() => {
      window.dispatchEvent(new Event(type));
    });
  }

  it('zeigt nach der Rückkehr keinen Hinweis zum Nachtragen; die Ansage „Verbindung wieder da.“ genügt', async () => {
    const { health } = renderWithConnection();
    await findOverview();
    health.set('unreachable');
    fireWindow('offline');
    await screen.findByRole('group', { name: 'Keine Verbindung.' });
    health.set('reachable');

    fireWindow('online');

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Keine Verbindung.' })).toBeNull(),
    );
    const said = [...document.querySelectorAll('[role="status"], [aria-live]')].map(
      (region) => region.textContent,
    );
    expect(said).toContain('Verbindung wieder da.');
    expect(screen.queryByRole('button', { name: 'Übergaben nachgetragen' })).toBeNull();
    const notes = [...document.querySelectorAll('.note')].map((note) => note.textContent);
    expect(notes.filter((text) => text.includes('Verbindung wieder da'))).toEqual([]);
    expect(document.body.textContent).not.toMatch(/nachtragen/);
  });

  it('hält nach der Rückkehr keine neue App-Fassung auf: es gibt nichts nachzutragen', async () => {
    const workHolds = createWorkHolds();
    const health = fakeHealth('reachable');
    renderApp({
      extra: {
        workHolds,
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await findOverview();
    health.set('unreachable');
    fireWindow('offline');
    await screen.findByRole('group', { name: 'Keine Verbindung.' });
    health.set('reachable');

    fireWindow('online');

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Keine Verbindung.' })).toBeNull(),
    );
    expect(workHolds.isHeld()).toBe(false);
  });

  // Der Schritt „auf Papier aufnehmen“ ist eine Anweisung an das Personal; der Betreiber nimmt keine Bestellungen an.
  it('weist ohne Netz nicht an, Bestellungen auf Papier aufzunehmen; „Keine Verbindung.“ bleibt', async () => {
    const { health } = renderWithConnection();
    await findOverview();
    health.set('unreachable');
    fireWindow('offline');

    const note = await screen.findByRole('group', { name: 'Keine Verbindung.' });

    expect(note.textContent).toContain('Angezeigt ist der letzte geladene Stand.');
    expect(note.textContent).not.toMatch(/Papier/);
    expect(describedText(note)).not.toMatch(/Papier/);
    expect(within(note).queryByRole('list')).toBeNull();
  });

  it('nennt ohne Netz an den Befehlen den Grund des Zugriffs, nicht den Weg auf Papier', async () => {
    const { health } = renderWithConnection();
    await findOverview();
    health.set('unreachable');
    fireWindow('offline');
    await screen.findByRole('group', { name: 'Keine Verbindung.' });

    const lane = await screen.findByRole('region', { name: /^Quittieren/ });
    const acknowledge = within(lane).getByRole('button', { name: /^Quittieren/ });

    expect(acknowledge.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(acknowledge)).toContain(REASON);
    expect(describedText(acknowledge)).not.toMatch(/Statuswechsel gehen gerade nicht/);
  });
});

describe('Betreiber-Zugriff: „Zugriff beenden“ für alle erkennbar', () => {
  it('sagt während des Beendens, dass es läuft', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = new Promise<EndAccessResult>(() => undefined);

    fireEvent.click(within(banner()).getByRole('button', END));

    const running = await within(banner()).findByRole('button', { name: 'Wird beendet …' });
    expect(running.getAttribute('aria-disabled')).toBe('true');
    const status = within(banner()).getByRole('status');
    expect(status.textContent).toContain('Zugriff wird beendet');
  });

  it('nimmt die Meldung des Scheiterns beim Wechsel des Bereichs weg', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = { status: 'network' };
    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByText(/Zugriff beenden hat nicht geklappt/);

    fireEvent.click(screen.getByRole('button', { name: /Zum Inhaber-Bereich/ }));
    await screen.findByRole('heading', { name: 'Inhaber-Ansicht (Test)' });

    expect(banner().textContent).not.toMatch(/hat nicht geklappt/);
    expect(within(banner()).queryByRole('alert')).toBeNull();
  });

  it('nimmt die Meldung des Scheiterns mit einer aufgefrischten Sitzung weg', async () => {
    const h = renderApp();
    await findOverview();
    h.endReply = { status: 'network' };
    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByText(/Zugriff beenden hat nicht geklappt/);

    await returnToTab();

    await waitFor(() => expect(banner().textContent).not.toMatch(/hat nicht geklappt/));
  });

  it('stellt „Betreiber“ in der Leiste als Text dar, nicht wie einen Knopf', async () => {
    renderApp();
    await findOverview();

    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const who = within(nav).getByText('Betreiber');
    expect(who.closest('.btn')).toBeNull();
    expect(who.closest('.visually-hidden')).toBeNull();
  });
});

// Auf „Kundendaten“ liest die Seite beim Öffnen die Löschfristen. „Zugriff beenden“ lässt sie nicht neu lesen. Lädt
// die Seite noch, während das Beenden läuft, kennt der Server den Zugriff womöglich schon nicht mehr: Ihre 401 ist dann
// kein Ablauf, sondern die Folge des Beendens, und darf weder ein zweites Beenden noch „abgelaufen“ auslösen.
describe('Betreiber-Zugriff: „Zugriff beenden“ auf „Kundendaten“', () => {
  const SETTINGS: ReadRetentionOutcome = {
    status: 'ok',
    settings: { customer_entry_months: 24, order_customer_data_months: 18 },
  };

  function renderCustomers(
    options: {
      // Antworten auf das Lesen der Reihe nach; danach hat der Server den Zugriff schon beendet.
      readonly reads?: (ReadRetentionOutcome | Promise<ReadRetentionOutcome>)[];
      readonly extra?: Partial<AppProps>;
    } = {},
  ) {
    const answers = options.reads ?? [SETTINGS];
    const reads = { count: 0 };
    const retentionApi: OwnerRetentionApi = {
      read() {
        reads.count += 1;
        return Promise.resolve(answers.shift() ?? { status: 'session_expired' });
      },
      save: () => Promise.resolve({ status: 'unclear' }),
    };
    const customerDataApi: OwnerCustomerDataApi = {
      search: () => Promise.resolve({ status: 'failed' }),
      erase: () => Promise.resolve({ status: 'unclear' }),
    };
    const h = renderApp({
      path: '/inhaber/kundendaten',
      extra: {
        ownerRetentionApi: retentionApi,
        ownerCustomerDataApi: customerDataApi,
        ...options.extra,
      },
    });
    return { h, reads };
  }

  async function tapEnd(h: Harness): Promise<(result: EndAccessResult) => Promise<void>> {
    const end = deferred<EndAccessResult>();
    h.endReply = end.promise;
    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByRole('button', { name: 'Wird beendet …' });
    return (result) => act(async () => end.resolve(result));
  }

  async function customersShown(reads: { readonly count: number }): Promise<void> {
    await screen.findByRole('heading', { level: 1, name: 'Kundendaten' });
    await waitFor(() => expect(reads.count).toBe(1));
  }

  // Jede Adresse, die die App während des Tests setzt.
  function watchPaths(): string[] {
    const paths: string[] = [];
    const replace = window.history.replaceState.bind(window.history);
    vi.spyOn(window.history, 'replaceState').mockImplementation((data, unused, url) => {
      if (typeof url === 'string') paths.push(url);
      replace(data, unused, url);
    });
    return paths;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('schickt genau ein Beenden, liest die Seite dabei nicht neu und zeigt nie „abgelaufen“', async () => {
    const { h, reads } = renderCustomers();
    await customersShown(reads);
    const paths = watchPaths();

    const finish = await tapEnd(h);
    await act(async () => undefined);

    expect(reads.count).toBe(1);
    await finish({ status: 'ended' });
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(h.ends.count).toBe(1);
    expect(paths).not.toContain('/zugriff/abgelaufen');
  });

  it('nimmt die 401 einer Seite, die erst nach dem Tipp fertig lädt, nicht als Ablauf', async () => {
    const chunk = deferred<{ readonly default: typeof OwnerPages }>();
    const { h, reads } = renderCustomers({
      reads: [],
      extra: { loadOwnerShell: () => chunk.promise },
    });
    await screen.findByText(/endet spätestens/);
    const paths = watchPaths();
    const finish = await tapEnd(h);

    await act(async () => chunk.resolve({ default: OwnerPages }));
    await waitFor(() => expect(reads.count).toBe(1));
    await act(async () => undefined);

    expect(h.ends.count).toBe(1);
    expect(paths).not.toContain('/zugriff/abgelaufen');
    await finish({ status: 'ended' });
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(h.ends.count).toBe(1);
  });

  it('lässt „Zugriff beendet“ stehen, wenn die 401 der Seite erst nach dem Beenden ankommt', async () => {
    const late = deferred<ReadRetentionOutcome>();
    const { h, reads } = renderCustomers({ reads: [late.promise] });
    await screen.findByRole('heading', { level: 1, name: 'Kundendaten' });
    await waitFor(() => expect(reads.count).toBe(1));
    const finish = await tapEnd(h);
    await finish({ status: 'ended' });
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    const paths = watchPaths();

    await act(async () => late.resolve({ status: 'session_expired' }));

    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(paths).toEqual([]);
    expect(h.ends.count).toBe(1);
  });

  it('nimmt eine 401 während des Beendens nicht als Ablauf: kein zweites Beenden, kein „abgelaufen“', async () => {
    const { h, reads } = renderCustomers();
    await customersShown(reads);
    const paths = watchPaths();
    const finish = await tapEnd(h);
    h.reply = { status: 'unauthenticated' };

    await returnToTab();

    expect(h.ends.count).toBe(1);
    expect(paths).not.toContain('/zugriff/abgelaufen');
    await finish({ status: 'ended' });
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(h.ends.count).toBe(1);
  });

  it('nimmt nach einer 401 während des Beendens ein Scheitern als Ablauf, statt den Zugriff weiter zu zeigen', async () => {
    const { h, reads } = renderCustomers();
    await customersShown(reads);
    const finish = await tapEnd(h);
    h.reply = { status: 'unauthenticated' };
    await returnToTab();

    await finish({ status: 'network' });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(window.location.pathname).toBe('/zugriff/abgelaufen');
  });
});

// Ein gesperrter Knopf öffnet nichts; er kündigt deshalb auch kein Blatt an (`aria-haspopup`).
describe('Betreiber-Zugriff: gesperrte Knöpfe kündigen kein Blatt an', () => {
  function lockedWithPopup(scope: HTMLElement): string[] {
    return [...scope.querySelectorAll('[aria-disabled="true"][aria-haspopup]')].map(
      (element) => element.textContent,
    );
  }

  it('in Zeile, Jetzt-Leiste und Detailblatt', async () => {
    renderApp();
    await findOverview();
    await screen.findByRole('button', { name: 'Bestellung 0512 öffnen' });
    expect(lockedWithPopup(document.body)).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung 0512 öffnen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 0512' });
    await within(sheet).findByRole('list', { name: 'Positionen' });

    const locked = sheet.querySelectorAll('[aria-disabled="true"]');
    expect(locked.length).toBeGreaterThan(2);
    expect(lockedWithPopup(sheet)).toEqual([]);
  });
});
