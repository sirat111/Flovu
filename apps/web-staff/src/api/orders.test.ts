import { describe, expect, it, vi } from 'vitest';
import {
  AcknowledgeOrderBodySchema,
  AdvanceOrderBodySchema,
  CancelOrderBodySchema,
  type AcknowledgeOrderBody,
  type AdvanceOrderBody,
  type CancelOrderBody,
  type DoneOrdersResponse,
  type OpenOrdersResponse,
  type OrderDetail,
} from '@fluvo/schemas';
import { timedRequest } from './http';
import { createOrdersApi, type OrdersApi } from './orders';

// Lese-API der Übersicht (ADR 0037, Muster wie api/auth.ts): same-origin `fetch` mit Zeitlimit, jede
// 200-Antwort an der Grenze mit den Zod-Schemas aus @fluvo/schemas geprüft, je Status ein typisiertes
// Ergebnis, nichts geworfen. Unser eigenes Zeitlimit ist `timeout`, eine fetch-Ablehnung `network`,
// alles Unerwartete (kaputtes JSON, falsche Form, 5xx) `error`; 403 ist nur bei den Befehlen eigener
// Fall. `fetch` wird hereingereicht.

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
  server_time: '2026-10-06T10:05:00.000Z',
  preorder_highlight_minutes: 30,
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
      due_at: null,
      contact_name: 'Max Muster (erfunden)',
      total_cents: 1250,
      manual_total: false,
      delivery_address_pending: false,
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
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T16:05:00.000Z',
  due_at: null,
  subtotal_cents: 1990,
  total_cents: 2340,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 2,
      item_number: '17',
      item_name: 'Pizza Beispiel',
      variant_name: null,
      unit_price_cents: 995,
      line_total_cents: 1990,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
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

  // Ein neuerer Server darf Felder schicken, die diese Fassung der App nicht kennt (ADR 0025, Nachtrag).
  it('überliest ein unbekanntes Feld ganz oben in der Liste', async () => {
    const extra = { ...OPEN_RESPONSE, unexpected: true };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, extra)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({
      status: 'ok',
      view: 'open',
      list: OPEN_RESPONSE,
    });
  });

  it('überliest ein unbekanntes Feld in einer einzelnen Bestellung der Liste', async () => {
    const extra = {
      ...OPEN_RESPONSE,
      orders: [{ ...OPEN_RESPONSE.orders[0], unexpected: { nested: 1 } }],
      incomplete: [{ ...OPEN_RESPONSE.incomplete[0], unexpected: 'x' }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, extra)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({
      status: 'ok',
      view: 'open',
      list: OPEN_RESPONSE,
    });
  });

  it('macht aus einer Liste mit unbekanntem Feld und fehlendem Pflichtfeld weiter error', async () => {
    const { truncated: _truncated, ...withoutTruncated } = OPEN_RESPONSE;
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { ...withoutTruncated, unexpected: true })).fetchImpl,
    );

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('macht aus einer Bestellung mit falschem Typ weiter error, auch neben einem unbekannten Feld', async () => {
    const broken = {
      ...OPEN_RESPONSE,
      orders: [{ ...OPEN_RESPONSE.orders[0], total_cents: '2340', unexpected: true }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.listOrders('open')).toEqual({ status: 'error' });
  });

  it('macht aus einer erledigten Bestellung mit unbekanntem Status weiter error', async () => {
    const broken = {
      ...DONE_RESPONSE,
      orders: [{ ...DONE_RESPONSE.orders[0], status: 'paused', unexpected: true }],
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, broken)).fetchImpl);

    expect(await api.listOrders('done')).toEqual({ status: 'error' });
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

  it('überliest unbekannte Felder tief im Bestellblatt', async () => {
    const extra = {
      ...DETAIL,
      unexpected: 1,
      positions: DETAIL.positions.map((position) => ({ ...position, unexpected: [2] })),
      customer: {
        ...DETAIL.customer,
        unexpected: 3,
        address: { ...DETAIL.customer?.address, unexpected: { deep: 4 } },
      },
      delivery: { ...DETAIL.delivery, unexpected: null },
    };
    const api = createOrdersApi(stubFetch(() => jsonResponse(200, extra)).fetchImpl);

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'ok', order: DETAIL });
  });

  it('macht aus einem Bestellblatt mit unbekanntem Status weiter error', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { ...DETAIL, status: 'paused', unexpected: 1 })).fetchImpl,
    );

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
  });

  it('macht aus einem Bestellblatt ohne Positionen-Feld weiter error', async () => {
    const { positions: _positions, ...withoutPositions } = DETAIL;
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { ...withoutPositions, unexpected: 1 })).fetchImpl,
    );

    expect(await api.getOrderDetail(ORDER_ID)).toEqual({ status: 'error' });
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
// Die 200-Antwort wird mit dem Ergebnis-Schema des Befehls geprüft und trägt `changed` nach oben:
// `changed:false` heißt „war schon so“, damit die Übersicht ehrlich melden kann. Ein ungültiger
// 200-Body ist `error`. Der Server meldet unzulässige Übergänge, fehlende/ungültige Gründe und einen
// abgeschlossenen Tag als 409 (http-result.ts, `statusForRejection`); das ist hier `conflict`. 403 ist
// `forbidden` — die Rolle darf das nicht, ein neuer Versuch hilft nicht.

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
const ACKNOWLEDGE: AcknowledgeOrderBody = {};
const ACKNOWLEDGE_WITH_KEY: AcknowledgeOrderBody = {
  idempotency_key: '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c01',
};

