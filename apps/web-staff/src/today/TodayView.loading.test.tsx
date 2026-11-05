import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DayOrdersResponseSchema, type DayOrderListItem } from '@fluvo/schemas';
import type { DayOrdersApi, ListDayOrdersResult } from '../api/orders';
import { TodayView } from './TodayView';

// Laden der Seite „Heute" wie die Übersicht: beim Öffnen, auf Knopfdruck „Neu laden" und wenn die
// Seite wieder sichtbar wird — nie, solange schon ein Abruf läuft, und ohne Dauer-Polling. Jeder
// Fehlerweg zeigt eine Fläche mit Überschrift und „Erneut versuchen"; eine abgelaufene Sitzung geht
// nach oben. Die API wird hereingereicht. Erfundene Testdaten.

const TODAY = '2026-10-06';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0b1b0b1b-0b1b-4b1b-8b1b-${String(idCounter).padStart(12, '0')}`;
}

function order(orderNumber: string): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

function dayList(orders: readonly DayOrderListItem[]): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [],
    truncated: false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abrufe.
function makeApi(...answers: (ListDayOrdersResult | Promise<ListDayOrdersResult>)[]): {
  readonly api: DayOrdersApi;
  readonly calls: () => number;
} {
  let calls = 0;
  const api: DayOrdersApi = {
    async listDayOrders() {
      calls += 1;
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
  };
  return { api, calls: () => calls };
}

function renderToday(
  api: DayOrdersApi,
  opts: {
    readonly onSessionExpired?: () => void;
    readonly headingRef?: ReturnType<typeof createRef<HTMLHeadingElement>>;
  } = {},
) {
  return render(
    <TodayView
      api={api}
      timezone="Europe/Berlin"
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
      {...(opts.headingRef !== undefined ? { headingRef: opts.headingRef } : {})}
    />,
  );
}

function shownText(): string {
  const tbl = screen.queryByRole('table');
  return tbl === null ? '' : (tbl.textContent ?? '');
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

describe('TodayView: laden', () => {
  it('lädt beim Öffnen genau einmal die Tagesliste', async () => {
    const { api, calls } = makeApi(dayList([order('4001')]));
    renderToday(api);

    await screen.findByRole('table');
    expect(calls()).toBe(1);
    expect(shownText()).toContain('4001');
  });

  it('zeigt während des Ladens einen Status mit Text und schon die Hauptüberschrift', async () => {
    const pending = deferred<ListDayOrdersResult>();
    const { api } = makeApi(pending.promise);
    renderToday(api);

    expect(screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeDefined();
    const texts = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(texts.some((text) => /lade|lädt|geladen|Einen Moment/i.test(text))).toBe(true);

    await act(async () => {
      pending.resolve(dayList([order('4001')]));
      await pending.promise;
    });
    expect(await screen.findByRole('table')).toBeDefined();
  });

  it('hängt die übergebene Überschrift-Referenz an die Hauptüberschrift', () => {
    const headingRef = createRef<HTMLHeadingElement>();
    renderToday(makeApi(deferred<ListDayOrdersResult>().promise).api, { headingRef });

    expect(headingRef.current?.textContent).toBe('Bestellungen heute');
    expect(headingRef.current?.tagName).toBe('H1');
    expect(headingRef.current?.getAttribute('tabindex')).toBe('-1');
  });
});

describe('TodayView: Fehler', () => {
  const failures: readonly { readonly result: ListDayOrdersResult; readonly title: RegExp }[] = [
    { result: { status: 'network' }, title: /Keine Verbindung/ },
    { result: { status: 'timeout' }, title: /zu lange/ },
    { result: { status: 'error' }, title: /schiefgelaufen/ },
    { result: { status: 'bad_request' }, title: /schiefgelaufen/ },
  ];
  for (const { result, title } of failures) {
    it(`zeigt bei ${result.status} eine Fehlerfläche mit Überschrift und „Erneut versuchen"`, async () => {
      renderToday(makeApi(result).api);

      const heading = await screen.findByRole('heading', { level: 2, name: title });
      expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
      expect(screen.queryByRole('table')).toBeNull();
      // Die Fläche wird angesagt: der Fokus steht auf ihrer Überschrift.
      await waitFor(() => expect(document.activeElement).toBe(heading));
    });
  }

  it('lädt nach „Erneut versuchen" neu und zeigt dann die Liste', async () => {
    const { api, calls } = makeApi({ status: 'network' }, dayList([order('4002')]));
    renderToday(api);
    await screen.findByRole('heading', { level: 2, name: /Keine Verbindung/ });

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await waitFor(() => expect(shownText()).toContain('4002'));
    expect(calls()).toBe(2);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('meldet eine abgelaufene Sitzung genau einmal nach oben statt einer Fehlerfläche', async () => {
    const onSessionExpired = vi.fn();
    renderToday(makeApi({ status: 'session_expired' }).api, { onSessionExpired });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('bleibt nicht im Laden hängen, wenn die API entgegen dem Vertrag wirft', async () => {
    const api: DayOrdersApi = {
      async listDayOrders() {
        throw new Error('kaputt');
      },
    };
    renderToday(api);

    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
  });
});

describe('TodayView: neu laden', () => {
  it('lädt auf Knopfdruck „Neu laden" neu und zeigt die neue Liste', async () => {
    const { api, calls } = makeApi(dayList([order('4101')]), dayList([order('4102')]));
    renderToday(api);
    await screen.findByRole('table');
    expect(shownText()).toContain('4101');

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/ }));

    await waitFor(() => expect(shownText()).toContain('4102'));
    expect(calls()).toBe(2);
  });

  it('lässt die geladene Liste beim Neuladen stehen', async () => {
    const pending = deferred<ListDayOrdersResult>();
    const { api } = makeApi(dayList([order('4103')]), pending.promise);
    renderToday(api);
    await screen.findByRole('table');

    fireEvent.click(screen.getByRole('button', { name: /Neu laden/ }));

    expect(shownText()).toContain('4103');
    await act(async () => {
      pending.resolve(dayList([order('4104')]));
      await pending.promise;
    });
    await waitFor(() => expect(shownText()).toContain('4104'));
  });

  it('lädt neu, wenn die Seite wieder sichtbar wird', async () => {
    const { api, calls } = makeApi(dayList([order('4201')]));
    renderToday(api);
    await screen.findByRole('table');

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(calls()).toBe(2));
  });

  it('lädt nicht neu, wenn die Seite unsichtbar wird', async () => {
    const { api, calls } = makeApi(dayList([order('4202')]));
    renderToday(api);
    await screen.findByRole('table');

    setVisibility('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(calls()).toBe(1);
  });

  it('startet keinen zweiten Abruf, solange einer läuft', async () => {
    const pending = deferred<ListDayOrdersResult>();
    const { api, calls } = makeApi(pending.promise, dayList([order('4203')]));
    renderToday(api);
    expect(calls()).toBe(1);

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls()).toBe(1);

    await act(async () => {
      pending.resolve(dayList([order('4203')]));
      await pending.promise;
    });
    await screen.findByRole('table');
    expect(calls()).toBe(1);
  });

  it('hört nach dem Abbau nicht auf Sichtbarkeitswechsel', async () => {
    const { api, calls } = makeApi(dayList([order('4204')]));
    const { unmount } = renderToday(api);
    await screen.findByRole('table');

    unmount();
    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(calls()).toBe(1);
  });

  it('lädt ohne Zutun nicht von selbst nach (kein Polling)', async () => {
    vi.useFakeTimers();
    const { api, calls } = makeApi(dayList([order('4301')]));
    renderToday(api);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls()).toBe(1);
    expect(shownText()).toContain('4301');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(calls()).toBe(1);
  });

  it('bietet „Neu laden" als echten Knopf über der Liste an', async () => {
    renderToday(makeApi(dayList([order('4401')])).api);
    await screen.findByRole('table');
    const reload = screen.getByRole('button', { name: /Neu laden/ });
    expect(reload.tagName).toBe('BUTTON');
    expect(
      within(screen.getByRole('table')).queryByRole('button', { name: /Neu laden/ }),
    ).toBeNull();
  });
});
