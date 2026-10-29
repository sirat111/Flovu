import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_STREET_PREFIX_LENGTH,
  MIN_STREET_PREFIX_LENGTH,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { NewOrderApi, SearchStreetsResult } from '../api/new-order';
import { useStreetSearch } from './use-street-search';

// Straßenvorschläge am Straßenfeld der Lieferadresse: gefragt wird erst ab zwei Zeichen (ohne
// Rand-Leerraum) und erst nach einer Tipp-Pause; geht ein neuer Anfang hinaus, wird die alte Anfrage
// abgebrochen, und eine späte Antwort auf einen älteren Anfang überschreibt nie die neuere. Bremst der
// Server (429), geht bis zum Ablauf der Frist keine Anfrage hinaus; danach fragt der Hook genau einmal
// für den stehenden Anfang. Zustände: idle, loading, results, empty, rate_limited, error. Der Anfang
// lebt nur im Speicher — nie in Konsole, Adresse oder Browser-Speicher. Ein Anfang über der Grenze des
// Servers (`MAX_STREET_PREFIX_LENGTH`) geht nicht hinaus; ein Fehler wird nicht als Antwort behalten
// (derselbe Anfang fragt erneut), Vorschläge und leere Antworten schon. Die Uhr ist gefälscht
// (Fake-Timer), die Pause hereingereicht. Erfundene Testdaten.

const DELAY_MS = 300;

const LINIENWEG: StreetSuggestion = {
  street: 'Linienweg (erfunden)',
  city: 'Teststadt (erfunden)',
  district: 'Altdorf (erfunden)',
  postal_code: '99911',
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
};
const LINDENHOF: StreetSuggestion = {
  street: 'Lindenhof (erfunden)',
  city: 'Teststadt (erfunden)',
  district: null,
  postal_code: '99912',
  place_id: null,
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

interface StreetCall {
  readonly prefix: string;
  readonly signal: AbortSignal | undefined;
}

function fakeApi(
  answer: (
    prefix: string,
    call: number,
    signal: AbortSignal | undefined,
  ) => SearchStreetsResult | Promise<SearchStreetsResult>,
): { readonly api: NewOrderApi; readonly calls: StreetCall[] } {
  const calls: StreetCall[] = [];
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
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets(prefix, signal) {
      calls.push({ prefix, signal });
      return answer(prefix, calls.length, signal);
    },
  };
  return { api, calls };
}

function found(...suggestions: StreetSuggestion[]): SearchStreetsResult {
  return { status: 'ok', suggestions };
}

// Antwortet erst, wenn die Anfrage abgebrochen wird — dann mit `aborted`, wie die API.
function untilAborted(signal: AbortSignal | undefined): Promise<SearchStreetsResult> {
  return new Promise((resolve) => {
    signal?.addEventListener('abort', () => resolve({ status: 'aborted' }));
  });
}