type Command = 'advance' | 'cancel' | 'acknowledge';

function send(api: OrdersApi, command: Command, id: string = ORDER_ID) {
  if (command === 'advance') return api.advanceOrder(id, ADVANCE_DELIVERED);
  if (command === 'cancel') return api.cancelOrder(id, CANCEL);
  return api.acknowledgeOrder(id, ACKNOWLEDGE);
}

// Gültige 200-Antworten je Befehl, wie der Server sie schickt (Ergebnis-Schemas in @fluvo/schemas).
function okBody(command: Command, changed: boolean): Record<string, unknown> {
  if (command === 'advance') return { ok: true, status: 'delivered', changed };
  if (command === 'cancel') return { ok: true, status: 'cancelled', changed };
  return { ok: true, acknowledged: true, changed };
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
      changed: true,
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

    expect(await api.cancelOrder(ORDER_ID, CANCEL)).toEqual({
      status: 'ok',
      changed: true,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/cancel`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(headerOf(calls[0]?.init, 'content-type')).toBe('application/json');
    expect(bodyOf(calls[0]?.init)).toEqual({ reason: 'kunde_abgesagt' });
  });

  it.each(['none', 'withdrawn', 'already_out'] as const)(
    'reicht den Ausgang des Bons %s weiter',
    async (outcome) => {
      const { fetchImpl } = stubFetch(() =>
        jsonResponse(200, { ok: true, status: 'cancelled', changed: true, print_outcome: outcome }),
      );
      const api = createOrdersApi(fetchImpl);

      expect(await api.cancelOrder(ORDER_ID, CANCEL)).toEqual({
        status: 'ok',
        changed: true,
        printOutcome: outcome,
      });
    },
  );

  it('liest einen unbekannten Ausgang des Bons als Fehler, nicht als Erfolg', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(200, { ok: true, status: 'cancelled', changed: true, print_outcome: 'printed' }),
    );
    const api = createOrdersApi(fetchImpl);

    expect(await api.cancelOrder(ORDER_ID, CANCEL)).toEqual({ status: 'error' });
  });

  it('schickt genau die Route-Form, die das Schema der Route annimmt', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, {}));
    const api = createOrdersApi(fetchImpl);

    await api.cancelOrder(ORDER_ID, CANCEL_WITH_NOTE);

    expect(CancelOrderBodySchema.parse(bodyOf(calls[0]?.init))).toEqual(CANCEL_WITH_NOTE);
    expect(calls[0]?.url).not.toContain('erfunden');
  });
});

describe('orders API: completeDeliveryAddress', () => {
  const BODY = {
    idempotency_key: 'address-1',
    street: 'Nachtragsgasse (erfunden)',
    house_number: '77Q',
  };

  function answer(status: number, body: unknown) {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(status, body));
    return { api: createOrdersApi(fetchImpl), calls };
  }

  it('sendet POST same-origin, die Adresse nur im Body, nie in der Adresszeile', async () => {
    const { api, calls } = answer(200, { ok: true, changed: true });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
      status: 'ok',
      changed: true,
    });

    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/delivery-address`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(bodyOf(calls[0]?.init)).toEqual(BODY);
  });

  it('meldet `changed:false` als solches', async () => {
    const { api } = answer(200, { ok: true, changed: false });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
      status: 'ok',
      changed: false,
    });
  });

  it('reicht den Pflicht-Hinweis des Servers weiter (ADR 0022 Punkt 9)', async () => {
    const notice = {
      reason: 'address',
      copies: 'driver_only',
      from_total_cents: 1800,
      to_total_cents: 1800,
      notice_seq: 4,
    };
    const { api } = answer(200, { ok: true, changed: true, reprint_notice: notice });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
      status: 'ok',
      changed: true,
      reprintNotice: notice,
    });
  });

  it.each(['not_open', 'not_pending', 'replay_mismatch', 'idempotency_key_reused'] as const)(
    'unterscheidet die 409 %s',
    async (error) => {
      const { api } = answer(409, { ok: false, error });

      expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
        status: 'conflict',
        error,
      });
    },
  );

  it('eine unlesbare 409 bleibt ein Konflikt ohne Code', async () => {
    const { api } = answer(409, { surprise: true });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
      status: 'conflict',
      error: null,
    });
  });

  it('eine 400 nennt die Feldpfade', async () => {
    const { api } = answer(400, {
      error: 'invalid_input',
      issues: [{ path: 'street', code: 'invalid_format' }],
    });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({
      status: 'rejected',
      paths: ['street'],
    });
  });

  it.each([
    [404, { error: 'not_found' }, 'not_found'],
    [403, { error: 'forbidden' }, 'forbidden'],
    [401, { error: 'unauthorized' }, 'session_expired'],
    [500, { error: 'internal' }, 'error'],
  ])('übersetzt %i', async (code, body, status) => {
    const { api } = answer(code, body);

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({ status });
  });

  it('eine 200 ohne gültige Form ist kein stiller Erfolg', async () => {
    const { api } = answer(200, { ok: true });

    expect(await api.completeDeliveryAddress(ORDER_ID, BODY)).toEqual({ status: 'error' });
  });
});

