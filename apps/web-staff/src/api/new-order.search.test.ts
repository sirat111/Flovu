import { describe, expect, it, vi } from 'vitest';
import {
  MAX_MENU_QUERY_LENGTH,
  MenuSearchResponseSchema,
  OrderPreviewResponseSchema,
  type MenuSearchResponse,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';

// Artikelsuche der Seite „Neue Bestellung“ (`POST /api/menu/search`, ADR 0038): der Suchbegriff steht
// nur im JSON-Body, nie in Adresse oder Query; same-origin, keiner Umleitung folgen (sonst ginge der
// Body an eine andere Adresse), mit Zeitlimit. Der Begriff wird vor dem Senden mit dem Schema der Route
// geprüft (Rand-Leerraum ab, 1 bis 50 Zeichen, keine Steuerzeichen); ein ungültiger geht nicht hinaus.
// Die 200-Antwort wird an der Grenze mit `MenuSearchResponseSchema` geprüft. Bremst der Server (429),
// hält das API-Objekt die Frist — getrennt von der Frist der Vorschau, denn der Server führt für die
// Suche ein eigenes Budget. Nichts wird geworfen, nichts geht in die Konsole. Erfundene Testdaten.

const ITEM_23 = '0f0f0f0f-0f0f-4f0f-8f0f-000000000023';
const ITEM_24 = '0f0f0f0f-0f0f-4f0f-8f0f-000000000024';
const QUERY = '23';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: (url: string) => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  // Testdouble für die globale fetch-Signatur; die Überladungen von `fetch` lassen sich ohne Cast
  // nicht nachbilden.
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder(String(input));
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// Testdouble wie oben: eine fetch-Ablehnung ohne unseren Abbruch (offline).
const rejectingFetch = (async () => {
  throw new TypeError('offline');
}) as typeof fetch;

// Hängt, bis unser AbortController abbricht.
function hangingFetch(): typeof fetch {
  // Testdouble für die globale fetch-Signatur, siehe stubFetch.
  return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    })) as typeof fetch;
}

const ANSWER: MenuSearchResponse = MenuSearchResponseSchema.parse({
  suggestions: [
    { item_id: ITEM_23, name: 'Pizza Funghi (erfunden)', item_number: '23', available: true },
    {
      item_id: ITEM_24,
      name: 'Pizza Tagesangebot (erfunden)',
      item_number: '24',
      available: false,
    },
  ],
});

const DRAFT: OrderQuoteDraft = {
  order_type: 'pickup',
  items: [
    {
      item_id: ITEM_23,
      variant_id: '0f0f0f0f-0f0f-4f0f-8f0f-000000002302',
      quantity: 1,
    },
  ],
};