function renderSearch(api: NewOrderApi, initial: string, onExpired: () => void = () => undefined) {
  return renderHook(
    ({ input }: { readonly input: string }) => useStreetSearch(api, input, onExpired, DELAY_MS),
    { initialProps: { input: initial } },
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

describe('useStreetSearch: zu kurzer Anfang', () => {
  it('fragt ohne Eingabe und mit einem Zeichen nicht und steht auf `idle`', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, '');
    await advance(DELAY_MS * 2);
    expect(view.result.current).toEqual({ kind: 'idle' });

    view.rerender({ input: 'L' });
    await advance(DELAY_MS * 2);

    expect(view.result.current).toEqual({ kind: 'idle' });
    expect(fake.calls).toEqual([]);
  });

  it('zählt Rand-Leerraum nicht mit', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, '  L  ');
    await advance(DELAY_MS * 2);

    expect(view.result.current).toEqual({ kind: 'idle' });
    expect(fake.calls).toEqual([]);
  });

  it('fragt einen Anfang über der Grenze des Servers nicht und steht auf `idle`', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, 'x'.repeat(MAX_STREET_PREFIX_LENGTH + 1));
    await advance(DELAY_MS * 2);

    expect(view.result.current).toEqual({ kind: 'idle' });
    expect(fake.calls).toEqual([]);

    view.rerender({ input: ` ${'x'.repeat(MAX_STREET_PREFIX_LENGTH)} ` });
    await advance(DELAY_MS);
    expect(fake.calls.map((call) => call.prefix)).toEqual(['x'.repeat(MAX_STREET_PREFIX_LENGTH)]);
  });

  it('kehrt beim Kürzen unter zwei Zeichen sofort zu `idle` zurück, bricht ab und verwirft die späte Antwort', async () => {
    const late = deferred<SearchStreetsResult>();
    const fake = fakeApi(() => late.promise);
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    expect(fake.calls).toHaveLength(1);

    view.rerender({ input: 'L' });
    expect(view.result.current).toEqual({ kind: 'idle' });
    expect(fake.calls[0]?.signal?.aborted).toBe(true);

    late.resolve(found(LINIENWEG));
    await advance();
    expect(view.result.current).toEqual({ kind: 'idle' });
  });
});

describe('useStreetSearch: Tipp-Pause und neuere Anfrage', () => {
  it('fragt ab zwei Zeichen erst nach der Pause, dann genau einmal', async () => {
    const fake = fakeApi(() => found(LINIENWEG, LINDENHOF));
    const view = renderSearch(fake.api, 'Li');

    await advance(DELAY_MS - 1);
    expect(fake.calls).toEqual([]);
    expect(view.result.current).toEqual({ kind: 'loading' });

    await advance(1);
    expect(fake.calls.map((call) => call.prefix)).toEqual(['Li']);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG, LINDENHOF] });
  });

  it('schickt den Anfang ohne Rand-Leerraum und reicht ein Signal zum Abbrechen mit', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    renderSearch(fake.api, '  Lin ');
    await advance(DELAY_MS);

    expect(fake.calls.map((call) => call.prefix)).toEqual(['Lin']);
    expect(fake.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(fake.calls[0]?.signal?.aborted).toBe(false);
  });

  it('fragt bei schnellem Tippen nur den letzten Anfang', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS / 2);
    view.rerender({ input: 'Lin' });
    await advance(DELAY_MS / 2);
    view.rerender({ input: 'Lini' });
    await advance(DELAY_MS);

    expect(fake.calls.map((call) => call.prefix)).toEqual(['Lini']);
  });

  it('bricht die alte Anfrage ab, sobald ein neuer Anfang getippt ist', async () => {
    const fake = fakeApi((_prefix, call, signal) =>
      call === 1 ? untilAborted(signal) : found(LINIENWEG),
    );
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);

    view.rerender({ input: 'Lin' });
    await advance(DELAY_MS);

    expect(fake.calls[0]?.signal?.aborted).toBe(true);
    expect(fake.calls[1]?.signal?.aborted).toBe(false);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });

  it('lässt eine späte Antwort auf einen älteren Anfang die neuere nie überschreiben', async () => {
    const first = deferred<SearchStreetsResult>();
    // Die erste Anfrage achtet nicht auf den Abbruch und antwortet zuletzt.
    const fake = fakeApi((_prefix, call) => (call === 1 ? first.promise : found(LINIENWEG)));
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    view.rerender({ input: 'Lini' });
    await advance(DELAY_MS);

    first.resolve(found(LINDENHOF));
    await advance();

    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });

  it('zeigt Vorschläge zu einem älteren Anfang nicht als Vorschläge des neuen', async () => {
    const fake = fakeApi(() => found(LINDENHOF));
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);

    view.rerender({ input: 'Lin' });

    expect(view.result.current).toEqual({ kind: 'loading' });
  });

  it('fragt bei gleichem Anfang mit anderem Rand-Leerraum nicht neu', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, 'Lin');
    await advance(DELAY_MS);

    view.rerender({ input: 'Lin ' });
    await advance(DELAY_MS);

    expect(fake.calls).toHaveLength(1);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });

  it('steht bei einer leeren Liste auf `empty`', async () => {
    const fake = fakeApi(() => found());
    const view = renderSearch(fake.api, 'Zz');
    await advance(DELAY_MS);

    expect(view.result.current).toEqual({ kind: 'empty' });
  });
});