describe('orders API: acknowledgeOrder', () => {
  it('sendet POST same-origin an /api/orders/<id>/acknowledge mit leerem JSON-Body', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(200, { ok: true, acknowledged: true, changed: true }),
    );
    const api = createOrdersApi(fetchImpl);

    expect(await api.acknowledgeOrder(ORDER_ID, ACKNOWLEDGE)).toEqual({
      status: 'ok',
      changed: true,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/acknowledge`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(headerOf(calls[0]?.init, 'content-type')).toBe('application/json');
    expect(bodyOf(calls[0]?.init)).toEqual({});
  });

  it('schickt den Idempotenz-Schlüssel im Body, in der Form, die das Schema der Route annimmt', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(200, { ok: true, acknowledged: true, changed: true }),
    );
    const api = createOrdersApi(fetchImpl);

    await api.acknowledgeOrder(ORDER_ID, ACKNOWLEDGE_WITH_KEY);

    expect(AcknowledgeOrderBodySchema.parse(bodyOf(calls[0]?.init))).toEqual(ACKNOWLEDGE_WITH_KEY);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}/acknowledge`);
  });

  it('meldet eine schon quittierte Bestellung als ok mit changed: false', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { ok: true, acknowledged: true, changed: false }))
        .fetchImpl,
    );

    expect(await api.acknowledgeOrder(ORDER_ID, ACKNOWLEDGE)).toEqual({
      status: 'ok',
      changed: false,
    });
  });

  it('nimmt eine 200-Antwort, die nicht quittiert meldet, nicht als Erfolg', async () => {
    const api = createOrdersApi(
      stubFetch(() => jsonResponse(200, { ok: true, acknowledged: false, changed: true }))
        .fetchImpl,
    );

    expect(await api.acknowledgeOrder(ORDER_ID, ACKNOWLEDGE)).toEqual({
      status: 'error',
    });
  });
});

