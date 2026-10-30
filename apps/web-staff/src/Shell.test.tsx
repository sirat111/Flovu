import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  DoneOrderListItem,
  OpenOrderListItem,
  OrderListView,
  SessionInfo,
  UserRole,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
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

// Angemeldete Hülle der Annahme (Prototyp annahme-uebersicht): Kopf wie `header.top` mit Wortmarke,
// Restaurant · Geschäftstag · Uhrzeit und rechts „Neue Bestellung“ mit Lieferung, Abholung und
// Mitnehmen (die Seite selbst prüft Shell.new-order.test.tsx); im Hauptbereich die Übersicht; darunter der Fuß „Erledigt heute: N · alle von
// heute ansehen“ (Verweis auf die Seite „Heute“); unten die Navigationsleiste mit der angemeldeten
// Person, über die abgemeldet wird. Alle Werte kommen aus der Sitzung bzw. vom Server; Zeiten in der
// Zeitzone des Restaurants. Meldet die Übersicht eine abgelaufene Sitzung, gibt die Hülle das über
// `onSessionExpired` nach oben.

const BUSINESS_DAY = '2026-10-06';

function session(overrides: Partial<SessionInfo> = {}, role: UserRole = 'annahme'): SessionInfo {
  return {
    user: {
      user_id: '11111111-1111-4111-8111-111111111111',
      display_name: 'Aushilfe Alex (erfunden)',
      role,
    },
    signed_in_at: '2026-10-06T10:00:00.000Z', // 12:00 Europe/Berlin
    restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
    timezone: 'Europe/Berlin',
    business_day: BUSINESS_DAY, // ein Dienstag
    server_time: '2026-10-06T10:05:00.000Z', // 12:05 Europe/Berlin
    ...overrides,
  };
}

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0d0d0d0d-0d0d-4d0d-8d0d-${String(idCounter).padStart(12, '0')}`;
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

function openList(orders: readonly OpenOrderListItem[]): ListOrdersResult {
  return {
    status: 'ok',
    view: 'open',
    list: { orders: [...orders], incomplete: [], truncated: false },
  };
}

function doneList(orders: readonly DoneOrderListItem[]): ListOrdersResult {
  return {
    status: 'ok',
    view: 'done',
    list: { orders: [...orders], incomplete: [], truncated: false },
  };
}

interface Answers {
  readonly open?: ListOrdersResult;
  readonly done?: ListOrdersResult;
}

function makeApi(answers: Answers): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
} {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      views.push(view);
      return view === 'open' ? (answers.open ?? openList([])) : (answers.done ?? doneList([]));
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
  return { api, views };
}

interface RenderOpts {
  readonly session?: SessionInfo;
  readonly answers?: Answers;
  readonly onSessionExpired?: () => void;
  readonly onSwitchPerson?: () => void;
}

// Diese Datei bleibt in der Übersicht; die Seite „Heute“ prüft Shell.today.test.tsx.
const dayOrdersApi: DayOrdersApi = {
  async listDayOrders() {
    return { status: 'error' };
  },
};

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
  const { api, views } = makeApi(opts.answers ?? {});
  render(
    <ShellWithDrafts
      session={opts.session ?? session()}
      ordersApi={api}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={offlineNewOrderApi}
      onSwitchPerson={opts.onSwitchPerson ?? (() => undefined)}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
  return { views };
}

// Wartet, bis beide Listen abgerufen und ihre Antworten verarbeitet sind.
async function settled(views: readonly OrderListView[]): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });
  await waitFor(() => expect(views).toContain('done'));
  await act(async () => {
    await Promise.resolve();
  });
}

function metaLine(): string {
  const banner = screen.getByRole('banner');
  const name = within(banner).getByText('Pizzeria Vorführung (erfunden)');
  return name.parentElement?.textContent ?? '';
}

const NEW_ORDER_TYPES = [/Lieferung/, /Abholung/, /Mitnehmen/] as const;

describe('Shell: Kopf', () => {
  it('zeigt die Wortmarke und nennt Vorlesern die Oberfläche', () => {
    renderShell();
    expect(screen.getByRole('banner').textContent ?? '').toContain('fluvo, Annahme');
  });

  it('hebt den Restaurantnamen hervor', () => {
    renderShell();
    const name = within(screen.getByRole('banner')).getByText('Pizzeria Vorführung (erfunden)');
    expect(name.tagName).toBe('B');
  });

  it('zeigt „Restaurant · Geschäftstag · Uhrzeit" in einer Zeile', () => {
    renderShell();
    expect(metaLine()).toMatch(
      /^Pizzeria Vorführung \(erfunden\)\s*·\s*Di\.?,?\s*6\.10\.\s*·\s*12:05$/,
    );
  });

  it('nimmt die Uhrzeit aus server_time in der Zeitzone des Restaurants, nicht der des Geräts', () => {
    // 10:05 UTC ist in New York (Sommerzeit) 06:05.
    renderShell({ session: session({ timezone: 'America/New_York' }) });
    expect(metaLine()).toMatch(/·\s*06:05$/);
  });

  it('nimmt die Uhrzeit aus der Sitzung, nicht aus der Uhr des Geräts', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-06T19:45:00.000Z'));
      renderShell();
      expect(metaLine()).toMatch(/·\s*12:05$/);
      expect(metaLine()).not.toContain('21:45');
    } finally {
      vi.useRealTimers();
    }
  });

  it('verschiebt den Geschäftstag nicht über die Zeitzone (Kalenderdatum bleibt)', () => {
    // Ein reines Datum darf in einer Zeitzone westlich von UTC nicht auf den Vortag rutschen.
    renderShell({ session: session({ timezone: 'America/New_York' }) });
    const text = metaLine();
    expect(text).toMatch(/Di\.?,?\s*6\.10\./);
    expect(text).not.toMatch(/5\.10\./);
  });

  it('bietet rechts die Gruppe „Neue Bestellung" mit Lieferung, Abholung und Mitnehmen an', () => {
    renderShell();
    const group = within(screen.getByRole('banner')).getByRole('group', {
      name: 'Neue Bestellung',
    });
    const buttons = within(group).getAllByRole('button');
    expect(buttons).toHaveLength(3);
    NEW_ORDER_TYPES.forEach((label, index) => {
      expect(buttons[index]?.textContent ?? '').toMatch(label);
    });
  });

  for (const label of NEW_ORDER_TYPES) {
    it(`bietet „${label.source}" als echten Knopf ohne „Bald" an`, () => {
      renderShell();
      const group = screen.getByRole('group', { name: 'Neue Bestellung' });
      const button = within(group).getByRole('button', { name: label });

      expect(button.textContent ?? '').not.toContain('Bald');
      expect(button.getAttribute('aria-describedby')).toBeNull();
    });
  }

  it('zeigt die angemeldete Person nicht im Kopf', () => {
    renderShell();
    expect(screen.getByRole('banner').textContent ?? '').not.toContain('Aushilfe Alex (erfunden)');
  });

  it('hat im Kopf keinen Abmelden-Knopf', () => {
    renderShell();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: /Abmelden/i }),
    ).toBeNull();
  });

  it('hat keinen Hell/Dunkel-Knopf (das Thema gehört in die Einstellungen)', () => {
    renderShell();
    expect(screen.queryByRole('button', { name: /^(Hell|Dunkel)$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /hell|dunkel|thema/i })).toBeNull();
  });
});

describe('Shell: Navigation', () => {
  const roles: readonly UserRole[] = ['annahme', 'owner'];
  for (const role of roles) {
    it(`zeigt für die Rolle ${role} die Ansicht „Bestellungen" als aktuelle Seite`, () => {
      renderShell({ session: session({}, role) });
      const nav = screen.getByRole('navigation', { name: 'Ansichten' });
      const link = within(nav).getByRole('link', { name: 'Bestellungen' });
      expect(link.getAttribute('aria-current')).toBe('page');
      expect(within(nav).getAllByRole('link')).toHaveLength(2);
    });
  }

  it('nennt die angemeldete Person in der Leiste mit „seit" in der Zeitzone des Restaurants', () => {
    renderShell();
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const person = within(nav).getByRole('button', { name: /Aushilfe Alex \(erfunden\)/ });
    expect(person.textContent ?? '').toMatch(/angemeldet seit\s*12:00/);
  });

  it('nimmt „seit" aus der Zeitzone der Sitzung, nicht der des Geräts', () => {
    // 10:00 UTC ist in New York (Sommerzeit) 06:00.
    renderShell({ session: session({ timezone: 'America/New_York' }) });
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const person = within(nav).getByRole('button', { name: /Aushilfe Alex \(erfunden\)/ });
    expect(person.textContent ?? '').toMatch(/angemeldet seit\s*06:00/);
  });

  it('öffnet über die Person in der Leiste den Personenwechsel', () => {
    const onSwitchPerson = vi.fn();
    renderShell({ onSwitchPerson });
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });

    fireEvent.click(within(nav).getByRole('button', { name: /Aushilfe Alex \(erfunden\)/ }));

    expect(onSwitchPerson).toHaveBeenCalledTimes(1);
  });
});

