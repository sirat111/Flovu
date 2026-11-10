import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DayOrdersResponseSchema,
  PhoneSuffixSearchResponseSchema,
  type DayOrderListItem,
  type IncompleteOrderListItem,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  DaySearchApi,
  ListDayOrdersResult,
  PhoneSuffixSearchResult,
} from '../api/orders';
import { TodayView } from './TodayView';

// Zustände der Suche auf „Heute“ jenseits der Grundfälle: Ansagen erst nach Ruhe beim Tippen und mit
// den Hinweisen (nie der Begriff), Überschrift „Suchergebnis“, Suche nach „Neu laden“ erneut, Antworten
// alter Eingaben, abgelaufene Sitzung, Treffer neuer als die Liste, Abbau, StrictMode, Feld-Merkmale.
// Uhr per Fake-Timer. Erfundene Testdaten.

const TODAY = '2026-10-06';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0e2e0e2e-0e2e-4e2e-8e2e-${String(idCounter).padStart(12, '0')}`;
}

function order(
  orderNumber: string,
  contactName: string | null,
  status: 'received' | 'cancelled' = 'received',
): DayOrderListItem {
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
    contact_name: contactName,
    total_cents: 1000,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status,
    ended_at: status === 'cancelled' ? '2026-10-06T17:00:00.000Z' : null,
    reason_code: status === 'cancelled' ? 'kunde_abgesagt' : null,
  };
}

const O6106 = order('6106', 'Erika Beispiel (erfunden)');
const O6105 = order('6105', 'Max Muster (erfunden)', 'cancelled');
const O6104 = order('6104', 'Lena Probe (erfunden)');
const ORDERS = [O6106, O6105, O6104];

function incomplete(orderNumber: string): IncompleteOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    business_date: TODAY,
    problem: 'delivery_without_address',
  };
}

function dayList(
  orders: readonly DayOrderListItem[] = ORDERS,
  opts: {
    readonly truncated?: boolean;
    readonly incomplete?: readonly IncompleteOrderListItem[];
  } = {},
): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [...(opts.incomplete ?? [])],
    truncated: opts.truncated ?? false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
}

function dayApi(...answers: ListDayOrdersResult[]): DayOrdersApi {
  return {
    async listDayOrders() {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
  };
}

function hits(ids: readonly string[], truncated = false): PhoneSuffixSearchResult {
  return {
    status: 'ok',
    result: PhoneSuffixSearchResponseSchema.parse({ order_ids: [...ids], truncated }),
  };
}

function makeSearchApi(
  respond: (suffix: string) => PhoneSuffixSearchResult | Promise<PhoneSuffixSearchResult>,
): { readonly api: DaySearchApi; readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    api: {
      async searchOrdersByPhoneSuffix(suffix) {
        calls.push(suffix);
        return respond(suffix);
      },
    },
  };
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

function view(day: DayOrdersApi, search: DaySearchApi, onSessionExpired = () => undefined) {
  return (
    <TodayView
      api={day}
      searchApi={search}
      timezone="Europe/Berlin"
      onSessionExpired={onSessionExpired}
    />
  );
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function searchbox(): HTMLInputElement {
  const field = screen.getByRole('searchbox');
  if (!(field instanceof HTMLInputElement)) throw new Error('Suchfeld ist kein <input>');
  return field;
}

function typeQuery(value: string): void {
  fireEvent.change(searchbox(), { target: { value } });
}

function shownNumbers(): string[] {
  const tbl = screen.queryByRole('table');
  if (tbl === null) return [];
  return within(tbl)
    .getAllByRole('rowheader')
    .map((th) => (th.textContent ?? '').trim().slice(0, 4));
}

// Die eigene Live-Region der Seite (die letzte role=status).
function liveRegion(): HTMLElement {
  const regions = screen.getAllByRole('status');
  const last = regions[regions.length - 1];
  if (last === undefined) throw new Error('keine Live-Region');
  return last;
}

// Zählt jede neu eingehängte Ansage der Live-Region.
function recordAnnouncements(): { readonly texts: string[]; stop(): void } {
  const texts: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) texts.push((node.textContent ?? '').trim());
    }
  });
  observer.observe(liveRegion(), { childList: true });
  return { texts, stop: () => observer.disconnect() };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TodayView: Ansage beim Tippen', () => {
  it('sagt drei schnelle Zeichen genau einmal an, nach Ruhe', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([])).api));
    await advance();
    const record = recordAnnouncements();

    typeQuery('e');
    await advance(100);
    typeQuery('er');
    await advance(100);
    typeQuery('eri');
    await advance(399);
    expect(record.texts).toEqual([]);

    await advance(1);
    expect(record.texts).toEqual(['1 Bestellung']);
    await advance(2000);
    expect(record.texts).toEqual(['1 Bestellung']);
    record.stop();
  });

  it('sagt beim Neuladen im Hintergrund nichts erneut an', async () => {
    vi.useFakeTimers();
    render(
      view(
        dayApi(dayList(), dayList([order('6107', 'Erika Neu (erfunden)'), ...ORDERS])),
        makeSearchApi(() => hits([])).api,
      ),
    );
    await advance();
    typeQuery('erika');
    await advance(400);
    const record = recordAnnouncements();

    fireEvent(document, new Event('visibilitychange'));
    await advance(2000);

    expect(shownNumbers()).toEqual(['6107', '6106']);
    expect(record.texts).toEqual([]);
    expect(liveRegion().textContent).toBe('1 Bestellung');
    record.stop();
  });

  it('sagt dieselbe Zahl nach einer weiteren Eingabe nicht noch einmal an', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([])).api));
    await advance();
    typeQuery('erika');
    await advance(400);
    const record = recordAnnouncements();

    typeQuery('erika b');
    await advance(1000);

    expect(record.texts).toEqual([]);
    record.stop();
  });

  it('hängt die Hinweise an die Zahl an, ohne den Begriff', async () => {
    vi.useFakeTimers();
    const hidden = incomplete('6150');
    render(
      view(
        dayApi(dayList(ORDERS, { incomplete: [hidden], truncated: true })),
        makeSearchApi(() => ({ status: 'network' })).api,
      ),
    );
    await advance();

    typeQuery('615');
    await advance(300);
    await advance(400);

    expect(liveRegion().textContent).toBe(
      '0 Bestellungen. Rufnummer konnte nicht durchsucht werden, keine Verbindung. Liste gekürzt. Ein Treffer kann nicht angezeigt werden – Inhaber verständigen.',
    );
    expect(liveRegion().textContent).not.toContain('615.');
  });

  it('sagt einen Filterwechsel sofort an, mit den Hinweisen der Suche', async () => {
    vi.useFakeTimers();
    const hidden = incomplete('6150');
    render(
      view(dayApi(dayList(ORDERS, { incomplete: [hidden] })), makeSearchApi(() => hits([])).api),
    );
    await advance();
    typeQuery('61');
    await advance(400);

    fireEvent.click(screen.getByRole('button', { name: /^Storniert, / }));

    expect(liveRegion().textContent).toBe(
      '1 Bestellung. Ein Treffer kann nicht angezeigt werden – Inhaber verständigen.',
    );
  });
});

describe('TodayView: Suche und Liste', () => {
  it('nennt in der Tabellenüberschrift „Suchergebnis“, ohne den Begriff', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([])).api));
    await advance();

    typeQuery('muster');
    fireEvent.click(screen.getByRole('button', { name: /^Storniert, / }));

    expect(
      screen.getByRole('table', {
        name: '1 Bestellung · Suchergebnis · Storniert',
      }),
    ).toBeDefined();
  });

  it('fasst bei gekürzter Liste und Suche beide Hinweise zu einem zusammen', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList(ORDERS, { truncated: true })), makeSearchApi(() => hits([])).api));
    await advance();
    expect(screen.getAllByText(/Liste gekürzt/)).toHaveLength(1);

    typeQuery('erika');

    expect(screen.getAllByText(/Liste gekürzt/)).toHaveLength(1);
    expect(screen.getByText('Liste gekürzt — Suche unvollständig')).toBeDefined();
  });

  it('sagt bei Treffern, die nicht angezeigt werden können, wie viele es sind und wer sich kümmert', async () => {
    vi.useFakeTimers();
    const first = incomplete('6150');
    const second = incomplete('6151');
    render(
      view(
        dayApi(dayList(ORDERS, { incomplete: [first, second] })),
        makeSearchApi(() => hits([])).api,
      ),
    );
    await advance();

    typeQuery('615');
    await advance(400);

    expect(
      screen.getByText(
        'Zu „615“ gibt es 2 Bestellungen, die nicht angezeigt werden können – Inhaber verständigen.',
      ),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toMatch(/6150|6151/);
    expect(screen.queryByText(/neuer als die Liste/)).toBeNull();
  });

  it('nennt ohne Verbindung und ohne Treffer, dass die Rufnummer nicht durchsucht wurde', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => ({ status: 'network' })).api));
    await advance();

    typeQuery('777');
    await advance(300);

    expect(
      screen.getByText(
        'Keine Bestellung zu „777“ in Nummer, Name, Straße — Rufnummer konnte nicht durchsucht werden.',
      ),
    ).toBeDefined();
  });

  it('zeigt „Rufnummer wird noch gesucht …“ erst, wenn die Anfrage unterwegs ist und es lokale Treffer gibt', async () => {
    vi.useFakeTimers();
    const pending = deferred<PhoneSuffixSearchResult>();
    render(view(dayApi(dayList()), makeSearchApi(() => pending.promise).api));
    await advance();

    typeQuery('610');
    expect(shownNumbers()).toEqual(['6106', '6105', '6104']);
    expect(screen.queryByText(/Rufnummer wird noch gesucht/)).toBeNull();

    await advance(300);
    expect(screen.getByText(/Rufnummer wird noch gesucht/)).toBeDefined();

    await act(async () => {
      pending.resolve(hits([]));
      await pending.promise;
    });
    expect(screen.queryByText(/Rufnummer wird noch gesucht/)).toBeNull();
  });
});

describe('TodayView: Suche nach „Neu laden“', () => {
  it('fragt eine aktive Ziffernsuche nach dem Neuladen erneut und zeigt die neue passende Bestellung', async () => {
    vi.useFakeTimers();
    const newer = order('6108', 'Neu Angerufen (erfunden)');
    const search = makeSearchApi(() => hits([newer.id]));
    render(view(dayApi(dayList(), dayList([newer, ...ORDERS])), search.api));
    await advance();
    typeQuery('777');
    await advance(300);
    expect(shownNumbers()).toEqual([]);
    expect(screen.getByText('Treffer ist neuer als die Liste — Neu laden')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    // Erst lädt die Liste, dann wartet die erneute Suche ihre Ruhezeit ab.
    await advance();
    await advance(300);

    expect(search.calls).toEqual(['777', '777']);
    expect(shownNumbers()).toEqual(['6108']);
    expect(screen.queryByText(/neuer als die Liste/)).toBeNull();
  });

  it('fragt nach einem Suchfehler mit dem Neuladen erneut', async () => {
    vi.useFakeTimers();
    let answer = 0;
    const search = makeSearchApi(() => {
      answer += 1;
      return answer === 1 ? { status: 'network' } : hits([O6104.id]);
    });
    render(view(dayApi(dayList()), search.api));
    await advance();
    typeQuery('777');
    await advance(300);
    expect(screen.getByText(/Rufnummer nicht durchsucht/)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    // Erst lädt die Liste, dann wartet die erneute Suche ihre Ruhezeit ab.
    await advance();
    await advance(300);

    expect(search.calls).toEqual(['777', '777']);
    expect(shownNumbers()).toEqual(['6104']);
    expect(screen.queryByText(/Rufnummer nicht durchsucht/)).toBeNull();
  });

  it('behält Feld und Wert, wenn das Neuladen per Knopf scheitert', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList(), { status: 'network' }), makeSearchApi(() => hits([])).api));
    await advance();
    const field = searchbox();
    typeQuery('erika');

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await advance();

    expect(screen.getAllByText(/Keine Verbindung — Stand von/).length).toBeGreaterThan(0);
    expect(searchbox()).toBe(field);
    expect(field.value).toBe('erika');
    expect(shownNumbers()).toEqual(['6106']);
  });
});

describe('TodayView: Antworten und Endzustände der Suche', () => {
  it('zeigt bei A → B → A nicht die alte Antwort zu A, bis die neue da ist', async () => {
    vi.useFakeTimers();
    const later = deferred<PhoneSuffixSearchResult>();
    let call = 0;
    const search = makeSearchApi(() => {
      call += 1;
      if (call === 1) return hits([O6104.id]);
      if (call === 2) return deferred<PhoneSuffixSearchResult>().promise;
      return later.promise;
    });
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('777');
    await advance(300);
    expect(shownNumbers()).toEqual(['6104']);
    typeQuery('778');
    await advance(300);
    typeQuery('777');

    expect(shownNumbers()).toEqual([]);
    expect(screen.getByText('Rufnummer wird gesucht …')).toBeDefined();

    await advance(300);
    await act(async () => {
      later.resolve(hits([O6106.id]));
      await later.promise;
    });
    expect(search.calls).toEqual(['777', '778', '777']);
    expect(shownNumbers()).toEqual(['6106']);
  });

  it('bleibt nach abgelaufener Sitzung nicht bei „wird gesucht“ stehen', async () => {
    vi.useFakeTimers();
    const onSessionExpired = vi.fn();
    render(
      view(
        dayApi(dayList()),
        makeSearchApi(() => ({ status: 'session_expired' })).api,
        onSessionExpired,
      ),
    );
    await advance();

    typeQuery('777');
    await advance(300);

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Rufnummer wird gesucht/)).toBeNull();
  });

  it('zeigt bei einer Server-ID außerhalb der Liste genau die bekannte Zeile und keinen „Bitte ansehen“-Treffer', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([O6104.id, nextId()])).api));
    await advance();

    typeQuery('777');
    await advance(300);

    expect(shownNumbers()).toEqual(['6104']);
    expect(screen.queryByText(/Treffer unter/)).toBeNull();
    expect(screen.getByText('Treffer ist neuer als die Liste — Neu laden')).toBeDefined();
  });

  it('sendet bei mehr als 15 Ziffern die letzten 15', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('1234567890123456');
    await advance(300);

    expect(search.calls).toEqual(['234567890123456']);
  });
});

describe('TodayView: Abbau und StrictMode', () => {
  it('fragt nach dem Abbau während des Entprellens nicht mehr', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    const { unmount } = render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('777');
    unmount();
    await advance(1000);

    expect(search.calls).toEqual([]);
  });

  it('verarbeitet nach dem Abbau während der Anfrage keine Antwort', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pending = deferred<PhoneSuffixSearchResult>();
    const onSessionExpired = vi.fn();
    const search = makeSearchApi(() => pending.promise);
    const { unmount } = render(view(dayApi(dayList()), search.api, onSessionExpired));
    await advance();

    typeQuery('777');
    await advance(300);
    unmount();
    await act(async () => {
      pending.resolve({ status: 'session_expired' });
      await pending.promise;
    });

    expect(search.calls).toEqual(['777']);
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('stellt in StrictMode keine Doppelanfrage', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    render(<StrictMode>{view(dayApi(dayList()), search.api)}</StrictMode>);
    await advance();

    typeQuery('777');
    await advance(300);
    await advance(1000);

    expect(search.calls).toEqual(['777']);
  });
});

describe('TodayView: Merkmale des Suchfelds', () => {
  it('schaltet Autokorrektur und Großschreibung aus und steht in einer Such-Landmarke', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([])).api));
    await advance();

    expect(searchbox().getAttribute('autocorrect')).toBe('off');
    expect(searchbox().getAttribute('autocapitalize')).toBe('off');
    expect(within(screen.getByRole('search')).getByRole('searchbox')).toBe(searchbox());
  });

  it('leert mit Escape nicht, solange eine Eingabehilfe komponiert', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => hits([])).api));
    await advance();
    typeQuery('erika');

    fireEvent.keyDown(searchbox(), { key: 'Escape', isComposing: true });

    expect(searchbox().value).toBe('erika');
  });
});

describe('TodayView: Suche und Listenstand', () => {
  it('meldet nach dem Neuladen keinen „neueren“ Treffer, solange die neue Antwort aussteht', async () => {
    vi.useFakeTimers();
    const second = deferred<PhoneSuffixSearchResult>();
    let call = 0;
    const search = makeSearchApi(() => {
      call += 1;
      return call === 1 ? hits([O6104.id]) : second.promise;
    });
    // Die neue Liste ist gekürzt und enthält 6104 nicht mehr.
    render(view(dayApi(dayList(), dayList([O6106, O6105], { truncated: true })), search.api));
    await advance();
    typeQuery('777');
    await advance(300);
    expect(shownNumbers()).toEqual(['6104']);

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await advance();
    await advance(300);

    expect(search.calls).toEqual(['777', '777']);
    expect(screen.queryByText(/neuer als die Liste/)).toBeNull();

    await act(async () => {
      second.resolve(hits([nextId()]));
      await second.promise;
    });
    expect(screen.getByText('Treffer ist neuer als die Liste — Neu laden')).toBeDefined();
  });

  it('stellt die Filter-Ansage zurück, solange die Rufnummernsuche läuft', async () => {
    vi.useFakeTimers();
    const pending = deferred<PhoneSuffixSearchResult>();
    render(view(dayApi(dayList()), makeSearchApi(() => pending.promise).api));
    await advance();
    typeQuery('777');
    await advance(300);
    const record = recordAnnouncements();

    fireEvent.click(screen.getByRole('button', { name: /^Storniert, / }));
    await advance(1000);
    expect(record.texts).toEqual([]);

    await act(async () => {
      pending.resolve(hits([O6105.id, O6104.id]));
      await pending.promise;
    });
    await advance(400);
    expect(record.texts).toEqual(['1 Bestellung']);
    record.stop();
  });
});

describe('TodayView: Rufnummern-Suche gebremst (429)', () => {
  const limited = (seconds: number): PhoneSuffixSearchResult => ({
    status: 'rate_limited',
    retryAfterSeconds: seconds,
  });

  it('zeigt einen eigenen Hinweis mit der Wartezeit; die lokalen Treffer bleiben', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(30)).api));
    await advance();

    typeQuery('610');
    await advance(300);

    expect(
      screen.getByText(/Suche nach Rufnummer kurz gebremst — in 30 Sekunden erneut/),
    ).toBeDefined();
    expect(shownNumbers()).toEqual(['6106', '6105', '6104']);
    expect(screen.queryByText(/Keine Verbindung|schiefgelaufen|zu lange/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('nennt die Wartezeit, die der Server angibt (hier 60 Sekunden)', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(60)).api));
    await advance();

    typeQuery('610');
    await advance(300);

    expect(screen.getByText(/in 60 Sekunden erneut/)).toBeDefined();
  });

  it('sagt den Hinweis in der Live-Region an, ohne den Begriff', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(30)).api));
    await advance();

    typeQuery('610');
    await advance(300);
    await advance(400);

    const spoken = liveRegion().textContent ?? '';
    expect(spoken.startsWith('3 Bestellungen')).toBe(true);
    expect(spoken).toContain('Suche nach Rufnummer kurz gebremst');
    expect(spoken).toContain('30 Sekunden');
    expect(spoken).not.toContain('610');
  });

  it('sagt ohne lokale Treffer, dass die Rufnummer nicht durchsucht wurde', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(30)).api));
    await advance();

    typeQuery('777');
    await advance(300);

    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();
    expect(
      screen.getByText(
        'Keine Bestellung zu „777“ in Nummer, Name, Straße — Rufnummer konnte nicht durchsucht werden.',
      ),
    ).toBeDefined();
  });

  it('fragt innerhalb der Wartezeit nicht erneut, auch nicht bei neuer Eingabe', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => limited(30));
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('610');
    await advance(300);
    expect(search.calls).toEqual(['610']);

    typeQuery('6106');
    await advance(300);
    typeQuery('61066');
    await advance(10_000);

    expect(search.calls).toEqual(['610']);
    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();
    expect(shownNumbers()).toEqual([]);
  });

  it('fragt nach Ablauf der Wartezeit bei neuer Eingabe wieder und nimmt den Hinweis zurück', async () => {
    vi.useFakeTimers();
    let answer: PhoneSuffixSearchResult = limited(30);
    const search = makeSearchApi(() => answer);
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('610');
    await advance(300);
    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();

    await advance(30_000);
    answer = hits([O6106.id]);
    typeQuery('6106');
    await advance(300);

    expect(search.calls).toEqual(['610', '6106']);
    expect(screen.queryByText(/Suche nach Rufnummer kurz gebremst/)).toBeNull();
    expect(shownNumbers()).toEqual(['6106']);
  });

  it('nimmt den Hinweis zurück, sobald die Suche geleert ist', async () => {
    vi.useFakeTimers();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(30)).api));
    await advance();
    typeQuery('610');
    await advance(300);
    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await advance();

    expect(screen.queryByText(/Suche nach Rufnummer kurz gebremst/)).toBeNull();
  });

  it('meldet die Bremse nicht als abgelaufene Sitzung', async () => {
    vi.useFakeTimers();
    const onSessionExpired = vi.fn();
    render(view(dayApi(dayList()), makeSearchApi(() => limited(30)).api, onSessionExpired));
    await advance();

    typeQuery('610');
    await advance(300);

    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});

describe('TodayView: Ablauf der Bremse', () => {
  it('fragt nach Ablauf der Wartezeit ohne neue Eingabe genau einmal erneut und nimmt den Hinweis zurück', async () => {
    vi.useFakeTimers();
    let answer: PhoneSuffixSearchResult = { status: 'rate_limited', retryAfterSeconds: 30 };
    const search = makeSearchApi(() => answer);
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('777');
    await advance(300);
    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();

    answer = hits([O6104.id]);
    await advance(30_000);
    await advance(300);

    expect(search.calls).toEqual(['777', '777']);
    expect(screen.queryByText(/Suche nach Rufnummer kurz gebremst/)).toBeNull();
    expect(shownNumbers()).toEqual(['6104']);
    await advance(60_000);
    expect(search.calls).toEqual(['777', '777']);
  });

  it('bremst auch, wenn das 429 erst nach einer neuen Eingabe eintrifft', async () => {
    vi.useFakeTimers();
    const first = deferred<PhoneSuffixSearchResult>();
    let call = 0;
    const search = makeSearchApi(() => {
      call += 1;
      return call === 1 ? first.promise : hits([]);
    });
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('777');
    await advance(300);
    typeQuery('7778');
    await act(async () => {
      first.resolve({ status: 'rate_limited', retryAfterSeconds: 30 });
      await first.promise;
    });
    await advance(10_000);

    expect(search.calls).toEqual(['777']);
    expect(screen.getByText(/Suche nach Rufnummer kurz gebremst/)).toBeDefined();

    await advance(20_000);
    await advance(300);
    expect(search.calls).toEqual(['777', '7778']);
  });
});

describe('TodayView: Bremse und Abbau', () => {
  it('startet nach dem Abbau keinen Timer, wenn ein 429 noch eintrifft', async () => {
    vi.useFakeTimers();
    const pending = deferred<PhoneSuffixSearchResult>();
    const { unmount } = render(view(dayApi(dayList()), makeSearchApi(() => pending.promise).api));
    await advance();
    typeQuery('777');
    await advance(300);

    unmount();
    await act(async () => {
      pending.resolve({ status: 'rate_limited', retryAfterSeconds: 30 });
      await pending.promise;
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it('fragt nach Ablauf der Bremse nicht erneut, wenn der aktuelle Begriff schon beantwortet ist', async () => {
    vi.useFakeTimers();
    const first = deferred<PhoneSuffixSearchResult>();
    let call = 0;
    const search = makeSearchApi(() => {
      call += 1;
      return call === 1 ? first.promise : hits([O6104.id]);
    });
    render(view(dayApi(dayList()), search.api));
    await advance();

    typeQuery('777');
    await advance(300);
    // Die erste Anfrage hängt; die zweite fragt, bevor die Bremse bekannt ist, und wird beantwortet.
    typeQuery('7778');
    await advance(300);
    expect(shownNumbers()).toEqual(['6104']);
    await act(async () => {
      first.resolve({ status: 'rate_limited', retryAfterSeconds: 30 });
      await first.promise;
    });

    await advance(30_000);
    await advance(1000);

    expect(search.calls).toEqual(['777', '7778']);
    expect(shownNumbers()).toEqual(['6104']);
  });
});
