import { describe, expect, it } from 'vitest';
import { OrderDetailSchema, type CreateOrderBody, type OrderDetail } from '@fluvo/schemas';
import { createNewOrderApi } from './new-order';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Anlegen und Lesen der Seite „Neue Bestellung“: `POST /api/orders` (createOrder) und
// `GET /api/orders/:id` für die Bestätigung — die Antwort auf das Anlegen trägt keine Summe. Same-origin
// `fetch` mit Zeitlimit, keiner Umleitung folgen, nichts wird geworfen.
//
// Beim Anlegen zählt, ob der Ausgang SICHER ist:
//  - `created`: 201 mit gültiger Erfolgs-Form.
//  - `rejected`: der Server hat sicher nicht angelegt und sagt warum — 409 mit typisiertem Fehler,
//    404 `not_found`, 400 `invalid_input` mit den Feldpfaden (nie den Werten).
//  - `session_expired`: 401, die Sitzung prüft der Server vor dem Befehl.
//  - `unclear`: alles andere — Netzabbruch, Zeitlimit, 5xx, eine Antwort, die wir nicht verstehen (auch
//    ein 201 mit kaputtem Körper). Dann ist offen, ob die Bestellung entstand; der Aufrufer wiederholt mit
//    demselben Schlüssel und demselben Body.
// Erfundene Testdaten.

const ITEM_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000011';
const VARIANT_ID = '0f0f0f0f-0f0f-4f0f-8f0f-000000000021';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const NAME = 'Testkunde Anlegen (erfunden)';
const PHONE = '+49 30 23125 201';

const BODY: CreateOrderBody = {
  order_type: 'pickup',
  idempotency_key: '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a.1',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2 }],
  contact_name: NAME,
  contact_phone: PHONE,
  note: 'Bitte klingeln (erfunden)',
};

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

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Testdouble wie oben: eine fetch-Ablehnung ohne unseren Abbruch (offline, auch eine Umleitung bei
// `redirect: 'error'`).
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

const CREATED = { ok: true, order_id: ORDER_ID, order_number: '0042', status: 'received' };

const DETAIL: OrderDetail = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '0042',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T10:05:00.000Z',
  due_at: null,
  subtotal_cents: 2300,
  total_cents: 2300,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 2,
      item_number: '23',
      item_name: 'Pizza Probe (erfunden)',
      variant_name: 'groß',
      unit_price_cents: 1150,
      line_total_cents: 2300,
      options: [],
      ...POSITION_WITHOUT_REMOVALS,
      note: null,
    },
  ],
  customer: { contact_name: NAME, contact_phone: PHONE, note: null, address: null },
  delivery: null,
  ended_at: null,
  reason_code: null,
});

describe('createNewOrderApi: createOrder — Anfrage', () => {
  it('schickt POST /api/orders same-origin, ohne Umleitung, mit dem Body als JSON', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(201, CREATED));
    await createNewOrderApi(fetchImpl).createOrder(BODY);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe('/api/orders');
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.credentials).toBe('same-origin');
    expect(call?.init?.redirect).toBe('error');
    expect(new Headers(call?.init?.headers).get('content-type')).toMatch(/^application\/json/);
    expect(JSON.parse(String(call?.init?.body))).toStrictEqual(BODY);
  });

  it('trägt Name und Rufnummer nur im Body, nie in der Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(201, CREATED));
    await createNewOrderApi(fetchImpl).createOrder(BODY);

    const url = calls[0]?.url ?? '';
    expect(url).not.toContain('23125');
    expect(url).not.toContain('erfunden');
    expect(url).not.toContain('?');
  });
});

describe('createNewOrderApi: createOrder — sicher angelegt', () => {
  it('liefert bei 201 Bestell-ID und Bestellnummer', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(201, CREATED));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'created',
      orderId: ORDER_ID,
      orderNumber: '0042',
    });
  });

  it('nimmt auch den Replay an (201 mit späterem Status)', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(201, { ...CREATED, status: 'handed_over' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'created',
      orderId: ORDER_ID,
      orderNumber: '0042',
    });
  });
});

