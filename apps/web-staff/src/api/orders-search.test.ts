import { describe, expect, it, vi } from 'vitest';
import type { PhoneSuffixSearchResponse } from '@fluvo/schemas';
import { createOrdersApi } from './orders';

// Suche nach dem Ende der Rufnummer (Regel 8, Q10): der Begriff ist Personendatum und steht deshalb nur
// im JSON-Body eines same-origin `POST /api/orders/search`, nie in der Adresse. Die 200-Antwort wird an
// der Grenze mit `PhoneSuffixSearchResponseSchema` geprüft (nur IDs und `truncated`); je Status ein
// typisiertes Ergebnis, nichts wird geworfen. `fetch` wird hereingereicht. Erfundene Testdaten.

const HIT_ID = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f01';
const OTHER_ID = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f02';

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

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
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

const SEARCH_RESPONSE: PhoneSuffixSearchResponse = {
  order_ids: [HIT_ID, OTHER_ID],
  truncated: false,
};

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

describe('orders API: searchOrdersByPhoneSuffix', () => {
  it('schickt genau einen POST an /api/orders/search, same-origin, als JSON', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, SEARCH_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.searchOrdersByPhoneSuffix('105');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/orders/search');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(headerOf(calls[0]?.init, 'content-type')).toBe('application/json');
  });

  it('trägt den Begriff nur im Body ({ phone_suffix }), nie in der Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, SEARCH_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.searchOrdersByPhoneSuffix('23125105');

    const url = calls[0]?.url ?? '';
    expect(url).not.toContain('?');
    expect(url).not.toContain('23125105');
    const body = calls[0]?.init?.body;
    expect(typeof body).toBe('string');
    expect(JSON.parse(String(body))).toEqual({ phone_suffix: '23125105' });
  });

  it('reicht eine gültige 200-Antwort als ok mit IDs und truncated durch', async () => {
    const truncated: PhoneSuffixSearchResponse = { order_ids: [HIT_ID], truncated: true };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, truncated)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'ok',
      result: truncated,
    });
  });

  it('nimmt eine leere Trefferliste als ok, nicht als Fehler', async () => {
    const empty: PhoneSuffixSearchResponse = { order_ids: [], truncated: false };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, empty)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'ok', result: empty });
  });

  it('reicht eine Rufnummer in der Antwort nicht weiter (nur IDs)', async () => {
    const withPhone = { ...SEARCH_RESPONSE, contact_phone: '+49 30 23125 105' };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, withPhone)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({
      status: 'ok',
      result: SEARCH_RESPONSE,
    });
  });

  it('macht aus einer ID, die keine UUID ist, error', async () => {
    const broken = { order_ids: ['5105'], truncated: false };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
  });

  it('macht aus einer Antwort ohne truncated error', async () => {
    const broken = { order_ids: [HIT_ID] };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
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

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
  });

  it('ordnet 400 → bad_request zu', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(400, {})).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'bad_request' });
  });

  it('ordnet 401 → session_expired zu', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'session_expired' });
  });

  it('ordnet 403, 404, 500 und 503 error zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(403).searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
    expect(await make(404).searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
    expect(await make(500).searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
    expect(await make(503).searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
  });

  it('nimmt nur 200 als Erfolg, auch wenn ein 201 eine gültige Form trägt', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(201, SEARCH_RESPONSE)).fetchImpl);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'error' });
  });

  it('ordnet eine fetch-Ablehnung network zu', async () => {
    const api = createOrdersApi(rejectingFetch);

    expect(await api.searchOrdersByPhoneSuffix('105')).toEqual({ status: 'network' });
  });

  it('ordnet unser eigenes Zeitlimit timeout zu (nicht network)', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      const pending = api.searchOrdersByPhoneSuffix('105');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('wirft nie, auch wenn fetch synchron wirft', async () => {
    // Testdouble für die globale fetch-Signatur, siehe stubFetch.
    const throwing = (() => {
      throw new TypeError('kaputt');
    }) as typeof fetch;
    const api = createOrdersApi(throwing);

    await expect(api.searchOrdersByPhoneSuffix('105')).resolves.toEqual({ status: 'network' });
  });

  it('folgt keiner Umleitung, damit der Begriff nie an eine andere Adresse geht', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, SEARCH_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.searchOrdersByPhoneSuffix('105');

    expect(calls[0]?.init?.redirect).toBe('error');
  });
});
