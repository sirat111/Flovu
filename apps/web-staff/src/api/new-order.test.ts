import { describe, expect, it } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderPreviewResponse,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';
import { LINE_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Lesewege der Seite „Neue Bestellung“ (Muster wie api/orders.ts): die Karte (`GET /api/menu`) und die
// Vorschau (`POST /api/orders/preview`). Same-origin `fetch` mit Zeitlimit, jede 200-Antwort an der
// Grenze mit den Schemas aus @fluvo/schemas geprüft, je Status ein typisiertes Ergebnis, nichts
// geworfen. Die Vorschau ist eine Rechnung des Servers; die Oberfläche rechnet nie selbst (Regel 5).
// Der Server bremst die Vorschau mit 429 und `Retry-After`. Erfundene Testdaten.

const CATEGORY_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000001';
const ITEM_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000011';
const VARIANT_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000021';

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function stubFetch(responder: () => Promise<Response> | Response): {
  readonly fetchImpl: typeof fetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  // Testdouble für die globale fetch-Signatur; die Überladungen von `fetch` lassen sich ohne Cast
  // nicht nachbilden.
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return responder();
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

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: CATEGORY_ID,
      name: 'Pizza',
      items: [
        {
          id: ITEM_ID,
          name: 'Pizza Probe (erfunden)',
          item_number: '23',
          available: true,
          variants: [{ id: VARIANT_ID, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const DRAFT: OrderQuoteDraft = {
  order_type: 'pickup',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2 }],
};

const PREVIEW: OrderPreviewResponse = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: {
      ok: true,
      lines: [
        {
          item_name: 'Pizza Probe (erfunden)',
          item_number: '23',
          variant_name: 'groß',
          quantity: 2,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 2300,
          tax_cents: 150,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        },
      ],
      item_totals: [{ item_id: ITEM_ID, total_cents: 2300 }],
      subtotal_cents: 2300,
      tax_cents: 150,
    },
    charge: { kind: 'collect', computed_total_cents: 2300, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

describe('new-order API: getMenu', () => {
  it('fragt die Karte same-origin als GET an /api/menu an', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, MENU));
    const api = createNewOrderApi(fetchImpl);

    await api.getMenu();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/menu');
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('reicht eine gültige Karte unverändert durch', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, MENU)).fetchImpl);

    expect(await api.getMenu()).toEqual({ status: 'ok', menu: MENU });
  });

  it('macht aus einer Karte, die ihr Schema verletzt, `error`', async () => {
    const broken = { categories: [{ id: CATEGORY_ID, name: 'Pizza', items: [] }], incomplete: [] };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.getMenu()).toEqual({ status: 'error' });
  });

  it('meldet 401 als abgelaufene Sitzung', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(401, { error: 'unauthorized' })).fetchImpl,
    );

    expect(await api.getMenu()).toEqual({ status: 'session_expired' });
  });

  it('meldet einen 500 als `error`', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(500, { error: 'x' })).fetchImpl);

    expect(await api.getMenu()).toEqual({ status: 'error' });
  });

  it('meldet eine fetch-Ablehnung als `network`', async () => {
    const api = createNewOrderApi(rejectingFetch);

    expect(await api.getMenu()).toEqual({ status: 'network' });
  });

  it('meldet das eigene Zeitlimit als `timeout`', async () => {
    const api = createNewOrderApi(hangingFetch(), 5);

    expect(await api.getMenu()).toEqual({ status: 'timeout' });
  });
});

