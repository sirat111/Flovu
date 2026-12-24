import { describe, expect, it, vi } from 'vitest';
import { OrderHistoryResponseSchema, type OrderHistoryResponse } from '@fluvo/schemas';
import { createOrdersApi } from './orders';

// Verlauf einer Bestellung (Seite „Heute“, Detailblatt): same-origin `GET /api/orders/<uuid>/history`,
// in der Adresse steht nur die Bestell-ID (Regel 8). Die 200-Antwort wird an der Grenze mit
// `OrderHistoryResponseSchema` geprüft (nur Art, Zeit, Akteur-Art, feste Codes, `omitted`); je Status ein
// typisiertes Ergebnis, nichts wird geworfen. Dazu die Drossel der Rufnummern-Suche: 429 ist ein eigener
// Zustand mit der Wartezeit aus `Retry-After` (sonst 60 Sekunden), kein allgemeiner Fehler. `fetch` wird
// hereingereicht. Erfundene Testdaten.

const ORDER_ID = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d01';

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

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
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

const HISTORY: OrderHistoryResponse = OrderHistoryResponseSchema.parse({
  entries: [
    {
      type: 'order.created',
      occurred_at: '2026-10-06T15:40:00.000Z',
      actor_kind: 'staff',
      reason_code: null,
      channel: 'manual',
      manual_total: false,
    },
    {
      type: 'order.cancelled',
      occurred_at: '2026-10-06T15:55:00.000Z',
      actor_kind: 'staff',
      reason_code: 'kunde_abgesagt',
    },
  ],
  omitted: 0,
});

describe('orders API: getOrderHistory', () => {
  it('schickt genau einen GET an /api/orders/<id>/history, same-origin, ohne Body', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, HISTORY));
    const api = createOrdersApi(fetchImpl);

    await api.getOrderHistory(ORDER_ID);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/history`);
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.body ?? null).toBeNull();
  });

  it('kodiert die ID in der Adresse, damit sie den Pfad nicht verlassen kann', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(404, {}));
    const api = createOrdersApi(fetchImpl);

    await api.getOrderHistory('a/b?c');

    expect(calls[0]?.url).toBe('/api/orders/a%2Fb%3Fc/history');
  });

  it('reicht eine gültige 200-Antwort als ok mit Einträgen und omitted durch', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, HISTORY)).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'ok', history: HISTORY });
  });

  it('reicht omitted > 0 unverändert durch (Verlauf unvollständig, nicht still vollständig)', async () => {
    const partial: OrderHistoryResponse = { ...HISTORY, omitted: 2 };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, partial)).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'ok', history: partial });
  });

  it('nimmt einen leeren Verlauf als ok, nicht als Fehler', async () => {
    const empty: OrderHistoryResponse = { entries: [], omitted: 0 };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, empty)).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'ok', history: empty });
  });

  it('reicht eine Akteur-ID in einem Eintrag nicht weiter (nur die Art)', async () => {
    const withActor = {
      ...HISTORY,
      entries: [
        { ...HISTORY.entries[0], actor: 'user:11111111-1111-4111-8111-111111111111' },
        ...HISTORY.entries.slice(1),
      ],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, withActor)).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'ok', history: HISTORY });
  });

  it('macht aus einer Antwort ohne omitted error', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { entries: HISTORY.entries })).fetchImpl,
    );

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('macht aus kaputtem JSON error', async () => {
    const api = createOrdersApi(
      stubFetch(
        () =>
          new Response('<html>not json</html>', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ).fetchImpl,
    );

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('ordnet 404 → not_found zu', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(404, {})).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'not_found' });
  });

  it('ordnet 401 → session_expired zu', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'session_expired' });
  });

  it('ordnet 500 und 503 error zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(500).getOrderHistory(ORDER_ID)).toEqual({ status: 'error' });
    expect(await make(503).getOrderHistory(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('nimmt nur 200 als Erfolg, auch wenn ein 201 eine gültige Form trägt', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(201, HISTORY)).fetchImpl);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('ordnet eine fetch-Ablehnung network zu', async () => {
    const api = createOrdersApi(rejectingFetch);

    expect(await api.getOrderHistory(ORDER_ID)).toEqual({ status: 'network' });
  });

  it('ordnet unser eigenes Zeitlimit timeout zu (nicht network)', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      const pending = api.getOrderHistory(ORDER_ID);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('orders API: searchOrdersByPhoneSuffix bei 429', () => {
  it('macht aus 429 mit Retry-After: 30 rate_limited mit 30 Sekunden', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(429, {}, { 'retry-after': '30' })).fetchImpl,
    );

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 30,
    });
  });

  it('nimmt ohne Retry-After 60 Sekunden an', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(429, {})).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 60,
    });
  });

  it('nimmt bei einem unlesbaren Retry-After 60 Sekunden an', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(429, {}, { 'retry-after': 'bald' })).fetchImpl,
    );

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 60,
    });
  });

  it('begrenzt Retry-After auf 1 bis 300 Sekunden (0 und ein Tag)', async () => {
    const at = (value: string) =>
      createOrdersApi(stubFetch(() => jsonResponse(429, {}, { 'retry-after': value })).fetchImpl);

    expect(await at('0').searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 1,
    });
    expect(await at('86400').searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 300,
    });
  });
});