describe('Shell: Fuß „Erledigt heute"', () => {
  it('zeigt „Erledigt heute: N · alle von heute ansehen" mit N erledigten', async () => {
    const { views } = renderShell({
      answers: {
        open: openList([openOrder('2001'), openOrder('2002')]),
        done: doneList([doneOrder('1901'), doneOrder('1902'), doneOrder('1903')]),
      },
    });
    await settled(views);

    const foot = screen.getByRole('link', {
      name: /Erledigt heute: 3 · alle von heute ansehen/,
    });
    expect(foot.textContent ?? '').not.toContain('Bald');
  });

  it('verweist im Fuß als Link auf die Seite „Heute"', async () => {
    const { views } = renderShell({
      answers: { open: openList([openOrder('2001')]), done: doneList([doneOrder('1901')]) },
    });
    await settled(views);

    const foot = screen.getByRole('link', { name: /Erledigt heute: 1 · alle von heute/ });
    expect(foot.getAttribute('href')).toBe('/heute');
    expect(screen.queryByRole('button', { name: /Erledigt heute/ })).toBeNull();
  });

  it('zeigt keinen Fuß-Link, wenn heute noch nichts erledigt ist', async () => {
    const { views } = renderShell({
      answers: { open: openList([openOrder('2001')]), done: doneList([]) },
    });
    await settled(views);

    expect(screen.queryByRole('button', { name: /Erledigt heute/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Erledigt heute/ })).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(/Erledigt heute/);
  });

  it('zeigt keine Zahl, wenn die erledigte Liste nicht geladen werden kann', async () => {
    const { views } = renderShell({
      answers: { open: openList([openOrder('2001')]), done: { status: 'network' } },
    });
    await settled(views);

    expect(document.body.textContent ?? '').not.toMatch(/Erledigt heute/);
    expect(screen.getByRole('main').textContent ?? '').toContain('2001');
  });
});