describe('createNewOrderApi: createOrder — sicher abgelehnt', () => {
  // Die Gegenprobe des Betreiber-Zugriffs läuft vor jeder Verarbeitung.
  it.each([412, 428])('%i: im Browser läuft ein anderer Zugriff', async (status) => {
    const { fetchImpl } = stubFetch(() => jsonResponse(status, { error: 'egal' }));
    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'forbidden',
      paths: [],
    });
  });

  for (const error of ['item_unavailable', 'price_missing', 'closed'] as const) {
    it(`liefert bei 409 „${error}“ die Ablehnung mit dem Code`, async () => {
      const { fetchImpl } = stubFetch(() => jsonResponse(409, { ok: false, error }));

      expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
        status: 'rejected',
        error,
        paths: [],
      });
    });
  }

  it('liefert bei 409 „day_closed“ die Ablehnung mit dem Code (Q50)', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(409, { ok: false, error: 'day_closed' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'day_closed',
      paths: [],
    });
  });

  it('liefert bei 404 die Ablehnung „not_found“ (Artikel oder Größe unbekannt)', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(404, { error: 'not_found' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'not_found',
      paths: [],
    });
  });

  it('liefert bei 400 „invalid_input“ die Feldpfade des Servers', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(400, {
        error: 'invalid_input',
        issues: [
          { path: 'contact_name', code: 'too_big' },
          { path: 'items.0.quantity', code: 'too_big' },
        ],
      }),
    );

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['contact_name', 'items.0.quantity'],
    });
  });

  it('liefert bei 400 ohne Feldpfade (Obergrenze der Summe) die Ablehnung ohne Pfade', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(400, { error: 'invalid_input' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'invalid_input',
      paths: [],
    });
  });

  // Unsichtbare Zeichen meldet der Server als `invalid_format`; die Seite nennt dafür einen anderen
  // Ausweg als bei zu großer Länge.
  it('nennt bei 400 die Feldpfade mit einem ungültigen Zeichen gesondert', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(400, {
        error: 'invalid_input',
        issues: [
          { path: 'contact_name', code: 'invalid_format' },
          { path: 'contact_phone', code: 'too_big' },
          { path: 'note', code: 'invalid_format' },
        ],
      }),
    );

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['contact_name', 'contact_phone', 'note'],
      formatPaths: ['contact_name', 'note'],
    });
  });
});

describe('createNewOrderApi: createOrder — Sitzung', () => {
  it('meldet bei 401 die abgelaufene Sitzung', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(401, { error: 'unauthorized' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'session_expired',
    });
  });
});

