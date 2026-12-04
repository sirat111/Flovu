import {
  OrderPrintCopiesResponseSchema,
  PrintingStatusResponseSchema,
  type OrderPrintCopiesResponse,
  type PrintingStatusResponse,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Lesewege des Druckzustands: `GET /api/printing/status` (Drucker und wartende Bons des Restaurants) und
// `GET /api/orders/:id/print-copies` (Zustand je Bon-Exemplar einer Bestellung). In der Adresse steht nur die
// Bestell-ID (Regel 8).

type Failure = 'session_expired' | 'network' | 'timeout' | 'error';

export type GetPrintingStatusResult =
  | { readonly status: 'ok'; readonly printing: PrintingStatusResponse }
  | { readonly status: Failure };

export type GetOrderPrintCopiesResult =
  | { readonly status: 'ok'; readonly copies: OrderPrintCopiesResponse['copies'] }
  | { readonly status: Failure | 'not_found' };

export interface PrintingStatusApi {
  getPrintingStatus(): Promise<GetPrintingStatusResult>;
}

export interface OrderPrintCopiesApi {
  getOrderPrintCopies(orderId: string): Promise<GetOrderPrintCopiesResult>;
}

export type PrintingApi = PrintingStatusApi & OrderPrintCopiesApi;

const API_BASE = '/api';
const READ: RequestInit = { method: 'GET', credentials: 'same-origin' };
const ERROR = { status: 'error' } as const;

async function statusOf(res: Response): Promise<GetPrintingStatusResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status !== 200) return ERROR;
  const printing = await readParsed(res, PrintingStatusResponseSchema);
  return printing === undefined ? ERROR : { status: 'ok', printing };
}

async function copiesOf(res: Response): Promise<GetOrderPrintCopiesResult> {
  if (res.status === 401) return { status: 'session_expired' };
  if (res.status === 404) return { status: 'not_found' };
  if (res.status !== 200) return ERROR;
  const body = await readParsed(res, OrderPrintCopiesResponseSchema);
  return body === undefined ? ERROR : { status: 'ok', copies: body.copies };
}

export function createPrintingApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): PrintingApi {
  return {
    getPrintingStatus() {
      return timedRequest(
        fetchImpl,
        `${API_BASE}/printing/status`,
        READ,
        timeoutMs,
        statusOf,
        undefined,
        transport,
      );
    },
    getOrderPrintCopies(orderId) {
      return timedRequest(
        fetchImpl,
        `${API_BASE}/orders/${encodeURIComponent(orderId)}/print-copies`,
        READ,
        timeoutMs,
        copiesOf,
        undefined,
        transport,
      );
    },
  };
}
