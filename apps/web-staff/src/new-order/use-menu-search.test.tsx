import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuItemSuggestion } from '@fluvo/schemas';
import type { NewOrderApi, SearchMenuResult } from '../api/new-order';
import { useMenuSearch } from './use-menu-search';

// Artikelsuche der Seite „Neue Bestellung“ (Prototyp annahme-bestellung, Suchfeld „Artikel · Nummer
// oder Name“): wie die Vorschau mit Tipp-Pause und Fassungszähler. Leerer Begriff (auch nur Leerraum)
// fragt nicht. Nach `delayMs` Ruhe geht genau der zuletzt getippte Begriff hinaus; eine späte Antwort
// auf einen älteren Begriff wird verworfen. Bremst der Server (429, Frist im API-Objekt), geht bis zum
// Ablauf keine Suche hinaus; danach fragt der Hook genau einmal für den stehenden Begriff. Nach einem
// Fehler fragt `retry` sofort. 401 meldet die abgelaufene Sitzung. Der Begriff geht nirgends hin außer
// in den Body der Suche — nicht in Konsole, nicht in Adresse, nicht in den Browser-Speicher. Die Uhr ist
// gefälscht (Fake-Timer), die Pause hereingereicht. Erfundene Testdaten.

const DELAY_MS = 300;

const FUNGHI: MenuItemSuggestion = {
  item_id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000023',
  name: 'Pizza Funghi (erfunden)',
  item_number: '23',
  available: true,
};
const SALAMI: MenuItemSuggestion = {
  item_id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000002',
  name: 'Pizza Salami (erfunden)',
  item_number: '2',
  available: true,
};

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

function fakeApi(
  answer: (query: string, call: number) => SearchMenuResult | Promise<SearchMenuResult>,
): { readonly api: NewOrderApi; readonly queries: string[] } {
  const queries: string[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'error' };
    },
    async previewOrder() {
      return { status: 'error' };
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu(query) {
      queries.push(query);
      return answer(query, queries.length);
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
  };
  return { api, queries };
}

function found(...suggestions: MenuItemSuggestion[]): SearchMenuResult {
  return { status: 'ok', suggestions };
}

function renderSearch(api: NewOrderApi, initial: string, onExpired: () => void = () => undefined) {
  return renderHook(
    ({ query }: { readonly query: string }) => useMenuSearch(api, query, onExpired, DELAY_MS),
    { initialProps: { query: initial } },
  );
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useMenuSearch: leerer Begriff', () => {
  it('fragt ohne Begriff nicht und steht auf `idle`', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '');
    await advance(DELAY_MS * 2);

    expect(view.result.current.state).toEqual({ kind: 'idle' });
    expect(fake.queries).toEqual([]);
  });

  it('behandelt nur Leerraum wie einen leeren Begriff', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '   ');
    await advance(DELAY_MS * 2);

    expect(view.result.current.state).toEqual({ kind: 'idle' });
    expect(fake.queries).toEqual([]);
  });

  it('kehrt nach dem Leeren sofort zu `idle` zurück, auch wenn eine Suche läuft', async () => {
    const pending = deferred<SearchMenuResult>();
    const fake = fakeApi(() => pending.promise);
    const view = renderSearch(fake.api, '23');
    await advance(DELAY_MS);

    view.rerender({ query: '' });
    pending.resolve(found(FUNGHI));
    await advance();

    expect(view.result.current.state).toEqual({ kind: 'idle' });
  });
});

describe('useMenuSearch: Tipp-Pause und Fassung', () => {
  it('fragt erst nach der Pause und dann genau einmal', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '23');

    await advance(DELAY_MS - 1);
    expect(fake.queries).toEqual([]);
    expect(view.result.current.state).toEqual({ kind: 'pending' });

    await advance(1);
    expect(fake.queries).toEqual(['23']);
    expect(view.result.current.state).toEqual({
      kind: 'ready',
      query: '23',
      suggestions: [FUNGHI],
    });
  });

  it('fragt bei schnellem Tippen nur den letzten Begriff', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '2');
    await advance(DELAY_MS / 2);
    view.rerender({ query: '23' });
    await advance(DELAY_MS);

    expect(fake.queries).toEqual(['23']);
  });

  it('verwirft eine späte Antwort auf einen älteren Begriff', async () => {
    const first = deferred<SearchMenuResult>();
    const fake = fakeApi((_query, call) => (call === 1 ? first.promise : found(FUNGHI)));
    const view = renderSearch(fake.api, '2');
    await advance(DELAY_MS);
    view.rerender({ query: '23' });
    await advance(DELAY_MS);

    first.resolve(found(SALAMI));
    await advance();

    expect(view.result.current.state).toEqual({
      kind: 'ready',
      query: '23',
      suggestions: [FUNGHI],
    });
  });

  it('zeigt Treffer zu einem älteren Begriff nicht als Treffer des neuen', async () => {
    const fake = fakeApi(() => found(SALAMI));
    const view = renderSearch(fake.api, '2');
    await advance(DELAY_MS);

    view.rerender({ query: '23' });

    expect(view.result.current.state).toEqual({ kind: 'pending' });
  });

  it('fragt bei gleichem Begriff mit anderem Rand-Leerraum nicht neu', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '23');
    await advance(DELAY_MS);

    view.rerender({ query: '23 ' });
    await advance(DELAY_MS);

    expect(fake.queries).toEqual(['23']);
    expect(view.result.current.state).toMatchObject({ kind: 'ready', query: '23' });
  });
});

