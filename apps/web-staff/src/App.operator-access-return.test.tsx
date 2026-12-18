import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OperatorSessionInfo } from '@fluvo/schemas';
import type { AuthApi, GetSessionResult } from './api/auth';
import type { DayOrdersApi, OrdersApi } from './api/orders';
import type { EndAccessResult, StaffAccessApi } from './api/staff-access';
import { App } from './App';
import { newOrderApi } from './area/area.test-support';
import { fakeCallbacksApi, listOf } from './callbacks/callback.test-support';
import type { AccessEndTimer } from './operator/use-operator-access';
import type { LoadOwnerShell } from './owner/OwnerArea';
import { fakeHealth } from '../test/health-doubles';

// Rückweg nach „Zugriff beenden“ (ADR 0075 Punkt 2): Beendet der Server den Zugriff (204) oder kennt er ihn schon nicht
// mehr (401), führt die App den Betreiber zur Seite des Kunden im Betreiber-Bereich zurück. Die Adresse nennt allein
// die Sitzungsabfrage; die App prüft sie vor der Nutzung noch einmal und nimmt nie eine aus Adresse, Speicher oder
// Eingabe. Fehlt sie oder besteht sie die Prüfung nicht, bleibt die Seite „Zugriff beendet“. Endet der Zugriff ohne
// den Knopf, gibt es keinen Rückweg. APIs hereingereicht, erfundene Testdaten, Hosts unter `.test`.

const TENANT = '0d0d0d0d-0000-4000-8000-00000000a095';
const OTHER_TENANT = '0d0d0d0d-0000-4000-8000-00000000b095';
const RETURN_URL = `https://betreiber.flovu.test/kunden/${TENANT}`;
const END = { name: 'Zugriff beenden' } as const;
const BANNER = { name: 'Betreiber-Zugriff' } as const;

const OPERATOR: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: TENANT,
  role: 'owner',
  restaurant: { name: 'Pizzeria Rückweg (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
  operator_return_url: RETURN_URL,
};

const { operator_return_url: _unused, ...WITHOUT_RETURN } = OPERATOR;

interface Harness {
  readonly ends: { count: number };
  readonly leaves: string[];
  // Pfad der App in dem Moment, in dem sie zur Kundenseite aufbricht.
  readonly pathsAtLeave: string[];
  reply: GetSessionResult;
  endReply: EndAccessResult | Promise<EndAccessResult>;
  readonly fireEndTimer: () => Promise<void>;
}

const NO_ORDERS: readonly OpenOrderListItem[] = [];

const loadOwnerShell: LoadOwnerShell = () =>
  Promise.resolve({
    default: () => (
      <main>
        <h1 tabIndex={-1}>Inhaber-Ansicht (Test)</h1>
      </main>
    ),
  });

