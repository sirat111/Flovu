import { DaySummaryResponseSchema, type DaySummaryResponse } from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Tageszahlen der Inhaber-Übersicht (Summe laut Bons nur als Anzeige, ADR 0033). Same-origin `fetch` mit
// Zeitlimit, die Antwort an der Grenze geprüft, nichts wird geworfen. Was keine gültige Antwort ist, heißt
// `failed`; die Übersicht bietet dann „Erneut versuchen“ oder wartet auf die Verbindung.

export type GetDaySummaryResult =
  | { readonly status: 'ok'; readonly summary: DaySummaryResponse }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerDayApi {
  getDaySummary(): Promise<GetDaySummaryResult>;
}

const FAILED = { status: 'failed' } as const;

export function createOwnerDayApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerDayApi {
  return {
    async getDaySummary() {
      const result = await timedRequest(
        fetchImpl,
        '/api/business-days/today',
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<GetDaySummaryResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const summary = await readParsed(res, DaySummaryResponseSchema);
          return summary === undefined ? FAILED : { status: 'ok', summary };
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
