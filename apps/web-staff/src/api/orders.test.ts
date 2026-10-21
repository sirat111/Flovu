import { describe, expect, it, vi } from 'vitest';
import {
  AdvanceOrderBodySchema,
  CancelOrderBodySchema,
  type AdvanceOrderBody,
  type CancelOrderBody,
  type DoneOrdersResponse,
  type OpenOrdersResponse,
  type OrderDetail,
} from '@fluvo/schemas';
import { createOrdersApi, type OrdersApi } from './orders';

// Lese-API der Übersicht (ADR 0037, Muster wie api/auth.ts): same-origin `fetch` mit Zeitlimit, jede
// 200-Antwort an der Grenze mit den Zod-Schemas aus @fluvo/schemas geprüft, je Status ein typisiertes
// Ergebnis, nichts geworfen. Unser eigenes Zeitlimit ist `timeout`, eine fetch-Ablehnung `network`,
// alles Unerwartete (kaputtes JSON, falsche Form, 5xx/403) `error`. `fetch` wird hereingereicht.

const ORDER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a01';
const OTHER_ID = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a02';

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

function brokenJsonResponse(): Response {
  return new Response('<html>not json</html>', {
    status: 200,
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

const OPEN_RESPONSE: OpenOrdersResponse = {
  orders: [
    {
      id: ORDER_ID,
      order_number: '1042',
      order_type: 'delivery',
      channel: 'voice',
      acknowledged: false,
      is_preorder: false,
      business_date: '2026-10-06',
      received_at: '2026-10-06T16:05:00.000Z',
      contact_name: 'Erika Beispiel (erfunden)',
      total_cents: 2340,
      delivery_address: {
        street: 'Musterweg',
        house_number: '12',
        city_district: 'Beispielstadt-Mitte',
      },
    },
  ],
  incomplete: [
    {
      id: OTHER_ID,
      order_number: '1050',
      business_date: '2026-10-06',
      problem: 'delivery_without_address',
    },
  ],
  truncated: true,
};

const DONE_RESPONSE: DoneOrdersResponse = {
  orders: [
    {
      id: ORDER_ID,
      order_number: '1031',
      order_type: 'pickup',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      business_date: '2026-10-06',
      received_at: '2026-10-06T15:00:00.000Z',
      contact_name: 'Max Muster (erfunden)',
      total_cents: 1250,
      delivery_address: null,
      status: 'cancelled',
      ended_at: '2026-10-06T15:20:00.000Z',
      reason_code: 'kunde_abgesagt',
    },
  ],
  incomplete: [],
  truncated: false,
};

const DETAIL: OrderDetail = {
  id: ORDER_ID,
  order_number: '1042',
  order_type: 'delivery',
  status: 'received',
  channel: 'voice',
  acknowledged: false,
  is_preorder: false,
  is_test: true,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T16:05:00.000Z',
  subtotal_cents: 1990,
  total_cents: 2340,
  positions: [
    {
      position_no: 1,
      quantity: 2,
      item_number: '17',
      item_name: 'Pizza Beispiel',
      variant_name: null,
      unit_price_cents: 995,
      line_total_cents: 1990,
      options: [],
      note: null,
    },
  ],
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 001',
    note: null,
    address: {
      street: 'Musterweg',
      house_number: '12',
      postal_code: '99901',
      city_district: 'Beispielstadt-Mitte',
      floor: null,
    },
  },
  delivery: { zone_name: 'Zone A (erfunden)', fee_cents: 350 },
  ended_at: null,
  reason_code: null,
};

describe('orders API: listOrders', () => {
  it('fragt die offene Liste same-origin als GET an /api/orders?view=open an', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, OPEN_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.listOrders('open');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/orders?view=open');
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('fragt die erledigte Liste an /api/orders?view=done an', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, DONE_RESPONSE));
    const api = createOrdersApi(fetchImpl);

    await api.listOrders('done');

    expect(calls[0]?.url).toBe('/api/orders?view=done');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('reicht eine gültige offene Antwort mit incomplete und truncated unverändert durch', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, OPEN_RESPONSE)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({
      status: 'ok',
      view: 'open',
      list: OPEN_RESPONSE,
    });
  });

  it('parst die erledigte Antwort mit dem Schema der erledigten Liste', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, DONE_RESPONSE)).fetchImpl);

    expect(await api.listOrders('done')).toEqual({
      status: 'ok',
      view: 'done',
      list: DONE_RESPONSE,
    });
  });

  it('macht aus einer erledigten Antwort auf die offene Anfrage error (falsches Schema)', async () => {
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, DONE_RESPONSE)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('macht aus einer schema-widrigen 200-Antwort error (Lieferung ohne Adresse)', async () => {
    const broken = {
      ...OPEN_RESPONSE,
      orders: [{ ...OPEN_RESPONSE.orders[0], delivery_address: null }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('macht aus einer 200-Antwort mit unbekanntem Feld error (strikte Form)', async () => {
    const extra = { ...OPEN_RESPONSE, unexpected: true };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, extra)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('macht aus kaputtem JSON error', async () => {
    const api = createOrdersApi(stubFetch(() => brokenJsonResponse()).fetchImpl);

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('ordnet 400 → bad_request, 401 → session_expired zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(400).listOrders('open')).toEqual({ status: 'bad_request' });
    expect(await make(401).listOrders('open')).toEqual({ status: 'session_expired' });
  });

  it('ordnet 403, 404, 500 und 503 der Liste error zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(403).listOrders('open')).toEqual({ status: 'error' });
    expect(await make(404).listOrders('open')).toEqual({ status: 'error' });
    expect(await make(500).listOrders('open')).toEqual({ status: 'error' });
    expect(await make(503).listOrders('done')).toEqual({ status: 'error' });
  });

  it('ordnet eine fetch-Ablehnung network zu', async () => {
    const api = createOrdersApi(rejectingFetch);

    expect(await api.listOrders('open')).toEqual({ status: 'network' });
  });

  it('ordnet unser eigenes Zeitlimit timeout zu (nicht network)', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      const pending = api.listOrders('open');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('bricht vor Ablauf des Zeitlimits nicht ab', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      let settled = false;
      void api.listOrders('open').then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('orders API: getOrderDetail', () => {
  it('fragt das Detail same-origin als GET an /api/orders/<id> an und parst es', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, DETAIL));
    const api = createOrdersApi(fetchImpl);

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'ok', order: DETAIL });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}`);
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('ordnet 404 → not_found, 400 → bad_request, 401 → session_expired zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(404).getOrderDetail(ORDER_ID)).toEqual({ status: 'not_found' });
    expect(await make(400).getOrderDetail(ORDER_ID)).toEqual({ status: 'bad_request' });
    expect(await make(401).getOrderDetail(ORDER_ID)).toEqual({ status: 'session_expired' });
  });

  it('ordnet 500 und 403 error zu', async () => {
    const make = (status: number) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, {})).fetchImpl);

    expect(await make(500).getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
    expect(await make(403).getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('macht aus einem schema-widrigen Detail error (Lieferung ohne Zone)', async () => {
    const broken = { ...DETAIL, delivery: null };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('macht aus kaputtem JSON error', async () => {
    const api = createOrdersApi(stubFetch(() => brokenJsonResponse()).fetchImpl);

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('ordnet eine fetch-Ablehnung network zu', async () => {
    const api = createOrdersApi(rejectingFetch);

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'network' });
  });

  it('ordnet unser eigenes Zeitlimit timeout zu', async () => {
    vi.useFakeTimers();
    try {
      const api = createOrdersApi(hangingFetch(), 1000);
      const pending = api.getOrderDetail(ORDER_ID);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
// Zustandsändernde Befehle der Übersicht: POST same-origin mit JSON-Body wie api/auth.ts. Der Body ist
// genau die Route-Form aus @fluvo/schemas (Bestell-ID im Pfad, Rolle und Akteur setzt der Server).
// Die Antwort bei Erfolg wird nicht gelesen — die Übersicht lädt danach neu. Der Server meldet
// unzulässige Übergänge, fehlende/ungültige Gründe und einen abgeschlossenen Tag als 409
// (http-result.ts, `statusForRejection`); das ist hier `conflict`.

const ADVANCE_DELIVERED: AdvanceOrderBody = { to: 'delivered' };
const ADVANCE_UNPAID: AdvanceOrderBody = {
  to: 'ended_unpaid',
  reason: 'sonstiges',
  note: 'Tür blieb zu (erfunden)',
};
const CANCEL: CancelOrderBody = { reason: 'kunde_abgesagt' };
const CANCEL_WITH_NOTE: CancelOrderBody = {
  reason: 'sonstiges',
  note: 'Doppelt angelegt (erfunden)',
};

type Command = 'advance' | 'cancel';

function send(api: OrdersApi, command: Command, id: string = ORDER_ID) {
  return command === 'advance'
    ? api.advanceOrder(id, ADVANCE_DELIVERED)
    : api.cancelOrder(id, CANCEL);
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

function bodyOf(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (typeof body !== 'string') throw new Error('test: body is not a JSON string');
  return JSON.parse(body);
}

describe('orders API: advanceOrder', () => {
  it('sendet POST same-origin an /api/orders/<id>/advance mit JSON-Body', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(200, { ok: true, status: 'delivered', changed: true }),
    );
    const api = createOrdersApi(fetchImpl);

    expect(await api.advanceOrder(ORDER_ID, ADVANCE_DELIVERED)).toEqual({
      status: 'ok',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/advance`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(headerOf(calls[0]?.init, 'content-type')).toBe('application/json');
    expect(bodyOf(calls[0]?.init)).toEqual({ to: 'delivered' });
  });

  it('schickt genau die Route-Form, die das Schema der Route annimmt', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, {}));
    const api = createOrdersApi(fetchImpl);

    await api.advanceOrder(ORDER_ID, { to: 'handed_over' });
    await api.advanceOrder(ORDER_ID, ADVANCE_UNPAID);

    expect(calls).toHaveLength(2);
    expect(AdvanceOrderBodySchema.parse(bodyOf(calls[0]?.init))).toEqual({
      to: 'handed_over',
    });
    expect(AdvanceOrderBodySchema.parse(bodyOf(calls[1]?.init))).toEqual(ADVANCE_UNPAID);
  });

  it('trägt den Grund-Freitext nur im Body, nie in der Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, {}));
    const api = createOrdersApi(fetchImpl);

    await api.advanceOrder(ORDER_ID, ADVANCE_UNPAID);

    expect(calls[0]?.url).not.toContain('erfunden');
    expect(calls[0]?.url).not.toContain('sonstiges');
    expect(calls[0]?.url).not.toContain('?');
  });
});