describe('new-order API: previewOrder', () => {
  it('schickt den Entwurf als JSON-Body per POST an /api/orders/preview, ohne Umleitung zu folgen', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, PREVIEW));
    const api = createNewOrderApi(fetchImpl);

    await api.previewOrder(DRAFT);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/orders/preview');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(DRAFT);
  });

  it('reicht eine gültige Vorschau mit Rechnung, Urteil und Namenshinweis unverändert durch', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, PREVIEW)).fetchImpl);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'ok', preview: PREVIEW });
  });

  it('reicht eine Vorschau mit Kombi-Vorschlag unverändert durch', async () => {
    const withSuggestion = {
      ...PREVIEW,
      combo_suggestions: [
        {
          offer_id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000031',
          name: 'Zwei Pizzen (erfunden)',
          item_indexes: [0, 0],
          needs_split: true,
          combo_total_cents: 2000,
          regular_total_cents: 2300,
          saving_cents: 300,
        },
      ],
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, withSuggestion)).fetchImpl);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'ok', preview: withSuggestion });
  });

  it('macht aus einer Vorschau, die sich selbst widerspricht, `error` statt einer Summe', async () => {
    // „angenommen“ ohne Summe: verletzt das Antwort-Schema.
    const contradicting = {
      quote: {
        open: true,
        order_type: 'pickup',
        goods: { ok: false, error: 'item_unavailable', item_index: 0 },
        charge: null,
      },
      verdict: { ok: true },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    };
    const api = createNewOrderApi(stubFetch(() => jsonResponse(200, contradicting)).fetchImpl);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'error' });
  });

  it('meldet 429 als `rate_limited` mit der Wartezeit aus Retry-After', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '7' }))
        .fetchImpl,
    );

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'rate_limited', retryAfterSeconds: 7 });
  });

  it('wartet bei 429 ohne lesbares Retry-After eine Minute', async () => {
    const api = createNewOrderApi(
      stubFetch(() => jsonResponse(429, { error: 'too_many_requests' })).fetchImpl,
    );

    expect(await api.previewOrder(DRAFT)).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 60,
    });
  });

  it('meldet 400 als `bad_request` und 401 als abgelaufene Sitzung', async () => {
    const bad = createNewOrderApi(stubFetch(() => jsonResponse(400, { error: 'x' })).fetchImpl);
    const expired = createNewOrderApi(stubFetch(() => jsonResponse(401, { error: 'x' })).fetchImpl);

    expect(await bad.previewOrder(DRAFT)).toEqual({ status: 'bad_request' });
    expect(await expired.previewOrder(DRAFT)).toEqual({ status: 'session_expired' });
  });

  it('nimmt nur 200 als Erfolg, auch wenn ein anderer Status eine gültige Form trägt', async () => {
    const api = createNewOrderApi(stubFetch(() => jsonResponse(201, PREVIEW)).fetchImpl);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'error' });
  });

  it('meldet eine fetch-Ablehnung als `network` und das Zeitlimit als `timeout`', async () => {
    expect(await createNewOrderApi(rejectingFetch).previewOrder(DRAFT)).toEqual({
      status: 'network',
    });
    expect(await createNewOrderApi(hangingFetch(), 5).previewOrder(DRAFT)).toEqual({
      status: 'timeout',
    });
  });
});

describe('new-order API: Sperrfrist der Bremse', () => {
  // Die Frist hängt am API-Objekt, nicht an der Seite: wer die Seite verlässt und wiederkommt, fragt
  // während der Frist nicht erneut. Die Uhr wird hereingereicht.
  function clock(start: number): { readonly now: () => number; advance(ms: number): void } {
    let time = start;
    return {
      now: () => time,
      advance(ms) {
        time += ms;
      },
    };
  }

  it('fragt während der Frist nicht beim Server und nennt die Restzeit', async () => {
    const time = clock(1_000_000);
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(429, { error: 'too_many_requests' }, { 'retry-after': '30' }),
    );
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);

    expect(await api.previewOrder(DRAFT)).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 30,
    });
    time.advance(10_500);

    expect(await api.previewOrder(DRAFT)).toEqual({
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
    await api.previewOrder(DRAFT);

    time.advance(5_000);
    answer = jsonResponse(200, PREVIEW);

    expect(await api.previewOrder(DRAFT)).toEqual({ status: 'ok', preview: PREVIEW });
    expect(calls).toHaveLength(2);
  });

  it('lässt die Karte von der Frist der Vorschau unberührt', async () => {
    const time = clock(1_000_000);
    let answer: Response = jsonResponse(429, { error: 'x' }, { 'retry-after': '60' });
    const { fetchImpl, calls } = stubFetch(() => answer);
    const api = createNewOrderApi(fetchImpl, 1_000, time.now);
    await api.previewOrder(DRAFT);
    answer = jsonResponse(200, MENU);

    expect(await api.getMenu()).toEqual({ status: 'ok', menu: MENU });
    expect(calls).toHaveLength(2);
  });
});