function renderAccess(session: OperatorSessionInfo = OPERATOR, path = '/'): Harness {
  window.history.replaceState(null, '', path);
  let endTimerCallback: (() => void) | null = null;
  const h: Harness = {
    ends: { count: 0 },
    leaves: [],
    pathsAtLeave: [],
    reply: { status: 'ok', session },
    endReply: { status: 'ended' },
    fireEndTimer: async () => {
      const onEnd = endTimerCallback;
      if (onEnd === null) throw new Error('Kein Zeitgeber für das Ende');
      await act(async () => onEnd());
    },
  };
  const api: AuthApi = {
    getSession: async () => h.reply,
    listPeople: async () => ({ status: 'ok', people: [] }),
    login: async () => ({ status: 'invalid' }),
    logout: async () => ({ status: 'ok' }),
  };
  const ordersApi: OrdersApi = {
    listOrders: async (view) =>
      view === 'open'
        ? {
            status: 'ok',
            view,
            list: {
              orders: [...NO_ORDERS],
              incomplete: [],
              truncated: false,
              server_time: '2026-10-06T10:05:00.000Z',
              preorder_highlight_minutes: 30,
            },
          }
        : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } },
    advanceOrder: async () => ({ status: 'error' }),
    cancelOrder: async () => ({ status: 'error' }),
    acknowledgeOrder: async () => ({ status: 'error' }),
    completeDeliveryAddress: async () => ({ status: 'error' }),
    getOrderDetail: async () => ({ status: 'not_found' }),
  };
  const dayOrdersApi: DayOrdersApi = {
    listDayOrders: async () => ({
      status: 'ok',
      list: { orders: [], incomplete: [], truncated: false, business_date: '2026-10-06' },
    }),
  };
  const staffAccessApi: StaffAccessApi = {
    endAccess() {
      h.ends.count += 1;
      return Promise.resolve(h.endReply);
    },
  };
  const accessEndTimer: AccessEndTimer = (_delayMs, onEnd) => {
    endTimerCallback = onEnd;
    return () => {
      if (endTimerCallback === onEnd) endTimerCallback = null;
    };
  };
  render(
    <App
      api={api}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={newOrderApi}
      callbackTicketsApi={fakeCallbacksApi([listOf([])]).api}
      staffAccessApi={staffAccessApi}
      loadOwnerShell={loadOwnerShell}
      staffAccessMark
      healthApi={fakeHealth('reachable').api}
      sessionTicker={() => () => undefined}
      accessEndTimer={accessEndTimer}
      writeCookie={() => undefined}
      leaveTo={(url) => {
        h.pathsAtLeave.push(window.location.pathname);
        h.leaves.push(url);
      }}
    />,
  );
  return h;
}

function banner(): HTMLElement {
  return screen.getByRole('region', BANNER);
}

async function shown(): Promise<void> {
  await screen.findByRole('heading', { name: 'Offene Bestellungen' });
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Nach dem Tipp hat die App alle Antworten verarbeitet, wenn eine Seite des Endes oder der Rückweg steht.
async function settled(h: Harness): Promise<void> {
  await waitFor(() => expect(h.ends.count).toBeGreaterThan(0));
  await act(async () => undefined);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('Zugriff beenden: Rückweg zur Kundenseite', () => {
  it.each([
    ['beendet (204)', { status: 'ended' }],
    ['schon vorbei (401)', { status: 'not_active' }],
  ] as const)(
    'führt nach %s genau einmal zur Adresse des Servers',
    async (_label, outcome: EndAccessResult) => {
      const h = renderAccess();
      await shown();
      h.endReply = outcome;

      fireEvent.click(within(banner()).getByRole('button', END));

      await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));
      await act(async () => undefined);
      expect(h.leaves).toEqual([RETURN_URL]);
      expect(h.ends.count).toBe(1);
    },
  );

  it('führt erst nach der Antwort des Servers zurück, nicht schon beim Tipp', async () => {
    const h = renderAccess();
    await shown();
    const end = deferred<EndAccessResult>();
    h.endReply = end.promise;

    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByRole('button', { name: 'Wird beendet …' });

    expect(h.leaves).toEqual([]);
    await act(async () => end.resolve({ status: 'ended' }));
    expect(h.leaves).toEqual([RETURN_URL]);
  });

  it('löst bei einem Doppeltipp nur ein Beenden und einen Rückweg aus', async () => {
    const h = renderAccess();
    await shown();
    const end = deferred<EndAccessResult>();
    h.endReply = end.promise;
    const button = within(banner()).getByRole('button', END);

    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(within(banner()).getByRole('button', { name: 'Wird beendet …' }));
    await act(async () => end.resolve({ status: 'ended' }));

    expect(h.ends.count).toBe(1);
    expect(h.leaves).toEqual([RETURN_URL]);
  });

  it('nimmt die Adresse der aufgefrischten Sitzung desselben Zugriffs', async () => {
    const refreshed = `http://betreiber.localhost:3000/kunden/${TENANT}`;
    const h = renderAccess();
    await shown();
    h.reply = {
      status: 'ok',
      session: { ...OPERATOR, operator_return_url: refreshed },
    };
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => undefined);

    fireEvent.click(within(banner()).getByRole('button', END));

    await waitFor(() => expect(h.leaves).toEqual([refreshed]));
  });
});

