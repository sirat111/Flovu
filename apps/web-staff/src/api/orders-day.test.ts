import { describe, expect, it, vi } from 'vitest';
import type { DayOrdersResponse } from '@fluvo/schemas';
import { createOrdersApi } from './orders';

// Lese-API der Seite „Heute" (ADR 0033/0037, gleiches Muster wie listOrders): same-origin `GET
// /api/orders?view=day` mit Zeitlimit, die 200-Antwort an der Grenze mit `DayOrdersResponseSchema`
// geprüft, je Status ein typisiertes Ergebnis, nichts geworfen. In der Adresse steht nur die Ansicht,
// nie ein Suchbegriff oder Personendaten. `fetch` wird hereingereicht. Erfundene Testdaten.

const OPEN_ID = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e01';
const CANCELLED_ID = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e02';
const INCOMPLETE_ID = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e03';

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

const DAY_RESPONSE: DayOrdersResponse = {
  orders: [
    {
      id: OPEN_ID,
      order_number: '1042',
      order_type: 'delivery',
      channel: 'voice',
      acknowledged: false,
      is_preorder: false,
      business_date: '2026-10-06',
      received_at: '2026-10-06T16:05:00.000Z',
      due_at: null,
      contact_name: 'Erika Beispiel (erfunden)',
      total_cents: 2340,
      manual_total: false,
      delivery_address_pending: false,
      delivery_address: {
        street: 'Musterweg',
        house_number: '12',
        city_district: 'Beispielstadt-Mitte',
      },
      status: 'received',
      ended_at: null,
      reason_code: null,
    },
    {
      id: CANCELLED_ID,
      order_number: '1031',
      order_type: 'pickup',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      business_date: '2026-10-05',
      received_at: '2026-10-05T21:00:00.000Z',
      due_at: null,
      contact_name: 'Max Muster (erfunden)',
      total_cents: 1250,
      manual_total: false,
      delivery_address_pending: false,
      delivery_address: null,
      status: 'cancelled',
      ended_at: '2026-10-06T08:20:00.000Z',
      reason_code: 'kunde_abgesagt',
    },
  ],
  incomplete: [
    {
      id: INCOMPLETE_ID,
      order_number: '1050',
      business_date: '2026-10-06',
      problem: 'delivery_without_address',
    },
  ],
  truncated: true,
  business_date: '2026-10-06',
};

describe('orders API: listDayOrders', () => {
  it('fragt die Tagesliste same-origin als GET an /api/orders?view=day an', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, DAY_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.listDayOrders();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/orders?view=day');
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(calls[0]?.init?.body ?? null).toBeNull();
  });

  it('reicht eine gültige Antwort mit incomplete, truncated und business_date unverändert durch', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, DAY_RESPONSE)).fetchImpl);

    expect(await api.listDayOrders()).toEqual({ status: 'ok', list: DAY_RESPONSE });
  });

  it('macht aus einer Antwort der offenen Liste error (falsches Schema, ohne business_date)', async () => {
    const openShape = { orders: [], incomplete: [], truncated: false };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, openShape)).fetchImpl);

    expect(await api.listDayOrders()).toEqual({ status: 'error' });
  });

  it('macht aus einer Zeile mit Storno ohne Grund error (Endzustand und Grund gebunden)', async () => {
    const broken = {
      ...DAY_RESPONSE,
      orders: [{ ...DAY_RESPONSE.orders[1], reason_code: null }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.listDayOrders()).toEqual({ status: 'error' });
  });

  it('reicht eine Rufnummer in einer Zeile nicht weiter (keine Personendaten über die Form hinaus)', async () => {
    const withPhone = {
      ...DAY_RESPONSE,
      orders: [{ ...DAY_RESPONSE.orders[0], contact_phone: '+49 30 23125 001' }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, withPhone)).fetchImpl);

    expect(await api.listDayOrders()).toEqual({
      status: 'ok',
      list: { ...DAY_RESPONSE, orders: [DAY_RESPONSE.orders[0]] },
    });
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

    expect(await api.listDayOrders()).toEqual({ status: 'error' });
  });

  it('ordnet 401 → session_expired zu', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(401, {})).fetchImpl);

    expect(await api.listDayOrders()).toEqual({ status: 'session_expired' });
  });

  it('ordnet 403, 404, 500 und 503 error zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(403).listDayOrders()).toEqual({ status: 'error' });
    expect(await make(404).listDayOrders()).toEqual({ status: 'error' });
    expect(await make(500).listDayOrders()).toEqual({ status: 'error' });
    expect(await make(503).listDayOrders()).toEqual({ status: 'error' });
  });

  it('ordnet eine fetch-Ablehnung network zu', async () => {
    const api = createOrdersApi(rejectingFetch);

    expect(await api.listDayOrders()).toEqual({ status: 'network' });
  });

  it('ordnet unser eigenes Zeitlimit timeout zu (nicht network)', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      const pending = api.listDayOrders();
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

    await expect(api.listDayOrders()).resolves.toEqual({ status: 'network' });
  });
});
