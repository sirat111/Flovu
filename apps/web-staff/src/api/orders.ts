import {
  type AdvanceOrderBody,
  type CancelOrderBody,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  type DoneOrdersResponse,
  type OpenOrdersResponse,
  type OrderDetail,
  type OrderListView,
} from '@fluvo/schemas';
import { DEFAULT_TIMEOUT_MS } from './auth';

// API der Übersicht (ADR 0037, gleiches Muster wie auth.ts): same-origin `fetch` mit Zeitlimit,
// jede 200-Antwort an der Grenze mit den Schemas aus @fluvo/schemas geprüft, je Status ein typisiertes
// Ergebnis — nichts wird geworfen. In der URL steht höchstens die Bestell-ID, nie Personendaten
// (Regel 8). Unser eigenes Zeitlimit ist `timeout`, eine fetch-Ablehnung ohne unseren Abbruch
// `network`; kaputtes JSON, eine unerwartete Form und jeder andere Status sind `error`.

class TimeoutError extends Error {}

type Failure = 'bad_request' | 'session_expired' | 'network' | 'timeout' | 'error';

// Die Liste trägt ihre Ansicht mit, damit der Aufrufer die Form ohne Überladung unterscheiden kann.
export type ListOrdersResult =
  | { readonly status: 'ok'; readonly view: 'open'; readonly list: OpenOrdersResponse }
  | { readonly status: 'ok'; readonly view: 'done'; readonly list: DoneOrdersResponse }
  | { readonly status: Failure };

export type GetOrderDetailResult =
  | { readonly status: 'ok'; readonly order: OrderDetail }
  | { readonly status: Failure | 'not_found' };

// Befehle: bei Erfolg wird die Antwort nicht gelesen, die Übersicht lädt danach neu. `conflict` ist
// jede 409 des Servers (unzulässiger Übergang, fehlender oder ungültiger Grund, Tag abgeschlossen,
// siehe apps/api http-result.ts): die Bestellung steht nicht mehr so, wie die Ansicht sie zeigt.
export type OrderCommandResult =
  { readonly status: 'ok' } | { readonly status: Failure | 'not_found' | 'conflict' };

export interface OrdersApi {
  listOrders(view: OrderListView): Promise<ListOrdersResult>;
  getOrderDetail(id: string): Promise<GetOrderDetailResult>;
  advanceOrder(id: string, body: AdvanceOrderBody): Promise<OrderCommandResult>;
  cancelOrder(id: string, body: CancelOrderBody): Promise<OrderCommandResult>;
}

const API_BASE = '/api';

interface Parser<T> {
  parse(input: unknown): T;
}

function rejectionStatus(error: unknown): 'timeout' | 'network' {
  return error instanceof TimeoutError ? 'timeout' : 'network';
}

// 404 ist nur beim Detail eine eigene Antwort; bei der Liste gibt es ihn nicht und er ist `error`.
function failureFor(status: number): Failure {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'session_expired';
  return 'error';
}

export function createOrdersApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): OrdersApi {
  async function request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${API_BASE}${path}`, { ...init, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function get(path: string): Promise<Response> {
    return request(path, { method: 'GET', credentials: 'same-origin' });
  }

  // Wie auth.ts: JSON-Body, same-origin; der Browser schickt dabei den Origin mit (Herkunftsprüfung,
  // ADR 0037).
  function post(path: string, body: unknown): Promise<Response> {
    return request(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function command(path: string, body: unknown): Promise<OrderCommandResult> {
    let res: Response;
    try {
      res = await post(path, body);
    } catch (error) {
      return { status: rejectionStatus(error) };
    }
    if (res.status === 200 || res.status === 201) return { status: 'ok' };
    if (res.status === 404) return { status: 'not_found' };
    if (res.status === 409) return { status: 'conflict' };
    return { status: failureFor(res.status) };
  }

  // Ungültiges JSON oder eine unerwartete Form ergibt `undefined` (→ `error` beim Aufrufer).
  async function readParsed<T>(res: Response, schema: Parser<T>): Promise<T | undefined> {
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return undefined;
    }
    try {
      return schema.parse(raw);
    } catch {
      return undefined;
    }
  }

  return {
    async listOrders(view) {
      let res: Response;
      try {
        res = await get(`/orders?view=${view}`);
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      if (res.status !== 200) return { status: failureFor(res.status) };
      if (view === 'open') {
        const list = await readParsed(res, OpenOrdersResponseSchema);
        return list === undefined ? { status: 'error' } : { status: 'ok', view, list };
      }
      const list = await readParsed(res, DoneOrdersResponseSchema);
      return list === undefined ? { status: 'error' } : { status: 'ok', view, list };
    },

    async getOrderDetail(id) {
      let res: Response;
      try {
        res = await get(`/orders/${encodeURIComponent(id)}`);
      } catch (error) {
        return { status: rejectionStatus(error) };
      }
      if (res.status === 404) return { status: 'not_found' };
      if (res.status !== 200) return { status: failureFor(res.status) };
      const order = await readParsed(res, OrderDetailSchema);
      return order === undefined ? { status: 'error' } : { status: 'ok', order };
    },

    advanceOrder(id, body) {
      return command(`/orders/${encodeURIComponent(id)}/advance`, body);
    },

    cancelOrder(id, body) {
      return command(`/orders/${encodeURIComponent(id)}/cancel`, body);
    },
  };
}