describe('Zugriff beenden: ohne gültigen Rückweg die Seite „Zugriff beendet“', () => {
  it('bleibt ohne Adresse in der Sitzung auf „Zugriff beendet“', async () => {
    const h = renderAccess(WITHOUT_RETURN);
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);
    expect(window.location.pathname).toBe('/zugriff/beendet');
    expect(h.leaves).toEqual([]);
  });

  it.each([
    ['eine relative Adresse', `/kunden/${TENANT}`],
    ['ein anderes Schema', `javascript://betreiber.flovu.test/kunden/${TENANT}`],
    ['eine Abfrage', `${RETURN_URL}?weiter=https://fremd.test`],
    ['einen Anker', `${RETURN_URL}#oben`],
    ['Anmeldedaten', `https://jemand@betreiber.flovu.test/kunden/${TENANT}`],
    ['einen anderen Pfad', `https://betreiber.flovu.test/preise/${TENANT}`],
    ['die Seite eines anderen Restaurants', `https://betreiber.flovu.test/kunden/${OTHER_TENANT}`],
    ['leeren Text', ''],
  ])('folgt keiner Adresse mit %s', async (_label, url) => {
    const h = renderAccess({ ...OPERATOR, operator_return_url: url });
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);
    expect(h.leaves).toEqual([]);
  });

  it('nimmt keine Adresse aus der Adresszeile oder dem Browser-Speicher', async () => {
    const planted = `https://fremd.test/kunden/${TENANT}`;
    localStorage.setItem('operator_return_url', planted);
    sessionStorage.setItem('operator_return_url', planted);
    const h = renderAccess(
      WITHOUT_RETURN,
      `/?operator_return_url=${encodeURIComponent(planted)}#operator_return_url=${encodeURIComponent(planted)}`,
    );
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);
    expect(h.leaves).toEqual([]);
  });
});

describe('Zugriff beenden: kein Rückweg ohne Ende', () => {
  it('führt bei 403 (im Browser ist eine Person angemeldet) nicht zurück', async () => {
    const h = renderAccess();
    await shown();
    h.endReply = { status: 'person_session' };
    // Der Neustart liest die Sitzung neu; der neue Name im Balken zeigt, dass er gelaufen ist.
    h.reply = {
      status: 'ok',
      session: { ...OPERATOR, restaurant: { name: 'Pizzeria Neustart (erfunden)' } },
    };

    fireEvent.click(within(banner()).getByRole('button', END));
    await settled(h);
    await screen.findByText('Betreiber-Zugriff auf Pizzeria Neustart (erfunden)');
    await act(async () => undefined);

    expect(h.leaves).toEqual([]);
    expect(h.ends.count).toBe(1);
  });

  it.each([
    ['ohne Netz', { status: 'network' }],
    ['nach Zeitüberschreitung', { status: 'timeout' }],
    ['bei einem Fehler', { status: 'error' }],
  ] as const)(
    'führt %s nicht zurück; der Balken sagt es und der Knopf bleibt',
    async (_label, outcome: EndAccessResult) => {
      const h = renderAccess();
      await shown();
      h.endReply = outcome;

      fireEvent.click(within(banner()).getByRole('button', END));

      expect(await within(banner()).findByText(/Zugriff beenden hat nicht geklappt/)).toBeDefined();
      expect(h.leaves).toEqual([]);
      const button = within(banner()).getByRole('button', END);
      expect(button.getAttribute('aria-disabled')).toBeNull();
    },
  );

  it('führt nach einem Scheitern beim zweiten, erfolgreichen Tipp genau einmal zurück', async () => {
    const h = renderAccess();
    await shown();
    h.endReply = { status: 'network' };
    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByText(/Zugriff beenden hat nicht geklappt/);

    h.endReply = { status: 'ended' };
    fireEvent.click(within(banner()).getByRole('button', END));

    await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));
    expect(h.ends.count).toBe(2);
  });

  it('führt nach dem Ablauf ohne Tipp (401 bei der Rückkehr in den Tab) nicht zurück', async () => {
    const h = renderAccess();
    await shown();
    h.reply = { status: 'unauthenticated' };

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);
    expect(window.location.pathname).toBe('/zugriff/abgelaufen');
    expect(h.leaves).toEqual([]);
  });

  it('führt zum spätesten Ende ohne Tipp nicht zurück', async () => {
    const h = renderAccess();
    await shown();
    h.reply = { status: 'unauthenticated' };

    await h.fireEndTimer();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);
    expect(h.leaves).toEqual([]);
  });
});