describe('orders API: cancelOrder', () => {
  it('sendet POST same-origin an /api/orders/<id>/cancel mit JSON-Body', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(200, { ok: true, status: 'cancelled', changed: true }),
    );
    const api = createOrdersApi(fetchImpl);

    expect(await api.cancelOrder(ORDER_ID, CANCEL)).toEqual({ status: 'ok' });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/cancel`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(headerOf(calls[0]?.init, 'content-type')).toBe('application/json');
    expect(bodyOf(calls[0]?.init)).toEqual({ reason: 'kunde_abgesagt' });
  });

  it('schickt genau die Route-Form, die das Schema der Route annimmt', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, {}));
    const api = createOrdersApi(fetchImpl);

    await api.cancelOrder(ORDER_ID, CANCEL_WITH_NOTE);

    expect(CancelOrderBodySchema.parse(bodyOf(calls[0]?.init))).toEqual(CANCEL_WITH_NOTE);
    expect(calls[0]?.url).not.toContain('erfunden');
  });
});

describe('orders API: Ergebnisse der Befehle', () => {
  const commands: readonly Command[] = ['advance', 'cancel'];
  for (const command of commands) {
    const make = (status: number, body: unknown = {}) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, body)).fetchImpl);

    it(`${command}: 200 und 201 sind ok, die Antwort wird nicht gelesen`, async () => {
      expect(await send(make(200), command)).toEqual({ status: 'ok' });
      expect(await send(make(201), command)).toEqual({ status: 'ok' });
      const broken = createOrdersApi(stubFetch(() => brokenJsonResponse()).fetchImpl);
      expect(await send(broken, command)).toEqual({ status: 'ok' });
    });

    it(`${command}: 400 → bad_request, 401 → session_expired, 404 → not_found`, async () => {
      expect(await send(make(400, { error: 'invalid_input', issues: [] }), command)).toEqual({
        status: 'bad_request',
      });
      expect(await send(make(401, { error: 'unauthorized' }), command)).toEqual({
        status: 'session_expired',
      });
      expect(await send(make(404, { error: 'not_found' }), command)).toEqual({
        status: 'not_found',
      });
    });

    it(`${command}: 409 (unzulässiger Übergang) → conflict`, async () => {
      const result = await send(
        make(409, {
          ok: false,
          error: 'invalid_transition',
          from: 'delivered',
          to: 'cancelled',
        }),
        command,
      );
      expect(result.status).toBe('conflict');
    });

    it(`${command}: 409 auch bei kaputtem Body → conflict, nicht error`, async () => {
      const api = createOrdersApi(
        stubFetch(
          () =>
            new Response('nicht json', {
              status: 409,
              headers: { 'content-type': 'application/json' },
            }),
        ).fetchImpl,
      );
      expect((await send(api, command)).status).toBe('conflict');
    });

    it(`${command}: 403, 500 und 503 → error`, async () => {
      expect(await send(make(403, { error: 'forbidden' }), command)).toEqual({
        status: 'error',
      });
      expect(await send(make(500), command)).toEqual({ status: 'error' });
      expect(await send(make(503), command)).toEqual({ status: 'error' });
    });

    it(`${command}: eine fetch-Ablehnung → network`, async () => {
      expect(await send(createOrdersApi(rejectingFetch), command)).toEqual({
        status: 'network',
      });
    });

    it(`${command}: unser eigenes Zeitlimit → timeout (nicht network)`, async () => {
      vi.useFakeTimers();
      try {
        const api = createOrdersApi(hangingFetch(), 1000);
        const pending = send(api, command);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await pending).toEqual({ status: 'timeout' });
      } finally {
        vi.useRealTimers();
      }
    });

    it(`${command}: kodiert die ID im Pfad`, async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, {}));
      await send(createOrdersApi(fetchImpl), command, 'a/b?c#d');

      expect(calls[0]?.url).toBe(`/api/orders/a%2Fb%3Fc%23d/${command}`);
    });

    it(`${command}: wirft nie, auch wenn fetch synchron wirft`, async () => {
      // Testdouble für die globale fetch-Signatur, siehe stubFetch.
      const throwing = (() => {
        throw new TypeError('kaputt');
      }) as typeof fetch;
      await expect(send(createOrdersApi(throwing), command)).resolves.toEqual({
        status: 'network',
      });
    });
  }
});
