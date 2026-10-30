import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DayOrderListItem,
  DoneOrderListItem,
  OpenOrderListItem,
  OrderListView,
  SessionInfo,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListDayOrdersResult,
  ListOrdersResult,
  OrdersApi,
  OrderCommandResult,
} from './api/orders';
import type { NewOrderApi } from './api/new-order';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';

// Testhilfe: die Hülle mit eigenem Entwurfsspeicher, wie ihn in der App die App hält.
function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

// Zwei Ansichten in der angemeldeten Hülle (ADR 0034: kein Router): die Übersicht unter `/` und die
// Seite „Heute" unter `/heute`. Die Ansicht folgt der Adresse; der Wechsel über die Leiste oder den Fuß
// der Übersicht schreibt die Adresse per `pushState` (kein Neuladen), die Zurück-Taste (`popstate`)
// führt zurück. Nach jedem Wechsel steht der Fokus auf der Hauptüberschrift der neuen Ansicht, damit
// Vorleser ihn ansagen. Kopf und Leiste bleiben in beiden Ansichten. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: BUSINESS_DAY,
  server_time: '2026-10-06T10:05:00.000Z',
};

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0e1e0e1e-0e1e-4e1e-8e1e-${String(idCounter).padStart(12, '0')}`;
}

function openOrder(orderNumber: string): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T09:30:00.000Z',
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    delivery_address: null,
  };
}

function doneOrder(orderNumber: string): DoneOrderListItem {
  return {
    ...openOrder(orderNumber),
    status: 'handed_over',
    ended_at: '2026-10-06T09:50:00.000Z',
    reason_code: null,
  };
}

function dayOrder(orderNumber: string): DayOrderListItem {
  return { ...doneOrder(orderNumber) };
}

interface Answers {
  readonly open?: readonly OpenOrderListItem[];
  readonly done?: readonly DoneOrderListItem[];
  readonly day?: ListDayOrdersResult;
}

function makeApis(answers: Answers = {}) {
  const views: OrderListView[] = [];
  let dayCalls = 0;
  const ordersApi: OrdersApi = {
    async listOrders(view: OrderListView): Promise<ListOrdersResult> {
      views.push(view);
      if (view === 'open') {
        const orders = [...(answers.open ?? [])];
        return { status: 'ok', view, list: { orders, incomplete: [], truncated: false } };
      }
      const orders = [...(answers.done ?? [])];
      return { status: 'ok', view: 'done', list: { orders, incomplete: [], truncated: false } };
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async acknowledgeOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  const dayOrdersApi: DayOrdersApi = {
    async listDayOrders() {
      dayCalls += 1;
      return (
        answers.day ?? {
          status: 'ok',
          list: {
            orders: [dayOrder('7001')],
            incomplete: [],
            truncated: false,
            business_date: BUSINESS_DAY,
          },
        }
      );
    },
  };
  return { ordersApi, dayOrdersApi, views, dayCalls: () => dayCalls };
}

interface RenderOpts {
  readonly answers?: Answers;
  readonly onSessionExpired?: () => void;
  readonly headingRef?: ReturnType<typeof createRef<HTMLHeadingElement>>;
}

// Diese Datei öffnet die Seite „Neue Bestellung“ nicht; ihre Lesewege bleiben ohne Netz.
const offlineNewOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'network' };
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
  // Diese Tests legen nichts an.
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

function renderShell(opts: RenderOpts = {}) {
  const apis = makeApis(opts.answers);
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      newOrderApi={offlineNewOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
      {...(opts.headingRef !== undefined ? { headingRef: opts.headingRef } : {})}
    />,
  );
  return apis;
}

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Ansichten' });
}

function navLink(name: 'Bestellungen' | 'Heute'): HTMLElement {
  return within(nav()).getByRole('link', { name });
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });
}

async function todayReady(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
  await screen.findByRole('table');
  return heading;
}

function h1Texts(): string[] {
  return screen
    .getAllByRole('heading', { level: 1, hidden: true })
    .map((h) => (h.textContent ?? '').trim());
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Shell: Wechsel zur Seite „Heute"', () => {
  it('wechselt über „Heute" in der Leiste ohne Neuladen und schreibt /heute in die Adresse', async () => {
    const { dayCalls } = renderShell();
    await overviewReady();

    const notPrevented = fireEvent.click(navLink('Heute'));

    expect(notPrevented).toBe(false);
    await todayReady();
    expect(window.location.pathname).toBe('/heute');
    expect(dayCalls()).toBe(1);
  });

  it('markiert nach dem Wechsel nur „Heute" als aktuelle Seite', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(navLink('Heute'));
    await todayReady();

    expect(navLink('Heute').getAttribute('aria-current')).toBe('page');
    expect(navLink('Bestellungen').getAttribute('aria-current')).toBeNull();
  });

  it('setzt nach dem Wechsel den Fokus auf die Hauptüberschrift „Bestellungen heute"', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(navLink('Heute'));
    const heading = await todayReady();

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('zeigt auf „Heute" genau eine Hauptüberschrift und nicht die Spalten der Übersicht', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(navLink('Heute'));
    await todayReady();

    expect(h1Texts()).toEqual(['Bestellungen heute']);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.queryByRole('heading', { level: 2, name: /^Lieferungen/ })).toBeNull();
  });

  it('behält auf „Heute" den Kopf mit dem Restaurant und die Leiste', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(navLink('Heute'));
    await todayReady();

    expect(screen.getByRole('banner').textContent ?? '').toContain(
      'Pizzeria Vorführung (erfunden)',
    );
    expect(nav()).toBeDefined();
  });

  it('führt über den Fuß der Übersicht zur Seite „Heute", ohne Neuladen', async () => {
    const { views } = renderShell({
      answers: { open: [openOrder('2001')], done: [doneOrder('1901')] },
    });
    await overviewReady();
    await waitFor(() => expect(views).toContain('done'));
    const foot = await screen.findByRole('link', {
      name: /Erledigt heute: 1 · alle von heute ansehen/,
    });

    const notPrevented = fireEvent.click(foot);

    expect(notPrevented).toBe(false);
    const heading = await todayReady();
    expect(window.location.pathname).toBe('/heute');
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

describe('Shell: zurück zur Übersicht', () => {
  it('führt über „Bestellungen" ohne Neuladen zurück, schreibt / und setzt den Fokus auf die Überschrift', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(navLink('Heute'));
    await todayReady();

    const notPrevented = fireEvent.click(navLink('Bestellungen'));

    expect(notPrevented).toBe(false);
    await overviewReady();
    expect(window.location.pathname).toBe('/');
    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'Offene Bestellungen',
      hidden: true,
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(navLink('Bestellungen').getAttribute('aria-current')).toBe('page');
    expect(navLink('Heute').getAttribute('aria-current')).toBeNull();
  });

  it('folgt der Zurück-Taste (popstate) von /heute zur Übersicht', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(navLink('Heute'));
    await todayReady();

    // Was der Browser bei „Zurück" tut: die Adresse ist wieder / und popstate wird ausgelöst.
    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });

    await overviewReady();
    expect(h1Texts()).toEqual(['Offene Bestellungen']);
    expect(navLink('Bestellungen').getAttribute('aria-current')).toBe('page');
  });

  it('folgt der Vor-Taste (popstate) von / wieder zu „Heute"', async () => {
    const { dayCalls } = renderShell();
    await overviewReady();

    act(() => {
      window.history.replaceState(null, '', '/heute');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });

    await todayReady();
    expect(navLink('Heute').getAttribute('aria-current')).toBe('page');
    expect(dayCalls()).toBe(1);
  });

  it('bleibt bei popstate mit ?order= auf / in der Übersicht', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(navLink('Heute'));
    await todayReady();

    act(() => {
      window.history.replaceState(null, '', '/?order=not-a-uuid');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });

    await overviewReady();
    expect(h1Texts()).toEqual(['Offene Bestellungen']);
  });
});

describe('Shell: Start auf /heute', () => {
  it('zeigt beim Öffnen von /heute direkt die Seite „Heute" (Neuladen behält die Ansicht)', async () => {
    window.history.replaceState(null, '', '/heute');
    const { dayCalls } = renderShell();

    await todayReady();
    expect(navLink('Heute').getAttribute('aria-current')).toBe('page');
    expect(dayCalls()).toBe(1);
    expect(window.location.pathname).toBe('/heute');
  });

  it('hängt die Überschrift-Referenz der App an die Überschrift der aktiven Ansicht', async () => {
    window.history.replaceState(null, '', '/heute');
    const headingRef = createRef<HTMLHeadingElement>();
    renderShell({ headingRef });

    await todayReady();
    expect(headingRef.current?.textContent).toBe('Bestellungen heute');
  });

  it('meldet eine abgelaufene Sitzung der Seite „Heute" über onSessionExpired', async () => {
    window.history.replaceState(null, '', '/heute');
    const onSessionExpired = vi.fn();
    renderShell({ answers: { day: { status: 'session_expired' } }, onSessionExpired });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('ruft auf „Heute" die Listen der Übersicht nicht ab', async () => {
    window.history.replaceState(null, '', '/heute');
    const { views } = renderShell();

    await todayReady();
    expect(views).toEqual([]);
  });
});

function chromeInert(): { readonly header: boolean; readonly nav: boolean } {
  return {
    header: screen.getByRole('banner').closest('[inert]') !== null,
    nav: nav().closest('[inert]') !== null,
  };
}

function popTo(path: string): void {
  act(() => {
    window.history.replaceState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  });
}

describe('Shell: Blatt der Übersicht und Wechsel über die Adresse', () => {
  it('lässt Kopf und Leiste nicht inert, wenn die Vor-Taste mit offenem Blatt zu „Heute“ führt', async () => {
    window.history.replaceState(null, '', `/?order=${nextId()}`);
    renderShell();
    await screen.findByRole('dialog');
    await waitFor(() => expect(chromeInert()).toEqual({ header: true, nav: true }));

    popTo('/heute');

    await todayReady();
    expect(chromeInert()).toEqual({ header: false, nav: false });
  });

  it('macht Kopf und Leiste wieder inert, wenn die Zurück-Taste das Blatt erneut öffnet', async () => {
    const id = nextId();
    window.history.replaceState(null, '', `/?order=${id}`);
    renderShell();
    await screen.findByRole('dialog');
    popTo('/heute');
    await todayReady();

    popTo(`/?order=${id}`);

    expect(await screen.findByRole('dialog')).toBeDefined();
    await waitFor(() => expect(chromeInert()).toEqual({ header: true, nav: true }));
  });

  it('lässt nichts inert, wenn die Adresse danach auf / ohne Blatt steht', async () => {
    window.history.replaceState(null, '', `/?order=${nextId()}`);
    renderShell();
    await screen.findByRole('dialog');

    popTo('/');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(chromeInert()).toEqual({ header: false, nav: false });
  });
});

describe('Shell: Fokus und Titel nach einem Wechsel', () => {
  it('setzt den Fokus nach popstate auf die Hauptüberschrift der neuen Ansicht', async () => {
    renderShell();
    await overviewReady();

    popTo('/heute');
    const heading = await todayReady();
    await waitFor(() => expect(document.activeElement).toBe(heading));

    popTo('/');
    await overviewReady();
    const overviewHeading = screen.getByRole('heading', {
      level: 1,
      name: 'Offene Bestellungen',
      hidden: true,
    });
    await waitFor(() => expect(document.activeElement).toBe(overviewHeading));
  });

  it('nennt die Ansicht im Titel des Tabs', async () => {
    renderShell();
    await overviewReady();
    expect(document.title).toBe('Bestellungen · fluvo');

    fireEvent.click(navLink('Heute'));
    await todayReady();
    expect(document.title).toBe('Heute · fluvo');

    fireEvent.click(navLink('Bestellungen'));
    await overviewReady();
    expect(document.title).toBe('Bestellungen · fluvo');
  });

  it('lässt einen Klick mit Strg auf „Heute“ als gewöhnlichen Link stehen (neuer Tab)', async () => {
    renderShell();
    await overviewReady();

    const notPrevented = fireEvent.click(navLink('Heute'), { ctrlKey: true });

    expect(notPrevented).toBe(true);
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeNull();
  });
});

describe('Shell: Verbindung auf der Seite „Heute“', () => {
  const OUTAGE_TEXT =
    'Angezeigt ist der letzte geladene Stand. Neue Bestellungen auf Papier aufnehmen.';

  // Dieselben APIs über alle Neuzeichnungen: nur der Verbindungszustand wechselt.
  const apis = makeApis();
  function shellAt(connection: 'online' | 'offline' | 'degraded') {
    return (
      <ShellWithDrafts
        session={SESSION}
        ordersApi={apis.ordersApi}
        dayOrdersApi={apis.dayOrdersApi}
        newOrderApi={offlineNewOrderApi}
        connection={connection}
        outageSayDelayMs={0}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => undefined}
      />
    );
  }

  function todayPage(): HTMLElement {
    const main = document.querySelector('main.day');
    if (!(main instanceof HTMLElement)) throw new Error('Seite „Heute“ nicht zu sehen');
    return main;
  }

  it('reicht ihren Verbindungszustand an die Seite „Heute“ weiter', async () => {
    window.history.replaceState(null, '', '/heute');
    const { rerender } = render(shellAt('offline'));
    await todayReady();

    expect(within(todayPage()).getByText('Keine Verbindung.')).toBeDefined();
    expect(within(todayPage()).getByText(OUTAGE_TEXT)).toBeDefined();

    rerender(shellAt('degraded'));
    expect(within(todayPage()).getByText('Server gestört.')).toBeDefined();

    rerender(shellAt('online'));
    expect(within(todayPage()).queryByText(OUTAGE_TEXT)).toBeNull();
    expect(within(todayPage()).getByRole('table').textContent ?? '').toContain('7001');
  });
});