describe('Zugriff beenden: nichts abgelegt, nichts geloggt', () => {
  it('legt die Adresse nirgends im Browser ab und schreibt sie in kein Log', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(...args);
      });
    }
    const h = renderAccess();
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));
    await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain('kunden');
    expect(window.location.href).not.toContain(RETURN_URL);
    expect(logged.map(String).join(' ')).not.toContain('kunden');
  });
});

// Bis die Kundenseite im Betreiber-Bereich geladen ist, steht kurz die eigene Seite da. Sie sagt, dass es zurückgeht,
// statt zum Schließen aufzufordern, und bietet dieselbe geprüfte Adresse als Link, falls der Wechsel ausbleibt.
const RETURNING = 'Es geht zurück in den Betreiber-Bereich.';
const RETURN_LINK = { name: 'Zur Seite des Betriebs im Betreiber-Bereich' } as const;

function mainText(): string {
  return screen.getByRole('main').textContent ?? '';
}

describe('Zugriff beenden: Seite vor dem Rückweg', () => {
  it.each([
    ['beendet (204)', { status: 'ended' }],
    ['schon vorbei (401)', { status: 'not_active' }],
  ] as const)(
    'sagt nach %s, dass es zurückgeht, mit Fokus, Titel und Link',
    async (_label, outcome: EndAccessResult) => {
      const h = renderAccess();
      await shown();
      h.endReply = outcome;

      fireEvent.click(within(banner()).getByRole('button', END));
      await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));

      const heading = screen.getByRole('heading', { level: 1, name: 'Zugriff beendet' });
      expect(document.activeElement).toBe(heading);
      expect(document.title).toBe('Zugriff beendet · flovu');
      expect(mainText()).toContain(RETURNING);
      expect(mainText()).not.toMatch(/Fenster kann geschlossen/);
      expect(mainText()).not.toMatch(/vom Server beendet/);
      const link = screen.getByRole('link', RETURN_LINK);
      expect(link.getAttribute('href')).toBe(RETURN_URL);
    },
  );

  it('bleibt ohne gültige Adresse bei der Seite zum Schließen, ohne Link', async () => {
    const h = renderAccess({
      ...OPERATOR,
      operator_return_url: `https://betreiber.flovu.test/kunden/${OTHER_TENANT}`,
    });
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));
    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    await settled(h);

    expect(mainText()).toContain('Das Fenster kann geschlossen werden.');
    expect(mainText()).not.toContain(RETURNING);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('kündigt beim Tipp den Rückweg an', async () => {
    const h = renderAccess();
    await shown();
    h.endReply = new Promise<EndAccessResult>(() => undefined);

    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByRole('button', { name: 'Wird beendet …' });

    expect(within(banner()).getByRole('status').textContent).toBe(
      'Zugriff wird beendet. Danach geht es zurück in den Betreiber-Bereich.',
    );
  });

  it('kündigt ohne gültige Adresse keinen Rückweg an', async () => {
    const h = renderAccess(WITHOUT_RETURN);
    await shown();
    h.endReply = new Promise<EndAccessResult>(() => undefined);

    fireEvent.click(within(banner()).getByRole('button', END));
    await within(banner()).findByRole('button', { name: 'Wird beendet …' });

    expect(within(banner()).getByRole('status').textContent).toBe('Zugriff wird beendet.');
  });

  it('legt mit dem Link nichts im Browser ab', async () => {
    const h = renderAccess();
    await shown();

    fireEvent.click(within(banner()).getByRole('button', END));
    await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));
    screen.getByRole('link', RETURN_LINK);

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain('kunden');
    expect(window.location.href).not.toContain('kunden');
    expect(JSON.stringify(window.history.state ?? null)).not.toContain('kunden');
  });

  it('zeigt nach einem Neuladen der Seite keinen Link: die Adresse lag nur im Arbeitsspeicher', async () => {
    renderAccess(OPERATOR, '/zugriff/beendet');

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });

    expect(mainText()).toContain('Das Fenster kann geschlossen werden.');
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('Zugriff beenden: Reihenfolge von Seite und Rückweg', () => {
  it.each([
    ['beendet (204)', { status: 'ended' }, '/zugriff/beendet'],
    ['schon vorbei (401)', { status: 'not_active' }, '/zugriff/abgelaufen'],
  ] as const)(
    'steht nach %s schon auf der Seite des Endes, wenn der Rückweg beginnt',
    async (_label, outcome: EndAccessResult, path) => {
      const h = renderAccess();
      await shown();
      h.endReply = outcome;

      fireEvent.click(within(banner()).getByRole('button', END));
      await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));

      expect(h.pathsAtLeave).toEqual([path]);
    },
  );
});