describe('useStreetSearch: Bremse', () => {
  it('steht bei 429 auf `rate_limited`, fragt in der Frist nicht und danach genau einmal für den stehenden Anfang', async () => {
    const fake = fakeApi((_prefix, call) =>
      call === 1 ? { status: 'rate_limited', retryAfterSeconds: 5 } : found(LINIENWEG),
    );
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    expect(view.result.current).toEqual({ kind: 'rate_limited' });

    // Weitertippen während der Frist schickt nichts.
    view.rerender({ input: 'Lin' });
    await advance(DELAY_MS * 3);
    view.rerender({ input: 'Lini' });
    await advance(DELAY_MS * 3);
    expect(fake.calls.map((call) => call.prefix)).toEqual(['Li']);
    expect(view.result.current).toEqual({ kind: 'rate_limited' });

    await advance(5_000);
    expect(fake.calls.map((call) => call.prefix)).toEqual(['Li', 'Lini']);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });

  it('fragt nach Ablauf der Frist nicht, wenn der Anfang inzwischen zu kurz ist', async () => {
    const fake = fakeApi(() => ({ status: 'rate_limited', retryAfterSeconds: 5 }));
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);

    view.rerender({ input: 'L' });
    await advance(10_000);

    expect(fake.calls).toHaveLength(1);
    expect(view.result.current).toEqual({ kind: 'idle' });
  });
});

describe('useStreetSearch: Fehler und Sitzung', () => {
  it('macht aus Netz, Zeitlimit, Serverfehler und abgelehntem Anfang `error`', async () => {
    const statuses = ['network', 'timeout', 'error', 'bad_request'] as const;
    const fake = fakeApi((_prefix, call) => ({ status: statuses[call - 1] ?? 'error' }));
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    expect(view.result.current).toEqual({ kind: 'error' });

    for (const input of ['Lin', 'Lind', 'Linde']) {
      view.rerender({ input });
      await advance(DELAY_MS);
      expect(view.result.current, input).toEqual({ kind: 'error' });
    }
    expect(fake.calls).toHaveLength(4);
  });

  it('fragt nach einem Fehler beim selben Anfang erneut, statt den Fehler als Antwort zu behalten', async () => {
    const fake = fakeApi((_prefix, call) =>
      call === 1 ? { status: 'network' } : found(LINIENWEG),
    );
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    expect(view.result.current).toEqual({ kind: 'error' });

    view.rerender({ input: '' });
    await advance(DELAY_MS);
    view.rerender({ input: 'Li' });
    await advance(DELAY_MS);

    expect(fake.calls.map((call) => call.prefix)).toEqual(['Li', 'Li']);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });

  it('macht aus einer geworfenen Suche `error` statt eines Absturzes', async () => {
    const fake = fakeApi(() => {
      throw new Error('unerwartet');
    });
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);

    expect(view.result.current).toEqual({ kind: 'error' });
  });

  it('meldet 401 einmal als abgelaufene Sitzung', async () => {
    const onExpired = vi.fn();
    const fake = fakeApi(() => ({ status: 'session_expired' }));
    const view = renderSearch(fake.api, 'Li', onExpired);
    await advance(DELAY_MS);

    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(view.result.current).toEqual({ kind: 'error' });
  });

  it('fragt nach dem Aushängen nicht mehr und bricht eine laufende Anfrage ab', async () => {
    const fake = fakeApi((_prefix, _call, signal) => untilAborted(signal));
    const running = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    running.unmount();
    expect(fake.calls[0]?.signal?.aborted).toBe(true);

    const waiting = renderSearch(fake.api, 'Lin');
    waiting.unmount();
    await advance(DELAY_MS * 2);

    expect(fake.calls.map((call) => call.prefix)).toEqual(['Li']);
  });
});

