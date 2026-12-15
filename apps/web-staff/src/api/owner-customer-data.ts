import {
  CustomerDataReportSchema,
  ErrorCodeResponseSchema,
  EraseCustomerDataResponseSchema,
  type CustomerDataLookupBody,
  type CustomerDataReport,
  type EraseCustomerDataBody,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';

// Auskunft und Löschung des Inhabers (ADR 0066). Rufnummer und Bestellnummer stehen nur im POST-Body, nie in der
// Adresse (ADR 0038). Same-origin `fetch` mit Zeitlimit, jede Antwort an der Grenze geprüft, nichts wird geworfen.
// Eine Löschung ohne sichere Antwort heißt `unclear`: Ob sie angekommen ist, zeigt erst eine neue Suche. `busy` sagt der
// Server selbst: Der Betrieb kam dazwischen, gelöscht ist nichts.

interface CommonRejection {
  readonly status: 'session_expired' | 'forbidden' | 'invalid';
}
type RateLimited = { readonly status: 'rate_limited'; readonly retryAfterSeconds: number };

export type SearchOutcome =
  | { readonly status: 'ok'; readonly report: CustomerDataReport }
  | CommonRejection
  | RateLimited
  | { readonly status: 'failed' };

export type EraseOutcome =
  | {
      readonly status: 'ok';
      readonly customerEntries: number;
      readonly orders: number;
      readonly callbackTickets: number;
    }
  | CommonRejection
  | RateLimited
  | { readonly status: 'not_found' | 'order_open' | 'busy' | 'unclear' };

export interface OwnerCustomerDataApi {
  search(lookup: CustomerDataLookupBody): Promise<SearchOutcome>;
  erase(body: EraseCustomerDataBody): Promise<EraseOutcome>;
}

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

function commonRejectionOf(res: Response): CommonRejection | RateLimited | undefined {
  switch (res.status) {
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return undefined;
  }
}

export function createOwnerCustomerDataApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerCustomerDataApi {
  function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T>,
  ): Promise<T | TransportFailure> {
    return timedRequest(
      fetchImpl,
      path,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      handle,
      undefined,
      transport,
    );
  }

  return {
    async search(lookup) {
      const result = await post(
        '/api/privacy/search',
        lookup,
        async (res): Promise<SearchOutcome> => {
          if (res.status !== 200) return commonRejectionOf(res) ?? { status: 'failed' };
          const report = await readParsed(res, CustomerDataReportSchema);
          return report === undefined ? { status: 'failed' } : { status: 'ok', report };
        },
      );
      return isTransportFailure(result) ? { status: 'failed' } : result;
    },

    async erase(body) {
      const result = await post('/api/privacy/erase', body, async (res): Promise<EraseOutcome> => {
        if (res.status === 200) {
          const parsed = await readParsed(res, EraseCustomerDataResponseSchema);
          return parsed === undefined
            ? { status: 'unclear' }
            : {
                status: 'ok',
                customerEntries: parsed.customer_entries,
                orders: parsed.orders,
                callbackTickets: parsed.callback_tickets ?? 0,
              };
        }
        if (res.status === 404) return { status: 'not_found' };
        if (res.status === 409) {
          const code = await readParsed(res, ErrorCodeResponseSchema);
          return code?.error === 'order_open' ? { status: 'order_open' } : { status: 'unclear' };
        }
        if (res.status === 503) {
          const code = await readParsed(res, ErrorCodeResponseSchema);
          return { status: code?.error === 'busy' ? 'busy' : 'unclear' };
        }
        return commonRejectionOf(res) ?? { status: 'unclear' };
      });
      return isTransportFailure(result) ? { status: 'unclear' } : result;
    },
  };
}
