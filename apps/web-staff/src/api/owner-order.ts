import { OwnerOrderViewSchema, type OwnerOrderView } from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Lese-Ansicht einer Bestellung aus dem Protokoll des Inhabers: nur lesen. Same-origin `fetch` mit Zeitlimit, die
// Antwort an der Grenze geprüft, nichts wird geworfen. In der Adresse steht nur die ID der Bestellung, nie
// Kundendaten. 404 heißt: Diese Bestellung gibt es hier nicht (fremd und unbekannt sehen gleich aus).

export type ReadOwnerOrderResult =
  | { readonly status: 'ok'; readonly view: OwnerOrderView }
  | { readonly status: 'not_found' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerOrderApi {
  readOrder(orderId: string): Promise<ReadOwnerOrderResult>;
}

const FAILED = { status: 'failed' } as const;

export function createOwnerOrderApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerOrderApi {
  return {
    async readOrder(orderId) {
      const result = await timedRequest(
        fetchImpl,
        `/api/owner-log/orders/${encodeURIComponent(orderId)}`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<ReadOwnerOrderResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status === 404) return { status: 'not_found' };
          if (res.status !== 200) return FAILED;
          const view = await readParsed(res, OwnerOrderViewSchema);
          return view === undefined ? FAILED : { status: 'ok', view };
        },
        undefined,
        transport,
      );
      return result.status === 'timeout' || result.status === 'network' || result.status === 'error'
        ? FAILED
        : result;
    },
  };
}