describe('orders API: Ergebnisse der Befehle', () => {
  const commands: readonly Command[] = ['advance', 'cancel', 'acknowledge'];
  for (const command of commands) {
    const make = (status: number, body: unknown = {}) =>
      createOrdersApi(stubFetch(() => jsonResponse(status, body)).fetchImpl);

    it(`${command}: 200 trägt changed aus der Antwort (true und false)`, async () => {
      expect(await send(make(200, okBody(command, true)), command)).toEqual({
        status: 'ok',
        changed: true,
      });
      expect(await send(make(200, okBody(command, false)), command)).toEqual({
        status: 'ok',
        changed: false,
      });
    });

    it(`${command}: eine 200-Antwort ohne gültigen Body ist error, nie ok`, async () => {
      expect(await send(make(200, {}), command)).toEqual({ status: 'error' });
      const broken = createOrdersApi(stubFetch(() => brokenJsonResponse()).fetchImpl);
      expect(await send(broken, command)).toEqual({ status: 'error' });
      const wrongType = { ...okBody(command, true), changed: 'ja' };
      expect(await send(make(200, wrongType), command)).toEqual({
        status: 'error',
      });
    });

    it(`${command}: überliest ein unbekanntes Feld in der 200-Antwort`, async () => {
      const extra = { ...okBody(command, true), unexpected: true };
      expect(await send(make(200, extra), command)).toEqual(
        await send(make(200, okBody(command, true)), command),
      );
    });

    it(`${command}: eine 200-Antwort mit ok: false ist error, nicht ok`, async () => {
      expect(await send(make(200, { ok: false, error: 'not_found' }), command)).toEqual({
        status: 'error',
      });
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

    // Ein fremd vergebener Schlüssel sagt nichts über den Stand der Bestellung: kein veralteter Stand.
    it(`${command}: 409 idempotency_key_reused → key_reused, nicht conflict`, async () => {
      expect(
        await send(make(409, { ok: false, error: 'idempotency_key_reused' }), command),
      ).toEqual({ status: 'key_reused' });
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

    it(`${command}: 403 → forbidden, auch bei kaputtem Body`, async () => {
      expect(await send(make(403, { ok: false, error: 'forbidden' }), command)).toEqual({
        status: 'forbidden',
      });
      const api = createOrdersApi(
        stubFetch(
          () =>
            new Response('nicht json', {
              status: 403,
              headers: { 'content-type': 'application/json' },
            }),
        ).fetchImpl,
      );
      expect(await send(api, command)).toEqual({ status: 'forbidden' });
    });

    it(`${command}: 500 und 503 → error`, async () => {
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

// Das Zeitlimit gilt für die ganze Antwort, nicht nur bis zum Kopf: ein Server, der den Kopf schickt
// und dann mit dem Körper hängt, darf die Übersicht nicht dauerhaft blockieren. Das Double verhält sich
// wie ein echtes fetch: bricht unser AbortController ab, bricht auch das Lesen des Körpers ab.
function bodyFetch(body: unknown, deliverAfterMs: number | null): typeof fetch {
  // Testdouble für die globale fetch-Signatur, siehe stubFetch.
  return ((_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let done = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener('abort', () => {
          if (done) return;
          done = true;
          controller.error(new DOMException('aborted', 'AbortError'));
        });
        if (deliverAfterMs === null) return;
        setTimeout(() => {
          if (done) return;
          done = true;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          controller.close();
        }, deliverAfterMs);
      },
    });
    return Promise.resolve(
      new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }),
    );
  }) as typeof fetch;
}

type Call = 'listOrders' | 'getOrderDetail' | Command;

function callOf(api: OrdersApi, call: Call): Promise<unknown> {
  if (call === 'listOrders') return api.listOrders('open');
  if (call === 'getOrderDetail') return api.getOrderDetail(ORDER_ID);
  return send(api, call);
}

function validBody(call: Call): unknown {
  if (call === 'listOrders') return OPEN_RESPONSE;
  if (call === 'getOrderDetail') return DETAIL;
  return okBody(call, true);
}

function okResult(call: Call): unknown {
  if (call === 'listOrders') return { status: 'ok', view: 'open', list: OPEN_RESPONSE };
  if (call === 'getOrderDetail') return { status: 'ok', order: DETAIL };
  return { status: 'ok', changed: true };
}

// Ergebnis festhalten, ohne darauf zu warten: ein hängender Körper würde sonst den Test aufhalten.
function track<T>(promise: Promise<T>): { readonly value: () => T | undefined } {
  let value: T | undefined;
  void promise.then((v) => {
    value = v;
  });
  return { value: () => value };
}

describe('orders API: Zeitlimit deckt auch den Antwort-Körper ab', () => {
  const calls: readonly Call[] = [
    'listOrders',
    'getOrderDetail',
    'advance',
    'cancel',
    'acknowledge',
  ];
  for (const call of calls) {
    it(`${call}: ein Körper, der nie ankommt, endet mit dem Zeitlimit als timeout`, async () => {
      vi.useFakeTimers();
      try {
        const api = createOrdersApi(bodyFetch(validBody(call), null), 1000);
        const result = track(callOf(api, call));
        await vi.advanceTimersByTimeAsync(1000);
        expect(result.value()).toEqual({ status: 'timeout' });
      } finally {
        vi.useRealTimers();
      }
    });

    it(`${call}: ein Körper, der erst nach dem Zeitlimit kommt, ist timeout, nicht ok`, async () => {
      vi.useFakeTimers();
      try {
        const api = createOrdersApi(bodyFetch(validBody(call), 1500), 1000);
        const result = track(callOf(api, call));
        await vi.advanceTimersByTimeAsync(1000);
        expect(result.value()).toEqual({ status: 'timeout' });
        await vi.advanceTimersByTimeAsync(500);
        expect(result.value()).toEqual({ status: 'timeout' });
      } finally {
        vi.useRealTimers();
      }
    });

    it(`${call}: ein Körper, der vor dem Zeitlimit fertig ist, bleibt ok`, async () => {
      vi.useFakeTimers();
      try {
        const api = createOrdersApi(bodyFetch(validBody(call), 500), 1000);
        const result = track(callOf(api, call));
        await vi.advanceTimersByTimeAsync(500);
        expect(result.value()).toEqual(okResult(call));
        await vi.advanceTimersByTimeAsync(1000);
        expect(result.value()).toEqual(okResult(call));
      } finally {
        vi.useRealTimers();
      }
    });
  }
});

// Der Leser der Antwort (`handle`) wirft vertragsgemaess nicht; tut er es doch, ist das ein Fehler auf
// unserer Seite und kein Verbindungsproblem — nur unser eigener Abbruch bleibt `timeout`.
describe('Transport: ein unerwarteter Wurf beim Lesen der Antwort', () => {
  it('ergibt error, nicht network', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(200, {}));
    const result = await timedRequest(fetchImpl, '/api/x', { method: 'GET' }, 1000, () => {
      throw new Error('kaputt');
    });
    expect(result).toEqual({ status: 'error' });
  });

  it('ergibt error auch bei einer abgelehnten Promise aus dem Leser', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(200, {}));
    const result = await timedRequest(fetchImpl, '/api/x', { method: 'GET' }, 1000, () =>
      Promise.reject(new Error('kaputt')),
    );
    expect(result).toEqual({ status: 'error' });
  });

  it('bleibt timeout, wenn der Leser wirft, weil unser Zeitlimit das Lesen abgebrochen hat', async () => {
    vi.useFakeTimers();
    try {
      const pending = track(
        timedRequest(bodyFetch(DETAIL, null), '/api/x', { method: 'GET' }, 1000, async (res) => {
          return res.text();
        }),
      );
      await vi.advanceTimersByTimeAsync(1000);
      expect(pending.value()).toEqual({ status: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