describe('useMenuSearch: Bremse, Fehler, Sitzung', () => {
  it('steht bei 429 auf `rate_limited` und fragt nach Ablauf genau einmal für den stehenden Begriff', async () => {
    const fake = fakeApi((_query, call) =>
      call === 1 ? { status: 'rate_limited', retryAfterSeconds: 5 } : found(FUNGHI),
    );
    const view = renderSearch(fake.api, '2');
    await advance(DELAY_MS);
    expect(view.result.current.state).toEqual({ kind: 'rate_limited' });

    // Weitertippen während der Frist schickt nichts.
    view.rerender({ query: '23' });
    await advance(DELAY_MS * 3);
    expect(fake.queries).toEqual(['2']);

    await advance(5_000);
    expect(fake.queries).toEqual(['2', '23']);
    expect(view.result.current.state).toMatchObject({ kind: 'ready', query: '23' });
  });

  it('steht nach einem Fehler auf `failed`; `retry` fragt sofort neu', async () => {
    const fake = fakeApi((_query, call) => (call === 1 ? { status: 'network' } : found(FUNGHI)));
    const view = renderSearch(fake.api, '23');
    await advance(DELAY_MS);
    expect(view.result.current.state).toEqual({ kind: 'failed', failure: 'network' });

    act(() => {
      view.result.current.retry();
    });
    await advance();

    expect(fake.queries).toEqual(['23', '23']);
    expect(view.result.current.state).toMatchObject({ kind: 'ready', query: '23' });
  });

  it('macht aus `bad_request` einen unzulässigen Begriff und aus `timeout` einen Fehler', async () => {
    const fake = fakeApi((query) =>
      query === 'x' ? { status: 'bad_request' } : { status: 'timeout' },
    );
    const view = renderSearch(fake.api, 'x');
    await advance(DELAY_MS);
    expect(view.result.current.state).toEqual({ kind: 'invalid' });

    view.rerender({ query: 'y' });
    await advance(DELAY_MS);
    expect(view.result.current.state).toEqual({ kind: 'failed', failure: 'timeout' });
  });

  it('macht aus einer geworfenen Suche einen Fehler statt eines Absturzes', async () => {
    const fake = fakeApi(() => {
      throw new Error('unerwartet');
    });
    const view = renderSearch(fake.api, '23');
    await advance(DELAY_MS);

    expect(view.result.current.state).toEqual({ kind: 'failed', failure: 'error' });
  });

  it('meldet 401 einmal als abgelaufene Sitzung', async () => {
    const onExpired = vi.fn();
    const fake = fakeApi(() => ({ status: 'session_expired' }));
    const view = renderSearch(fake.api, '23', onExpired);
    await advance(DELAY_MS);

    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(view.result.current.state).toEqual({ kind: 'expired' });
  });

  it('fragt nach dem Aushängen nicht mehr', async () => {
    const fake = fakeApi(() => found(FUNGHI));
    const view = renderSearch(fake.api, '23');
    view.unmount();
    await advance(DELAY_MS * 2);

    expect(fake.queries).toEqual([]);
  });
});

describe('useMenuSearch: der Begriff bleibt im Body', () => {
  it('schreibt den Begriff nicht in Konsole, Adresse oder Browser-Speicher', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const before = window.location.href;
    const fake = fakeApi((_query, call) =>
      call === 1 ? { status: 'network' } : { status: 'session_expired' },
    );
    const view = renderSearch(fake.api, 'Funghi');
    await advance(DELAY_MS);
    act(() => {
      view.result.current.retry();
    });
    await advance();

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.location.href).toBe(before);
    expect(window.location.href).not.toContain('Funghi');
  });
});

describe('useMenuSearch: allgemeiner Fehler', () => {
  it('macht aus `error` einen allgemeinen Fehler', async () => {
    const fake = fakeApi(() => ({ status: 'error' }));
    const view = renderSearch(fake.api, '23');
    await advance(DELAY_MS);

    expect(view.result.current.state).toEqual({ kind: 'failed', failure: 'error' });
  });
});