const PREVIEW = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 0, tax_cents: 0 },
    charge: { kind: 'collect', computed_total_cents: 0, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

function clock(start: number): { readonly now: () => number; advance(ms: number): void } {
  let time = start;
  return {
    now: () => time,
    advance(ms) {
      time += ms;
    },
  };
}

describe('new-order API: searchMenu', () => {
  it('schickt den Begriff als JSON-Body per POST an /api/menu/search, ohne Umleitung zu folgen', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchMenu(QUERY);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/menu/search');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ query: QUERY });
  });

  it('setzt den Begriff nie in die Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchMenu('Funghi');

    expect(calls[0]?.url).not.toContain('Funghi');
    expect(calls[0]?.url).not.toContain('?');
  });

  it('schickt den Begriff ohne Rand-Leerraum', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    await api.searchMenu('  23 ');

    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ query: '23' });
  });

  it('schickt einen leeren, zu langen oder mit Steuerzeichen versehenen Begriff nicht hinaus', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, ANSWER));
    const api = createNewOrderApi(fetchImpl);

    expect(await api.searchMenu('   ')).toEqual({ status: 'bad_request' });
    expect(await api.searchMenu('x'.repeat(MAX_MENU_QUERY_LENGTH + 1))).toEqual({
      status: 'bad_request',
    });
    expect(await api.searchMenu('23\n')).toEqual({ status: 'bad_request' });
    expect(calls).toHaveLength(0);
  });

  it('reicht gültige Vorschläge unverändert durch, auch „aus“', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, ANSWER)).fetchImpl);

    expect(await api.searchMenu(QUERY)).toEqual({
      status: 'ok',
      suggestions: ANSWER.suggestions,
    });
  });

  it('macht aus einer Antwort, die ihr Schema verletzt, `error`', async () => {
    const broken = { suggestions: [{ item_id: ITEM_23, name: 'x' }] };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.searchMenu(QUERY)).toEqual({ status: 'error' });
  });

  it('nimmt nur 200 als Erfolg', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(201, ANSWER)).fetchImpl);

    expect(await api.searchMenu(QUERY)).toEqual({ status: 'error' });
  });

  it('meldet 400 als `bad_request`, 401 als abgelaufene Sitzung und 500 als `error`', async () => {
    const bad = createNewOrderApi(stubFetch(() => jsonResponse(400, { error: 'x' })).fetchImpl);
    const expired = createNewOrderApi(stubFetch(() => jsonResponse(401, { error: 'x' })).fetchImpl);
    const broken = createNewOrderApi(stubFetch(() => jsonResponse(500, { error: 'x' })).fetchImpl);

    expect(await bad.searchMenu(QUERY)).toEqual({ status: 'bad_request' });
    expect(await expired.searchMenu(QUERY)).toEqual({ status: 'session_expired' });
    expect(await broken.searchMenu(QUERY)).toEqual({ status: 'error' });
  });

  it('meldet eine fetch-Ablehnung als `network` und das Zeitlimit als `timeout`', async () => {
    expect(await createNewOrderApi(rejectingFetch).searchMenu(QUERY)).toEqual({
      status: 'network',
    });
    expect(await createNewOrderApi(hangingFetch(), 5).searchMenu(QUERY)).toEqual({
      status: 'timeout',
    });
  });

  it('meldet 429 als `rate_limited` mit der Wartezeit aus Retry-After', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '12' }))
        .fetchImpl,
    );

    expect(await api.searchMenu(QUERY)).toEqual({ status: 'rate_limited', retryAfterSeconds: 12 });
  });

  it('schreibt nichts in die Konsole, auch nicht bei Fehlern', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    try {
      await createNewOrderApi(rejectingFetch).searchMenu('Funghi');
      await createNewOrderApi(stubFetch(() => jsonResponse(500, {})).fetchImpl).searchMenu(
        'Funghi',
      );
      await createNewOrderApi(
        stubFetch(() => jsonResponse(200, { suggestions: 'kaputt' })).fetchImpl,
      ).searchMenu('Funghi');

      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('new-order API: Sperrfrist der Suche', () => {
  it('fragt während der Frist nicht beim Server und nennt die Restzeit', async () => {
    const time = clock(1_000_000);
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);

    await api.searchMenu(QUERY);
    time.advance(10_500);

    expect(await api.searchMenu('Funghi')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 20,
    });
    expect(calls).toHaveLength(1);
  });

  it('fragt nach Ablauf der Frist wieder beim Server', async () => {
    const time = clock(1_000_000);
    let answer: Response = jsonResponse(429, { error: 'x' }, { 'retry-after': '5' });
    const { fetchImpl, calls } = stubFetch(() => answer);
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchMenu(QUERY);

    time.advance(5_000);
    answer = jsonResponse(200, ANSWER);

    expect(await api.searchMenu(QUERY)).toEqual({ status: 'ok', suggestions: ANSWER.suggestions });
    expect(calls).toHaveLength(2);
  });

  it('bremst die Vorschau nicht, wenn die Suche gebremst ist', async () => {
    const time = clock(1_000_000);
    const { fetchImpl, calls } = stubFetch((url) =>
      url === '/api/menu/search'
        ? jsonResponse(429, { error: 'x' }, { 'retry-after': '60' })
        : jsonResponse(200, PREVIEW),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.searchMenu(QUERY);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'ok', preview: PREVIEW });
    expect(calls.map((call) => call.url)).toEqual(['/api/menu/search', '/api/orders/preview']);
  });

  it('sucht weiter, wenn die Vorschau gebremst ist', async () => {
    const time = clock(1_000_000);
    const { fetchImpl, calls } = stubFetch((url) =>
      url === '/api/orders/preview'
        ? jsonResponse(429, { error: 'x' }, { 'retry-after': '60' })
        : jsonResponse(200, ANSWER),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.previewOrder(DRAFT);

    expect(await api.searchMenu(QUERY)).toEqual({ status: 'ok', suggestions: ANSWER.suggestions });
    expect(calls.map((call) => call.url)).toEqual(['/api/orders/preview', '/api/menu/search']);
  });
});