describe('Shell: Detail-Blatt', () => {
  it('macht Kopf und Navigationsleiste inert, solange das Blatt offen ist', async () => {
    const { views } = renderShell({ answers: { open: openList([openOrder('2001')]) } });
    await settled(views);

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung 2001 öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 2001' });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('banner').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('navigation', { name: 'Ansichten' }).closest('[inert]')).not.toBeNull();
    expect(dialog.closest('[inert]')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('banner').closest('[inert]')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Ansichten' }).closest('[inert]')).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});

describe('Shell: Rückfrage vor dem Beenden', () => {
  it('macht Kopf und Navigationsleiste inert, solange die Rückfrage offen ist', async () => {
    const { views } = renderShell({ answers: { open: openList([openOrder('2001')]) } });
    await settled(views);

    fireEvent.click(screen.getByRole('button', { name: /^Abgeholt\b.*2001/ }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Bestellung 2001 als abgeholt beenden?',
    });

    expect(screen.getByRole('banner').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('navigation', { name: 'Ansichten' }).closest('[inert]')).not.toBeNull();
    expect(dialog.closest('[inert]')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('banner').closest('[inert]')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Ansichten' }).closest('[inert]')).toBeNull();
  });
});

describe('Shell: Übersicht', () => {
  it('hat genau einen Hauptbereich und genau eine Hauptüberschrift', async () => {
    renderShell();
    await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('nennt den Inhalt in der Hauptüberschrift „Offene Bestellungen", auch mit Blatt und Rückfrage', async () => {
    const { views } = renderShell({ answers: { open: openList([openOrder('2001')]) } });
    await settled(views);
    const only = () => screen.getAllByRole('heading', { level: 1, hidden: true });

    expect(only().map((h) => h.textContent)).toEqual(['Offene Bestellungen']);
    fireEvent.click(screen.getByRole('button', { name: /^Abgeholt\b.*2001/ }));
    await screen.findByRole('alertdialog');
    expect(only().map((h) => h.textContent)).toEqual(['Offene Bestellungen']);
  });

  it('bindet die Übersicht ein und lädt die offenen und die erledigten Bestellungen', async () => {
    const { views } = renderShell();
    const main = screen.getByRole('main');
    expect(
      await within(main).findByRole('heading', { level: 2, name: /^Lieferungen/ }),
    ).toBeDefined();
    expect(
      within(main).getByRole('heading', { level: 2, name: /^Abholung (&|und) Mitnehmen/ }),
    ).toBeDefined();
    await waitFor(() => expect([...views].sort()).toEqual(['done', 'open']));
  });

  it('meldet eine abgelaufene Sitzung der Übersicht über onSessionExpired', async () => {
    const onSessionExpired = vi.fn();
    renderShell({ answers: { open: { status: 'session_expired' } }, onSessionExpired });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('Shell: Verbindung in der Übersicht', () => {
  // Erst die Liste, danach scheitert jedes Neuladen ohne Netz.
  function failingAfterFirst(): { readonly api: OrdersApi; readonly openCalls: () => number } {
    const base = makeApi({ open: openList([openOrder('2101')]) }).api;
    let openCalls = 0;
    const api: OrdersApi = {
      ...base,
      async listOrders(view: OrderListView) {
        if (view === 'done') return doneList([]);
        openCalls += 1;
        return openCalls === 1 ? openList([openOrder('2101')]) : { status: 'network' };
      },
    };
    return { api, openCalls: () => openCalls };
  }

  function staleTitles(): string[] {
    return [...document.querySelectorAll('main .note b')]
      .map((el) => el.textContent ?? '')
      .filter((text) => / — Stand von /.test(text));
  }

  it('reicht ihren Verbindungszustand an die Übersicht weiter', async () => {
    const { api, openCalls } = failingAfterFirst();
    const shellWith = (connection: 'checking' | 'online') => (
      <ShellWithDrafts
        session={session()}
        ordersApi={api}
        dayOrdersApi={dayOrdersApi}
        newOrderApi={offlineNewOrderApi}
        connection={connection}
        outageSayDelayMs={0}
        onSwitchPerson={() => undefined}
        onSessionExpired={() => undefined}
      />
    );
    const { rerender } = render(shellWith('checking'));
    await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(openCalls()).toBe(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Während der Prüfung schweigt die Übersicht zum gescheiterten Neuladen.
    expect(staleTitles()).toEqual([]);

    rerender(shellWith('online'));

    expect(staleTitles()).toHaveLength(1);
    expect(staleTitles()[0]).toMatch(/^Keine Verbindung — Stand von \d{2}:\d{2}$/);
  });
});