describe('useStreetSearch: der Anfang bleibt im Body', () => {
  it('schreibt den Anfang nicht in Konsole, Adresse oder Browser-Speicher', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const before = window.location.href;
    const fake = fakeApi((_prefix, call) =>
      call === 1 ? { status: 'network' } : { status: 'rate_limited', retryAfterSeconds: 1 },
    );
    const view = renderSearch(fake.api, 'Lindenh');
    await advance(DELAY_MS);
    view.rerender({ input: 'Lindenho' });
    await advance(DELAY_MS);

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.location.href).toBe(before);
    expect(window.location.href).not.toContain('Lindenh');
  });
});

describe('useStreetSearch: Mindestlänge aus dem Vertrag der Route', () => {
  it('fragt erst ab der gemeinsamen Mindestlänge', async () => {
    const fake = fakeApi(() => found(LINIENWEG));
    const view = renderSearch(fake.api, 'L'.repeat(MIN_STREET_PREFIX_LENGTH - 1));
    await advance(DELAY_MS * 2);
    expect(view.result.current).toEqual({ kind: 'idle' });
    expect(fake.calls).toEqual([]);

    view.rerender({ input: 'L'.repeat(MIN_STREET_PREFIX_LENGTH) });
    await advance(DELAY_MS);
    expect(fake.calls.map((call) => call.prefix)).toEqual(['L'.repeat(MIN_STREET_PREFIX_LENGTH)]);
  });
});

describe('useStreetSearch: Untergrenze der Sperrfrist', () => {
  it('wartet nach einer Bremse ohne Frist mindestens eine Sekunde, bevor sie wieder fragt', async () => {
    const fake = fakeApi((_prefix, call) =>
      call === 1 ? { status: 'rate_limited', retryAfterSeconds: 0 } : found(LINIENWEG),
    );
    const view = renderSearch(fake.api, 'Li');
    await advance(DELAY_MS);
    expect(view.result.current).toEqual({ kind: 'rate_limited' });

    await advance(999);
    expect(fake.calls).toHaveLength(1);
    expect(view.result.current).toEqual({ kind: 'rate_limited' });

    await advance(1);
    expect(fake.calls).toHaveLength(2);
    expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
  });
});

describe('useStreetSearch: ausdrücklicher Neuversuch', () => {
  function renderWithAttempt(api: NewOrderApi, input: string) {
    return renderHook(
      ({ attempt }: { readonly attempt: number }) =>
        useStreetSearch(api, input, () => undefined, DELAY_MS, attempt),
      { initialProps: { attempt: 0 } },
    );
  }

  for (const [label, first] of [
    ['einem Fehler', { status: 'network' }],
    ['einer leeren Antwort', { status: 'ok', suggestions: [] }],
  ] as const satisfies readonly (readonly [string, SearchStreetsResult])[]) {
    it(`steht nach ${label} beim Neuversuch auf \`loading\`, bis die neue Antwort da ist`, async () => {
      const fake = fakeApi((_prefix, call) => (call === 1 ? first : found(LINIENWEG)));
      const view = renderWithAttempt(fake.api, 'Li');
      await advance(DELAY_MS);
      expect(view.result.current.kind).not.toBe('loading');

      view.rerender({ attempt: 1 });
      expect(view.result.current).toEqual({ kind: 'loading' });

      await advance(DELAY_MS);
      expect(fake.calls).toHaveLength(2);
      expect(view.result.current).toEqual({ kind: 'results', suggestions: [LINIENWEG] });
    });
  }
});