describe('Zugriff beenden: Ablauf während des Beendens', () => {
  it.each([
    ['ohne Netz', { status: 'network' }],
    ['nach Zeitüberschreitung', { status: 'timeout' }],
  ] as const)(
    'folgt nach einer 401 während des Beendens auch %s dem Rückweg',
    async (_label, outcome: EndAccessResult) => {
      const h = renderAccess();
      await shown();
      const end = deferred<EndAccessResult>();
      h.endReply = end.promise;
      fireEvent.click(within(banner()).getByRole('button', END));
      await within(banner()).findByRole('button', { name: 'Wird beendet …' });
      h.reply = { status: 'unauthenticated' };
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      await act(async () => undefined);
      expect(h.leaves).toEqual([]);

      h.endReply = { status: 'not_active' };
      await act(async () => end.resolve(outcome));

      await waitFor(() => expect(h.leaves).toEqual([RETURN_URL]));
      expect(h.pathsAtLeave).toEqual(['/zugriff/abgelaufen']);
      const heading = screen.getByRole('heading', { level: 1, name: 'Zugriff beendet' });
      expect(document.activeElement).toBe(heading);
      expect(mainText()).toContain(RETURNING);
      expect(screen.getByRole('link', RETURN_LINK).getAttribute('href')).toBe(RETURN_URL);
      await act(async () => undefined);
      expect(h.leaves).toEqual([RETURN_URL]);
    },
  );
});

describe('Zugriff beenden: Knopf für alle erkennbar', () => {
  it('behält Namen und Fokus und ist während der Anfrage gesperrt statt doppelt auslösbar', async () => {
    const h = renderAccess();
    await shown();
    const end = deferred<EndAccessResult>();
    h.endReply = end.promise;
    const button = within(banner()).getByRole('button', END);
    button.focus();
    expect(document.activeElement).toBe(button);

    fireEvent.click(button);

    const running = await within(banner()).findByRole('button', { name: 'Wird beendet …' });
    expect(running).toBe(button);
    expect(document.activeElement).toBe(running);
    expect(running.getAttribute('aria-disabled')).toBe('true');
    expect(running.getAttribute('aria-busy')).toBe('true');
    expect(running.hasAttribute('disabled')).toBe(false);
    expect(within(banner()).getByRole('status').textContent).toContain('Zugriff wird beendet');

    fireEvent.click(running);
    await act(async () => end.resolve({ status: 'ended' }));

    expect(h.ends.count).toBe(1);
    expect(h.leaves).toEqual([RETURN_URL]);
  });
});