describe('createNewOrderApi: createOrder — unklarer Ausgang', () => {
  it('ist ohne Verbindung unklar (die Anfrage kann angekommen sein)', async () => {
    expect(await createNewOrderApi(rejectingFetch).createOrder(BODY)).toEqual({
      status: 'unclear',
    });
  });

  it('ist nach dem Zeitlimit unklar', async () => {
    expect(await createNewOrderApi(hangingFetch(), 5).createOrder(BODY)).toEqual({
      status: 'unclear',
    });
  });

  for (const status of [500, 502, 503, 504]) {
    it(`ist bei ${status} unklar`, async () => {
      const { fetchImpl } = stubFetch(() => jsonResponse(status, { error: 'internal' }));

      expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
    });
  }

  it('ist bei 201 mit kaputtem Körper unklar, nie ein stiller Erfolg und nie eine Ablehnung', async () => {
    const { fetchImpl } = stubFetch(
      () =>
        new Response('{"ok":tr', { status: 201, headers: { 'content-type': 'application/json' } }),
    );

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
  });

  it('ist bei 201 mit unerwarteter Form unklar', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(201, { ok: true, order_id: 'kaputt' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
  });

  it('ist bei 409 mit unbekanntem Fehlercode unklar (keine Ablehnung, die wir nicht verstehen)', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(409, { ok: false, error: 'neu_erfunden' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
  });

  it('ist bei einem anderen Status (z. B. 200, 429) unklar', async () => {
    for (const status of [200, 429]) {
      const { fetchImpl } = stubFetch(() => jsonResponse(status, CREATED));

      expect(await createNewOrderApi(fetchImpl).createOrder(BODY), `Status ${status}`).toEqual({
        status: 'unclear',
      });
    }
  });
});

describe('createNewOrderApi: getOrderDetail', () => {
  it('fragt GET /api/orders/:id same-origin, nur mit der ID in der Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(200, DETAIL));
    await createNewOrderApi(fetchImpl).getOrderDetail(ORDER_ID);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/orders/${ORDER_ID}`);
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('kodiert die ID für die Adresse', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse(404, { error: 'not_found' }));
    await createNewOrderApi(fetchImpl).getOrderDetail('a/b?c');

    expect(calls[0]?.url).toBe('/api/orders/a%2Fb%3Fc');
  });

  it('liefert bei 200 die geprüfte Bestellung mit der Summe des Servers', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(200, DETAIL));
    const result = await createNewOrderApi(fetchImpl).getOrderDetail(ORDER_ID);

    expect(result).toEqual({ status: 'ok', order: DETAIL });
    expect(result.status === 'ok' ? result.order.total_cents : null).toBe(2300);
  });

  it('liefert bei 404 „not_found“', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(404, { error: 'not_found' }));

    expect(await createNewOrderApi(fetchImpl).getOrderDetail(ORDER_ID)).toEqual({
      status: 'not_found',
    });
  });

  it('meldet bei 401 die abgelaufene Sitzung', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(401, { error: 'unauthorized' }));

    expect(await createNewOrderApi(fetchImpl).getOrderDetail(ORDER_ID)).toEqual({
      status: 'session_expired',
    });
  });

  it('liefert bei 500 und bei unerwarteter Form „error“', async () => {
    const broken = stubFetch(() => jsonResponse(200, { ...DETAIL, total_cents: -1 }));
    const failing = stubFetch(() => jsonResponse(500, { error: 'internal' }));

    expect(await createNewOrderApi(broken.fetchImpl).getOrderDetail(ORDER_ID)).toEqual({
      status: 'error',
    });
    expect(await createNewOrderApi(failing.fetchImpl).getOrderDetail(ORDER_ID)).toEqual({
      status: 'error',
    });
  });

  it('liefert ohne Verbindung „network“ und nach dem Zeitlimit „timeout“', async () => {
    expect(await createNewOrderApi(rejectingFetch).getOrderDetail(ORDER_ID)).toEqual({
      status: 'network',
    });
    expect(await createNewOrderApi(hangingFetch(), 5).getOrderDetail(ORDER_ID)).toEqual({
      status: 'timeout',
    });
  });
});

describe('createNewOrderApi: createOrder — Antworten einordnen', () => {
  it('erkennt ein 201 mit neuem Status und weiteren Feldern als angelegt (nur ID und Nummer zählen)', async () => {
    const { fetchImpl } = stubFetch(() =>
      jsonResponse(201, { ...CREATED, status: 'in_kitchen', printed: false }),
    );

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'created',
      orderId: ORDER_ID,
      orderNumber: '0042',
    });
  });

  it('ist bei 201 ohne Bestellnummer unklar', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(201, { ok: true, order_id: ORDER_ID }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
  });

  it('liefert bei 403 „forbidden_origin“ eine eigene Ablehnung', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(403, { error: 'forbidden_origin' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'forbidden_origin',
      paths: [],
    });
  });

  // Die Befugnis prüft der Server vor jeder Verarbeitung: sicher nichts angelegt.
  it('liefert bei 403 „forbidden“ eine sichere Ablehnung', async () => {
    const { fetchImpl } = stubFetch(() => jsonResponse(403, { error: 'forbidden' }));

    expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
      status: 'rejected',
      error: 'forbidden',
      paths: [],
    });
  });

  it('ist bei einem 403 ohne den Code des Servers unklar', async () => {
    const other = stubFetch(() => jsonResponse(403, { message: 'blocked by a proxy' }));
    const empty = stubFetch(() => new Response('', { status: 403 }));

    for (const { fetchImpl } of [other, empty]) {
      expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({ status: 'unclear' });
    }
  });

  it('liefert bei 404 ohne „not_found“ eine allgemeine Ablehnung, nicht „Artikel unbekannt“', async () => {
    const empty = stubFetch(() => new Response('', { status: 404 }));
    const other = stubFetch(() => jsonResponse(404, { message: 'Route not found' }));

    for (const { fetchImpl } of [empty, other]) {
      expect(await createNewOrderApi(fetchImpl).createOrder(BODY)).toEqual({
        status: 'rejected',
        error: 'unknown',
        paths: [],
      });
    }
  });
});
